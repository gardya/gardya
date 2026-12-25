// Keeps the empty page only, to open without the network. Never /home/data: nothing of the household stays on the phone.
const CACHE = 'hearthold-home-4', SHELL = ['./', 'app.mjs', 'deposit.mjs', 'ask.mjs', 'push.mjs', 'ui.mjs', 'style.css', 'manifest.webmanifest', 'icon-180.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('hearthold-home-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
/** « Share » of Android: kept here for the page, which sends them itself. The server never takes a file from another site. */
async function shared(request) {
  try {
    const files = (await request.formData()).getAll('files').filter((f) => f && typeof f === 'object' && f.size), box = await caches.open('hearthold-shared');
    await Promise.all(files.slice(0, 20).map((f) => box.put(`shared/${crypto.randomUUID()}`, new Response(f, { headers: { 'X-File-Name': encodeURIComponent(f.name || ''), 'X-Shared-At': String(Date.now()) } }))));
  } catch { /* nothing usable was shared */ }
  return Response.redirect('./', 303);
}
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && new URL(e.request.url).pathname === '/home/share') return e.respondWith(shared(e.request));
  const name = new URL(e.request.url).pathname.slice('/home/'.length) || './';
  if (e.request.method !== 'GET' || !SHELL.includes(name)) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(name, copy))); } return r; }, () => caches.match(name)));
});
/** A notification of the box: decrypted by the browser, shown as it is. */
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* the phone wants something shown all the same */ }
  e.waitUntil(self.registration.showNotification(String(m.title || 'Hearthold'), { body: String(m.body || ''), tag: String(m.tag || 'hearthold'), icon: 'icon-180.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const to = new URL(e.notification.tag === 'deadlines' ? './#/due' : './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async ([w]) => { if (!w) return self.clients.openWindow(to); await w.focus(); return w.navigate(to); }));
});
