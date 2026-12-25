// Home screen of the household (/home/): the week and the deadlines on a phone, read-only, without any AI.
// Same tools as the AI, hence the same privacy rules and the same narrowing by member. A phone never holds the token of the AI:
// it exchanges a one-time code (hearthold home pair) for a cookie of its own, which opens nothing but /home/.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildTools, collectDeadlines } from './tools.mjs';
import { addDays, today } from './dates.mjs';
import { createDeposit } from './deposit.mjs';
import { createPush, HORIZON, parseSubscription } from './push.mjs';
import { localTime } from './triage-schedule.mjs';
import { askable, createAssistant, FakeChat, parseTurns } from './ask.mjs';

const CODE_MINUTES = 5, TRIES = 5, DAY = 864e5, KEEP_DAYS = 180;
const COOKIE = '__Secure-hearthold_home';
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0 O 1 I L: the code may be typed
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function parseHome(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('home: an object is expected');
  const h = { enabled: false, state_dir: 'home-state', public_url: null, links: [], budget: false, deposit: false, assistant: false, assistant_tokens_per_day: 150000, notifications: false, notifications_at: '08:00', timezone: 'Europe/Paris', ...raw };
  for (const k of Object.keys(h)) if (!['enabled', 'state_dir', 'public_url', 'links', 'budget', 'deposit', 'assistant', 'assistant_tokens_per_day', 'notifications', 'notifications_at', 'timezone'].includes(k)) throw new Error(`home: unknown setting "${k}"`);
  if (typeof h.enabled !== 'boolean') throw new Error('home.enabled: true or false');
  for (const k of ['budget', 'deposit', 'assistant', 'notifications']) if (typeof h[k] !== 'boolean') throw new Error(`home.${k}: true or false`);
  if (!(Number.isInteger(h.assistant_tokens_per_day) && h.assistant_tokens_per_day >= 10000 && h.assistant_tokens_per_day <= 100000000)) throw new Error('home.assistant_tokens_per_day: integer in 10000..100000000');
  if (typeof h.notifications_at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.notifications_at)) throw new Error('home.notifications_at: a time such as "08:00"');
  try { localTime(new Date(0), h.timezone); } catch { throw new Error('home.timezone: unknown time zone'); }
  if (typeof h.state_dir !== 'string' || !h.state_dir) throw new Error('home.state_dir: a folder is expected');
  const web = (u, what) => { let x; try { x = new URL(u); } catch { throw new Error(`${what}: a web address is expected`); } if (!['http:', 'https:'].includes(x.protocol)) throw new Error(`${what}: http or https only`); return x; };
  if (h.public_url !== null) { const u = web(h.public_url, 'home.public_url'); if (u.protocol !== 'https:') throw new Error('home.public_url: https is required (the phone keeps its key in a cookie)'); h.public_url = u.origin; }
  if (!Array.isArray(h.links)) throw new Error('home.links: a list of { name, url }');
  h.links = h.links.map((l) => { if (typeof l?.name !== 'string' || !l.name.trim()) throw new Error('home.links: a name is missing'); return { name: l.name.trim().slice(0, 60), url: web(l.url, `home.links "${l.name}"`).href }; });
  return h;
}

/** Codes and devices, one file each: removing a device (another process) can never be undone by a write of the server. */
export class Devices {
  constructor(dir) { this.dir = path.join(dir, 'devices'); this.pairing = path.join(dir, 'pairing.json'); }

