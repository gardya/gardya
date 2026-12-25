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
const CURVE = 'prime256v1', ITEMS = 5, HORIZON = 120, BLOCK = 512;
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

const T = { fr: { test: 'Les notifications marchent. Vous recevrez ici les échéances à ne pas manquer.' }, en: { test: 'Notifications work. The deadlines not to miss will come here.' } };

/** `devices`: the paired phones; one that is removed receives nothing more. `principals`: what each may see, as on the screen. */
export function createPush({ stateDir, devices, principals, policy, at, timezone, audit, log = () => {}, fetchImpl = fetch }) {
  const dir = path.join(stateDir, 'push'), file = (id) => path.join(dir, `${id}.json`), keyFile = path.join(dir, 'keys.json');
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  const write = (f, data) => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const tmp = `${f}.${crypto.randomBytes(4).toString('hex')}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(tmp, f); };
  let keys = read(keyFile), running = false;
  if (!keys) { const k = newKey(); keys = { public: b64(k.getPublicKey()), private: b64(Buffer.concat([Buffer.alloc(32), k.getPrivateKey()]).subarray(-32)) }; write(keyFile, keys); }
  const forget = (id) => fs.rmSync(file(id), { force: true });

  async function send(id, sub, message) {
    let r;
    try {
      r = await fetchImpl(sub.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body: encrypt(JSON.stringify(message), sub.keys),
        headers: { Authorization: vapid(sub.endpoint, keys), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' } });
    } catch (e) { log(`push: ${id}: ${e.name === 'TimeoutError' ? 'timed out' : 'unreachable'}`); return false; } // never the address: it is enough to write to the phone
    if (r.status === 404 || r.status === 410) { forget(id); log(`push: ${id}: this phone does not take notifications any more`); return false; }
    if (!r.ok) log(`push: ${id}: HTTP ${r.status}`);
    return r.ok;
  }

  return {
    key: keys.public,
    at,
    has: (id) => fs.existsSync(file(id)),
    forget,
    subscribe(id, sub, lang) { const before = read(file(id)); write(file(id), { sub, lang, sent: before?.sent || {}, day: before?.day || null }); },
    async test(id) { const s = read(file(id)); return s ? send(id, s.sub, { title: 'Hearthold', body: T[s.lang].test, tag: 'test' }) : false; },

    /** Once a day by phone, at the hour chosen: the deadlines whose reminder has come, each announced as « hearthold notify » would. */
    async tick(now = new Date()) {
      const { day, time } = localTime(now, timezone);
      if (running || time < at || !fs.existsSync(dir)) return 0;
      running = true;
      let count = 0;
      try {
        const known = new Map(devices.list().map((d) => [d.id, d]));
        for (const f of fs.readdirSync(dir)) {
          const id = /^([0-9a-f]{8})\.json$/.exec(f)?.[1];
          if (!id) continue;
          const who = known.has(id) && principals.find((p) => p.id === known.get(id).member);
          if (!who) { forget(id); continue; }
          const s = read(file(id));
          if (!s || s.day === day) continue;
          s.day = day; write(file(id), s); // before sending: a crash never sends twice the same day
          try {
            const all = dueNotices(await collectDeadlines({ ...who.sources, policy }, addDays(day, -7), addDays(day, HORIZON)), day, s.sent), some = all.slice(0, ITEMS);
            if (!some.length) continue;
            const [title, ...lines] = formatNotices(some, { today: day, lang: s.lang, extra: all.length - some.length }).split('\n');
            if (!(await send(id, s.sub, { title, body: lines.join('\n'), tag: 'deadlines' })) || !fs.existsSync(file(id))) continue; // tried again tomorrow
            const keep = addDays(day, -60);
            s.sent = Object.fromEntries([...Object.entries(s.sent), ...some.map((n) => [n.key, n.e.date])].filter(([, d]) => d >= keep));
            write(file(id), s); count++;
            audit?.record({ tool: 'home_push', args: { count: some.length, device: id }, shown: some.filter((n) => n.e.document_id).map((n) => n.e.document_id) });
          } catch (e) { log(`push: ${id}: ${e.message}`); }
        }
      } finally { running = false; }
      return count;
    },
    start(every = 60000) { const go = () => this.tick().catch((e) => log(`push: ${e.message}`)), t = setInterval(go, every); t.unref(); go(); return () => clearInterval(t); },
  };
}
