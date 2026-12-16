import { createRequire } from 'module';
import { PushConfig } from '../models/PushConfig.js';
import { PushSubscription } from '../models/PushSubscription.js';
import { Message } from '../models/Message.js';
import { connectionManager } from '../sockets/connectionManager.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

let cachedVapidKeys = null;
let vapidInitPromise = null;

/**
 * Resolve VAPID keys from environment variables or persistent MongoDB config.
 * Generating and storing once in MongoDB ensures keys survive Render restarts
 * even if VAPID_* env vars were not manually configured.
 */
async function ensureVapidConfigured() {
  if (cachedVapidKeys) {
    return cachedVapidKeys;
  }

  if (!vapidInitPromise) {
    vapidInitPromise = (async () => {
      const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
      const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
      const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@lanova.app';

      let publicKey = envPublic;
      let privateKey = envPrivate;

      if (!publicKey || !privateKey) {
        let config = await PushConfig.findOne({ key: 'vapid' }).lean();
        if (!config) {
          const generated = webpush.generateVAPIDKeys();
          try {
            config = await PushConfig.create({
              key: 'vapid',
              publicKey: generated.publicKey,
              privateKey: generated.privateKey,
            });
          } catch (err) {
            if (err?.code === 11000) {
              config = await PushConfig.findOne({ key: 'vapid' }).lean();
            } else {
              throw err;
            }
          }
        }
        publicKey = config.publicKey;
        privateKey = config.privateKey;
      }

      webpush.setVapidDetails(subject, publicKey, privateKey);
      cachedVapidKeys = { publicKey, privateKey };
      return cachedVapidKeys;
    })().finally(() => {
      vapidInitPromise = null;
    });
  }

  return vapidInitPromise;
}

export async function getVapidPublicKey() {
  const { publicKey } = await ensureVapidConfigured();
  return publicKey;
}

export function resetCachedVapidKeysForTests() {
  cachedVapidKeys = null;
  vapidInitPromise = null;
}

/**
 * Send a cumulative, privacy-safe push notification when the recipient
 * does not have LANOVA actively open on-screen.
 * Never exposes message content or sender identity.
 * @param {string} receiverId
 */
export async function sendNewMessagePushNotification(receiverId, options = {}) {
  const sendPush = options.sendNotification || ((sub, data, cfg) => webpush.sendNotification(sub, data, cfg));
  try {
    if (!receiverId || connectionManager.isUserOnline(receiverId)) {
      return { sent: 0, skipped: 'user_online' };
    }

    const subscriptions = await PushSubscription.find({ user: receiverId }).lean();
    if (subscriptions.length === 0) {
      return { sent: 0, skipped: 'no_subscriptions' };
    }

    await ensureVapidConfigured();

    // Re-check online presence after awaiting DB
    if (connectionManager.isUserOnline(receiverId)) {
      return { sent: 0, skipped: 'user_online' };
    }

    const unreadCount = await Message.countDocuments({
      receiver: receiverId,
      readAt: null,
      deletedAt: null,
    });
    const count = Math.max(1, unreadCount);

    const payload = JSON.stringify({
      type: 'new_message',
      unreadCount: count,
      title: 'LANOVA',
      body: count === 1 ? 'You have a new message' : `You have ${count} new messages`,
      tag: 'lanova-unread-messages',
      url: '/chat',
    });

    const staleIds = [];
    let sent = 0;

    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await sendPush(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            payload,
            {
              TTL: 86400,
              urgency: 'high',
              topic: 'lanova-unread',
            }
          );
          sent += 1;
        } catch (err) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            staleIds.push(sub._id);
          } else {
            console.warn(
              `[Push] Delivery failed for subscription ${sub._id}:`,
              err?.statusCode || err?.message
            );
          }
        }
      })
    );

    if (staleIds.length > 0) {
      await PushSubscription.deleteMany({ _id: { $in: staleIds } }).catch(() => {});
    }

    return { sent, unreadCount: count };
  } catch (err) {
    console.warn('[Push] Unexpected push error:', err.message);
    return { sent: 0, error: err.message };
  }
}
