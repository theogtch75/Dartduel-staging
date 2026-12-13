// DartDuel service worker: keeps the app shell available offline (local games).
// Network first so updates show up straight away; cache only as a fallback.
// Only same-origin GET requests are handled: signaling (PeerJS) and media never touch the cache.
// Staging (/Dartduel-staging/) shares the github.io origin, so it keeps its own cache name.
const STAGING = /\/dartduel-staging\/$/i.test(self.registration.scope);
const CACHE = 'dartduel-v36' + (STAGING ? '-staging' : '');
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'countries.js', 'game.js', 'ui.js', 'net.js', 'i18n.js', 'cloud.js', 'cloud-config.js', 'cloud-demo.js', 'net-demo.js', 'env.js', 'autoscore.js', 'autocam.js', 'calib.js',
  'vendor/peerjs.min.js', 'vendor/qrcode.js', 'manifest.webmanifest',
  'fonts/InterTight.woff2', 'fonts/JetBrainsMono-400.woff2', 'fonts/JetBrainsMono-500.woff2',
  'vendor/three.min.js', 'vendor/gsap.min.js', 'vendor/lenis.min.js',
  'landing/landing.js', 'landing/scene.js', 'landing/textures.js', 'landing/digits.js', 'landing/logo.js', 'landing/logo-glyphs.js', 'landing/rig.js',
  'icons/icon-192.png', 'icons/logo-lockup.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.endsWith('-staging') === STAGING).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Only this site's own files (the staging copy is a sibling path on the same origin).
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok && res.type === 'basic') {
        const c = await caches.open(CACHE);
        c.put(req.mode === 'navigate' ? 'index.html' : url.pathname, res.clone());
      }
      return res;
    } catch {
      const c = await caches.open(CACHE);
      const hit = req.mode === 'navigate' ? await c.match('index.html') : await c.match(url.pathname) || await c.match(req, { ignoreSearch: true });
      return hit || Response.error();
    }
  })());
});
