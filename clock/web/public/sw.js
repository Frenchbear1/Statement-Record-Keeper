// Opens the app with no signal. Clock records are never kept here; the app holds its own, sealed.
const KEEP = "clock-1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(KEEP).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icon-192.png"]))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== KEEP).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
const put = async (key, r) => { if (r.ok) await (await caches.open(KEEP)).put(key, r.clone()); return r; };
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (u.pathname.startsWith("/assets/")) e.respondWith(caches.match(e.request).then((c) => c ?? fetch(e.request).then((r) => put(e.request, r))));
  else if (e.request.mode === "navigate") e.respondWith(fetch(e.request).then((r) => put("/", r)).catch(() => caches.match("/")));
  else e.respondWith(fetch(e.request).then((r) => put(e.request, r)).catch(() => caches.match(e.request)));
});
