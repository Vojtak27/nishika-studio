// Service worker – instalace na plochu a práce offline.
//
// Strategie:
//  - HTML stránka: nejdřív síť, při výpadku verze z cache
//    → po nasazení nové verze ji uživatel dostane hned při dalším načtení
//  - ostatní soubory (mají v URL ?v=verze): nejdřív cache, jinak síť
//
// VERSION mění skript `npm run bump -- x.y.z`.
const VERSION = '0.6.0';
const CACHE = `nishika-studio-${VERSION}`;

const SHELL = [
  './',
  'index.html',
  `assets/css/app.css?v=${VERSION}`,
  `assets/js/app.js?v=${VERSION}`,
  `assets/js/align.js?v=${VERSION}`,
  `assets/js/gif.js?v=${VERSION}`,
  `assets/js/slicing.js?v=${VERSION}`,
  `assets/js/negative.js?v=${VERSION}`,
  `assets/js/tiff.js?v=${VERSION}`,
  `assets/js/store.js?v=${VERSION}`,
  'assets/vendor/UTIF.js',
  'assets/vendor/pako_inflate.min.js',
  'assets/fonts/inter-latin-wght-normal.woff2',
  'assets/fonts/inter-latin-ext-wght-normal.woff2',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()) // soubory jsou verzované, nová verze může převzít hned
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nishika-studio-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // cache: 'no-cache' = vždy se zeptat serveru (GitHub Pages jinak dovolí
    // prohlížeči držet starou stránku až 10 minut)
    event.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('index.html', copy));
          return res;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    }))
  );
});
