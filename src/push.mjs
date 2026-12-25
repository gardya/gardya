// Notifications on the phones of the household (Web Push), straight from the box: no relay, no account.
// The message is encrypted for that one phone (RFC 8291): the service of its browser (Google, Apple, Mozilla, Microsoft) carries it
// without reading it. That service still knows when a message leaves, and the address of the home. Off by default (home.notifications).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { addDays } from './dates.mjs';
import { dueNotices, formatNotices } from './notify.mjs';
import { collectDeadlines } from './tools.mjs';
import { localTime } from './triage-schedule.mjs';

const b64 = (b) => Buffer.from(b).toString('base64url'), raw = (s) => Buffer.from(s, 'base64url');
/** How far ahead a reminder may come from; the screen shows the same ones. */
export const HORIZON = 120;
const CURVE = 'prime256v1', ITEMS = 5, BLOCK = 512, TESTS = 5;
// A phone gives the address to send to: only the services of the browsers, or it could make the box call anything on the home network.
const SERVICES = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

/** What a browser gave, checked; null when it is not acceptable. */
export function parseSubscription(s) {
  let u;
  try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || s.endpoint.length > 1000 || !SERVICES.some((r) => r.test(u.hostname))) return null;
  const p256dh = s.keys?.p256dh, auth = s.keys?.auth;
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || raw(auth).length !== 16) return null;
  if (raw(p256dh).length !== 65) return null;
  try { newKey().computeSecret(raw(p256dh)); } catch { return null; } // a point of the curve, or nothing
  return { endpoint: u.href, keys: { p256dh, auth } };
}
function newKey(secret) { const k = crypto.createECDH(CURVE); if (secret) k.setPrivateKey(secret); else k.generateKeys(); return k; }

/** RFC 8291, one record (RFC 8188). `key`, `salt` and `pad`: given by the test only, for the example of the RFC. */
export function encrypt(text, { p256dh, auth }, { key = newKey(), salt = crypto.randomBytes(16), pad = BLOCK } = {}) {
  const theirs = raw(p256dh), ours = key.getPublicKey(), hkdf = (ikm, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, n));
  const ikm = hkdf(key.computeSecret(theirs), raw(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const plain = Buffer.concat([Buffer.from(text), Buffer.from([2])]);
  const filled = pad ? Buffer.concat([plain, Buffer.alloc((pad - (plain.length % pad)) % pad)]) : plain; // the length says less
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, c.update(filled), c.final(), c.getAuthTag()]);
}

/** The signature that tells the service it is always the same box (VAPID, RFC 8292). Nothing in it names the household. */
export function vapid(endpoint, keys, now = Date.now()) {
  const part = (o) => b64(JSON.stringify(o)), head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://github.com/hearthold-app/hearthold' })}`;
  const pub = raw(keys.public), key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.private, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  return `vapid t=${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.public}`;
}

const T = { fr: { box: 'La box a besoin de vous', test: 'Les notifications marchent. Vous recevrez ici les échéances à ne pas manquer.' }, en: { box: 'The box needs you', test: 'Notifications work. The deadlines not to miss will come here.' } };

/** `devices`: the paired phones; one that is removed receives nothing more. `principals`: what each may see, as on the screen.
 *  Null, with a message in the log, when the key of the box cannot be read: a new one would silently cut every phone off. */
