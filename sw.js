// Service worker: caches only this site's static files. Never touches Supabase/API/other origins,
// so exam data, timers and the anti-cheat lock always come live from the server.
const VER = 'exam-v2';
const SHELL = ['./', 'index.html', 'admin.html', 'exam.html', 'styles.css', 'admin.css', 'fonts.css', 'config.js', 'admin.js', 'exam.js', 'docx-lite.js', 'pwa.js', 'manifest.webmanifest', 'offline.html', 'vendor/supabase-rpc.js', 'vendor/supabase-full.js', 'fonts/cairo-arabic.woff2', 'fonts/cairo-latin.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VER).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(r);
      if (res.ok) { const c = await caches.open(VER); c.put(r, res.clone()); }
      return res;
    } catch (err) {
      const hit = await caches.match(r, { ignoreSearch: true });
      if (hit) return hit;
      if (r.mode === 'navigate') return caches.match('offline.html');
      return Response.error();
    }
  })());
});
