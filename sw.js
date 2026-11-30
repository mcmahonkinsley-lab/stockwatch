// Stockwatch service worker. Keeps no copies of the site (so updates are never stuck),
// and shows phone alerts sent by the morning-digest function.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (_) {
    d = { body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || "Stockwatch", {
      body: d.body || "Open Stockwatch to see what needs attention.",
      icon: "icon-192.png",
      badge: "icon-192.png",
      tag: d.tag || "stockwatch",
      data: { url: d.url || self.registration.scope },
    }),
  );
});

// Tapping an alert opens Stockwatch (or focuses it if it is already open).
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list)
        if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.focus();
      return self.clients.openWindow(url);
    }),
  );
});
