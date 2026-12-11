// Service Worker do PocketCut: pré-cache de todos os arquivos para funcionar offline.
// Ao publicar uma nova versão, aumente VERSION.
const VERSION = 'pocketcut-v2';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './js/ui/app.js',
  './js/ui/editor.js',
  './js/ui/projects.js',
  './js/ui/player.js',
  './js/ui/timeline.js',
  './js/ui/sheets.js',
  './js/ui/share.js',
  './js/ui/icons.js',
  './js/core/model.js',
  './js/core/history.js',
  './js/core/storage.js',
  './js/core/media.js',
  './js/core/render.js',
  './js/core/audiomix.js',
  './js/core/mp4.js',
  './js/core/exporter.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

// Cache primeiro (offline); só arquivos do próprio app.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
