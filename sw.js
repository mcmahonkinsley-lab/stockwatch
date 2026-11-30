// Stockwatch service worker.
// 1. Lets the app open with no signal: the app's own files (and the Supabase library) are fetched
//    fresh every time there is a connection, and a copy is kept for when there isn't. Fresh first
//    means an update is never stuck behind an old copy. Data from Supabase is never cached here;
//    the app keeps its own copy (js/offline.js).
// 2. Shows phone alerts sent by the morning-digest function.
const CACHE = "stockwatch-app";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const own = url.origin === self.location.origin;
  const lib = url.host === "cdn.jsdelivr.net";
  if (!own && !lib) return; // Supabase and everything else go straight to the network
  e.respondWith(freshFirst(req, url));
});

async function freshFirst(req, url) {
  const cache = await caches.open(CACHE);
  const nav = req.mode === "navigate";
  const net = fetch(req).then(async (res) => {
    if (res && (res.ok || res.type === "opaque")) {
      // One copy per file: drop older versions (?v=…) of the same file.
      if (url.searchParams.has("v"))
        for (const k of await cache.keys())
          if (new URL(k.url).pathname === url.pathname && k.url !== req.url) await cache.delete(k);
      await cache.put(nav ? new Request(url.origin + url.pathname) : req, res.clone());
    }
    return res;
  });
  net.catch(() => {}); // a late failure after we've already answered isn't an error
  const saved = () => cache.match(nav ? url.origin + url.pathname : req, { ignoreSearch: nav });
  try {
    // Weak signal: if the network takes too long, use the saved copy (if any) instead of waiting.
    return await Promise.race([
      net,
      new Promise((_, no) => setTimeout(() => no(new Error("slow")), nav ? 5000 : 8000)),
    ]);
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    return net; // nothing saved yet: keep waiting for the network
  }
}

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
