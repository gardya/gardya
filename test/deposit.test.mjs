import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { createHttpServer } from '../src/http.mjs';
import { createHome, Devices, parseHome } from '../src/home.mjs';
import { createDeposit, fileName, fileType, MAX_FILE } from '../src/deposit.mjs';

const KEY = 'add-only', TASK = '0f8fad5b-d9cb-469f-a165-70867728950e', PDF = Buffer.from('%PDF-1.4 test');
let paperless, srv, base, dir, devices, task = { status: 'STARTED' };
const got = [], records = [];
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));
before(async () => {
  paperless = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c);
    if (req.headers.authorization !== 'Token ' + KEY) { res.statusCode = 401; return res.end(); }
    if (req.method === 'POST' && req.url === '/api/documents/post_document/') {
      const f = (await new Response(Buffer.concat(parts), { headers: { 'Content-Type': req.headers['content-type'] } }).formData()).get('document');
      got.push({ name: f.name, type: f.type, data: Buffer.from(await f.arrayBuffer()) });
      return res.end(JSON.stringify(TASK));
    }
    res.end(JSON.stringify(req.url === `/api/tasks/?task_id=${TASK}` ? [task] : []));
  });
  const url = await listen(paperless);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deposit-'));
  const cfg = loadConfig({ demo: true });
  cfg.home = { ...parseHome({ enabled: true, deposit: true }), state_dir: dir };
  const app = buildApp(cfg, { log: () => {} });
  const audit = { forClient: () => ({ record: (r) => records.push(r) }), record() {} };
  devices = new Devices(dir);
  srv = createHttpServer({ server: app.server, token: 'x'.repeat(40), sources: app.sources, cfg, home: createHome({ home: cfg.home, principals: app.principals, policy: cfg.policy, audit, depositTo: { url, token: KEY } }) });
  base = await listen(srv);
});
after(() => { for (const s of [srv, paperless]) { s.close(); s.closeAllConnections(); } fs.rmSync(dir, { recursive: true, force: true }); });

const connect = async (deposit) => (await fetch(base + '/home/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ code: devices.newCode(null, deposit) }) })).headers.get('set-cookie').split(';')[0];
const add = (Cookie, body, headers = {}) => fetch(base + '/home/deposit', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: base, Cookie, ...headers }, body });
const follow = (Cookie, t = TASK) => fetch(`${base}/home/deposit?task=${t}`, { headers: { Cookie } });

test('deposit: an allowed phone adds a paper, and learns only what became of it', async () => {
  const c = await connect(true);
  const r = await add(c, PDF, { 'X-File-Name': encodeURIComponent('../Facture "élec"\r\n.exe') });
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { task: TASK });
  assert.deepEqual(got.pop(), { name: 'Facture élec.pdf', type: 'application/pdf', data: PDF });
  assert.deepEqual(Object.keys(records.at(-1).args).sort(), ['bytes', 'device', 'type'], 'not the name');
  const state = async () => (await follow(c)).json();
  assert.deepEqual(await state(), { state: 'pending' });
  task = { status: 'SUCCESS', result: 'Success. New document id 12 created', related_document: '12' };
  assert.deepEqual(await state(), { state: 'added' });
  task = { status: 'FAILURE', result: 'x.pdf: Not consuming x.pdf: It is a duplicate of Secret (#3).' };
  assert.deepEqual(await state(), { state: 'duplicate' });
  task = { status: 'failure', result_data: { error: 'broken' } };
  assert.deepEqual(await state(), { state: 'failed' });
  assert.equal((await follow(c, '../users')).status, 404);
  assert.equal((await follow(await connect(true))).status, 404, 'sent by another phone');
});

