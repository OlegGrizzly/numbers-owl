// Офлайн-режим: кэшируем игру и всю озвучку при первой загрузке.
self.window = self;
importScripts('js/phrases.js');
const CACHE = 'cifry-v3'; // меняйте версию после переозвучки, чтобы офлайн-копия обновилась
const CORE = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/phrases.js', 'js/digits.js', 'js/core.js', 'js/trace.js', 'js/hands.js', 'js/app.js',
  'fonts/nunito-cyrillic.woff2', 'fonts/nunito-latin.woff2', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-512.png',
];
const AUDIO = Object.keys(self.PHRASES || {}).map((k) => `audio/${k}.mp3`);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE).then(() => c.addAll(AUDIO).catch(() => {}))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Сначала сеть (чтобы обновления подхватывались), при отсутствии сети — кэш
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && res.type === 'basic' && !e.request.headers.has('range')) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })
      .then((r) => (r && e.request.headers.has('range') ? rangeResponse(e.request, r) : r)))
  );
});

// Safari запрашивает аудио частями (Range) — отдаём кусок из кэша
async function rangeResponse(req, res) {
  const buf = await res.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  const start = m && m[1] ? +m[1] : 0;
  const end = m && m[2] ? Math.min(+m[2], buf.byteLength - 1) : buf.byteLength - 1;
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
