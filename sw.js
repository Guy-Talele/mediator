// Médiator : garde l'appli en mémoire pour qu'elle démarre sans réseau.
// À chaque mise à jour, les fichiers sont rafraîchis en arrière-plan et la nouvelle
// version s'affiche au lancement suivant. Changez le numéro pour forcer un nettoyage.
const CACHE = 'mediator-v1';
const FILES = [
  './', 'index.html', 'styles.css', 'app.js', 'engine.js', 'tags.js', 'pitch-worklet.js', 'manifest.json',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
  'bricolage-latin.woff2', 'bricolage-latin-ext.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Réponse immédiate depuis la mémoire, puis mise à jour discrète pour le prochain lancement.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (req.headers.has('range')) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const key = req.mode === 'navigate' ? './' : req;
      const cached = await cache.match(key, { ignoreSearch: true });
      const update = fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') cache.put(key, res.clone());
        return res;
      }).catch(() => null);
      if (cached) { event.waitUntil(update); return cached; }
      return (await update) || (req.mode === 'navigate' ? cache.match('./') : Response.error());
    })
  );
});
