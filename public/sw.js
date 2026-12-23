const CACHE_VERSION = 'v2';
const CACHE_NAME = `cartsync-${CACHE_VERSION}`;
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icon-192.svg',
  '/icon-512.svg'
];

// Wait for user to trigger SKIP_WAITING to avoid breaking active offline operations
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
});

// Listen for SKIP_WAITING message sent from client when user clicks "Update Now"
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

function isNavigationRequest(request, url) {
  if (request.mode === 'navigate') {
    return true;
  }
  const isSameOrigin =
    typeof self.location === 'undefined' || !self.location.origin
      ? true
      : url.origin === self.location.origin;
  return isSameOrigin && (url.pathname === '/' || url.pathname === '/index.html');
}

self.addEventListener('fetch', (event) => {
  // Only handle GET requests and skip WebSocket/API requests
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return;

  // Network-first for navigation requests, '/', and '/index.html' so devices
  // always receive the latest app shell when online, falling back to cache offline.
  if (isNavigationRequest(event.request, url)) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            const cacheUpdate = caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(event.request, responseToCache))
              .catch(() => {});
            if (typeof event.waitUntil === 'function') {
              event.waitUntil(cacheUpdate);
            }
          }
          return networkResponse;
        })
        .catch(() => {
          return caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) {
              return cachedResponse;
            }
            return caches.match('/index.html');
          });
        })
    );
    return;
  }

  // Stale-while-revalidate / cache-first for static assets (icons, manifest, hashed Vite bundles)
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Fetch in background to update cache (stale-while-revalidate)
        const revalidate = fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              return caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
            }
          })
          .catch(() => {});
        if (typeof event.waitUntil === 'function') {
          event.waitUntil(revalidate);
        }
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }
        const responseToCache = networkResponse.clone();
        const cacheUpdate = caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(event.request, responseToCache))
          .catch(() => {});
        if (typeof event.waitUntil === 'function') {
          event.waitUntil(cacheUpdate);
        }
        return networkResponse;
      });
    })
  );
});
