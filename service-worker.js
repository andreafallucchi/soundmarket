/* SoundMarket PWA - cache v6 */
'use strict';

const CACHE_NAME = 'soundmarket-shell-v6';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './css/payments.css',
  './js/supabase-config.js',
  './js/icons.js',
  './js/utils.js',
  './js/data.js',
  './js/auth.js',
  './js/chat.js',
  './js/payments.js',
  './js/app.js',
  './js/checkout.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key =>
            key.startsWith('soundmarket-shell-') &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  const isCode = /\.(js|css)$/i.test(url.pathname);

  // HTML, CSS e JavaScript: prima rete, poi cache.
  if (request.mode === 'navigate' || isCode) {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();

          caches.open(CACHE_NAME)
            .then(cache => cache.put(request, copy));
        }

        return response;
      }).catch(() => {
        return caches.match(
          request.mode === 'navigate'
            ? './index.html'
            : request
        );
      })
    );

    return;
  }

  // Altre risorse: cache con aggiornamento dalla rete.
  event.respondWith(
    caches.match(request).then(cached => {
      const network = fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();

          caches.open(CACHE_NAME)
            .then(cache => cache.put(request, copy));
        }

        return response;
      });

      return cached || network;
    })
  );
});
