import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wirePaperless, wireRadicale, wireActual, inviteToVault, remoteSteps, wireAdguard, wireImmich, wireImmichInventory, mergeMissing, setDeposit, checkAi, tryAi, setAi, seedFor, waitFor } from '../src/box-wire.mjs';
import { classifyType, deepMerge, runInit } from '../src/init.mjs';
import { Readable, Writable } from 'node:stream';

/** A Paperless that starts empty, gives a token for the admin account, and records what is created. */
function paperless({ password = 'pw-admin', types = [], fields = [] } = {}) {
  const st = { types: [...types], fields: [...fields], flows: [], calls: [] };
  const ok = (body, status = 200) => ({ ok: status < 300, status, headers: new Map([['x-version', '3.6.2']]), json: async () => body });
  st.fetch = async (url, opts = {}) => {
    const u = new URL(url), m = opts.method || 'GET';
    st.calls.push(`${m} ${u.pathname}`);
    if (u.pathname === '/api/') return ok({}, 302);
    if (u.pathname === '/api/token/' && m === 'POST') return JSON.parse(opts.body).password === password ? ok({ token: 'admintoken' }) : ok({}, 400);
    if (opts.headers?.Authorization !== 'Token admintoken' && !opts.headers?.Authorization?.startsWith('Token ro')) return ok({}, 401);
    if (u.pathname === '/api/document_types/') {
      if (m === 'POST') { st.types.push(JSON.parse(opts.body).name); return ok({}, 201); }
      return ok({ results: st.types.map((name, i) => ({ id: i + 1, name })) });
    }
    if (u.pathname === '/api/custom_fields/') {
      if (m === 'POST') { st.fields.push({ ...JSON.parse(opts.body), id: 31 + st.fields.length }); return ok({}, 201); }
      return ok({ results: st.fields });
    }
    if (u.pathname === '/api/users/') return ok({ results: [{ id: 7, username: 'chat-ro' }] });
    if (u.pathname === '/api/workflows/') {
      if (m === 'POST') { st.flows.push(JSON.parse(opts.body)); return ok({}, 201); }
      return ok({ results: st.flows });
    }
    if (u.pathname === '/api/tags/') return ok({ count: 0, results: [] });
    if (u.pathname === '/api/ui_settings/') return ok({}, 403);
    if (u.pathname.includes('/documents/') || u.pathname.includes('/profile/')) throw new Error(`forbidden ${u.pathname}`);
    return ok({}, 404);
  };
  return st;
}

const secretFile = (v) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-')); const f = path.join(d, 's'); fs.writeFileSync(f, v + '\n'); return f; };

test('paperless: starter types and deadline fields, by language, idempotent', async () => {
  const p = paperless({ types: ['Facture'] });
  const r = await wirePaperless({ url: 'http://paperless:8000', adminTokenFile: secretFile('admintoken'), lang: 'fr_FR.UTF-8', fetchImpl: p.fetch, wait: { delayMs: 0 } });
  assert.equal(r.created, seedFor('fr').types.length - 1 + 2 + 2);
  assert.deepEqual(p.flows[0].actions, [{ type: 1, assign_view_users: [7] }], 'the read-only account sees new documents');
  assert.deepEqual(p.flows[1].actions, [{ type: 1, assign_custom_fields: [31] }], 'the deadline is there to fill in');
  assert.ok(p.types.includes('Fiche de paie') && p.types.includes('Quittance'));
  assert.deepEqual(p.fields, [{ name: 'Échéance', data_type: 'date', id: 31 }, { name: 'Échéance – objet', data_type: 'string', id: 32 }]);
  const again = await wirePaperless({ url: 'http://paperless:8000', adminTokenFile: secretFile('admintoken'), lang: 'fr', fetchImpl: p.fetch, wait: { delayMs: 0 } });
  assert.equal(again.created, 0);
  assert.equal(seedFor('de_DE').deadline, 'Deadline', 'English unless French');
  await assert.rejects(wirePaperless({ url: 'http://paperless:8000', adminTokenFile: secretFile('wrong'), lang: 'fr', fetchImpl: p.fetch, wait: { delayMs: 0 } }), /HTTP 401/);
});

