import api from './api';

const NOTIFICATION_TAG = 'lanova-unread-messages';
const MUTED_STORAGE_PREFIX = 'lanova_push_muted:';
let cachedVapidPublicKey = null;

function getMutedStorageKey(userId) {
  return `${MUTED_STORAGE_PREFIX}${userId || 'default'}`;
}

export function isPushMutedLocally(userId) {
  try {
    return localStorage.getItem(getMutedStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function setPushMutedLocally(userId, muted) {
  try {
    const key = getMutedStorageKey(userId);
    if (muted) {
      localStorage.setItem(key, '1');
    } else {
      localStorage.removeItem(key);
    }
  } catch {}
}

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return (
    window.navigator.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isIosSafariNeedingInstall() {
  return isIosDevice() && !isStandalonePwa();
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function waitForActivatedWorker(registration, timeoutMs = 8000) {
  if (registration.active) return registration;

  const pendingWorker = registration.installing || registration.waiting;
  if (!pendingWorker) {
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('Service worker activation timed out. Please reload and try again.')),
          timeoutMs
        )
      ),
    ]);
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingWorker.removeEventListener('statechange', onStateChange);
      reject(new Error('Service worker activation timed out. Please reload and try again.'));
    }, timeoutMs);

    const onStateChange = () => {
      if (pendingWorker.state === 'activated' || registration.active) {
        clearTimeout(timer);
        pendingWorker.removeEventListener('statechange', onStateChange);
        resolve(registration);
      } else if (pendingWorker.state === 'redundant') {
        clearTimeout(timer);
        pendingWorker.removeEventListener('statechange', onStateChange);
        reject(new Error('Service worker failed to install.'));
      }
    };

    pendingWorker.addEventListener('statechange', onStateChange);
  });
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing?.active) return existing;
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return waitForActivatedWorker(registration);
}

export async function warmUpPushAssets() {
  if (!isPushSupported()) return;
  try {
    await registerServiceWorker();
    if (!cachedVapidPublicKey) {
      const data = await api.get('/api/push/vapid-public-key');
      if (data?.publicKey) {
        cachedVapidPublicKey = data.publicKey;
      }
    }
  } catch {
    // Non-fatal pre-warm failure
  }
}

async function getServerVapidPublicKey() {
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  const data = await api.get('/api/push/vapid-public-key');
  if (!data?.publicKey) {
    throw new Error('Server push configuration is unavailable.');
  }
  cachedVapidPublicKey = data.publicKey;
  return cachedVapidPublicKey;
}

export async function getPushStatus(userId) {
  const iosNeedsInstall = isIosSafariNeedingInstall();
  const supported = isPushSupported();
  if (!supported) {
    return {
      supported: false,
      iosNeedsInstall,
      permission: 'unsupported',
      subscribed: false,
    };
  }

  const permission = Notification.permission;
  if (permission !== 'granted' || isPushMutedLocally(userId)) {
    return {
      supported: true,
      iosNeedsInstall,
      permission,
      subscribed: false,
    };
  }

  let subscribed = false;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (registration) {
      const existingSub = await registration.pushManager.getSubscription();
      subscribed = Boolean(existingSub);
    }
  } catch {
    subscribed = false;
  }

  return {
    supported: true,
    iosNeedsInstall,
    permission,
    subscribed,
  };
}

export async function subscribeDeviceToPush(userId) {
  setPushMutedLocally(userId, false);
  const registration = await registerServiceWorker();
  if (!registration) {
    throw new Error('Service Worker is not supported on this device.');
  }

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    const publicKey = await getServerVapidPublicKey();
    const applicationServerKey = urlBase64ToUint8Array(publicKey);

    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    } catch (err) {
      if (err?.name === 'InvalidStateError') {
        const staleSub = await registration.pushManager.getSubscription();
        if (staleSub) {
          await staleSub.unsubscribe().catch(() => {});
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      } else {
        throw err;
      }
    }
  }

  await api.post('/api/push/subscribe', {
    subscription: subscription.toJSON(),
  });

  return { registration, subscription };
}

export async function requestBrowserNotificationPermission() {
  if (isIosSafariNeedingInstall()) {
    throw new Error(
      'On iPhone/iPad, tap Share → "Add to Home Screen", then open LANOVA from your Home Screen to enable notifications.'
    );
  }
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported in this browser.');
  }

  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }

  // Handle both Promise-returning and legacy callback-style requestPermission
  const result = await new Promise((resolve) => {
    const maybePromise = Notification.requestPermission((perm) => resolve(perm));
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then(resolve).catch(() => resolve(Notification.permission));
    }
  });

  return result;
}

export async function showEnabledConfirmationNotification() {
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (registration?.active) {
      await registration.showNotification('LANOVA', {
        body: 'Message notifications are enabled!',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: 'lanova-notifications-enabled',
        requireInteraction: false,
        silent: false,
        vibrate: [200, 100, 200],
      });
    }
  } catch {}
}

export async function disablePushNotifications(userId, { unsubscribeBrowser = false } = {}) {
  setPushMutedLocally(userId, true);
  if (!isPushSupported()) return getPushStatus(userId);

  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await api.post('/api/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
      if (unsubscribeBrowser) {
        await subscription.unsubscribe().catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[Push] Failed to disable push notifications:', err.message);
  }

  return getPushStatus(userId);
}

export async function syncExistingPushSubscription(userId) {
  if (!isPushSupported() || Notification.permission !== 'granted' || isPushMutedLocally(userId)) {
    return false;
  }

  try {
    await subscribeDeviceToPush(userId);
    return true;
  } catch (err) {
    console.warn('[Push] Subscription sync skipped:', err.message);
    return false;
  }
}

export async function clearAppNotifications() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) return;
    if (registration.active) {
      registration.active.postMessage({ type: 'CLEAR_NOTIFICATIONS' });
    }
    const notifications = await registration.getNotifications({ tag: NOTIFICATION_TAG });
    notifications.forEach((notification) => notification.close());
  } catch {}
}
