// 離線使用：先把整個版本存好才換上，不會新舊混用。辨識引擎由頁面下載到 ENGINE。
const APP = 'platewho-app-1.1.0';
const ENGINE = 'platewho-engine-1'; // 要與 src/engine.js 相同
const FILES = ['./', 'manifest.webmanifest', "1.1.0/alerts.js", "1.1.0/app.css", "1.1.0/app.js", "1.1.0/backup.js", "1.1.0/bubble.wav", "1.1.0/camera.js", "1.1.0/coin.wav", "1.1.0/ding_dong.wav", "1.1.0/dom.js", "1.1.0/engine-worker.js", "1.1.0/engine.js", "1.1.0/fanfare.wav", "1.1.0/geometry.js", "1.1.0/icon-180.png", "1.1.0/icon-192.png", "1.1.0/icon-512.png", "1.1.0/icon-mask.png", "1.1.0/log.js", "1.1.0/marimba.wav", "1.1.0/models.js", "1.1.0/overlay.js", "1.1.0/pages.js", "1.1.0/places.js", "1.1.0/plates.js", "1.1.0/radar.wav", "1.1.0/recognizer.js", "1.1.0/settings.js", "1.1.0/shutter.wav", "1.1.0/sounds.js", "1.1.0/sparkle.wav", "1.1.0/store.js", "1.1.0/strings.js", "1.1.0/toot_toot.wav", "1.1.0/tracker.js", "1.1.0/watcher.js", "1.1.0/whistle.wav"];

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

// 點通知就回到正在開著的畫面。
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window' });
    if (page) await page.focus();
    else await self.clients.openWindow('./');
  })());
});
