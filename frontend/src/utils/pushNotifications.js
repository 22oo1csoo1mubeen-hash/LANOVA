import api from './api';

const NOTIFICATION_TAG = 'lanova-unread-messages';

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

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return registration;
}

export async function getPushStatus() {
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

export async function subscribeDeviceToPush() {
  const registration = await registerServiceWorker();
  if (!registration) {
    throw new Error('Service Worker is not supported on this device');
  }

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    const { publicKey } = await api.get('/api/push/vapid-public-key');
    if (!publicKey) {
      throw new Error('Server push configuration is unavailable');
    }
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  await api.post('/api/push/subscribe', {
    subscription: subscription.toJSON(),
  });

  return subscription;
}

export async function enablePushNotifications() {
  if (isIosSafariNeedingInstall()) {
    throw new Error(
      'On iPhone/iPad, tap Share → "Add to Home Screen", then open LANOVA from your Home Screen to enable notifications.'
    );
  }
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported in this browser.');
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission === 'denied') {
    throw new Error(
      'Notifications are blocked in your browser settings. Please allow notifications for LANOVA in site settings.'
    );
  }
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }

  await subscribeDeviceToPush();
  return getPushStatus();
}

export async function disablePushNotifications() {
  if (!isPushSupported()) return getPushStatus();

  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      await api.post('/api/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
      await subscription.unsubscribe().catch(() => {});
    }
  } catch (err) {
    console.warn('[Push] Failed to disable push notifications:', err.message);
  }

  return getPushStatus();
}

export async function syncExistingPushSubscription() {
  if (!isPushSupported() || Notification.permission !== 'granted') {
    return false;
  }

  try {
    await subscribeDeviceToPush();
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