export function createPush({ stateDir, devices, principals, policy, at, timezone, audit, log = () => {}, fetchImpl = fetch }) {
  const dir = path.join(stateDir, 'push'), file = (id) => path.join(dir, `${id}.json`), keyFile = path.join(dir, 'keys.json');
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  const write = (f, data) => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const tmp = `${f}.${crypto.randomBytes(4).toString('hex')}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(tmp, f); };
  let keys, running = false;
  try {
    keys = read(keyFile);
    if (!keys) { const k = newKey(); keys = { public: b64(k.getPublicKey()), private: b64(Buffer.concat([Buffer.alloc(32), k.getPrivateKey()]).subarray(-32)) }; write(keyFile, keys); }
    vapid('https://localhost', keys);
  } catch (e) { log(`WARNING: notifications to the phones are off: ${keyFile} cannot be used (${e.code || 'damaged'}). Restore it, or delete the folder and turn them on again on each phone`); return null; }

  const forget = (id) => fs.rmSync(file(id), { force: true }), testing = new Map();
  /** The choice of a phone. A damaged file is worth nothing: that phone can turn them on again. */
  const load = (id) => { try { const s = read(file(id)); if (s && !s.lang) throw new Error(); return s; } catch (e) { if (e.code) throw e; forget(id); log(`push: ${id}: damaged file, to be turned on again on that phone`); return null; } };
  /** Read anew each time, since reading the deadlines and sending take a while: { s, who }, or null when this phone may be told nothing. */
  const current = (id) => { const d = devices.get(id), who = d && principals.find((p) => p.id === d.member); if (!who) { forget(id); return null; } const s = load(id); return s && { s, who }; };

  /** What this phone is to be told on that day: { title, body, some } or null. */
  async function notice({ s, who }, day) {
    const all = dueNotices(await collectDeadlines({ ...who.sources, policy }, addDays(day, -7), addDays(day, HORIZON)), day, s.sent), some = all.slice(0, ITEMS);
    if (!some.length) return null;
    const [title, ...lines] = formatNotices(some, { today: day, lang: s.lang, extra: all.length - some.length }).split('\n');
    return { title, body: lines.join('\n'), some };
  }
  /** Told: never again. Only `sent` and `day` change: the phone may have subscribed anew meanwhile. */
  function told(id, day, some) {
    const s = load(id), keep = addDays(day, -60);
    if (!s) return;
    s.day = day;
    s.sent = Object.fromEntries([...Object.entries(s.sent), ...some.map((n) => [n.key, n.e.date])].filter(([, d]) => d >= keep));
    write(file(id), s);
    audit?.record({ tool: 'home_push', args: { count: some.length, device: id }, shown: some.filter((n) => n.e.document_id).map((n) => n.e.document_id) });
  }

  async function send(id, sub, message) {
    let r;
    try {
      r = await fetchImpl(sub.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body: encrypt(JSON.stringify(message), sub.keys),
        headers: { Authorization: vapid(sub.endpoint, keys), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' } });
    } catch (e) { log(`push: ${id}: ${e.name === 'TimeoutError' ? 'timed out' : 'unreachable'}`); return false; } // never the address: it is enough to write to the phone
    if (r.status === 404 || r.status === 410) {
      if (load(id)?.sub?.endpoint === sub.endpoint) { forget(id); log(`push: ${id}: this phone does not take notifications any more`); }
      return false;
    }
    if (!r.ok) log(`push: ${id}: HTTP ${r.status}`);
    return r.ok;
  }

  // What the application did not fetch yet is not lost: the new text goes under it, the oldest lines leave when it gets long.
  const pile = (before, body) => {
    const fresh = body.split('\n'), l = [...(before || '').split('\n').filter((x) => x && !fresh.includes(x)), ...fresh];
    while (l.length > fresh.length && l.join('\n').length > 800) l.shift();
    return l.join('\n');
  };

  return {
    key: keys.public,
    at,
    has: (id) => !!load(id),
    forget,
    /** `sub`: null for the Hearthold application, which asks by itself. An alert it did not fetch yet waits. */
    subscribe(id, sub, lang) { const before = load(id); write(file(id), { sub, lang, sent: before?.sent || {}, day: before?.day || null, ...(!sub && before?.alert ? { alert: before.alert } : {}) }); },
    /** One at a time, five an hour: true, false (not sent) or 'limit'. */
    async test(id) {
      const hour = (testing.get(id) || []).filter((t) => Date.now() - t < 3600e3), s = load(id);
      if (!s?.sub) return false;
      if (testing.get(id)?.busy || hour.length >= TESTS) return 'limit';
      hour.push(Date.now()); hour.busy = true; testing.set(id, hour);
      try { return await send(id, s.sub, { title: 'Hearthold', body: T[s.lang].test, tag: 'test' }); } finally { hour.busy = false; }
    },

    /** A problem of the box itself (« box alerts »): to the phones of the whole household, never to those of a member.
     *  Gives { sent, waiting }: `waiting` are the phones with the application, which fetch it by themselves. */
    async alert(text) {
      const body = String(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 800), r = { sent: 0, waiting: 0 };
      if (!body || !fs.existsSync(dir)) return r;
      const one = async (id) => {
        const c = current(id);
        if (!c || c.who.id !== null) return;
        if (!c.s.sub) { write(file(id), { ...c.s, alert: { body: pile(c.s.alert?.body, body), key: `box:${crypto.randomBytes(6).toString('hex')}` } }); r.waiting++; } else if (await send(id, c.s.sub, { title: T[c.s.lang].box, body, tag: 'box' })) r.sent++;
      };
      await Promise.all(fs.readdirSync(dir).flatMap((f) => /^([0-9a-f]{8})\.json$/.exec(f)?.[1] ?? []).map((id) => one(id).catch((e) => log(`push: ${id}: ${e.message}`))));
      return r;
    },

    /** The Hearthold application cannot receive a push: it asks from time to time, shows the notice itself, then says so (`seen`). */
    async poll(id, now = new Date()) {
      const { day, time } = localTime(now, timezone), c = current(id);
      if (c?.s.alert) return { title: T[c.s.lang].box, body: c.s.alert.body, keys: [c.s.alert.key] };
      const n = c && time >= at && c.s.day !== day ? await notice(c, day) : null;
      return n && current(id) ? { title: n.title, body: n.body, keys: n.some.map((x) => x.key) } : null;
    },
    async seen(id, list, now = new Date()) {
      const a = current(id)?.s;
      if (a?.alert && list.includes(a.alert.key)) { delete a.alert; return write(file(id), a); }
      const { day } = localTime(now, timezone), c = current(id), some = ((c && (await notice(c, day)))?.some || []).filter((x) => list.includes(x.key));
      if (some.length) told(id, day, some);
    },

    /** Once a day by phone, at the hour chosen: the deadlines whose reminder has come, each announced as « hearthold notify » would. */
    async tick(now = new Date()) {
      const { day, time } = localTime(now, timezone);
      if (running || time < at || !fs.existsSync(dir)) return 0;
      running = true;
      let count = 0;
      try {
        for (const f of fs.readdirSync(dir)) {
          const id = /^([0-9a-f]{8})\.json$/.exec(f)?.[1];
          if (!id) continue;
          try { // one phone never holds up the others
            const c = current(id);
            if (!c?.s.sub || c.s.day === day) continue;
            write(file(id), { ...c.s, day }); // before sending: a crash never sends twice the same day
            const n = await notice(c, day), still = n && current(id); // removed or turned off meanwhile?
            if (!still?.s.sub || still.who !== c.who) continue;
            if (await send(id, still.s.sub, { title: n.title, body: n.body, tag: 'deadlines' })) { told(id, day, n.some); count++; } // otherwise, tried again tomorrow
          } catch (e) { log(`push: ${id}: ${e.message}`); }
        }
      } finally { running = false; }
      return count;
    },
    start(every = 60000) { const go = () => this.tick().catch((e) => log(`push: ${e.message}`)), t = setInterval(go, every); t.unref(); go(); return () => clearInterval(t); },
  };
}
