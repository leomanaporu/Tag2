const CACHE_NAME = 'taskit-cache-v4'
const PRECACHE = ['./', './index.html', './favicon.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)

  // API responses may contain authenticated or workspace-private data.
  // Always reach the network and never write API responses to Cache Storage.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(event.request, { cache: 'no-store' }))
    return
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then((response) => {
      if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone()))
      return response
    }).catch(async () => (await caches.match(event.request)) || caches.match('./index.html')))
    return
  }

  if (url.origin === self.location.origin) {
    event.respondWith(caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request)
      const network = fetch(event.request).then((response) => {
        if (response.ok) cache.put(event.request, response.clone())
        return response
      }).catch(() => cached)
      if (cached) {
        event.waitUntil(network)
        return cached
      }
      return network
    }))
  }
})
