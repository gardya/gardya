import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.mjs';
import { loadConfig } from '../src/config.mjs';
import { addDays } from '../src/dates.mjs';
import { createHome, Devices, parseHome } from '../src/home.mjs';
import { createHttpServer } from '../src/http.mjs';
import { formatNotices } from '../src/notify.mjs';
import { createPush, encrypt, parseSubscription, vapid } from '../src/push.mjs';

const raw = (s) => Buffer.from(s, 'base64url'), b64 = (b) => Buffer.from(b).toString('base64url');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
const phone = () => { const k = crypto.createECDH('prime256v1'); k.generateKeys(); return { k, auth: crypto.randomBytes(16) }; };
const sub = (p, endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => ({ endpoint, keys: { p256dh: b64(p.k.getPublicKey()), auth: b64(p.auth) } });
/** What a browser does with a message. */
function open(body, p) {
  const salt = body.subarray(0, 16), n = body[20], theirs = body.subarray(21, 21 + n), rest = body.subarray(21 + n), h = (a, s, i, l) => Buffer.from(crypto.hkdfSync('sha256', a, s, i, l));
  const ikm = h(p.k.computeSecret(theirs), p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.k.getPublicKey(), theirs]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(rest.subarray(-16));
  const t = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]); return JSON.parse(t.subarray(0, t.lastIndexOf(2)).toString());
}