test('the seeded types get the expected privacy proposals', () => {
  for (const lang of ['fr', 'en']) {
    const d = Object.fromEntries(seedFor(lang).types.map((t) => [t, classifyType(t)]));
    assert.ok(Object.values(d).every((c) => !c.unknown), `${lang}: every seeded type is recognised`);
    const deny = Object.entries(d).filter(([, c]) => c.decision === 'deny').map(([t]) => t);
    assert.equal(deny.length, 3, `${lang}: payslip, bank statement, health refused (${deny})`);
  }
  assert.equal(classifyType('RIB').decision, 'deny');
  assert.equal(classifyType('Quittance de loyer').decision, 'allow');
});

test('waitFor: retries until the service answers', async () => {
  let n = 0;
  await waitFor('http://x/', { fetchImpl: async () => { if (++n < 3) throw new Error('down'); return { status: 302 }; }, delayMs: 0 });
  assert.equal(n, 3);
  await assert.rejects(waitFor('http://x/', { fetchImpl: async () => ({ status: 502 }), tries: 2, delayMs: 0 }), /did not answer/);
});

test('init --extra merges the box blocks, --no-env writes no environment file', async () => {
  assert.deepEqual(deepMerge({ a: { b: 1, c: 2 }, d: [1] }, { a: { c: 3 }, d: [2], e: 4 }), { a: { b: 1, c: 3 }, d: [2], e: 4 });
  const p = paperless({ types: seedFor('fr').types, fields: [{ name: 'Échéance', data_type: 'date', id: 31 }, { name: 'Échéance – objet', data_type: 'string', id: 32 }] });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bx-'));
  const extra = path.join(out, 'extra.json');
  fs.writeFileSync(extra, JSON.stringify({ paperless: { public_url: 'https://192.168.1.10:8443' }, caldav: { url: 'http://radicale:5232/famille/', username: 'hearthold', calendars: [], write: false } }));
  let text = '';
  await runInit({ opts: { out, yes: true, paperlessUrl: 'http://paperless:8000', extra, noEnv: true }, env: { HEARTHOLD_PAPERLESS_TOKEN: 'ro-token' },
    input: Readable.from([]), output: new Writable({ write(c, _e, cb) { text += c; cb(); } }), fetchImpl: async (u, o) => p.fetch(u, { ...o, headers: { ...o.headers, Authorization: 'Token ro' } }) });
  assert.match(text, /hidden: .*Fiche de paie/); assert.doesNotMatch(text, /fill in|docker compose/, 'nothing that does not concern a box');
  const cfg = JSON.parse(fs.readFileSync(path.join(out, 'config/hearthold.json'), 'utf8'));
  assert.deepEqual(cfg.paperless, { url: 'http://paperless:8000', public_url: 'https://192.168.1.10:8443' });
  assert.equal(cfg.caldav.username, 'hearthold', 'a block whose secret comes later (CalDAV password) does not stop init');
  assert.ok(!fs.existsSync(path.join(out, '.env')));
  const privacy = JSON.parse(fs.readFileSync(path.join(out, 'config/privacy.json'), 'utf8'));
  assert.ok(privacy.documents.allowed_types.includes('Quittance') && !privacy.documents.allowed_types.includes('Fiche de paie'));
  assert.equal(privacy.documents.deadline_field, 'Échéance');
  fs.rmSync(out, { recursive: true, force: true });
});

test('radicale: a calendar for the household account, only if it has none', async () => {
  const calls = [];
  let hasCal = false;
  const fetchImpl = async (url, o = {}) => {
    calls.push(`${o.method || 'GET'} ${new URL(url).pathname}`);
    if (o.method === 'PROPFIND') {
      if (o.headers.Authorization !== 'Basic ' + Buffer.from('famille:pw-cal').toString('base64')) return { status: 401, text: async () => '' };
      return { status: 207, text: async () => `<multistatus><response><href>/famille/</href><resourcetype><collection/></resourcetype></response>${hasCal ? '<response><resourcetype><collection/><C:calendar/></resourcetype></response>' : ''}</multistatus>` };
    }
    if (o.method === 'MKCALENDAR') { hasCal = true; assert.match(o.body, /<D:displayname>Famille<\/D:displayname>/); return { status: 201 }; }
    return { status: 200 };
  };
  const args = { url: 'http://radicale:5232', user: 'famille', passwordFile: secretFile('pw-cal'), lang: 'fr', fetchImpl, wait: { delayMs: 0 } };
  assert.equal((await wireRadicale(args)).created, 1);
  assert.ok(calls.includes('MKCALENDAR /famille/famille/'));
  assert.equal((await wireRadicale(args)).created, 0, 'idempotent');
  await assert.rejects(wireRadicale({ ...args, passwordFile: secretFile('wrong') }), /refused the household account \(HTTP 401\)/);
});

