// Keeps the empty page only, to open without the network. Never /home/data: nothing of the household stays on the phone.
const CACHE = 'hearthold-home-1', SHELL = ['./', 'app.mjs', 'style.css', 'manifest.webmanifest', 'icon-180.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('hearthold-home-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const name = new URL(e.request.url).pathname.slice('/home/'.length) || './';
  if (e.request.method !== 'GET' || !SHELL.includes(name)) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(name, copy))); } return r; }, () => caches.match(name)));
});
