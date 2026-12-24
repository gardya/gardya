// Titles of papers and events come from outside: textContent only, never HTML.
const fr = (navigator.language || 'fr').toLowerCase().startsWith('fr');
document.documentElement.lang = fr ? 'fr' : 'en';
const T = fr ? {
  today: "Aujourd'hui", tomorrow: 'Demain', week: 'Cette semaine', nothing: 'Rien de prévu ces 7 prochains jours.', tasks: 'À faire', due: 'Échéances', none: 'Aucune échéance dans les 30 jours.', late: 'en retard',
  secret: 'Papier confidentiel', busy: 'Occupé', all: 'journée', budget: 'Budget du mois', spent: 'dépensé', received: 'reçu', over: 'dépassé', asof: 'Chiffres au', links: 'Applications', down: 'Indisponible pour le moment.', offline: 'La box est injoignable. Êtes-vous sur le Wi-Fi de la maison ?', retry: 'Réessayer',
  pair: 'Relier cet appareil', how: 'Pour garder Hearthold sur votre écran d\'accueil, ajoutez-le d\'abord (menu du navigateur, « Ajouter à l\'écran d\'accueil »), ouvrez-le, puis tapez le code ici.', code: 'Code', go: 'Relier',
  bad: 'Code refusé : il ne sert qu\'une fois et pendant 5 minutes. Demandez-en un nouveau sur la box.', leave: 'Ne plus relier cet appareil', sure: 'Toucher encore pour confirmer', demo: 'Démonstration : ce foyer est inventé.',
} : {
  today: 'Today', tomorrow: 'Tomorrow', week: 'This week', nothing: 'Nothing planned in the next 7 days.', tasks: 'To do', due: 'Deadlines', none: 'No deadline in the next 30 days.', late: 'late',
  secret: 'Confidential paper', busy: 'Busy', all: 'all day', budget: 'Budget this month', spent: 'spent', received: 'received', over: 'exceeded', asof: 'Figures as of', links: 'Applications', down: 'Not available for now.', offline: 'The box cannot be reached. Are you on the home Wi-Fi?', retry: 'Try again',
  pair: 'Connect this device', how: 'To keep Hearthold on your home screen, add it first (browser menu, "Add to Home Screen"), open it, then type the code here.', code: 'Code', go: 'Connect',
  bad: 'Code refused: it works once, for 5 minutes. Ask the box for a new one.', leave: 'Disconnect this device', sure: 'Tap again to confirm', demo: 'Demonstration: this household is invented.',
};
const { depositSection, dropShared } = await import('./deposit.mjs'); // after the language is known
const main = document.getElementById('main');
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const show = (...kids) => main.replaceChildren(...kids.filter((k) => k != null));
const day = (s, opt) => new Intl.DateTimeFormat(fr ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', ...opt }).format(new Date(s.slice(0, 10) + 'T00:00:00Z'));
const long = (s) => { const t = day(s, { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
const link = (href, text) => (/^https?:\/\//.test(href || '') ? el('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' }) : el('span', { textContent: text }));
const row = (when, what, late) => el('li', { className: late ? 'late' : '' }, el('span', { className: 'when', textContent: when }), what);
const note = (text) => el('p', { className: 'soft', textContent: text });
const post = (name, body = {}) => fetch(name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function agenda(d) {
  if (d.events === undefined) return [];
  const out = [el('h2', { textContent: T.week })];
  if (!d.events) return [...out, note(T.down)];
  const days = new Map(), tomorrow = new Date(Date.parse(d.today) + 864e5).toISOString().slice(0, 10);
  for (const e of d.events) { const k = e.date < d.today ? d.today : e.date; days.set(k, [...(days.get(k) || []), e]); } // already begun: today
  for (const [k, list] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(el('h3', { textContent: k === d.today ? T.today : k === tomorrow ? T.tomorrow : long(k) }),
      el('ul', {}, ...list.map((e) => row(e.time && e.date === k ? e.time : T.all, el('span', { textContent: e.busy ? T.busy : e.title })))));
  }
  if (!days.size) out.push(note(T.nothing));
  if (d.tasks?.length) out.push(el('h2', { textContent: T.tasks }), el('ul', {}, ...d.tasks.map((t) => row(t.overdue ? T.late : t.due ? day(t.due, { day: 'numeric', month: 'short' }) : '', el('span', { textContent: t.busy ? T.busy : t.title }), t.overdue))));
  return out;
}
function deadlines(d) {
  if (d.deadlines === undefined) return [];
  return [el('h2', { textContent: T.due }), !d.deadlines ? note(T.down) : !d.deadlines.length ? note(T.none)
    : el('ul', {}, ...d.deadlines.map((e) => row(day(e.date, { day: 'numeric', month: 'short' }), link(e.link, e.title ?? T.secret), e.date < d.today)))];
}
function budget(d) {
  if (d.budget === undefined) return [];
  const b = d.budget, out = [el('h2', { textContent: T.budget })];
  if (!b) return [...out, note(T.down)];
  const money = (n) => new Intl.NumberFormat(fr ? 'fr-FR' : 'en-GB', { style: 'currency', currency: b.currency, maximumFractionDigits: 0 }).format(n);
  out.push(el('ul', {}, row(T.spent, el('span', { textContent: money(b.spent) })), row(T.received, el('span', { textContent: money(b.received) })),
    ...b.over.map((c) => row(T.over, el('span', { textContent: `${c.name} (+${money(c.by)})` }), true))));
  if (b.as_of && b.as_of < d.today) out.push(note(`${T.asof} ${day(b.as_of, { day: 'numeric', month: 'long' })}`));
  return out;
}
function screen(d) {
  let armed = false;
  const leave = el('button', { type: 'button', className: 'quiet', textContent: T.leave });
  leave.addEventListener('click', async () => { if (!armed) { armed = true; leave.textContent = T.sure; return; } try { await post('leave'); load(); } catch { offline(); } });
  show(el('h1', { textContent: long(d.today) }), ...agenda(d), ...(d.deposit ? depositSection(d.deposit) : dropShared()), ...deadlines(d), ...budget(d),
    d.links.length ? el('h2', { textContent: T.links }) : null, d.links.length ? el('div', { className: 'links' }, ...d.links.map((l) => link(l.url, l.name))) : null, d.demo ? note(T.demo) : leave);
}
function offline() {
  const again = el('button', { type: 'button', textContent: T.retry });
  again.addEventListener('click', load);
  show(el('h1', { textContent: 'Hearthold' }), el('p', { textContent: T.offline }), again);
}
function pair(message) {
  // After the #, the code of the link reaches no server and no log; it is used only when the button is pressed.
  const input = el('input', { id: 'code', value: /^#[0-9A-Za-z-]{10,12}$/.test(location.hash) ? location.hash.slice(1) : '', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 12 });
  const go = el('button', { type: 'submit', textContent: T.go });
  const form = el('form', {}, el('label', { htmlFor: 'code', textContent: T.code }), input, message ? el('p', { textContent: message }) : null, go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); go.disabled = true;
    try { const r = await post('pair', { code: input.value }); history.replaceState(null, '', location.pathname); if (r.ok) load(); else pair(T.bad); } catch { offline(); }
  });
  show(el('h1', { textContent: T.pair }), el('p', { textContent: T.how }), form);
}
async function load() {
  if (document.querySelector('.camera')) return; // pages being photographed
  let r;
  try { r = await fetch('data'); } catch { return offline(); }
  if (r.status === 401) return pair();
  if (!r.ok) return offline();
  try { screen(await r.json()); } catch { offline(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.getElementById('code')) load(); });
load();
navigator.serviceWorker?.register('sw.mjs').catch(() => {}); // refused without a trusted certificate: the page works all the same