test('actual: the server password is set once, by the box', async () => {
  let boot = false, sent = null;
  const fetchImpl = async (url, o = {}) => {
    const p = new URL(url).pathname;
    if (p === '/account/needs-bootstrap') return { ok: true, json: async () => ({ status: 'ok', data: { bootstrapped: boot } }) };
    if (p === '/account/bootstrap') { sent = JSON.parse(o.body).password; boot = true; return { ok: true, status: 200, json: async () => ({ status: 'ok', data: {} }) }; }
    return { status: 200 };
  };
  const args = { url: 'http://actual:5006', passwordFile: secretFile('pw-actual'), fetchImpl, wait: { delayMs: 0 } };
  assert.equal((await wireActual(args)).created, 1);
  assert.equal(sent, 'pw-actual');
  assert.equal((await wireActual(args)).created, 0, 'never changed afterwards');
});

test('config: blocks of applications installed later are added, the rest is left as it is', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxc-'));
  const cfg = path.join(d, 'hearthold.json'), extra = path.join(d, 'extra.json');
  fs.writeFileSync(cfg, JSON.stringify({ paperless: { url: 'http://paperless:8000', public_url: 'https://mine.example.org' }, triage: { enabled: true } }));
  fs.writeFileSync(extra, JSON.stringify({ paperless: { public_url: 'https://other' }, caldav: { url: 'http://radicale:5232/famille/' }, __proto__: { x: 1 } }));
  assert.deepEqual(mergeMissing({ configFile: cfg, extraFile: extra }).added, ['caldav']);
  const out = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  assert.equal(out.paperless.public_url, 'https://mine.example.org', 'existing blocks untouched');
  assert.equal(out.triage.enabled, true);
  assert.equal(out.caldav.url, 'http://radicale:5232/famille/');
  assert.deepEqual(mergeMissing({ configFile: cfg, extraFile: extra }).added, []);
  fs.rmSync(d, { recursive: true, force: true });
});