test('deposit: not without the right, another site, or an unknown type', async () => {
  const count = got.length, c = await connect(true), old = await connect(false);
  assert.equal((await add(old, PDF)).status, 403, 'a phone paired without --deposit');
  assert.equal((await follow(old)).status, 403);
  assert.equal((await add('', PDF)).status, 401);
  assert.equal((await add(c, PDF, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(base + '/home/deposit', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: c }, body: PDF })).status, 403, 'no Origin');
  assert.equal((await add(c, PDF, { 'Content-Type': 'text/plain' })).status, 403, 'what a form of another site can send');
  assert.equal((await add(c, '<html>', { 'X-File-Name': 'a.pdf' })).status, 415);
  assert.equal((await add(c, '')).status, 415);
  assert.equal((await fetch(base + '/home/share', { method: 'POST', body: 'x', redirect: 'manual' })).status, 303);
  assert.equal(got.length, count);
  const seen = async (Cookie) => (await (await fetch(base + '/home/data', { headers: { Cookie } })).json()).deposit;
  assert.deepEqual([await seen(c), await seen(old)], ['household', undefined]);
  assert.ok(devices.list().some((d) => d.deposit) && devices.list().some((d) => !d.deposit));
});

const request = (parts, headers = {}) => Object.assign((async function* () { yield* parts; })(), { headers });
const direct = (o = {}) => createDeposit({ url: 'http://p', token: 't', audit: { record() {} }, fetchImpl: async () => new Response(JSON.stringify(TASK)), ...o });

test('deposit: size, number per hour, Paperless away', async () => {
  let now = 0;
  const d = direct({ now: () => now, fetchImpl: async () => { throw new Error('away'); } });
  assert.equal((await d.add(request([], { 'content-length': String(MAX_FILE + 1) }), 'a')).code, 413);
  assert.equal((await d.add(request([Buffer.alloc(MAX_FILE), Buffer.alloc(1)]), 'a')).code, 413, 'a false or missing length');
  for (let i = 0; i < 58; i++) assert.equal((await d.add(request([PDF]), 'a')).code, 502);
  assert.equal((await d.add(request([PDF]), 'a')).code, 429);
  assert.equal((await d.add(request([PDF]), 'b')).code, 502, 'each phone has its own count');
  now = 3600e3; assert.equal((await d.add(request([PDF]), 'a')).code, 502);
});

test('deposit: a phone removed during the transfer adds nothing, a stuck one frees its place', async () => {
  let calls = 0;
  const d = direct({ maxTime: 50, fetchImpl: async () => { calls++; return new Response(JSON.stringify(TASK)); } });
  assert.equal((await d.add(request([PDF]), 'a', () => false)).code, 401);
  assert.equal(calls, 0);
  const stuck = () => { let stop; const wait = new Promise((_, no) => { stop = no; }); return Object.assign((async function* () { yield PDF; await wait; })(), { headers: {}, destroy: (e) => stop(e) }); };
  assert.deepEqual((await Promise.all([d.add(stuck(), 'a'), d.add(stuck(), 'a'), d.add(request([PDF]), 'b')])).map((r) => r.code), [502, 502, 200]);
});

test('deposit: a member is not told that somebody else had the same paper', async () => {
  const other = '1f8fad5b-d9cb-469f-a165-70867728950e', ids = [TASK, other];
  let status = { status: 'FAILURE', result: 'It is a duplicate of Secret (#3).' };
  const d = direct({ fetchImpl: async (u, o) => new Response(JSON.stringify(o.method === 'POST' ? ids.shift() : [status])) });
  await d.add(request([PDF.subarray(0, 3), PDF.subarray(3)]), 'a');
  assert.equal((await d.status(TASK, 'a', true)).body.state, 'received');
  await d.add(request([PDF]), 'a');
  assert.equal((await d.status(other, 'a', true)).body.state, 'duplicate', 'their own second time');
  status = { status: 'SUCCESS' };
  assert.equal((await d.status(TASK, 'a', true)).body.state, 'received', 'the same word when it is new');
});

