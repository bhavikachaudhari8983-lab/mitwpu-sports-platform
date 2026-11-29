// Scoring service worker: lets officials reopen the scorer pages with no network at the venue.
// Caches ONLY the app's static code and the staff scoring pages/API reads; never other pages or documents.
const VERSION = "scoring-v1";
const STATIC = `${VERSION}-static`;
const PAGES = `${VERSION}-pages`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return; // score uploads always go to the network (queued in IndexedDB when offline)
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Next.js build assets are immutable: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/")) {
    e.respondWith(caches.open(STATIC).then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  // Scorer pages and score reads: network first, fall back to the last copy when offline.
  if (url.pathname.startsWith("/score") || url.pathname.startsWith("/api/score/")) {
    e.respondWith(
      fetch(req)
        .then((r) => { if (r.ok) caches.open(PAGES).then((c) => c.put(req, r.clone())); return r; })
        .catch(async () => (await caches.match(req)) || new Response("Offline and this page wasn't opened before on this device.", { status: 503, headers: { "Content-Type": "text/plain" } })),
    );
  }
});