test('configuration: a new address of the box is followed, an address changed by hand is kept', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxu-'));
  const f = (n) => path.join(d, n), put = (n, o) => fs.writeFileSync(f(n), JSON.stringify(o)), get = (n) => JSON.parse(fs.readFileSync(f(n), 'utf8'));
  const run = () => mergeMissing({ configFile: f('cfg'), extraFile: f('extra'), writtenFile: f('written') });
  const urls = (ip) => ({ paperless: { public_url: `https://${ip}:8443` }, wallos: { db: '/w', public_url: `https://${ip}:8447` }, actual: { files: '/a', public_url: `https://${ip}:8446` } });
  put('cfg', { paperless: { url: 'http://paperless:8000', public_url: 'https://10.0.0.1:8443' }, wallos: { db: '/mine', public_url: 'https://subs.mine.org' }, actual: { files: '/a' } });
  put('extra', urls('10.0.0.2'));
  assert.deepEqual(run(), { added: [], moved: [] }, 'no record: nothing is guessed');
  assert.equal(get('cfg').paperless.public_url, 'https://10.0.0.1:8443');
  put('written', urls('10.0.0.1'));
  assert.deepEqual(run().moved, ['paperless']);
  const out = get('cfg');
  assert.deepEqual(out.paperless, { url: 'http://paperless:8000', public_url: 'https://10.0.0.2:8443' }, 'only the address changes');
  assert.deepEqual(out.wallos, { db: '/mine', public_url: 'https://subs.mine.org' }, 'changed by hand: kept');
  assert.equal(out.actual.public_url, undefined, 'removed by hand: not put back');
  assert.deepEqual(get('written'), urls('10.0.0.2'), 'the record follows');
  assert.deepEqual(run().moved, []);
  // Home screen: added, then its links follow the address and the applications, unless changed by hand.
  const home = (ip, n = 1) => ({ ...urls('10.0.0.2'), home: { enabled: true, public_url: `https://${ip}:8444`, links: [{ name: 'Papiers', url: `https://${ip}:8443` }, { name: 'Photos', url: `https://${ip}:8448` }].slice(0, n) } });
  put('extra', home('10.0.0.2')); assert.deepEqual(run().added, ['home']);
  put('extra', home('10.0.0.2', 2)); assert.deepEqual(run().moved, ['home']); assert.equal(get('cfg').home.links.length, 2);
  const mine = [{ name: 'Papiers', url: 'https://10.0.0.2:8443' }, { name: 'Photos', url: 'https://photos.mine.org' }, { name: 'École', url: 'https://ecole.example.org' }];
  put('cfg', { ...get('cfg'), home: { ...get('cfg').home, links: mine } });
  const next = home('10.0.0.8', 2); next.home.links.push({ name: 'Budget', url: 'https://10.0.0.8:8446' });
  put('extra', next); assert.deepEqual(run().moved, ['home']);
  assert.deepEqual(get('cfg').home.links, [{ name: 'Papiers', url: 'https://10.0.0.8:8443' }, mine[1], mine[2], { name: 'Budget', url: 'https://10.0.0.8:8446' }],
    'one link changed by hand does not hold back the others');
  put('extra', home('10.0.0.8', 1)); run();
  assert.deepEqual(get('cfg').home.links.map((l) => l.name), ['Papiers', 'Photos', 'École'], 'an application taken out takes its link away, not those of the family');
  put('cfg', { ...get('cfg'), home: { ...get('cfg').home, enabled: false, links: [] } });
  put('extra', home('10.0.0.9', 2)); assert.deepEqual(run().moved, ['home']);
  assert.deepEqual(get('cfg').home, { enabled: false, public_url: 'https://10.0.0.9:8444', links: [] }, 'turned off and emptied by hand: kept');
  put('extra', urls('10.0.0.3'));
  fs.writeFileSync(f('written'), '{"paperl');
  assert.deepEqual(run().moved, [], 'a damaged record changes nothing');
  fs.rmSync(d, { recursive: true, force: true });
});

test('check on a new box: no budget in Actual yet is not a failure, it says what to do', async () => {
  const { spawnSync } = await import('node:child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxk-'));
  fs.mkdirSync(path.join(d, 'user-files'));
  fs.writeFileSync(path.join(d, 'privacy.json'), JSON.stringify({ documents: { allowed_types: [], untyped: 'deny' } }));
  fs.writeFileSync(path.join(d, 'hearthold.json'), JSON.stringify({ actual: { files: path.join(d, 'user-files'), budget: null }, privacy: 'privacy.json' }));
  const cli = new URL('../src/cli.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'check', '--config', path.join(d, 'hearthold.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /^Budget: none in Actual yet\. Open Actual/m);
  fs.rmSync(d, { recursive: true, force: true });
});

