const NOTIFICATION_TAG = 'lanova-unread-messages';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {};
      if (event.data) {
        try {
          data = event.data.json();
        } catch {
          data = {};
        }
      }

      // Never disturb if the user already has LANOVA actively open on-screen
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const isActivelyViewing = windowClients.some(
        (client) => client.visibilityState === 'visible' && client.focused
      );
      if (isActivelyViewing) {
        return;
      }

      let unreadCount = Number(data.unreadCount);
      if (!Number.isFinite(unreadCount) || unreadCount < 1) {
        const existing = await self.registration.getNotifications({
          tag: NOTIFICATION_TAG,
        });
        const previousCount = Number(existing?.[0]?.data?.unreadCount || 0);
        unreadCount = previousCount + 1;
      }

      const title = 'LANOVA';
      const body =
        unreadCount === 1
          ? 'You have a new message'
          : `You have ${unreadCount} new messages`;

      await self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: NOTIFICATION_TAG,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [200, 100, 200],
        data: {
          url: data.url || '/chat',
          unreadCount,
        },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = event.notification?.data?.url || '/chat';

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client && !client.url.includes(targetPath)) {
            await client.navigate(targetPath).catch(() => {});
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetPath);
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'CLEAR_NOTIFICATIONS') {
    event.waitUntil(
      self.registration
        .getNotifications({ tag: NOTIFICATION_TAG })
        .then((notifications) => {
          notifications.forEach((notification) => notification.close());
        })
        .catch(() => {})
    );
  }
});
