/**
 * Trip Expense Calculator — Offline Service Worker
 * Strategy:
 * - Network-First for HTML/JS/CSS/manifest so deployed updates always appear promptly online
 * - Cache-First for static assets (icons, vendor libs)
 * - Strictly ignores Firebase / external cross-origin API calls
 */
const CACHE_NAME = "trip-calc-v20261226-10";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./guide.html",
  "./manifest.json",
  "./styles.css",
  "./i18n.js",
  "./calculator.js",
  "./summary-exporter.js",
  "./app.js",
  "./vendor/qrcode.min.js",
  "./assets/icon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isStaticAsset =
    url.pathname.includes("/assets/") || url.pathname.includes("/vendor/");

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first for app shell / HTML / JS / CSS
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const exact = await caches.match(req);
        if (exact) return exact;
        const noQuery = await caches.match(req, { ignoreSearch: true });
        if (noQuery) return noQuery;
        if (req.mode === "navigate") {
          return (await caches.match("./index.html")) || Response.error();
        }
        return Response.error();
      })
  );
});