test('Immich: household account, then a key that can only read assets; nothing is touched afterwards', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxi-')), pw = path.join(d, 'pw');
  fs.writeFileSync(pw, 'pw-immich\n');
  const st = { admin: null, onboarded: false, keys: [], calls: [] };
  const fetchImpl = async (url, { method = 'GET', body, headers = {} } = {}) => {
    const p = new URL(url).pathname, b = body && JSON.parse(body);
    const ok = (json, status = 200) => ({ ok: status < 300, status, json: async () => json });
    st.calls.push(`${method} ${p}`);
    if (p === '/api/server/ping') return ok({ res: 'pong' });
    if (p === '/api/server/config') return ok({ isInitialized: !!st.admin, isOnboarded: st.onboarded });
    if (p === '/api/auth/admin-sign-up') { st.admin = b; return ok({}, 201); }
    if (p === '/api/auth/login') return b.email === st.admin.email && b.password === st.admin.password ? ok({ accessToken: 'tok' }, 201) : ok({}, 401);
    if (headers.Authorization !== 'Bearer tok') return ok({}, 401);
    if (p === '/api/system-metadata/admin-onboarding') { st.onboarded = b.isOnboarded; return ok({}, 204); }
    if (p === '/api/api-keys') { st.keys.push(b); return ok({ secret: 'k'.repeat(40) }, 201); }
    return ok({});
  };
  const logs = [], args = { url: 'http://immich:2283', user: 'famille', passwordFile: pw, fetchImpl, log: (m) => logs.push(m), wait: { sleep: async () => {} } };
  assert.equal(await wireImmich(args), 'k'.repeat(40));
  assert.deepEqual(st.admin, { name: 'famille', email: 'famille@hearthold.invalid', password: 'pw-immich' });
  assert.deepEqual(st.keys, [{ name: 'hearthold', permissions: ['asset.read'] }]);
  assert.equal(st.onboarded, true);
  st.calls.length = 0;
  assert.equal(await wireImmich({ ...args, haveKey: true }), null);
  assert.ok(st.calls.every((c) => c.startsWith('GET ')), 'nothing written on a re-run');
  assert.equal(await wireImmich(args), 'k'.repeat(40), 'key file lost: a new one');
  st.admin.password = 'changed';
  assert.equal(await wireImmich(args), null, 'password changed: left alone');
  assert.match(logs.at(-1), /WARNING/);
  assert.ok(!logs.join().includes('pw-immich') && !logs.join().includes('kkkk'), 'no secret in the logs');
  fs.rmSync(d, { recursive: true, force: true });
});

test('Immich: the key of the inventory lives as long as the command', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxn-')), pw = path.join(d, 'pw'); fs.writeFileSync(pw, 'pw-immich\n');
  const st = { password: 'pw-immich', albums: [{ albumName: 'Vacances' }], keys: [{ id: '1', name: 'hearthold' }, { id: '2', name: 'hearthold-inventory' }], out: 0 }; let n = 2;
  const fetchImpl = async (url, { method, body, headers }) => {
    const p = new URL(url).pathname.slice(4), b = body && JSON.parse(body), ok = (json, status = 200) => ({ ok: status < 300, status, json: async () => json });
    if (p === '/auth/login') return b.password === st.password ? ok({ accessToken: 'tok' }, 201) : ok({}, 401);
    if (headers.Authorization !== 'Bearer tok') return ok({}, 401);
    if (p === '/auth/logout') { st.out++; return ok({}); }
    if (p === '/albums') { if (method === 'POST') st.albums.push(b); return ok(st.albums); }
    if (method === 'DELETE') { st.keys = st.keys.filter((k) => '/api-keys/' + k.id !== p); return ok({}, 204); }
    if (method === 'POST') { st.keys.push({ id: String(++n), ...b }); return ok({ secret: 'k'.repeat(40) }, 201); }
    return ok(st.keys);
  };
  const logs = [], args = { url: 'http://immich:2283', user: 'famille', passwordFile: pw, fetchImpl, log: (m) => logs.push(m) };
  assert.equal(await wireImmichInventory(args), 'k'.repeat(40));
  assert.deepEqual(st.keys, [{ id: '1', name: 'hearthold' }, { id: '3', name: 'hearthold-inventory', permissions: ['album.read', 'asset.read', 'asset.view'] }], 'the one left behind is gone, the one of the AI stays as it was');
  await wireImmichInventory(args); assert.deepEqual(st.albums.map((a) => a.albumName), ['Vacances', 'Inventaire'], 'made once');
  assert.equal(await wireImmichInventory({ ...args, done: true }), null); assert.deepEqual(st.keys.map((k) => k.name), ['hearthold']); assert.equal(st.out, 3);
  st.password = 'changed'; assert.equal(await wireImmichInventory(args), null); assert.match(logs.at(-1), /without photos|sans photos/);
  assert.ok(!logs.join().includes('kkkk') && !logs.join().includes('pw-immich'));
  fs.rmSync(d, { recursive: true, force: true });
});

