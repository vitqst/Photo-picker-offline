// __EBOOK_SHARE_HANDLER__

const CACHE_NAME = "vit-tools-development";
const APP_SHELL = ["/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("vit-tools-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (event.request.mode === "navigate") {
      try {
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone()).catch(() => {});
        return response;
      } catch {
        const path = url.pathname.replace(/\/$/, "") || "/";
        return await cache.match(event.request, { ignoreVary: true }) || await cache.match(path) || await cache.match("/") || Response.error();
      }
    }
    const cached = await cache.match(event.request, { ignoreVary: true });
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.ok && url.pathname.startsWith("/assets/")) await cache.put(event.request, response.clone()).catch(() => {});
    return response;
  })());
});