test('push: the example of RFC 8291, byte for byte', () => {
  const key = crypto.createECDH('prime256v1'); key.setPrivateKey(raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const out = encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, { key, salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), pad: 0 });
  assert.equal(b64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('push: only the services of the browsers, and a real key', () => {
  const p = phone();
  for (const e of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://db5p.notify.windows.com/w/?token=a']) assert.ok(parseSubscription(sub(p, e)), e);
  for (const e of ['http://fcm.googleapis.com/a', 'https://192.168.1.1/a', 'https://localhost/a', 'https://fcm.googleapis.com.evil.example/a', 'https://evilpush.apple.com.example/a', 'https://xpush.apple.com/a', 'https://fcm.googleapis.com:8443/a', 'https://u:p@web.push.apple.com/a', 'file:///etc/passwd', 'x']) assert.equal(parseSubscription(sub(p, e)), null, e);
  assert.equal(parseSubscription({ ...sub(p), keys: { p256dh: b64(Buffer.alloc(65, 4)), auth: b64(p.auth) } }), null, 'not a point of the curve');
  assert.equal(parseSubscription({ ...sub(p), keys: { p256dh: b64(p.k.getPublicKey()), auth: 'AAAA' } }), null);
  for (const x of [null, {}, { endpoint: 3 }]) assert.equal(parseSubscription(x), null);
});

test('push: the signature is valid, short-lived, and names nobody', () => {
  const k = crypto.createECDH('prime256v1'); k.generateKeys();
  const pub = k.getPublicKey(), keys = { public: b64(pub), private: b64(Buffer.concat([Buffer.alloc(32), k.getPrivateKey()]).subarray(-32)) }, now = Date.now();
  const [, t, kk] = /^vapid t=(.+), k=(.+)$/.exec(vapid('https://web.push.apple.com/x/y', keys, now)), [h, c, s] = t.split('.'), claims = JSON.parse(raw(c));
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, raw(s))); assert.equal(kk, keys.public);
  assert.equal(claims.aud, 'https://web.push.apple.com'); assert.ok(claims.exp * 1000 - now <= 12 * 3600e3); assert.deepEqual(Object.keys(claims), ['aud', 'exp', 'sub']);
});

const DAY = '2027-03-10', NOON = new Date(`${DAY}T12:00:00Z`);
function setup({ status = 201, docs, onRead, onSend } = {}) {
  const stateDir = temp(), devices = new Devices(stateDir), cfg = loadConfig({ demo: true }), sent = [], p = phone(), box = { status };
  const doc = (id, title, deadline, type = 'Contrat') => ({ id, title, type, deadline, deadline_label: 'Fin', tags: [], content: '', link: 'https://paperless/' + id });
  const list = docs || [doc(1, 'Contrat eau', addDays(DAY, 5))], sources = { documents: { withDeadlines: async () => { onRead?.(); return list; } } };
  const pair = (member) => devices.exchange(devices.newCode(member), 'Android').id;
  const make = () => createPush({ stateDir, devices, principals: [{ id: null, sources }, { id: 'camille', sources: { documents: { withDeadlines: async () => [] } } }], policy: cfg.policy, at: '08:00', timezone: 'Europe/Paris',
    fetchImpl: async (url, o) => { sent.push({ url, headers: o.headers, body: o.body }); onSend?.(); return new Response(null, { status: box.status }); } });
  return { stateDir, devices, sent, p, box, list, doc, pair, make, push: make() };
}

test('push: a deadline is told once to each phone, encrypted, at the hour chosen', async () => {
  const x = setup(), id = x.pair(null), other = x.pair('camille');
  x.push.subscribe(id, sub(x.p), 'fr'); x.push.subscribe(other, sub(phone(), 'https://web.push.apple.com/b'), 'fr');
  assert.equal(await x.push.tick(new Date(`${DAY}T06:59:00Z`)), 0, 'before 8 in the morning'); assert.equal(await x.push.tick(NOON), 1);
  assert.equal(x.sent.length, 1, 'nothing for the member, who may not see that paper');
  const m = open(x.sent[0].body, x.p); assert.equal(m.title, '1 échéance à surveiller'); assert.match(m.body, /15\/03 \(dans 5 j\) — Fin : Contrat eau/);
  assert.ok(!x.sent[0].body.includes('Contrat')); assert.equal(x.sent[0].headers['Content-Encoding'], 'aes128gcm');
  assert.equal(await x.push.tick(NOON), 0); assert.equal(await x.make().tick(new Date(+NOON + 864e5)), 0, 'the next day, after a restart: already told');
  assert.equal(await x.push.tick(new Date(+NOON + 5 * 864e5)), 1, 'then on the day itself');
});

test('push: a failure waits for the next day; a phone that left, or was removed, gets nothing more', async () => {
  const x = setup({ status: 500 }), id = x.pair(null); x.push.subscribe(id, sub(x.p), 'en');
  assert.equal(await x.push.tick(NOON), 0); await x.push.tick(NOON); assert.equal(x.sent.length, 1, 'not again the same day');
  x.box.status = 201; assert.equal(await x.push.tick(new Date(+NOON + 864e5)), 1); assert.equal(open(x.sent[1].body, x.p).title, '1 deadline to watch');
  x.box.status = 410; assert.equal(await x.push.test(id), false); assert.equal(x.push.has(id), false, 'the service says it is gone');
  x.box.status = 201; x.push.subscribe(id, sub(x.p), 'fr'); x.devices.remove(id); const before = x.sent.length;
  assert.equal(await x.push.tick(new Date(+NOON + 20 * 864e5)), 0); assert.equal(x.sent.length, before); assert.equal(x.push.has(id), false);
});

test('push: a confidential paper is told without its title, in the language of the phone', () => {
  const n = [{ e: { date: addDays(DAY, 1), title: 'Deadline : confidential document', source: 'documents (confidential)' } }];
  assert.match(formatNotices(n, { today: DAY }), /un papier confidentiel$/); assert.match(formatNotices(n, { today: DAY, lang: 'en' }), /a confidential paper$/);
});

test('push: a long day fits in one message', async () => {
  const x = setup(); x.list.length = 0; for (let i = 0; i < 40; i++) x.list.push(x.doc(i + 1, 'é'.repeat(300), addDays(DAY, 2)));
  const id = x.pair(null); x.push.subscribe(id, sub(x.p), 'fr'); assert.equal(await x.push.tick(NOON), 1);
  assert.ok(x.sent[0].body.length <= 4096, String(x.sent[0].body.length)); assert.match(open(x.sent[0].body, x.p).body, /… et 35 de plus/);
});

test('push: the application asks by itself, and says what it has shown', async () => {
  const x = setup(), id = x.pair(null), other = x.pair('camille'); x.push.subscribe(id, null, 'fr'); x.push.subscribe(other, null, 'fr');
  assert.equal(await x.push.poll(id, new Date(`${DAY}T06:59:00Z`)), null, 'not before the hour chosen');
  const n = await x.push.poll(id, NOON); assert.match(n.body, /Contrat eau/); assert.equal(n.keys.length, 1);
  assert.ok(await x.push.poll(id, NOON), 'an answer that was lost is given again');
  await x.push.seen(id, ['x', null, 3], NOON); assert.ok(await x.push.poll(id, NOON));
  await x.push.seen(id, n.keys, NOON); assert.equal(await x.push.poll(id, NOON), null); assert.equal(await x.push.poll(other, NOON), null);
  for (let i = 2; i < 9; i++) x.list.push(x.doc(i, 'Papier ' + i, addDays(DAY, 4))); assert.equal(await x.push.poll(id, NOON), null, 'one message a day'); assert.ok(await x.push.poll(id, new Date(+NOON + 864e5)));
  assert.equal(await x.push.tick(NOON), 0); assert.equal(x.sent.length, 0, 'nothing goes through Google'); x.devices.remove(id); assert.equal(await x.push.poll(id, new Date(+NOON + 5 * 864e5)), null);
});

test('push: what changes while a message is prepared or sent is taken into account', async () => {
  const stored = (x, id) => JSON.parse(fs.readFileSync(path.join(x.stateDir, 'push', `${id}.json`), 'utf8')).sub.endpoint, at = (n) => 'https://fcm.googleapis.com/fcm/send/' + n;
  for (const act of [(x, id) => x.devices.remove(id), (x, id) => x.push.forget(id)]) { const x = setup({ onRead: () => act(x, id) }), id = x.pair(null); x.push.subscribe(id, sub(x.p), 'fr'); assert.equal(await x.push.tick(NOON), 0); assert.equal(x.sent.length, 0); }
  for (const status of [201, 410]) { const x = setup({ status, onSend: () => x.push.subscribe(id, sub(x.p, at('new')), 'fr') }), id = x.pair(null); x.push.subscribe(id, sub(x.p, at('old')), 'fr'); await x.push.tick(NOON); assert.equal(stored(x, id), at('new'), String(status)); }
  const y = setup({ onSend: () => ids.slice().filter((i) => !y.sent[0].url.endsWith(i)).forEach((i) => y.devices.remove(i)) }), ids = [y.pair(null), y.pair(null)]; ids.forEach((i) => y.push.subscribe(i, sub(y.p, at(i)), 'fr')); await y.push.tick(NOON); assert.equal(y.sent.length, 1);
});

test('push: a phone forgotten after 180 days, a damaged file, too many tests', async () => {
  const x = setup(), id = x.pair(null), old = new Date(Date.now() - 200 * 864e5); x.push.subscribe(id, sub(x.p), 'fr'); fs.utimesSync(path.join(x.stateDir, 'devices', `${id}.json`), old, old);
  await x.push.tick(NOON); assert.equal(x.sent.length, 0);
  const a = x.pair(null), b = x.pair(null); x.push.subscribe(a, sub(x.p), 'fr'); x.push.subscribe(b, sub(x.p), 'fr'); fs.writeFileSync(path.join(x.stateDir, 'push', `${a}.json`), '');
  assert.equal(await x.push.tick(NOON), 1, 'the other phone is told all the same');
  assert.deepEqual((await Promise.all(Array.from({ length: 9 }, () => x.push.test(b)))).filter((r) => r === true).length, 1, 'one at a time');
  for (let i = 0; i < 4; i++) assert.equal(await x.push.test(b), true); assert.equal(await x.push.test(b), 'limit');
  fs.writeFileSync(path.join(x.stateDir, 'push', 'keys.json'), ''); assert.equal(x.make(), null, 'off, and the server starts');
});

test('push: a problem of the box goes to the household, never to a member; the application fetches it at any hour', async () => {
  const x = setup(), web = x.pair(null), app = x.pair(null), member = x.pair('camille'); x.push.subscribe(web, sub(x.p), 'fr'); x.push.subscribe(app, null, 'en'); x.push.subscribe(member, sub(phone()), 'fr');
  assert.deepEqual(await x.push.alert('Le disque est presque plein\u0007'), { sent: 1, waiting: 1 }); assert.equal(x.sent.length, 1);
  const m = open(x.sent[0].body, x.p); assert.deepEqual([m.title, m.body, m.tag], ['La box a besoin de vous', 'Le disque est presque plein', 'box']);
  const night = new Date(`${DAY}T01:00:00Z`), n = await x.push.poll(app, night); assert.equal(n.title, 'The box needs you'); assert.equal(await x.push.poll(member, night), null);
  await x.push.seen(app, n.keys, night); assert.equal(await x.push.poll(app, night), null); assert.match((await x.push.poll(app, NOON)).body, /Contrat eau/, 'the deadlines of the day still come');
  for (const t of ['A est en panne', 'B est en panne', 'A est en panne']) await x.push.alert(t);
  x.push.subscribe(app, null, 'en'); const two = await x.push.poll(app, night); assert.equal(two.body, 'B est en panne\nA est en panne', 'one not fetched yet is not lost'); await x.push.alert('Tout va bien');
  await x.push.seen(app, two.keys, night); assert.match((await x.push.poll(app, night)).body, /Tout va bien/, 'one that came meanwhile is still to be shown');
  for (let i = 0; i < 30; i++) await x.push.alert('Panne ' + i + 'x'.repeat(60)); const many = (await x.push.poll(app, night)).body; assert.ok(many.length <= 800 && many.includes('Panne 29x'));
  assert.deepEqual(await x.push.alert('  '), { sent: 0, waiting: 0 }); await x.push.alert('👩'.repeat(5000)); assert.ok(x.sent.at(-1).body.length <= 4096);
});

test('push: « home alert » reads its text, and says when nobody was told', () => {
  const dir = temp(), f = path.join(dir, 'c.json'), run = (home) => { fs.writeFileSync(f, JSON.stringify({ wallos: { db: 'x.db' }, home: { enabled: true, state_dir: path.join(dir, 'home'), ...home } })); return spawnSync(process.execPath, [new URL('../src/cli.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), 'home', 'alert', '--config', f], { input: 'x', encoding: 'utf8' }); };
  assert.equal(run({}).status, 1); const r = run({ notifications: true }); assert.equal(r.status, 3, r.stderr); assert.deepEqual(JSON.parse(r.stdout), { sent: 0, waiting: 0 });
});

test('push: what a phone is told about is on its screen too, even far ahead', async () => {
  const cfg = loadConfig({ demo: true }), dir = temp(), devices = new Devices(dir), now = new Date().toISOString().slice(0, 10), far = addDays(now, 45), type = 'Contrat', policy = Object.assign(Object.create(cfg.policy), { reminderDays: () => 90 });
  const doc = (id, title, deadline) => ({ id, title, type, deadline, tags: [], content: '' }), sources = { documents: { withDeadlines: async () => [doc(1, 'Bail', far), doc(2, 'Trop loin', addDays(now, 110))] } };
  const home = createHome({ home: { ...parseHome({}), state_dir: dir }, principals: [{ id: null, sources }], policy, audit: buildApp(cfg, { log: () => {} }).audit });
  const { cookie } = devices.exchange(devices.newCode(null), 'Android'); let body;
  await home({ method: 'GET', headers: { cookie: '__Secure-hearthold_home=' + cookie } }, { writeHead() {}, end(b) { body = b; } }, new URL('http://x/home/data'));
  assert.deepEqual(JSON.parse(body).deadlines.map((e) => [e.title, e.date]), [['Bail', far]]);
});

test('push: over HTTP, off by default, from a paired phone only', async () => {
  const dir = temp(), devices = new Devices(dir), cfg = loadConfig({ demo: true }), app = buildApp(cfg, { log: () => {} }), sent = [];
  const start = async (raw) => { const s = createHttpServer({ server: app.server, token: 'x'.repeat(40), sources: app.sources, cfg: { http: {} }, home: createHome({ home: { ...parseHome(raw), state_dir: dir }, principals: app.principals, policy: cfg.policy, audit: app.audit, fetchImpl: async (u) => { sent.push(u); return new Response(null, { status: 201 }); } }) }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s; };
  const off = await start({}), on = await start({ notifications: true }), at = (s) => `http://127.0.0.1:${s.address().port}`;
  const post = (s, name, body, h = {}) => fetch(`${at(s)}/home/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: at(s), ...h }, body: JSON.stringify(body) });
  const state = (s, Cookie) => fetch(at(s) + '/home/data', { headers: { Cookie } }).then((r) => r.json()).then((d) => d.push);
  try {
    const Cookie = (await post(on, 'pair', { code: devices.newCode(null) })).headers.get('set-cookie').split(';')[0], good = { subscription: sub(phone()), lang: 'fr' };
    assert.equal(await state(off, Cookie), undefined); assert.equal((await post(off, 'push', good, { Cookie })).status, 403);
    assert.equal((await post(on, 'push', good)).status, 401); assert.equal((await post(on, 'push', good, { Cookie, Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(on, 'push', { subscription: sub(phone(), 'https://192.168.1.1/') }, { Cookie })).status, 400);
    assert.equal((await state(on, Cookie)).on, false); assert.equal((await post(on, 'push', good, { Cookie })).status, 200);
    const s = await state(on, Cookie); assert.equal(s.on, true); assert.equal(s.at, '08:00'); assert.equal(raw(s.key).length, 65);
    assert.equal((await post(on, 'push', { test: true }, { Cookie })).status, 200); assert.equal(sent.length, 1);
    assert.equal((await post(on, 'push', { off: true }, { Cookie })).status, 200); assert.equal((await state(on, Cookie)).on, false);
    assert.equal((await post(on, 'push', { app: true, lang: 'fr' }, { Cookie })).status, 200); assert.ok('notice' in await (await post(on, 'push', { poll: true }, { Cookie })).json()); assert.equal((await post(on, 'push', { seen: [] }, { Cookie })).status, 200); assert.equal((await post(on, 'push', { poll: true })).status, 401);
    await post(on, 'push', good, { Cookie }); await post(on, 'leave', {}, { Cookie }); assert.deepEqual(fs.readdirSync(path.join(dir, 'push')), ['keys.json'], 'a phone that leaves takes it along');
  } finally { off.close(); on.close(); }
  assert.throws(() => parseHome({ notifications_at: '8h' }), /notifications_at/);
});
