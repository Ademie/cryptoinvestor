// Keeps a copy of the app's own files (page, styles, scripts) for offline use.
//
// Network first: always ask GitHub for the current files (a tiny "not modified"
// reply when nothing changed), and use the saved copy only when offline. Serving
// saved copies first could mix files from two versions after an update and break
// the page. Market data is NOT handled here: js/data.js decides what to download.

const CACHE = "cryptoinvestor-app-v3";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k !== CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Replacing an older version: reload open pages once, since they may have
      // been served a mix of old and new files.
      if (old.length) {
        for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url).catch(() => {});
      }
    })()
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        const saved = await cache.match(req, { ignoreSearch: true });
        if (saved) return saved;
        throw new Error("offline and not saved");
      }
    })()
  );
});