test('Vaultwarden: « box invite » opens sign-up for one address, and says why when it cannot', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxv-')), token = path.join(d, 'token');
  fs.writeFileSync(token, 'vault-token\n');
  const invited = [];
  const answer = (status, cookie) => ({ ok: status < 300, status, headers: { get: (h) => (h === 'set-cookie' && cookie) || null } });
  let limited = false;
  const fetchImpl = async (url, { body, headers = {} } = {}) => {
    const p = new URL(url).pathname;
    if (p === '/alive') return answer(200);
    if (p === '/admin') return limited ? answer(429) : body === 'token=vault-token' ? answer(303, 'VW_ADMIN=jwt; HttpOnly; Path=/admin') : answer(401);
    if (headers.Cookie !== 'VW_ADMIN=jwt') return answer(401);
    const { email } = JSON.parse(body);
    if (invited.includes(email)) return answer(409);
    invited.push(email); return answer(200);
  };
  const logs = [], args = { url: 'http://vaultwarden:80', email: ' Lea@Example.org ', tokenFile: token, fetchImpl, log: (m) => logs.push(m), wait: { sleep: async () => {} } };
  await inviteToVault(args);
  assert.deepEqual(invited, ['lea@example.org']);
  await assert.rejects(inviteToVault(args), /already invited, or already has an account/);
  for (const email of ['', 'lea', 'lea@home', 'a b@example.org']) await assert.rejects(inviteToVault({ ...args, email }), /e-mail address is expected/);
  limited = true; await assert.rejects(inviteToVault(args), /too many invitations/); limited = false;
  fs.writeFileSync(token, 'other\n');
  await assert.rejects(inviteToVault(args), /refused the administration token/);
  assert.ok(!logs.join().includes('vault-token'), 'no secret in the logs');
  fs.rmSync(d, { recursive: true, force: true });
});

test('AdGuard: household account and settings for a home; a setting changed since is never touched', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bxg-')), pw = path.join(d, 'pw');
  fs.writeFileSync(pw, 'pw-adguard\n');
  const factory = { upstream_dns: ['https://cloudflare-dns.com/dns-query'], fallback_dns: [], ratelimit: 20 };
  const st = { account: null, dns: { ...factory }, writes: [], cut: null };
  const fetchImpl = async (url, { method = 'GET', body, headers = {} } = {}) => {
    const { port, pathname } = new URL(url), b = body && JSON.parse(body);
    const ok = (json) => ({ ok: true, status: 200, json: async () => json });
    if ((port === '3000') === !!st.account) throw new Error('connection refused');
    if (port === '3000') { if (pathname === '/control/install/configure') st.account = b; return pathname === '/control/status' ? { ok: false, status: 302 } : ok(); }
    if (headers.Authorization !== 'Basic ' + Buffer.from(`${st.account.username}:${st.account.password}`).toString('base64')) return { ok: false, status: 401 };
    if (pathname === st.cut) return { ok: false, status: 500 };
    if (method !== 'GET') st.writes.push([pathname, b]);
    if (pathname === '/control/dns_config') Object.assign(st.dns, b);
    return ok(st.dns);
  };
  const logs = [], args = { url: 'http://adguard:80', user: 'famille', passwordFile: pw, fetchImpl, log: (m) => logs.push(m), wait: { sleep: async () => {} }, resolves: async () => true };
  st.cut = '/control/querylog/config/update';
  await assert.rejects(wireAdguard(args), /HTTP 500/);
  st.cut = null; st.writes.length = 0;
  assert.deepEqual(await wireAdguard(args), { configured: true, resolves: true }, 'an installation cut half-way is finished by the next one');
  assert.deepEqual([st.account.username, st.account.password, st.account.dns.port], ['famille', 'pw-adguard', 53]);
  const sent = Object.fromEntries(st.writes);
  assert.ok(sent['/control/access/set'].allowed_clients.includes('192.168.0.0/16') && !sent['/control/access/set'].allowed_clients.includes('0.0.0.0/0'), 'local clients only');
  assert.equal(sent['/control/querylog/config/update'].interval, 24 * 3600 * 1000);
  assert.equal(st.dns.ratelimit, 0);
  assert.ok(st.dns.fallback_dns.length >= 1 && st.dns.bootstrap_dns.length >= 3, 'not a single provider');
  st.account = null; st.dns = { ...factory, ratelimit: 50 };
  assert.equal((await wireAdguard(args)).configured, true, 'a new version with other defaults is still set up');
  st.writes.length = 0; st.dns.upstream_dns = ['https://mine.example/dns-query'];
  assert.equal((await wireAdguard(args)).configured, false);
  assert.equal(st.writes.length, 0, 'the choices of the household are kept');
  await wireAdguard({ ...args, resolves: async () => { throw new Error('timeout'); } });
  assert.match(logs.at(-1), /WARNING.*Do not give it to your router/);
  st.account.password = 'changed';
  assert.deepEqual(await wireAdguard(args), { configured: false });
  assert.ok(!logs.join().includes('pw-adguard'), 'no secret in the logs');
  fs.rmSync(d, { recursive: true, force: true });
});

