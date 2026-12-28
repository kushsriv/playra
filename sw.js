const CACHE = 'playra-v25';
const SHELL = ['./', './index.html', './css/styles.css', './js/config.js', './js/backend.js', './js/app.js', './manifest.json', './icon.svg', './terms.html', './privacy.html', './legal.css', './assets/archivo.woff2', './js/stage.js', './js/vendor/supabase.min.js', './js/vendor/three.module.min.js', './assets/photos/arena.webp', './assets/photos/arena-depth.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

// Pages, scripts and styles come from the network first, so a deploy is live at
// once and an old script never meets a new page; the cache is for being offline.
// Photos, fonts and vendor files come from the cache and refresh behind it.
// Cross-origin requests (Supabase, CDN) are never touched.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const fresh = e.request.mode === 'navigate' || (/\.(html|js|css|json)$/.test(url.pathname) && !url.pathname.includes('/vendor/'));
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const load = async () => {
      const res = await fetch(e.request, fresh ? { cache: 'no-cache' } : undefined);
      if (res.status === 200) await cache.put(e.request, res.clone());
      return res;
    };
    const kept = await cache.match(e.request, { ignoreSearch: fresh });
    if (!fresh && kept) { e.waitUntil(load().catch(() => {})); return kept; }
    return load().catch(() => kept || Response.error());
  })());
});
