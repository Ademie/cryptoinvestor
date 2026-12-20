// Caches the app's own files (page, styles, scripts) so it opens instantly.
// "Stale while revalidate": show the saved copy right away, fetch the latest copy in
// the background, and use it on the next visit. Market data is NOT handled here:
// js/data.js decides what to download.

const CACHE = "cryptoinvestor-app-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const saved = await cache.match(req, { ignoreSearch: true });
      // "no-cache" = ask GitHub whether the file changed (a tiny "not modified"
      // reply when it hasn't), instead of reusing the browser's 10-minute copy
      const latest = fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => saved);
      return saved || latest;
    })
  );
});