test('box remote: sign in, then the route to accept, then done', () => {
  const ip = '192.168.1.10', self = { PrimaryRoutes: null, AllowedIPs: ['100.64.0.1/32'] };
  const login = remoteSteps({ BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/abc123' }, ip);
  assert.match(login, /login\.tailscale\.com\/a\/abc123/); assert.ok(login.split('▀').length > 20, 'a QR code');
  assert.doesNotMatch(remoteSteps({ BackendState: 'NeedsLogin', AuthURL: 'https://evil.example/a' }, ip), /evil/);
  assert.match(remoteSteps({ BackendState: 'Starting' }, ip), /not ready yet \(Starting\)/);
  assert.match(remoteSteps({ BackendState: 'Running', Self: self }, ip), /Left to do.*tick 192\.168\.1\.10\/32/s);
  const done = remoteSteps({ BackendState: 'Running', Self: { ...self, PrimaryRoutes: [ip + '/32'], KeyExpiry: '2027-06-22T10:00:00Z' } }, ip);
  assert.match(done, /same addresses as at home/); assert.match(done, /signed out on 2027-06-22/); assert.doesNotMatch(done, /Left to do/);
});

test('box-wire deposit: only that setting changes, and nothing is allowed without the household screen', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-deposit-')), f = path.join(d, 'c.json');
  const start = { paperless: { url: 'http://p' }, home: { enabled: true, links: [] } };
  fs.writeFileSync(f, JSON.stringify(start));
  assert.deepEqual(setDeposit({ configFile: f, on: false }), { changed: false });
  assert.deepEqual(setDeposit({ configFile: f, on: true }), { changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { ...start, home: { ...start.home, deposit: true } });
  assert.match(fs.readFileSync(f, 'utf8'), /^ +"deposit": true/m, 'the line that the box command looks for');
  assert.deepEqual(setDeposit({ configFile: f, on: true }), { changed: false });
  assert.deepEqual(setDeposit({ configFile: f, on: false }), { changed: true });
  fs.writeFileSync(f, '{}');
  assert.deepEqual(setDeposit({ configFile: f, on: false }), { changed: false });
  assert.throws(() => setDeposit({ configFile: f, on: true }), /is off/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('box ai: the address, the model and the key are checked before anything is sent', () => {
  const ok = { url: 'https://api.example.com/v1', model: 'some-model', key: 'sk-test' };
  checkAi(ok); checkAi({ ...ok, url: 'http://192.168.1.20:11434/v1', key: '', atHome: true });
  for (const [bad, why] of [[{ url: 'x' }, /expected/], [{ url: 'https://me:pw@api.example.com/v1' }, /no key/], [{ url: 'https://api.example.com/v1?key=abc' }, /no key/],
    [{ url: 'http://localhost:11434/v1' }, /myself/], [{ url: 'http://127.0.0.1:11434/v1' }, /myself/], [{ url: 'http://api.example.com/v1' }, /https/],
    [{ atHome: true }, /not at home/], [{ model: '' }, /model/], [{ model: 'a b' }, /model/], [{ key: 'sk é' }, /key/]]) assert.throws(() => checkAi({ ...ok, ...bad }), why, JSON.stringify(bad));
});

test('box ai: one short question with a tool, and what is wrong told without the key', async () => {
  const ai = { url: 'https://api.example.com/v1', model: 'some-model', key: 'sk-very-secret' }, said = [], log = (m) => said.push(m);
  const answer = (message, status = 200) => async (url, o) => { answer.sent = { url, ...o }; return { ok: status < 300, status, text: async () => '', json: async () => ({ choices: [{ message }] }) }; };
  assert.deepEqual(await tryAi({ ...ai, log, fetchImpl: answer({ tool_calls: [{ id: '1', function: { name: 'hearthold_test', arguments: '{}' } }] }) }), { tools: true });
  assert.equal(answer.sent.url, 'https://api.example.com/v1/chat/completions'); assert.equal(answer.sent.headers.Authorization, 'Bearer sk-very-secret');
  assert.deepEqual(await tryAi({ ...ai, log, fetchImpl: answer({ content: 'Hello' }) }), { tools: false });
  assert.match(said.at(-1), /WARNING/);
  for (const [status, why] of [[401, /refused the key/], [403, /refused the key/], [404, /nothing at this address/], [400, /tools/], [429, /quota/], [500, /no usable answer/]])
    await assert.rejects(tryAi({ ...ai, log, fetchImpl: answer({}, status) }), (e) => why.test(e.message) && !e.message.includes(ai.key), String(status));
  assert.ok(!said.join().includes(ai.key));
});

test('box ai: a recent model of OpenAI, that wants another name for the limit, passes the trial too', async () => {
  const sent = [], picky = async (url, o) => { const b = JSON.parse(o.body); sent.push(b); return 'max_tokens' in b ? { ok: false, status: 400, text: async () => 'use max_completion_tokens' } : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'x' } }] }) }; };
  assert.deepEqual(await tryAi({ url: 'https://api.example.com/v1', model: 'm', fetchImpl: picky }), { tools: false }); assert.equal(sent.length, 2);
});

