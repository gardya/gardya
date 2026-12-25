// Notifications of this phone: turned on by a tap, tried at once, turned off as easily.
import { el, fr, text } from './ui.mjs';
const T = fr ? {
  title: 'Notifications', why: 'Une échéance approche ? Ce téléphone vous le dit, une fois, sans ouvrir l\'appli.', on: 'Activer sur cet appareil', isOn: (h) => `Activées. Un message au plus par jour, vers ${h}.`, off: 'Couper', change: 'Modifier', test: 'Envoyer un essai',
  sent: 'Essai envoyé : il arrive dans un instant.', failed: 'L\'envoi n\'a pas marché. La box a-t-elle Internet ?', denied: 'Le téléphone les refuse : autorisez les notifications pour cette page dans ses réglages.',
  install: 'Sur iPhone, ajoutez d\'abord cette page à l\'écran d\'accueil (Partager, « Sur l\'écran d\'accueil »), puis ouvrez-la de là.', cert: 'Il faut d\'abord installer le certificat de la box sur ce téléphone.', none: 'Ce navigateur ne sait pas recevoir de notifications.',
} : {
  title: 'Notifications', why: 'A deadline is near? This phone tells you, once, without opening the app.', on: 'Turn on for this device', isOn: (h) => `On. One message a day at most, around ${h}.`, off: 'Turn off', change: 'Change', test: 'Send a test',
  sent: 'Test sent: it arrives in a moment.', failed: 'It could not be sent. Does the box have Internet?', denied: 'The phone refuses them: allow notifications for this page in its settings.',
  install: 'On iPhone, first add this page to the home screen (Share, "Add to Home Screen"), then open it from there.', cert: 'The certificate of the box must be on this phone first.', none: 'This browser cannot receive notifications.',
};
const post = (body) => fetch('push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.ok, () => false);
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Subscribes this phone; returns what to say when it is not possible. */
async function turnOn(key) {
  if (document.documentElement.dataset.os === 'apple' && !matchMedia('(display-mode: standalone)').matches) return T.install;
  if (!('PushManager' in globalThis) || !navigator.serviceWorker) return T.none;
  if ((await Notification.requestPermission()) !== 'granted') return T.denied; // asked first: iPhone wants it right after the tap
  if (!(await navigator.serviceWorker.getRegistration())) return T.cert;
  const w = await navigator.serviceWorker.ready;
  try {
    await (await w.pushManager.getSubscription())?.unsubscribe(); // made for another box, perhaps
    const s = await w.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    return (await post({ subscription: s.toJSON(), lang: fr ? 'fr' : 'en' })) && (await post({ test: true })) ? null : T.failed;
  } catch { return T.failed; }
}
async function turnOff() {
  await post({ off: true });
  try { await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe(); } catch { /* the box sends nothing more anyway */ }
}

export function pushSection(push, refresh) {
  // In the Hearthold application, the application itself asks the phone: it catches this address.
  if (/ HeartholdApp\//.test(navigator.userAgent)) return el('section', {}, text('h2', '', T.title), el('div', { className: 'panel' }, text('p', '', push.on ? T.isOn(push.at) : T.why), el('a', { className: 'primary', href: 'app/notifications', textContent: push.on ? T.change : T.on })));
  const said = el('p', { className: 'why', hidden: true });
  said.setAttribute('role', 'status');
  const say = (t) => { said.textContent = t; said.hidden = !t; };
  const act = (className, label, run) => { const b = el('button', { type: 'button', className, textContent: label }); b.addEventListener('click', async () => { b.disabled = true; try { await run(); } finally { b.disabled = false; } }); return b; };
  return el('section', {}, text('h2', '', T.title), el('div', { className: 'panel' }, text('p', '', push.on ? T.isOn(push.at) : T.why), said, push.on
    ? el('div', { className: 'pair' }, act('second', T.test, async () => say((await post({ test: true })) ? T.sent : T.failed)), act('quiet', T.off, async () => { await turnOff(); refresh(); }))
    : act('primary', T.on, async () => { const no = await turnOn(push.key); if (no) say(no); else refresh(); })));
}
