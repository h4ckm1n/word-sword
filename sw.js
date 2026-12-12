// 오프라인에서도 열리도록 앱 파일을 저장해 둡니다.
// 온라인이면 항상 새 파일을 먼저 받아(network-first) 업데이트가 바로 반영되게 합니다.
// Gemini 요청(다른 도메인)은 건드리지 않습니다.

const CACHE = 'wordsword-v6';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/main.js', 'js/store.js', 'js/ui.js', 'js/gemini.js', 'js/media.js',
  'js/core/util.js', 'js/core/filter.js', 'js/core/rotation.js', 'js/core/quiz.js', 'js/core/text.js', 'js/core/gemini-core.js', 'js/core/backup.js', 'js/core/vocab.js',
  'js/views/filterbar.js', 'js/views/cards.js', 'js/views/test.js', 'js/views/words.js', 'js/views/reading.js', 'js/views/settings.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached ?? caches.match('index.html'))),
  );
});