test('box ai: the configuration has no key, the rest stays, and off cuts everything that asks a model', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-ai-')), f = path.join(d, 'c.json'), read = () => JSON.parse(fs.readFileSync(f, 'utf8'));
  const start = { paperless: { url: 'http://p' }, home: { enabled: true, links: [] }, triage: { enabled: true } };
  fs.writeFileSync(f, JSON.stringify(start));
  setAi({ configFile: f, on: true, url: 'http://192.168.1.20:11434/v1', model: 'm', atHome: true });
  assert.deepEqual(read(), { ...start, llm: { url: 'http://192.168.1.20:11434/v1', model: 'm', at_home: true }, home: { ...start.home, assistant: true } });
  setAi({ configFile: f, on: true, url: 'https://api.example.com/v1', model: 'm2' });
  assert.deepEqual(read().llm, { url: 'https://api.example.com/v1', model: 'm2' }, '« at home » is said again for each address');
  setAi({ configFile: f, on: false });
  assert.deepEqual(read(), { ...start, home: { ...start.home, assistant: false }, triage: { enabled: false } });
  fs.writeFileSync(f, '{}');
  assert.throws(() => setAi({ configFile: f, on: true, url: 'https://api.example.com/v1', model: 'm' }), /is off/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('box-wire config: notifications are offered to a box made before them, a refusal by hand stays', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-notif-')), c = path.join(d, 'c.json'), x = path.join(d, 'x.json');
  fs.writeFileSync(x, JSON.stringify({ home: { enabled: true, links: [], notifications: true, timezone: 'Europe/Brussels' } }));
  const after = (home) => { fs.writeFileSync(c, JSON.stringify({ home })); mergeMissing({ configFile: c, extraFile: x }); return JSON.parse(fs.readFileSync(c, 'utf8')).home; };
  assert.deepEqual(after({ enabled: true, links: [] }), { enabled: true, links: [], notifications: true, timezone: 'Europe/Brussels' });
  assert.deepEqual(after({ enabled: true, links: [], notifications: false }), { enabled: true, links: [], notifications: false });
  fs.rmSync(d, { recursive: true, force: true });
});
