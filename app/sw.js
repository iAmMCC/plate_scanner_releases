// 離線使用：先把整個版本存好才換上，不會新舊混用。辨識引擎由頁面下載到 ENGINE。
const APP = 'platewho-app-1.0.0';
const ENGINE = 'platewho-engine-1'; // 要與 src/engine.js 相同
const FILES = ['./', 'manifest.webmanifest', "1.0.0/app.css", "1.0.0/app.js", "1.0.0/backup.js", "1.0.0/camera.js", "1.0.0/dom.js", "1.0.0/engine-worker.js", "1.0.0/engine.js", "1.0.0/geometry.js", "1.0.0/icon-180.png", "1.0.0/icon-192.png", "1.0.0/icon-512.png", "1.0.0/icon-mask.png", "1.0.0/models.js", "1.0.0/overlay.js", "1.0.0/pages.js", "1.0.0/plates.js", "1.0.0/recognizer.js", "1.0.0/store.js", "1.0.0/strings.js", "1.0.0/tracker.js"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((names) => Promise.all(names
      .filter((n) => n.startsWith('platewho-') && n !== APP && n !== ENGINE)
      .map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    for (const name of [APP, ENGINE]) {
      const saved = await (await caches.open(name)).match(e.request, { ignoreSearch: true });
      if (saved) return saved;
    }
    return fetch(e.request);
  })());
});
