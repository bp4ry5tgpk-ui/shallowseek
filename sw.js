/* shallowseek service worker — app shell only, API calls always go to the network. */

const VERSION = 'shallowseek-v13';
const V = '?v=13';
const SHELL = [
  './',
  './index.html',
  './app.css' + V,
  './js/app.js' + V,
  './js/api.js' + V,
  './js/asr.js' + V,
  './js/markdown.js' + V,
  './js/store.js' + V,
  './js/persona.js' + V,
  './js/style.js' + V,
  './js/archive.js' + V,
  './js/viewport.js' + V,
  './icons/xavier-avatar.png',
  './vendor/marked.min.js',
  './vendor/prism.min.js',
  './vendor/prism-langs.min.js',
  './manifest.webmanifest' + V,
  './icons/icon-180.png' + V,
  './icons/icon-192.png' + V,
  './icons/icon-512.png' + V,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never touch api.deepseek.com

  // Always prefer the network so a new build shows up on the next load; the
  // cache is only a fallback for offline use.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match('./index.html')
            .then((hit) => hit || caches.match('./'))
            .then((hit) => hit || Response.error())
        )
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request).then((hit) => hit || Response.error()))
  );
});