  write(file, data) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  static read(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

  /** A new code; it replaces the previous one. `member`: null for the whole household. `deposit`: this phone may add papers. */
  newCode(member, deposit = false) {
    const code = Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    this.write(this.pairing, { hash: sha(code), member, deposit, expires: Date.now() + CODE_MINUTES * 60e3, tries: 0 });
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  }

  /** Synchronous from the reading to the deletion: two requests at the same time cannot both use the code. */
  exchange(code, name) {
    const p = Devices.read(this.pairing);
    if (!p) return null;
    const drop = () => fs.rmSync(this.pairing, { force: true });
    if (!(p.expires > Date.now())) { drop(); return null; }
    if (!same(sha(String(code).toUpperCase().replace(/[^0-9A-Z]/g, '')), p.hash)) {
      if (p.tries + 1 >= TRIES) drop(); else this.write(this.pairing, { ...p, tries: p.tries + 1 });
      return null;
    }
    drop(); // before the device exists: if this fails, nothing is given
    const id = crypto.randomBytes(4).toString('hex'), key = crypto.randomBytes(32).toString('base64url');
    this.write(path.join(this.dir, `${id}.json`), { hash: sha(key), member: p.member, deposit: p.deposit === true, name, created: today() });
    return { id, cookie: `${id}.${key}` };
  }

  /** The device of a cookie, or null. Its last use is the date of its file. */
  find(cookie) {
    const m = /^([0-9a-f]{8})\.([\w-]{43})$/.exec(cookie || '');
    if (!m) return null;
    const file = path.join(this.dir, `${m[1]}.json`), d = Devices.read(file);
    if (!d || !same(sha(m[2]), d.hash)) return null;
    try {
      const used = fs.statSync(file).mtimeMs;
      if (Date.now() - used > KEEP_DAYS * DAY) { this.remove(m[1]); return null; }
      if (Date.now() - used > 3600e3) fs.utimesSync(file, new Date(), new Date()); // never creates the file again
    } catch { return null; }
    return { id: m[1], member: d.member, name: d.name, deposit: d.deposit === true };
  }

  /** A device by its number, for what is sent to it without it asking: { member }, or null once removed or forgotten. */
  get(id) {
    const file = path.join(this.dir, `${id}.json`), d = Devices.read(file);
    try { return d && Date.now() - fs.statSync(file).mtimeMs <= KEEP_DAYS * DAY ? { member: d.member } : null; } catch { return null; }
  }

  remove(id) {
    if (!/^[0-9a-f]{8}$/.test(id)) return false;
    try { fs.unlinkSync(path.join(this.dir, `${id}.json`)); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  }

  list() {
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.filter((f) => /^[0-9a-f]{8}\.json$/.test(f)).flatMap((f) => {
      const file = path.join(this.dir, f), d = Devices.read(file);
      return d ? [{ id: f.slice(0, 8), name: d.name, member: d.member, deposit: d.deposit === true, paired: d.created, last_used: fs.statSync(file).mtime.toISOString().slice(0, 10) }] : [];
    }).sort((a, b) => b.last_used.localeCompare(a.last_used) || a.id.localeCompare(b.id));
  }
}

const FILES = { '': ['index.html', 'text/html; charset=utf-8'], 'app.mjs': ['app.mjs', 'text/javascript; charset=utf-8'], 'deposit.mjs': ['deposit.mjs', 'text/javascript; charset=utf-8'], 'sw.mjs': ['sw.mjs', 'text/javascript; charset=utf-8'], 'ask.mjs': ['ask.mjs', 'text/javascript; charset=utf-8'], 'push.mjs': ['push.mjs', 'text/javascript; charset=utf-8'], 'ui.mjs': ['ui.mjs', 'text/javascript; charset=utf-8'],
  'style.css': ['style.css', 'text/css; charset=utf-8'], 'manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], 'icon-180.png': ['icon-180.png', 'image/png'], 'icon-512.png': ['icon-512.png', 'image/png'] };
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" };
const deviceName = (ua) => (/iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'other');

/** The month in three figures and the budgets exceeded, by name unless the rules hide the category. */
function month({ months: [m], currency, data_as_of }) {
  return { currency, as_of: data_as_of ? String(data_as_of).slice(0, 10) : null, spent: m.expenses, received: m.income,
    over: m.expenses_by_category.filter((c) => c.budgeted > 0 && c.left <= -1 && c.category !== '(masked)').map((c) => ({ name: c.category, by: -c.left })) };
}

/** What the screen lays out apart: nature, reason and amount. Nothing more than the title already says, and nothing for a confidential paper. */
function parts(e) {
  if (e.source === 'documents (confidential)') return { kind: 'paper' };
  if (e.source !== 'subscriptions') { const [label, ...name] = e.title.split(' : '); return name.length ? { kind: 'paper', label, name: name.join(' : ') } : { kind: 'paper', name: e.title }; }
  return e.pay ? { kind: 'payment', name: e.pay.name, amount: e.pay.amount, currency: e.pay.currency } : { kind: 'end' };
}

/** `principals`: the household (id null) and each member of the configuration, with their own sources. `demo`: the household is
 *  invented, the screen opens to anyone, without a code or a cookie. */
export function createHome({ home, principals, policy, audit, demo = false, depositTo = null, llm = null, llmUrl = null, llmAtHome = false, englishOnly = true, log = () => {}, fetchImpl }) {
  const devices = new Devices(home.state_dir);
  const files = Object.fromEntries(Object.entries(FILES).map(([k, [f, type]]) => [k, { type, body: fs.readFileSync(new URL(`./home/${f}`, import.meta.url)) }]));
  const deposit = home.deposit && depositTo ? createDeposit({ ...depositTo, audit: audit.forClient('home'), log, fetchImpl }) : null;
  const assistant = home.assistant && (llm || demo) ? createAssistant({ llm: demo ? new FakeChat() : llm, url: demo ? null : llmUrl, atHome: llmAtHome, policy, stateDir: demo ? null : home.state_dir, tokensPerDay: home.assistant_tokens_per_day, log }) : null;
  const push = home.notifications && !demo ? createPush({ stateDir: home.state_dir, devices, principals, policy, at: home.notifications_at, timezone: home.timezone, audit: audit.forClient('home'), log, fetchImpl }) : null;
  if (deposit) { // « Share » of Android offers Hearthold only where papers can be added
    const m = files['manifest.webmanifest'];
    m.body = JSON.stringify({ ...JSON.parse(m.body), share_target: { action: '/home/share', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'files', accept: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/tiff'] }] } } });
  }
  const cookie = (value, days) => `${COOKIE}=${value}; Path=/home/; Max-Age=${days * 86400}; Secure; HttpOnly; SameSite=Strict`;

  async function data(who, device) {
    const { sources } = who, seen = audit.forClient(`home:${who.id || 'household'}`);
    const part = async (f) => { try { return await f(); } catch (e) { log(`home: ${e.message}`); return null; } }; // one source down: the rest still shows
    const cal = buildTools({ calendar: sources.calendar, policy, audit: seen }).find((t) => t.name === 'upcoming_events');
    const spending = home.budget && who.id === null && sources.finances ? buildTools({ finances: sources.finances, policy, audit: seen }).find((t) => t.name === 'spending_by_category') : null;
    const [week, due, money] = await Promise.all([
      cal ? part(() => cal.run({ days: 7 })) : undefined,
      sources.documents || sources.subscriptions ? part(async () => (await collectDeadlines({ ...sources, policy }, addDays(today(), -7), addDays(today(), HORIZON)))
        .filter((e) => e.date <= addDays(today(), 30) || (e.reminder != null && addDays(e.date, -e.reminder) <= today()))) : undefined,
      spending ? part(() => spending.run({ months: 1 })) : undefined]);
    if (due) seen.record({ tool: 'home_deadlines', args: {}, shown: due.filter((e) => e.document_id).map((e) => e.document_id) });
    return { today: today(), events: week && week.events, tasks: week && week.tasks,
      deadlines: due && due.map((e) => ({ date: e.date, title: e.source === 'documents (confidential)' ? null : e.title, ...parts(e), link: (!demo && e.link) || undefined })),
      budget: money && month(money), links: home.links, demo: demo || undefined, assistant: assistant ? assistant.where : undefined, push: push && device.id ? { key: push.key, at: push.at, on: push.has(device.id) } : undefined, deposit: deposit && device.deposit ? (who.id === null ? 'household' : 'member') : undefined };
  }

  /** One question. The conversation lives in the page: the box keeps nothing of it, only the audit log of what the tools gave. */
  async function ask(req, send, who, device, still) {
    if (!assistant) return send(403, { error: 'the assistant is off' }, { Connection: 'close' });
    let size = 0, turns = null, lang;
    const chunks = [];
    try { for await (const c of req) { size += c.length; if (size > 65536) return send(413, { error: 'too large' }, { Connection: 'close' }); chunks.push(c); } } catch { return; }
    try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); turns = parseTurns(b.turns); lang = b.lang === 'en' ? 'en' : 'fr'; } catch { /* refused below */ }
    if (!turns) return send(400, { error: 'a question is expected' });
    const tools = askable(buildTools({ ...who.sources, englishOnly, policy, audit: audit.forClient(`home:${who.id || 'household'}`) }), home.budget && who.id === null);
    const r = await assistant.answer({ device, turns, tools, lang, still });
    if (r.error === 'gone') return send(401, { error: 'not paired' }, { 'Set-Cookie': cookie('', 0) });
    if (r.papers) r.papers = r.papers.map((p) => ({ title: p.title, link: demo ? undefined : p.link }));
    return send(r.error ? { limit: 429, busy: 409 }[r.error] || 502 : 200, r);
  }

  /** This phone takes notifications, stops, or asks for a test. */
  async function notifications(req, send, id) {
    if (!push) return send(403, { error: 'notifications are off' }, { Connection: 'close' });
    let text = '', b;
    try { for await (const c of req) { text += c; if (text.length > 4096) return send(413, { error: 'too large' }, { Connection: 'close' }); } } catch { return; }
    try { b = JSON.parse(text); } catch { /* refused below */ }
    if (b?.off === true) { push.forget(id); return send(200, { ok: true }); }
    if (b?.test === true) { const r = await push.test(id); return r === 'limit' ? send(429, { error: 'limit' }) : r ? send(200, { ok: true }) : send(502, { error: 'not sent' }); }
    if (b?.poll === true) return send(200, { notice: await push.poll(id) });
    if (Array.isArray(b?.seen)) { await push.seen(id, b.seen); return send(200, { ok: true }); }
    const app = b?.app === true, sub = app ? null : b && parseSubscription(b.subscription);
    if (!sub && !app) return send(400, { error: 'refused' });
    push.subscribe(id, sub, b.lang === 'en' ? 'en' : 'fr');
    return send(200, { ok: true });
  }

  async function handle(req, res, url) {
    const send = (code, body, extra = {}) => { res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    if (url.pathname === '/home') return send(308, '', { Location: '/home/' });
    const name = url.pathname.slice('/home/'.length);

    // Shared before the service worker was ready: nothing is taken, the page opens.
    if (name === 'share') { req.resume(); return send(303, '', { Location: '/home/' }); }
    const adding = name === 'deposit' && req.method === 'POST';
    if (name === 'pair' || name === 'leave' || name === 'ask' || name === 'push' || adding) {
      if (req.method !== 'POST') return send(405, { error: 'POST only' }, { Allow: 'POST' }); // opening a link never uses the code
      let origin = null;
      try { origin = new URL(req.headers.origin).host; } catch { /* missing or « null » */ }
      if (!origin || origin !== req.headers.host || !String(req.headers['content-type'] || '').startsWith(adding ? 'application/octet-stream' : 'application/json')) return send(403, { error: 'refused' }, { Connection: 'close' });
    } else if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'GET only' }, { Allow: 'GET' });

    if (name === 'pair') {
      let body = '';
      try { for await (const c of req) { body += c; if (body.length > 1024) return send(413, { error: 'too large' }, { Connection: 'close' }); } } catch { return; }
      let code;
      try { code = JSON.parse(body).code; } catch { /* refused below */ }
      const d = typeof code === 'string' ? devices.exchange(code, deviceName(String(req.headers['user-agent'] || ''))) : null;
      if (!d) return send(401, { error: 'code refused' });
      audit.record({ tool: 'home_pair', args: { device: d.id } });
      return send(200, { ok: true }, { 'Set-Cookie': cookie(d.cookie, KEEP_DAYS) });
    }
    if (name === 'data' || name === 'leave' || name === 'deposit' || name === 'ask' || name === 'push') {
      const given = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
      if (demo && name === 'ask') return ask(req, send, principals[0], 'demo');
      if (demo) return name === 'data' ? send(200, await data(principals[0], {})) : send(403, { error: 'not in the demo' }, { Connection: 'close' });
      const d = devices.find(given);
      // The member is looked up every time: once out of the configuration, their devices open nothing.
      const who = d && principals.find((p) => p.id === d.member);
      if (d && (!who || name === 'leave')) { devices.remove(d.id); push?.forget(d.id); }
      if (name === 'leave') return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
      if (!who) return send(401, { error: 'not paired' }, given ? { 'Set-Cookie': cookie('', 0) } : {});
      if (name === 'ask') return ask(req, send, who, d.id, () => !!devices.find(given));
      if (name === 'push') return notifications(req, send, d.id);
      if (name === 'deposit') {
        if (!deposit || !d.deposit) return send(403, { error: 'this phone may not add papers' }, { Connection: 'close' });
        const r = adding ? await deposit.add(req, d.id, () => !!devices.find(given)) : await deposit.status(url.searchParams.get('task'), d.id, who.id !== null);
        return send(r.code, r.body, r.code >= 400 ? { Connection: 'close' } : {});
      }
      return send(200, await data(who, d), { 'Set-Cookie': cookie(given, KEEP_DAYS) });
    }
    const f = Object.hasOwn(files, name) ? files[name] : null;
    return f ? send(200, req.method === 'HEAD' ? '' : f.body, { 'Content-Type': f.type }) : send(404, { error: 'not found' });
  }
  handle.push = push; // started by the server, not by the tests
  return handle;
}