test('deposit: types by content, names cleaned', () => {
  const t = (s) => fileType(Buffer.from(s, 'latin1'))?.ext;
  assert.deepEqual(['%PDF-1.7', '\xff\xd8\xff\xe0', '\x89PNG\r\n\x1a\n', 'RIFF1234WEBP', 'II*\0', 'MM\0*', 'RIFF1234WAVE', 'PK\x03\x04', '<svg', ''].map(t), ['pdf', 'jpg', 'png', 'webp', 'tif', 'tif', undefined, undefined, undefined, undefined]);
  assert.equal(fileName('Papier%202026-12-24%2010h30.pdf', 'pdf'), 'Papier 2026-12-24 10h30.pdf');
  assert.match(fileName('%E0%A4%A', 'pdf'), /^document \d{4}-\d\d-\d\d\.pdf$/); assert.match(fileName('..', 'jpg'), /^document /);
  assert.equal(fileName('a'.repeat(300), 'png').length, 104);
  assert.equal(fileName(`${'.'.repeat(400)}x${'. '.repeat(1e6)}!`, 'png'), `x.png`); const at = Date.now(); fileName(`a${'. '.repeat(2e6)}!`, 'png'); assert.ok(Date.now() - at < 1000, 'a trapped name takes no time');
});

test('deposit: a separate token, never given to the AI', () => {
  const file = path.join(dir, 'c.json'), vars = { HEARTHOLD_PAPERLESS_TOKEN: 'read', HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN: 'read', HEARTHOLD_TOKEN: 'y'.repeat(40) };
  fs.writeFileSync(file, JSON.stringify({ paperless: { url: 'http://p' }, home: { enabled: true, deposit: true } }));
  const load = (env) => loadConfig({ file, env });
  assert.throws(() => load(vars), /must not be the token used for reading/);
  assert.throws(() => load({ ...vars, HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN: 'w', HEARTHOLD_PAPERLESS_WRITE_TOKEN: 'w' }), /applies the triage/);
  assert.throws(() => load({ ...vars, HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN: '' }), /only add documents/);
  assert.ok(!JSON.stringify(load({ ...vars, HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN: KEY })).includes(KEY), 'not in the configuration the tools are built from');
  const src = new URL('../src/', import.meta.url);
  const using = fs.readdirSync(src).filter((f) => f.endsWith('.mjs') && /deposit\.mjs|DEPOSIT_TOKEN/.test(fs.readFileSync(new URL(f, src), 'utf8'))).sort();
  assert.deepEqual(using, ['cli.mjs', 'config.mjs', 'home.mjs']);
});

test('deposit: shared files, which another site can imitate, wait for a tap', async () => {
  const el = (tag) => ({ tag, kids: [], on: {}, append(...k) { this.kids.push(...k); }, prepend(...k) { this.kids.unshift(...k); }, replaceChildren(...k) { this.kids = k; }, addEventListener(e, f) { this.on[e] = f; } });
  const buttons = (e) => [...(e.tag === 'button' ? [e] : []), ...e.kids.flatMap(buttons)], tick = () => new Promise((r) => setTimeout(r, 20));
  const posts = [], store = new Map(), saved = Object.fromEntries(['document', 'caches', 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const share = (age = 0) => store.set('x', new Response('%PDF-', { headers: { 'X-File-Name': 'a.pdf', 'X-Shared-At': String(Date.now() - age) } }));
  try {
    set('document', { documentElement: { lang: 'fr' }, createElement: el });
    set('caches', { keys: async () => (store.size ? ['hearthold-shared'] : []), open: async () => ({ keys: async () => [...store.keys()], match: async (k) => store.get(k) }), delete: async () => store.clear() });
    set('fetch', async (u, o) => { posts.push(o?.method); return new Response('{}', { status: 502 }); });
    const { depositSection } = await import('../src/home/deposit.mjs'), open = async () => { const s = depositSection('household'); await tick(); return s[1]; };
    share(); let box = await open();
    assert.deepEqual([posts.length, store.size, box.hidden, buttons(box).map((b) => b.textContent)], [0, 0, false, ['Envoyer', 'Annuler']]);
    buttons(box)[1].on.click(); await tick();
    assert.deepEqual([posts.length, box.hidden], [0, true]);
    share(3600e3); box = await open();
    assert.deepEqual([posts.length, store.size, box.hidden], [0, 0, true], 'left from long ago');
    share(); box = await open(); buttons(box)[0].on.click(); await tick();
    assert.deepEqual(posts, ['POST']);
  } finally { for (const [k, d] of Object.entries(saved)) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
});
