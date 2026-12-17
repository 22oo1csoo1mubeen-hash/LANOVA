import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';

const BASE_URL = 'http://localhost:5000';
const WS_URL = 'ws://localhost:5000/ws';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`✓ PASS: ${message}`);
    passed++;
  } else {
    console.error(`✗ FAIL: ${message}`);
    failed++;
  }
}

async function req(url, opts = {}) {
  const res = await fetch(`${BASE_URL}${url}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...opts.headers },
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

function waitForEvent(ws, matchFn, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout waiting for WebSocket event')), timeoutMs);
    const handler = (raw) => {
      try {
        const parsed = JSON.parse(raw.toString());
        if (matchFn(parsed)) {
          clearTimeout(timer);
          ws.removeListener('message', handler);
          resolve(parsed.payload);
        }
      } catch {}
    };
    ws.on('message', handler);
  });
}

async function runTests() {
  console.log('\n========================================');
  console.log('LANOVA Stability, Presence, Tombstone & Push Suite');
  console.log('========================================\n');

  const suffix = Date.now();
  const userA = `stab_a_${suffix}`;
  const userB = `stab_b_${suffix}`;
  const password = 'Password123!';

  await req('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: userA, password }) });
  await req('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: userB, password }) });

  const loginA = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: userA, password }) });
  const loginB = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: userB, password }) });
  const tokenA = loginA.data.token;
  const idA = loginA.data.user.id;
  const tokenB = loginB.data.token;
  const idB = loginB.data.user.id;

  // 1. WebSocket ping/pong keepalive & ?active=0 background presence
  const wsA = new WebSocket(`${WS_URL}?token=${encodeURIComponent(tokenA)}`);
  await waitForEvent(wsA, (e) => e.type === 'users:online');

  const pongPromise = waitForEvent(wsA, (e) => e.type === 'pong');
  wsA.send(JSON.stringify({ type: 'ping' }));
  await pongPromise;
  assert(true, 'WebSocket ping/pong keepalive responds promptly');

  let sawBackgroundOnline = false;
  const guard = (raw) => {
    try {
      const p = JSON.parse(raw.toString());
      if (p.type === 'user:status' && p.payload?.userId === idB && p.payload?.status === 'online') {
        sawBackgroundOnline = true;
      }
    } catch {}
  };
  wsA.on('message', guard);

  const wsB = new WebSocket(`${WS_URL}?token=${encodeURIComponent(tokenB)}&active=0`);
  const snapB = await waitForEvent(wsB, (e) => e.type === 'users:online');
  assert(!snapB.onlineUserIds.includes(idB), 'Hidden ?active=0 client is not marked online');
  await new Promise((r) => setTimeout(r, 150));
  wsA.removeListener('message', guard);
  assert(!sawBackgroundOnline, 'Hidden client does not broadcast online status');

  const onlineEvtPromise = waitForEvent(
    wsA,
    (e) => e.type === 'user:status' && e.payload?.userId === idB && e.payload?.status === 'online'
  );
  wsB.send(JSON.stringify({ type: 'presence:status', payload: { active: true } }));
  await onlineEvtPromise;
  assert(true, 'presence:status active=true marks user online');

  const offlineEvtPromise = waitForEvent(
    wsA,
    (e) => e.type === 'user:status' && e.payload?.userId === idB && e.payload?.status === 'offline'
  );
  wsB.send(JSON.stringify({ type: 'presence:status', payload: { active: false } }));
  const offEvt = await offlineEvtPromise;
  assert(Boolean(offEvt.lastSeen), 'presence:status active=false marks user offline with lastSeen');

  // Re-activate B for message tombstone tests
  const reOnlinePromise = waitForEvent(
    wsA,
    (e) => e.type === 'user:status' && e.payload?.userId === idB && e.payload?.status === 'online'
  );
  wsB.send(JSON.stringify({ type: 'presence:status', payload: { active: true } }));
  await reOnlinePromise;

  // 2. Deleted message tombstone + media cleanup
  const imgForm = new FormData();
  imgForm.append(
    'image',
    new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')], {
      type: 'image/png',
    }),
    'temp_del.png'
  );
  const uploadRes = await fetch(`${BASE_URL}/api/messages/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: imgForm,
  });
  const uploadData = await uploadRes.json();
  assert(uploadRes.status === 201 && Boolean(uploadData.imageUrl), 'Uploaded test image for deletion check');

  const recvPromise = waitForEvent(wsB, (e) => e.type === 'message:received');
  wsA.send(
    JSON.stringify({
      type: 'message:send',
      payload: {
        receiverId: idB,
        content: 'Confidential text to tombstone',
        messageType: 'image',
        imageUrl: uploadData.imageUrl,
        imageMeta: uploadData.imageMeta,
      },
    })
  );
  const receivedMsg = await recvPromise;

  const delEvtPromise = waitForEvent(
    wsB,
    (e) => e.type === 'message:deleted' && e.payload?.messageId === receivedMsg.id
  );
  const delRes = await req(`/api/messages/item/${receivedMsg.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert(delRes.status === 200 && delRes.data.deletedMessage?.isDeleted === true, 'Delete returns tombstone message');

  const delEvt = await delEvtPromise;
  assert(
    delEvt.message?.isDeleted === true && delEvt.message?.content === '' && delEvt.message?.imageUrl === null,
    'Peer receives tombstone payload with cleared text & imageUrl'
  );

  const diskPath = path.resolve('uploads', path.basename(uploadData.imageUrl));
  const afterDelMedia = await fetch(`${BASE_URL}${uploadData.imageUrl}`);
  assert(!fs.existsSync(diskPath) && afterDelMedia.status === 404, 'Deleted message media is purged from disk & GridFS');

  const histRes = await req(`/api/messages/${idB}`, { headers: { Authorization: `Bearer ${tokenA}` } });
  const tombstone = histRes.data.messages.find((m) => m.id === receivedMsg.id);
  assert(Boolean(tombstone?.isDeleted && tombstone.content === ''), 'History preserves deleted message tombstone');

  const searchRes = await req(`/api/messages/${idB}/search?q=Confidential`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert(searchRes.data.messages.length === 0, 'Deleted message is excluded from search');

  const editRes = await req(`/api/messages/item/${receivedMsg.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ content: 'Updated' }),
  });
  assert(editRes.status === 400, 'Editing a deleted message is rejected with 400');

  const reactRes = await req(`/api/messages/item/${receivedMsg.id}/reactions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ emoji: '👍' }),
  });
  assert(reactRes.status === 400, 'Reacting to a deleted message is rejected with 400');

  // 3. Push endpoints validation & lifecycle
  const vapidRes = await req('/api/push/vapid-public-key', {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert(vapidRes.status === 200 && Boolean(vapidRes.data.publicKey), 'VAPID public key endpoint returns key');

  const endpoint = `https://fcm.googleapis.com/fcm/send/stab_${suffix}`;
  const subRes = await req('/api/push/subscribe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({
      subscription: {
        endpoint,
        keys: { p256dh: 'BOr7n0ExamplePublicKeyForTesting1234567890ABCDEF', auth: 'AuthSecret123456' },
      },
    }),
  });
  assert(subRes.status === 200 && subRes.data.success === true, 'Push subscription endpoint stores subscription');

  const unsubRes = await req('/api/push/unsubscribe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({ endpoint }),
  });
  assert(unsubRes.status === 200 && unsubRes.data.success === true, 'Push unsubscribe endpoint removes subscription');

  wsA.close();
  wsB.close();

  console.log('\n========================================');
  console.log(`RESULTS: ${passed} passed, ${failed} failed`);
  console.log('========================================\n');

  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Stability test suite error:', err);
  process.exit(1);
});
