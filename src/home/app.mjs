// The household's screen: four tabs drawn from one answer of the box (« data »). Nothing is kept on the phone.
import { capital, day, daysTo, el, fr, icon, inApp, money, plus, text } from './ui.mjs';
document.documentElement.lang = fr ? 'fr' : 'en';
const ua = navigator.userAgent, apple = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
document.documentElement.dataset.os = apple ? 'apple' : /Android/.test(ua) ? 'android' : 'other';
const T = fr ? {
  tabs: { home: 'Accueil', week: 'Agenda', due: 'Échéances', more: 'Maison' }, nav: 'Écrans', add: 'Ajouter un papier', today: "Aujourd'hui", tomorrow: 'Demain',
  next: 'Prochaine échéance', inDays: (n) => ['jour', 'jours'][+(n > 1)], calm: 'Rien à l\'horizon', calmWhy: 'Aucune échéance dans les 30 jours.', month: 'Les 30 jours à venir', lateN: (n) => `${n} en retard`, see: 'Voir',
  free: 'Rien de prévu aujourd\'hui.', nothing: 'Rien de prévu ces 7 prochains jours.', tasks: 'À faire', late: 'En retard', soon: 'Dans les 7 jours', later: 'Plus tard', none: 'Aucune échéance dans les 30 jours.', pay: 'À payer d\'ici 30 jours', payments: (n) => `${n} paiement${n > 1 ? 's' : ''} d'abonnement`,
  secret: 'Papier confidentiel', busy: 'Occupé', all: 'Journée', end: 'Fin d\'abonnement', payment: 'Abonnement', budget: 'Budget du mois', spent: 'dépensés', received: (m) => `sur ${m} reçus`, over: 'Budgets dépassés', asof: 'Chiffres au', links: 'Applications', device: 'Cet appareil',
  down: 'Indisponible pour le moment.', away: 'La box est injoignable', offline: 'Êtes-vous sur le Wi-Fi de la maison ?', retry: 'Réessayer',
  pair: 'Bienvenue à la maison', how: 'Tapez le code affiché par la box pour relier cet appareil.', keep: 'Pour garder Hearthold comme une appli, ajoutez d\'abord cette page à votre écran d\'accueil (menu du navigateur), puis ouvrez-la.', code: 'Code', go: 'Relier cet appareil', other: 'Scanner le QR code d\'une box',
  bad: 'Code refusé : il ne sert qu\'une fois et pendant 5 minutes. Demandez-en un nouveau sur la box.', leave: 'Ne plus relier cet appareil', sure: 'Toucher encore pour confirmer', demo: 'Démonstration : ce foyer est inventé.', close: 'Fermer',
} : {
  tabs: { home: 'Home', week: 'Calendar', due: 'Deadlines', more: 'House' }, nav: 'Screens', add: 'Add a paper', today: 'Today', tomorrow: 'Tomorrow',
  next: 'Next deadline', inDays: (n) => ['day', 'days'][+(n > 1)], calm: 'Nothing ahead', calmWhy: 'No deadline in the next 30 days.', month: 'The next 30 days', lateN: (n) => `${n} late`, see: 'See',
  free: 'Nothing planned today.', nothing: 'Nothing planned in the next 7 days.', tasks: 'To do', late: 'Late', soon: 'Within 7 days', later: 'Later', none: 'No deadline in the next 30 days.', pay: 'To pay within 30 days', payments: (n) => `${n} subscription payment${n > 1 ? 's' : ''}`,
  secret: 'Confidential paper', busy: 'Busy', all: 'All day', end: 'Subscription ends', payment: 'Subscription', budget: 'Budget this month', spent: 'spent', received: (m) => `of ${m} received`, over: 'Budgets exceeded', asof: 'Figures as of', links: 'Applications', device: 'This device',
  down: 'Not available for now.', away: 'The box cannot be reached', offline: 'Are you on the home Wi-Fi?', retry: 'Try again',
  pair: 'Welcome home', how: 'Type the code shown by the box to connect this device.', keep: 'To keep Hearthold as an app, first add this page to your home screen (browser menu), then open it.', code: 'Code', go: 'Connect this device', other: 'Scan the QR code of a box',
  bad: 'Code refused: it works once, for 5 minutes. Ask the box for a new one.', leave: 'Disconnect this device', sure: 'Tap again to confirm', demo: 'Demonstration: this household is invented.', close: 'Close',
};
const { askBar, askView, forget, title: askTitle } = await import('./ask.mjs');
const { pushSection } = await import('./push.mjs');
const { depositSection, dropShared } = await import('./deposit.mjs'); // after the language is known
const main = document.getElementById('main'), nav = document.getElementById('nav');
const post = (name, body = {}) => fetch(name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const button = (className, onclick, ...kids) => { const b = el('button', { type: 'button', className }, ...kids); b.addEventListener('click', onclick); return b; };
const web = (href) => /^https?:\/\//.test(href || '');
const open = (href, className, ...kids) => (web(href) ? el('a', { href, className, target: '_blank', rel: 'noopener noreferrer' }, ...kids) : el('div', { className }, ...kids));
const section = (title, ...kids) => el('section', {}, title ? text('h2', '', title) : null, ...kids);
const empty = (t) => el('p', { className: 'empty' }, t);
let data = null, sheet = null;

// ---------------------------------------------------------------- pieces
/** Deadlines as the screen tells them. An automatic payment of the past days is not « late »: it is left out. */
function dues(d) {
  return (d.deadlines || []).filter((e) => e.date >= d.today || e.kind === 'paper' || !e.kind)
    .map((e) => ({ ...e, days: daysTo(d.today, e.date), name: e.title === null ? T.secret : e.name || e.title, why: e.title === null ? '' : e.kind === 'payment' ? T.payment : e.kind === 'end' ? T.end : e.label === 'Deadline' ? '' : e.label || '' }));
}
const isLate = (e) => e.days < 0;
const cost = (e) => (e.amount > 0 && e.currency ? money(e.amount, e.currency, 2) : '');
function dueRow(e) {
  const when = el('span', { className: 'date' }, text('b', '', String(+e.date.slice(8, 10))), text('span', '', day(e.date, { month: 'short' }).replace('.', '')));
  return el('li', { className: isLate(e) ? 'late' : e.days <= 7 ? 'soon' : '' }, open(e.link, 'row', when, el('span', { className: 'what' }, text('span', 'name', e.name), e.why ? text('span', 'why', e.why) : null),
    cost(e) ? text('span', 'cost', cost(e)) : e.title === null ? icon('lock') : web(e.link) ? icon('go') : null));
}
const eventRow = (e, k) => el('li', { className: e.busy ? 'busy' : '' }, el('div', { className: 'row' }, text('span', 'time', e.time && e.date === k ? e.time : T.all), text('span', 'name', e.busy ? T.busy : e.title)));
const taskRow = (t, today) => el('li', { className: t.overdue ? 'late' : '' }, el('div', { className: 'row' }, text('span', 'dot', ''), text('span', 'name', t.busy ? T.busy : t.title), t.overdue ? text('span', 'tag', T.late) : t.due ? text('span', 'cost', t.due.slice(0, 10) === today ? T.today : day(t.due, { day: 'numeric', month: 'short' })) : null));
const list = (rows) => el('ul', { className: 'list' }, ...rows);
const dayName = (k, today) => (k === today ? T.today : k === plus(today, 1) ? T.tomorrow : capital(day(k, { weekday: 'long', day: 'numeric', month: 'long' })));

/** The 30 days ahead, one bar a day, taller when several things fall together. The list says the same in words. */
function ribbon(d, all) {
  const bars = Array.from({ length: 31 }, (_, i) => { const n = all.filter((e) => e.days === i).length; return text('i', n ? `n${Math.min(n, 3)}` : '', ''); });
  const box = el('div', { className: 'ribbon' }, el('div', { className: 'bars' }, ...bars), el('div', { className: 'ends' }, text('span', '', T.today), text('span', '', day(plus(d.today, 30), { day: 'numeric', month: 'short' }))));
  box.setAttribute('aria-hidden', 'true');
  return box;
}

// ---------------------------------------------------------------- the four screens
const SCREENS = {
  home(d) {
    const out = d.assistant ? [askBar()] : [], all = dues(d), late = all.filter(isLate), next = all.find((e) => !isLate(e));
    if (d.deadlines === null) out.push(section(T.next, empty(T.down)));
    else if (d.deadlines) {
      const big = next && (next.days <= 1 ? text('span', 'word', next.days ? T.tomorrow : T.today) : el('span', { className: 'count' }, text('b', '', String(next.days)), text('span', '', T.inDays(next.days))));
      out.push(el('section', { className: 'hero' }, text('h2', '', next ? T.next : T.calm),
        next ? el('div', { className: 'lead' }, big, el('div', { className: 'what' }, text('p', 'name', next.name), text('p', 'why', [next.why, cost(next)].filter(Boolean).join(' · ') || day(next.date, { day: 'numeric', month: 'long' })))) : text('p', 'why', T.calmWhy),
        next ? ribbon(d, all) : null));
    }
    if (late.length) out.push(el('a', { href: '#/due', className: 'alert' }, text('b', '', T.lateN(late.length)), text('span', 'name', late[0].name), icon('go')));
    if (d.events !== undefined) {
      const now = d.events && days(d).get(d.today);
      out.push(section(T.today, !d.events ? empty(T.down) : now ? list(now.map((e) => eventRow(e, d.today))) : empty(T.free)));
    }
    if (d.tasks?.length) out.push(section(T.tasks, list(d.tasks.map((t) => taskRow(t, d.today)))));
    return out;
  },
  ask: (d) => (d.assistant ? askView(d) : []),
  week(d) {
    if (!d.events) return [empty(d.events === null ? T.down : T.nothing)];
    const map = days(d);
    const strip = el('div', { className: 'strip7' }, ...Array.from({ length: 7 }, (_, i) => { const k = plus(d.today, i); return el('div', { className: `${i ? '' : 'now '}${map.has(k) ? 'has' : ''}` }, text('span', '', day(k, { weekday: 'narrow' })), text('b', '', String(+k.slice(8)))); }));
    strip.setAttribute('aria-hidden', 'true');
    return [strip, ...(map.size ? [...map].sort(([a], [b]) => a.localeCompare(b)).map(([k, l]) => section(dayName(k, d.today), list(l.map((e) => eventRow(e, k))))) : [empty(T.nothing)])];
  },
  due(d) {
    if (!d.deadlines) return [empty(d.deadlines === null ? T.down : T.none)];
    const all = dues(d), paid = all.filter((e) => e.kind === 'payment' && e.amount > 0 && e.days <= 30), sums = new Map();
    for (const e of paid) sums.set(e.currency, (sums.get(e.currency) || 0) + e.amount);
    const part = (title, f) => { const l = all.filter(f); return l.length ? section(title, list(l.map(dueRow))) : null; };
    return [paid.length ? el('section', { className: 'total' }, text('h2', '', T.pay), text('p', 'sum', [...sums].map(([c, n]) => money(n, c, 2)).join(' + ')), text('p', 'why', T.payments(paid.length))) : null,
      part(T.late, isLate), part(T.soon, (e) => e.days >= 0 && e.days <= 7), part(T.later, (e) => e.days > 7), all.length ? null : empty(T.none)];
  },
  more(d) {
    const out = [], b = d.budget;
    if (b === null) out.push(section(T.budget, empty(T.down)));
    else if (b) {
      const bar = el('progress', { max: Math.max(b.received, b.spent, 1), value: b.spent, className: b.spent > b.received && b.received ? 'over' : '' });
      bar.setAttribute('aria-label', T.budget);
      out.push(el('section', { className: 'total' }, text('h2', '', T.budget), text('p', 'sum', money(b.spent, b.currency)), text('p', 'why', b.received ? `${T.spent} ${T.received(money(b.received, b.currency))}` : T.spent), b.received ? bar : null,
        b.as_of && b.as_of < d.today ? text('p', 'why', `${T.asof} ${day(b.as_of, { day: 'numeric', month: 'long' })}`) : null));
      if (b.over.length) out.push(section(T.over, list(b.over.map((c) => el('li', { className: 'late' }, el('div', { className: 'row' }, text('span', 'name', c.name), text('span', 'cost', `+${money(c.by, b.currency)}`)))))));
    }
    if (d.links.length) out.push(section(T.links, el('div', { className: 'apps' }, ...d.links.map((l) => open(l.url, 'app', el('span', { className: 'tile' }, icon(linkIcon(l.name))), text('span', '', l.name))))));
    if (d.demo) return [...out, empty(T.demo)];
    if (d.push) out.push(pushSection(d.push, load));
    let armed = false;
    const leave = button('quiet', async () => { if (!armed) { armed = true; leave.textContent = T.sure; return; } try { await post('leave'); load(); } catch { offline(); } }, T.leave);
    return [...out, section(T.device, leave)];
  },
};
function days(d) {
  const map = new Map();
  for (const e of d.events || []) { const k = e.date < d.today ? d.today : e.date; map.set(k, [...(map.get(k) || []), e]); } // already begun: today
  return map;
}
const linkIcon = (n) => [[/papier|paper|document/i, 'paper'], [/photo|image/i, 'photo'], [/budget|compte|bank|banque/i, 'wallet'], [/abonn|subscr/i, 'repeat'], [/coffre|vault|passe|pass/i, 'key'], [/agenda|calend/i, 'calendar']].find(([r]) => r.test(n))?.[1] || 'link';

// ---------------------------------------------------------------- the frame
const tab = () => (Object.hasOwn(SCREENS, location.hash.slice(2)) && location.hash[1] === '/' ? location.hash.slice(2) : 'home');
const ICON = { home: 'home', week: 'calendar', due: 'due', more: 'more' };
function draw(moved) {
  if (!data) return;
  const t = tab() === 'ask' && !data.assistant ? 'home' : tab(), d = data, late = dues(d).filter(isLate).length;
  const paint = () => {
    main.className = `on-${t}`;
    main.replaceChildren(el('header', {}, text('p', 'eyebrow', t === 'home' ? capital(day(d.today, { weekday: 'long' })) : 'Hearthold'), text('h1', '', t === 'home' ? day(d.today, { day: 'numeric', month: 'long' }) : T.tabs[t] || askTitle)), ...SCREENS[t](d).filter(Boolean));
    const tabs = Object.keys(ICON).map((k) => { const a = el('a', { href: `#/${k}`, className: 'tab' }, el('span', { className: 'pill' }, icon(ICON[k]), k === 'due' && late ? text('i', 'badge', String(late)) : null), text('span', '', T.tabs[k])); if (k === t) a.setAttribute('aria-current', 'page'); return a; });
    if (d.deposit) { const add = button('add', () => sheet.showModal(), icon('add')); add.setAttribute('aria-label', T.add); tabs.splice(2, 0, add); }
    nav.replaceChildren(...tabs); nav.hidden = false; nav.setAttribute('aria-label', T.nav);
  };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (moved && document.startViewTransition && !still) document.startViewTransition(paint); else paint();
  if (moved) scrollTo(0, 0);
}
/** The sheet stays in the page from one refresh to the next: files being sent keep their line. */
function deposit(d) {
  if (!d.deposit) { dropShared(); sheet?.remove(); sheet = null; return; }
  if (sheet) return;
  sheet = el('dialog', { className: 'sheet' });
  const parts = depositSection(d.deposit, { icon, shared: () => { if (!sheet.open) sheet.showModal(); } });
  sheet.append(...parts, button('quiet', () => sheet.close(), T.close));
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  document.body.append(sheet);
}
/** A page without tabs: the connection, or a box out of reach. */
function alone(...kids) { data = null; forget(); sheet?.close(); nav.hidden = true; main.className = 'alone'; main.replaceChildren(el('img', { src: 'icon-180.png', alt: '', width: 72, height: 72 }), ...kids.filter(Boolean)); }
const offline = () => alone(text('h1', '', T.away), text('p', 'soft', T.offline), button('primary', load, T.retry));
function pair(message) {
  // After the #, the code of the link reaches no server and no log; it is used only when the button is pressed.
  const input = el('input', { id: 'code', value: /^#([0-9A-Za-z-]{10,12})(\.[\w-]{43})?$/.exec(location.hash)?.[1] || '', placeholder: '·····-·····', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 12 });
  const go = el('button', { type: 'submit', className: 'primary', textContent: T.go });
  const problem = message ? text('p', 'bad', message) : null;
  problem?.setAttribute('role', 'alert');
  const form = el('form', {}, el('label', { htmlFor: 'code', textContent: T.code }), input, problem, go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); go.disabled = true;
    try { const r = await post('pair', { code: input.value }); history.replaceState(null, '', location.pathname); if (r.ok) load(); else pair(T.bad); } catch { offline(); }
  });
  alone(text('h1', '', T.pair), text('p', 'soft', T.how), form,
    // In the Hearthold application there is nothing to add to a home screen; it catches this address to connect to another box.
    inApp ? el('a', { className: 'quiet', href: 'app/pair', textContent: T.other }) : matchMedia('(display-mode: standalone)').matches ? null : text('p', 'soft small', T.keep));
}
async function load() {
  if (document.querySelector('.camera')) return; // pages being photographed
  let r;
  try { r = await fetch('data'); } catch { return offline(); }
  if (r.status === 401) return pair();
  if (!r.ok) return offline();
  try { data = await r.json(); deposit(data); draw(); } catch { offline(); }
}
addEventListener('hashchange', () => draw(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.getElementById('code')) load(); });
load();
navigator.serviceWorker?.register('sw.mjs').catch(() => {}); // refused without a trusted certificate: the page works all the same
