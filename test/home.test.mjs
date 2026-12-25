import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { createHttpServer } from '../src/http.mjs';
import { Policy } from '../src/privacy.mjs';
import { today } from '../src/dates.mjs';
import { createHome, Devices, parseHome } from '../src/home.mjs';

const TOKEN = 'x'.repeat(40);
let srv, base, dir, devices, app;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
  const cfg = loadConfig({ demo: true });
  cfg.home = { ...parseHome({ enabled: true, links: [{ name: 'Papiers', url: 'https://box:8443' }] }), state_dir: dir };
  app = buildApp(cfg, { log: () => {} });
  devices = new Devices(dir);
  srv = createHttpServer({ server: app.server, token: TOKEN, sources: app.sources, cfg, home: createHome({ home: cfg.home, principals: app.principals, policy: cfg.policy, audit: app.audit }) });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const pair = (code, headers = {}) => fetch(base + '/home/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'User-Agent': 'Mozilla (iPhone)', ...headers }, body: JSON.stringify({ code }) });
const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
const data = (Cookie) => fetch(base + '/home/data', { headers: { Cookie } });
const connect = async (member) => cookieOf(await pair(devices.newCode(member)));

test('home: the page is open, holds no data and allows nothing foreign', async () => {
  const r = await fetch(base + '/home', { redirect: 'manual' });
  assert.equal(r.status, 308); assert.equal(r.headers.get('location'), '/home/');
  for (const f of ['', 'app.mjs', 'sw.mjs', 'style.css', 'ask.mjs', 'push.mjs', 'ui.mjs', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png']) assert.equal((await fetch(`${base}/home/${f}`)).status, 200, f);
  const page = await fetch(base + '/home/');
  assert.match(page.headers.get('content-security-policy'), /^default-src 'none'; script-src 'self';/);
  assert.doesNotMatch(page.headers.get('content-security-policy'), /unsafe/);
  assert.equal((await fetch(base + '/home/../src/cli.mjs')).status, 404);
  assert.equal((await fetch(base + '/home/constructor')).status, 404);
  assert.equal((await fetch(base + '/home/data')).status, 401);
  const app = fs.readFileSync(new URL('../src/home/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /innerHTML|insertAdjacentHTML|document\.write|localStorage/);
  assert.doesNotMatch(fs.readFileSync(new URL('../src/home/sw.mjs', import.meta.url), 'utf8').match(/SHELL = \[.*\]/)[0], /data/);
});

test('home: the code works once, by POST from the page only', async () => {
  const code = devices.newCode(null);
  assert.equal((await fetch(`${base}/home/pair?code=${code}`)).status, 405, 'a preview of the link does not use it');
  assert.equal((await pair(code, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await pair(code, { Origin: 'null' })).status, 403);
  assert.equal((await pair(code, { 'Content-Type': 'text/plain' })).status, 403);
  const both = await Promise.all([pair(code), pair(code.toLowerCase().replace('-', ' '))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401], 'two requests at the same time: one device');
  assert.match(both.find((r) => r.ok).headers.get('set-cookie'), /^__Secure-hearthold_home=[0-9a-f]{8}\.[\w-]{43}; Path=\/home\/; Max-Age=15552000; Secure; HttpOnly; SameSite=Strict$/);
});

test('home: a code dies after five wrong ones, after five minutes, or when another is made', async () => {
  let code = devices.newCode(null);
  for (let i = 0; i < 5; i++) assert.equal((await pair('AAAAA-AAAA' + (2 + i))).status, 401);
  assert.equal((await pair(code)).status, 401);
  code = devices.newCode(null);
  fs.writeFileSync(devices.pairing, JSON.stringify({ ...JSON.parse(fs.readFileSync(devices.pairing, 'utf8')), expires: Date.now() - 1 }));
  assert.equal((await pair(code)).status, 401);
  const first = devices.newCode(null); devices.newCode(null);
  assert.equal((await pair(first)).status, 401);
  assert.equal((await pair(undefined)).status, 401);
});

test('home: the week and the deadlines, under the privacy rules', async () => {
  const r = await data(await connect(null)), text = await r.text(), d = JSON.parse(text);
  assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.ok(d.events.some((e) => e.title === 'Dentiste Sacha') && d.events.some((e) => e.busy));
  assert.ok(d.deadlines.some((e) => /Taxe foncière/.test(e.title)));
  assert.deepEqual(d.links, [{ name: 'Papiers', url: 'https://box:8443/' }]);
  const tax = d.deadlines.find((e) => /Taxe foncière/.test(e.title)), paid = d.deadlines.find((e) => e.kind === 'payment');
  assert.deepEqual([tax.kind, tax.label, tax.name], ['paper', 'Date limite de paiement', 'Taxe foncière 2026']);
  assert.ok(paid.amount > 0 && paid.currency === 'EUR' && paid.title.startsWith(paid.name));
  assert.doesNotMatch(text, /psychologue|Bulletin de salaire|cardiologie/);
});

test('home: a member sees their own things; removed from the configuration, nothing', async () => {
  const cookie = await connect('camille'), d = await (await data(cookie)).json();
  const all = await (await data(await connect(null))).json();
  assert.ok(d.deadlines.length < all.deadlines.length, 'narrower than the household');
  const i = app.principals.findIndex((p) => p.id === 'camille'), [gone] = app.principals.splice(i, 1);
  assert.equal((await data(cookie)).status, 401);
  app.principals.splice(i, 0, gone);
  assert.equal((await data(cookie)).status, 401, 'and the device is forgotten');
});

test('home: the cookie opens nothing else, and the token of the AI does not open the home screen', async () => {
  const cookie = await connect(null);
  assert.equal((await fetch(base + '/mcp', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetch(base + '/home/data', { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 401);
  assert.equal((await data(cookie.slice(0, -1) + (cookie.endsWith('A') ? 'B' : 'A'))).status, 401);
  assert.equal((await data('__Secure-hearthold_home=../../../x.' + 'a'.repeat(43))).status, 401);
});

test('home: devices are listed, removed for good, and expire when unused', async () => {
  for (const d of devices.list()) devices.remove(d.id);
  const cookie = await connect('camille'), [d] = devices.list(), file = path.join(devices.dir, d.id + '.json');
  assert.equal(d.name, 'iPhone'); assert.equal(d.member, 'camille');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(cookie.split('.')[1]), 'only a fingerprint is kept');
  const old = (days) => fs.utimesSync(file, new Date(), new Date(Date.now() - days * 864e5));
  old(170); assert.equal((await data(cookie)).status, 200);
  assert.ok(Date.now() - fs.statSync(file).mtimeMs < 60e3, 'used: good for 180 more days');
  old(181); assert.equal((await data(cookie)).status, 401); assert.equal(devices.list().length, 0);
  const again = await connect(null);
  assert.equal((await fetch(base + '/home/leave', { method: 'POST', headers: { Cookie: again, Origin: base, 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
  assert.equal((await data(again)).status, 401);
  assert.equal(devices.remove('../../etc'), false);
});

test('home: the budget only when asked for, hidden categories never named', async () => {
  assert.equal((await (await data(await connect(null))).json()).budget, undefined, 'off by default');
  const home = { ...parseHome({ budget: true }), state_dir: dir }, day = today();
  const row = (category, amount, budgeted, group = null) => ({ month: day.slice(0, 7), category, group, income: amount > 0, account: 'J', account_id: 'j', amount: amount * 100, budgeted: budgeted && budgeted * 100, transactions: 1 });
  const finances = { async snapshot() { return { budget: 'B', currency: 'EUR', updated: day, accounts: [], link: null, rows: [row('Salaire', 2000), row('Courses', -350, 300), row('Loisirs', -20, 100), row('Psy', -90, 50, 'Santé')] }; } };
  const s = createHttpServer({ server: app.server, token: TOKEN, sources: app.sources, cfg: { http: {} },
    home: createHome({ home, principals: [{ id: null, sources: { finances } }, { id: 'camille', sources: { finances } }], policy: new Policy({ finances: { hidden_categories: ['Santé'] } }), audit: app.audit }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const text = await (await fetch(`http://127.0.0.1:${s.address().port}/home/data`, { headers: { Cookie: await connect(null) } })).text();
  const member = await (await fetch(`http://127.0.0.1:${s.address().port}/home/data`, { headers: { Cookie: await connect('camille') } })).json();
  s.close();
  assert.equal(member.budget, undefined, 'phones of the whole household only');
  assert.deepEqual(JSON.parse(text).budget, { currency: 'EUR', as_of: day, spent: 460, received: 2000, over: [{ name: 'Courses', by: 50 }] });
  assert.doesNotMatch(text, /Psy|Santé|masked/);
  assert.throws(() => parseHome({ budget: 'yes' }), /home.budget/);
});

test('home: off by default, settings checked', () => {
  const file = path.join(dir, 'real.json');
  fs.writeFileSync(file, JSON.stringify({ wallos: { db: 'wallos.db' } }));
  assert.equal(loadConfig({ file }).home.enabled, false);
  assert.throws(() => parseHome({ public_url: 'http://box' }), /https/);
  assert.throws(() => parseHome({ links: [{ name: 'x', url: 'javascript:alert(1)' }] }), /http or https/);
  assert.throws(() => parseHome({ enable: true }), /unknown setting/);
});

test('demo: the screen opens without a code, on the invented household only, and nothing can be sent to it', async () => {
  const cfg = loadConfig({ demo: true });
  assert.equal(cfg.home.enabled, true);
  const demo = buildApp(cfg, { log: () => {} });
  const s = createHttpServer({ server: demo.server, token: TOKEN, sources: demo.sources, cfg, home: createHome({ home: cfg.home, principals: demo.principals, policy: cfg.policy, audit: demo.audit, demo: true }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${s.address().port}`;
  try {
    const r = await fetch(at + '/home/data'), d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(d.demo, true);
    const q = await fetch(at + '/home/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: at }, body: JSON.stringify({ turns: [{ role: 'user', content: 'Quand finit mon assurance ?' }] }) });
    assert.match((await q.json()).text, /assurance/i);
    assert.equal(fs.existsSync(path.join(cfg.home.state_dir, 'assistant.json')), false, 'the demo writes nothing');
    assert.ok(d.deadlines.length && d.budget.spent);
    assert.ok(d.deadlines.every((e) => !e.link), 'the addresses of the demo lead nowhere');
    const p = await fetch(at + '/home/deposit', { method: 'POST', headers: { Origin: at, 'Content-Type': 'application/octet-stream' }, body: 'x' });
    assert.equal(p.status, 403);
    assert.equal((await fetch(at + '/mcp', { method: 'POST' })).status, 401, 'the AI still needs its token');
  } finally { s.close(); }
});

test('home: a confidential paper gives its date only, and the AI gets no new field', async () => {
  const documents = { async withDeadlines() { return [{ id: 7, type: 'Bulletin de salaire', title: 'Paie secrète', deadline: today(), deadline_label: 'Objet secret', tags: [], correspondent: 'Employeur secret' }]; } };
  const policy = { rules: { reminders: {} }, classify: () => ({ sensitive: true }), reminderDays: () => 7 };
  const s = createHttpServer({ server: app.server, token: TOKEN, sources: app.sources, cfg: { http: {} }, home: createHome({ home: { ...parseHome({}), state_dir: dir }, principals: [{ id: null, sources: { documents } }], policy, audit: app.audit }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const text = await (await fetch(`http://127.0.0.1:${s.address().port}/home/data`, { headers: { Cookie: await connect(null) } })).text();
  s.close();
  assert.deepEqual(JSON.parse(text).deadlines, [{ date: today(), title: null, kind: 'paper' }]);
  assert.doesNotMatch(text, /secr/i);
  const { buildTools } = await import('../src/tools.mjs');
  const r = await buildTools({ ...app.sources, policy: loadConfig({ demo: true }).policy, audit: app.audit }).find((t) => t.name === 'upcoming_deadlines').run({ days: 30 });
  assert.ok(r.deadlines.some((e) => e.source === 'subscriptions') && r.deadlines.every((e) => !('pay' in e)));
});
