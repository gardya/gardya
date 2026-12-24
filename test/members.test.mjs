import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { createHttpServer } from '../src/http.mjs';
import { parseMembers, scopeSources, owners, ambiguities } from '../src/members.mjs';
import { Policy } from '../src/privacy.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { buildTools } from '../src/tools.mjs';

// The fictional Martin family: Camille, Dominique and their child Sacha.
const MEMBERS = [
  { id: 'camille', name: 'Camille', paperless_tags: ['Camille'], calendars: ['Camille'], subscription_payers: ['Camille'], photo_owners: ['u-camille'] },
  { id: 'dominique', name: 'Dominique', paperless_tags: ['Dominique'], accounts: ['Compte Dominique'], subscription_payers: ['Dominique'], photo_owners: ['u-dominique'] },
  { id: 'sacha', paperless_tags: ['Sacha'] },
];
const SHARED = { paperless_tags: ['Commun'], calendars: ['Famille'], accounts: ['Compte joint Banque Pivoine'] };

function demo({ unassigned } = {}) {
  const cfg = loadConfig({ demo: true });
  cfg.household = parseMembers(MEMBERS, SHARED, unassigned);
  const entries = [];
  const app = buildApp(cfg, { log: () => {} });
  app.audit.record = (e) => { entries.push(e); return e; };
  const as = (id) => app.principals.find((p) => p.id === id);
  const call = async (id, name, args = {}) => {
    const r = await as(id).server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    return r.result;
  };
  return { cfg, app, call, entries, as };
}
const json = (r) => JSON.parse(r.content[0].text);

test('members: settings are validated', () => {
  assert.throws(() => parseMembers([{ id: 'Camille' }]), /a-z, 0-9/);
  assert.throws(() => parseMembers([{ id: 'a'.repeat(33) }]), /1 to 32/);
  assert.throws(() => parseMembers([{ id: 'x' }, { id: 'x' }]), /used twice/);
  assert.throws(() => parseMembers([{ id: 'x', paperless_tag: ['A'] }]), /unknown setting "paperless_tag"/);
  assert.throws(() => parseMembers([{ id: 'x', paperless_owners: ['3'] }]), /integers/);
  assert.throws(() => parseMembers([{ id: 'x', calendars: 'Camille' }]), /list of names/);
  assert.throws(() => parseMembers([], {}, 'open'), /members_unassigned/);
  assert.throws(() => parseMembers([], { id: 'x' }), /unknown setting "id"/);
  const h = parseMembers([{ id: 'x', paperless_owners: [3], paperless_tags: ['Élise'] }], { paperless_tags: ['Commun'] });
  assert.equal(h.unassigned, 'hidden', 'deny by default');
  assert.deepEqual(owners(h, 'document', { owner: 3, tags: [] }), { shared: false, members: ['x'] });
  assert.deepEqual(owners(h, 'document', { owner: null, tags: ['elise'] }), { shared: false, members: ['x'] }, 'names compared without accents or case');
  assert.deepEqual(owners(h, 'document', { owner: 3, tags: ['Commun'] }), { shared: true, members: [] }, 'explicit sharing wins');
});

test('a member does not get another member\'s document, through any tool', async () => {
  const { call } = demo();
  // 105 is Sacha's train ticket: an allowed type, with a deadline. 103 is Dominique's tax notice.
  const s = json(await call('camille', 'search_documents', { query: 'billets train Marseille' }));
  assert.ok(!s.documents.some((d) => d.id === 105));
  const avis = json(await call('camille', 'search_documents', { query: 'avis' })).documents.map((d) => d.id);
  assert.ok(avis.includes(104) && !avis.includes(103), 'the shared property tax, not Dominique\'s tax notice');
  assert.match((await call('camille', 'read_document', { id: 103 })).content[0].text, /not found/, 'indistinguishable from a missing one');
  assert.match((await call('camille', 'read_document', { id: 105 })).content[0].text, /not found/);
  const dl = json(await call('camille', 'upcoming_deadlines', { days: 90 }));
  assert.ok(!dl.deadlines.some((e) => e.document_id === 105 || /Streaming|Salle de sport/.test(e.title)));
  assert.ok(dl.deadlines.some((e) => e.document_id === 101), 'shared contract');
  assert.ok(dl.deadlines.some((e) => e.document_id === 204), 'her own identity card (date only, rules still apply)');
  assert.equal(dl.deadlines.find((e) => e.document_id === 204).source, 'documents (date only)');
  // Sacha sees the ticket, and nothing of Camille's
  assert.ok(json(await call('sacha', 'search_documents', { query: 'billets train' })).documents.some((d) => d.id === 105));
  assert.ok(!json(await call('sacha', 'upcoming_deadlines', { days: 120 })).deadlines.some((e) => e.document_id === 204 || e.document_id === 106));
  // The household sees everything, as before
  assert.ok(json(await call(null, 'search_documents', { query: 'avis' })).documents.some((d) => d.id === 103));
});

test('scope first, privacy rules second: a member\'s own confidential document stays withheld', async () => {
  const { call } = demo();
  const r = await call('camille', 'read_document', { id: 204 });
  assert.match(json(r).refused, /confidential/);
  const health = json(await call('camille', 'search_documents', { query: 'cardiologie' }));
  assert.equal(health.documents.length, 0);
  assert.match(health.withheld, /1 document/);
  assert.equal(json(await call('dominique', 'search_documents', { query: 'cardiologie' })).withheld, undefined, 'not even counted for another member');
});

test('data assigned to nobody: hidden from members by default, shared on request', async () => {
  const hidden = demo();
  assert.ok(!json(await hidden.call('camille', 'search_documents', { query: 'scan' })).documents.some((d) => d.id === 109));
  assert.ok(!json(await hidden.call('camille', 'list_subscriptions')).subscriptions.some((s) => s.name === 'Antivirus famille'));
  const open = demo({ unassigned: 'shared' });
  assert.ok(json(await open.call('camille', 'search_documents', { query: 'scan' })).documents.some((d) => d.id === 109));
  assert.ok(json(await open.call('camille', 'list_subscriptions')).subscriptions.some((s) => s.name === 'Antivirus famille'));
  assert.ok(!json(await open.call('camille', 'list_subscriptions')).subscriptions.some((s) => s.name === 'Streaming vidéo'), 'still not another member\'s');
});

test('subscriptions, budget, calendar and photos are narrowed too', async () => {
  const { call } = demo();
  assert.deepEqual(json(await call('camille', 'list_subscriptions')).subscriptions.map((s) => s.name).sort(), ['Assurance habitation', 'Box internet', 'Forfait mobile x2']);
  const cam = json(await call('camille', 'spending_by_category', { months: 2 })).months[1];
  assert.ok(!cam.expenses_by_category.some((c) => c.category === 'Sport'), 'Dominique\'s own account');
  assert.ok(cam.expenses_by_category.some((c) => c.category === 'Courses'), 'joint account, shared');
  assert.ok(cam.expenses_by_category.every((c) => c.budgeted === null), 'household budget assigned to nobody: hidden');
  assert.ok(json(await call('dominique', 'spending_by_category', { months: 2 })).months[1].expenses_by_category.some((c) => c.category === 'Sport'));
  const ev = json(await call('camille', 'upcoming_events', { days: 30 }));
  assert.ok(ev.events.every((e) => ['Camille', 'Famille'].includes(e.calendar)));
  assert.ok(ev.events.some((e) => e.calendar === 'Camille' && e.busy), 'her private appointment is still « busy »');
  assert.equal(ev.tasks.length, 0, 'tasks of the unassigned Maison calendar hidden');
  assert.ok(!json(await call('dominique', 'upcoming_events', { days: 30 })).events.some((e) => e.calendar === 'Camille'));
  const ph = json(await call('camille', 'search_photos', { query: 'beach' }));
  assert.equal(ph.photos.length, 0, 'both beach photos are Dominique\'s');
  assert.equal(json(await call('dominique', 'search_photos', { query: 'beach' })).photos.length, 2);
});

test('the audit log says who called', async () => {
  const { call, entries } = demo();
  await call('camille', 'list_subscriptions');
  await call(null, 'list_subscriptions');
  assert.deepEqual(entries.map((e) => e.client), ['camille', 'household']);
});

test('a member can only write reminders to a named calendar they can see', async () => {
  const h = parseMembers(MEMBERS, SHARED);
  const writes = [];
  const cal = (writeCalendar) => ({ write: true, writeCalendar, link: null, events: async () => [], tasks: async () => [], createReminder: async (a) => { writes.push(a); return { uid: 'u', calendar: writeCalendar }; } });
  const tools = (c, id) => buildTools({ ...scopeSources({ calendar: c }, h, id), policy: new Policy({}), audit: { record: () => {} } });
  assert.ok(tools(cal('Famille'), 'camille').some((t) => t.name === 'create_reminder'));
  assert.ok(!tools(cal('Camille'), 'dominique').some((t) => t.name === 'create_reminder'));
  assert.ok(!tools(cal(null), 'camille').some((t) => t.name === 'create_reminder'), 'no named calendar: no writing for members');
  await assert.rejects(scopeSources({ calendar: cal('Camille') }, h, 'dominique').calendar.createReminder({}), /disabled/);
  assert.equal(writes.length, 0);
});

test('the scope fails closed: a source it does not know refuses to start', () => {
  const h = parseMembers(MEMBERS, SHARED);
  assert.throws(() => scopeSources({ policy: new Policy({}), mail: { list: async () => [] } }, h, 'camille'), /source "mail" has no member scope/);
  const s = scopeSources({ policy: new Policy({}), documents: null, mail: null }, h, 'camille');
  assert.deepEqual(Object.keys(s), ['policy'], 'nothing passed on that was not wrapped');
});

test('search: another member\'s document changes nothing in the answer, fallback included', async () => {
  // Sacha's ticket (105) contains « Lyon » and « Marseille »; the shared contract (101) only « Lyon ».
  const withIt = demo();
  const without = demo();
  without.app.sources.documents.docs = without.app.sources.documents.docs.filter((d) => d.id !== 105);
  for (const query of ['Lyon Marseille', 'billets train', 'Marseille']) {
    const a = await withIt.call('camille', 'search_documents', { query });
    const b = await without.call('camille', 'search_documents', { query });
    assert.deepEqual(json(a), json(b), `same answer for « ${query} »`);
  }
  const r = json(await withIt.call('camille', 'search_documents', { query: 'Lyon Marseille' }));
  assert.equal(r.matching, 'any word', 'describes what Camille sees');
  assert.ok(r.documents.some((d) => d.id === 101), 'her shared document matching part of the words');
  assert.equal(json(await withIt.call('sacha', 'search_documents', { query: 'Lyon Marseille' })).matching, 'all words');
});

test('an ambiguous name assigns nothing: two calendars called « Perso », two accounts with the same name', async () => {
  const logs = [];
  const url = (p) => new URL(`https://cal.example.org/${p}/`);
  const cal = {
    link: null, write: true, writeCalendar: 'Perso',
    calendars: async () => [{ name: 'Perso', url: url('camille/perso') }, { name: 'Perso', url: url('dominique/perso') }, { name: 'Famille', url: url('famille') }],
    events: async () => [{ calendar: 'Perso', calendar_path: 'camille/perso', title: 'A', date: '2027-01-01' }, { calendar: 'Perso', calendar_path: 'dominique/perso', title: 'B', date: '2027-01-02' },
      { calendar: 'Famille', calendar_path: 'famille', title: 'C', date: '2027-01-03' }],
    tasks: async () => [], createReminder: async () => ({ uid: 'u', calendar: 'Perso' }),
  };
  const fin = { snapshot: async () => ({ budget: 'b', currency: 'EUR', rows: [{ month: '2027-01', category: 'X', account: 'Compte', account_id: 'a1', amount: -100 }, { month: '2027-01', category: 'Y', account: 'Compte', account_id: 'a2', amount: -200 }],
    accounts: [{ id: 'a1', name: 'Compte', balance: 1 }, { id: 'a2', name: 'Compte', balance: 2 }] }) };
  const byName = parseMembers([{ id: 'camille', calendars: ['Perso'], accounts: ['Compte'] }], { calendars: ['Famille'] });
  const s = scopeSources({ policy: new Policy({}), calendar: cal, finances: fin }, byName, 'camille', { log: (m) => logs.push(m) });
  assert.deepEqual((await s.calendar.events()).map((e) => e.title), ['C'], 'neither « Perso »: only the shared calendar');
  assert.deepEqual((await s.finances.snapshot()).rows, []);
  assert.deepEqual((await s.finances.snapshot()).accounts, []);
  assert.equal(logs.filter((m) => /"perso" names 2/.test(m)).length, 1, 'warned once');
  await assert.rejects(s.calendar.createReminder({}), /disabled/);
  const byPath = parseMembers([{ id: 'camille', calendars: ['camille/perso'] }]);
  assert.deepEqual((await scopeSources({ policy: new Policy({}), calendar: cal }, byPath, 'camille').calendar.events()).map((e) => e.title), ['A'], 'a path is never ambiguous');
  const w = await ambiguities({ calendar: cal, finances: fin });
  assert.equal(w.length, 2);
  assert.match(w[0], /2 calendars are named "perso"/);
  assert.match(w[1], /2 Actual accounts are named "compte"/);
});

// --- HTTP: one token per member, one calendar key per member ---------------------------------------------

const T = { household: 'h'.repeat(40), cal: 'c'.repeat(40), camille: 'k'.repeat(40), camilleCal: 'q'.repeat(40), sacha: 's'.repeat(40) };
let srv, base;
before(async () => {
  const { cfg, app, as } = demo();
  const m = (id, token, calendarToken = null) => ({ id, server: as(id).server, sources: as(id).sources, token, calendarToken });
  srv = createHttpServer({ server: app.server, sources: app.sources, token: T.household, calendarToken: T.cal, cfg,
    members: [m('camille', T.camille, T.camilleCal), m('sacha', T.sacha)] });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const ask = async (token, name, args = {}) => {
  const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  return r.status === 200 ? json((await r.json()).result) : r.status;
};

test('HTTP: each token reaches its own scope', async () => {
  assert.ok((await ask(T.household, 'search_documents', { query: 'avis' })).documents.some((d) => d.id === 103));
  const cam = (await ask(T.camille, 'search_documents', { query: 'avis' })).documents.map((d) => d.id);
  assert.ok(cam.includes(104) && !cam.includes(103));
  assert.ok((await ask(T.sacha, 'search_documents', { query: 'billets train' })).documents.some((d) => d.id === 105));
  assert.equal(await ask('x'.repeat(40), 'privacy_rules'), 401);
  assert.equal(await ask(T.camilleCal, 'privacy_rules'), 401, 'a calendar key is not an MCP token');
});

test('HTTP: calendar feed per member, never the household one with a member key', async () => {
  const feed = async (key) => { const r = await fetch(`${base}/calendar.ics?key=${key}`); return r.status === 200 ? r.text() : r.status; };
  const all = await feed(T.cal), cam = await feed(T.camilleCal);
  assert.match(all, /Billets de train/);
  assert.doesNotMatch(cam, /Billets de train|Streaming|Salle de sport/);
  assert.match(cam, /documents\/101\/details/, 'the shared contract');
  assert.doesNotMatch(cam, /documents\/105\//);
  assert.equal(await feed(T.camille), 401, 'an MCP token is not a calendar key');
  assert.equal(await feed(T.sacha), 401, 'no calendar key for Sacha: no feed');
});

test('HTTP: member tokens must be long and all different', () => {
  const { cfg, app, as } = demo();
  const m = (id, token, calendarToken) => ({ id, server: as(id).server, sources: as(id).sources, token, calendarToken });
  const make = (members) => createHttpServer({ server: app.server, sources: app.sources, token: T.household, calendarToken: T.cal, cfg, members });
  assert.throws(() => make([m('camille', 'short')]), /camille: an access token of 32/);
  assert.throws(() => make([m('camille', T.camille, 'short')]), /calendar key/);
  assert.throws(() => make([m('camille', T.household)]), /different/);
  assert.throws(() => make([m('camille', T.camille), m('sacha', T.camille)]), /different/);
  assert.throws(() => make([m('camille', T.camille, T.cal)]), /different/);
});

// --- Documents of a real Paperless server (fake one here), whose tags may not all be readable ---------------

async function fakePaperless(t, { docs, tags }) {
  const s = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    const page = (l) => {
      const n = Number(u.searchParams.get('page_size')), k = Number(u.searchParams.get('page') || 1);
      const next = new URL(u.pathname + u.search, `http://${q.headers.host}`); next.searchParams.set('page', k + 1);
      return { count: l.length, results: l.slice((k - 1) * n, k * n), next: k * n < l.length ? next.href : null };
    };
    const one = /^\/api\/documents\/(\d+)\/$/.exec(u.pathname);
    const o = one ? docs.find((d) => d.id === Number(one[1])) : page({ '/api/documents/': docs, '/api/tags/': tags || [], '/api/custom_fields/': [{ id: 7, name: 'Échéance' }] }[u.pathname] || []);
    r.writeHead(!o ? 404 : u.pathname === '/api/tags/' && !tags ? 500 : 200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o ?? {}));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  const policy = new Policy({ documents: { deadline_field: 'Échéance' } });
  const documents = new Paperless({ url: `http://127.0.0.1:${s.address().port}`, token: 'x' }, policy);
  const scoped = (unassigned) => scopeSources({ policy, documents }, parseMembers([{ id: 'camille', paperless_tags: ['Camille'] }, { id: 'dominique', paperless_tags: ['Dominique'] }], {}, unassigned), 'camille').documents;
  return Object.assign(scoped, { warnings: () => ambiguities({ documents }) });
}
const paper = (id, ...tags) => ({ id, title: `papier ${id}`, tags, content: 'facture', custom_fields: [{ field: 7, value: '2027-01-05' }] });
const CAMILLE = { id: 1, name: 'Camille' }, DOMINIQUE = { id: 2, name: 'Dominique' };

test('a tag that cannot be read never makes a document everybody\'s', async (t) => {
  const docs = [paper(100, 2), paper(10, 1), paper(20)];
  const ids = async (d) => [(await d.search('facture')).documents, await d.withDeadlines()].map((l) => l.map((x) => x.id));
  for (const [tags, seen] of [[[CAMILLE, DOMINIQUE], [10, 20]], [[CAMILLE], [10, 20]], [null, [20]]]) {
    const p = await fakePaperless(t, { docs, tags }), d = p('shared');
    assert.match((await p.warnings()).join() || 'none', tags?.length === 2 ? /^none$/ : tags ? /^1 Paperless document has a tag/ : /^2 Paperless documents have a tag/);
    assert.deepEqual(await ids(d), [seen, seen]);
    assert.equal(await d.document(100), null);
  }
});

test('search: a member finds their papers behind those of the others', async (t) => {
  const others = Array.from({ length: 250 }, (_, i) => paper(1000 + i, 2));
  const d = (await fakePaperless(t, { docs: [...others, paper(10, 1)], tags: [CAMILLE, DOMINIQUE] }))('hidden');
  const r = await d.search('facture');
  assert.deepEqual([r.total, r.documents.map((x) => x.id)], [1, [10]]);
  const many = (await fakePaperless(t, { docs: Array.from({ length: 80 }, (_, i) => paper(i + 1, 1)), tags: [CAMILLE] }))('hidden');
  assert.equal((await many.search('facture')).documents.length, 30);
});

test('two accounts or calendars with a name given to somebody: not shared with the others', async () => {
  const cfg = parseMembers([{ id: 'camille' }, { id: 'dominique', accounts: ['Compte'], calendars: ['Perso'] }], {}, 'shared');
  const finances = { snapshot: async () => ({ rows: [{ account: 'Compte', amount: -1 }, { account: 'Livret', amount: -2 }], accounts: [{ id: 'a', name: 'Compte' }, { id: 'b', name: 'Compte' }, { id: 'c', name: 'Livret' }, { id: 'd', name: 'Livret' }] }) };
  const calendar = { events: async () => [{ calendar: 'Perso', calendar_path: 'a/perso', title: 'A' }, { calendar: 'Perso', calendar_path: 'b/perso', title: 'B' }, { calendar: 'École', title: 'C' }] };
  const s = scopeSources({ policy: new Policy({}), finances, calendar }, cfg, 'camille');
  assert.deepEqual((await s.finances.snapshot()).accounts.map((a) => a.name), ['Livret', 'Livret'], 'given to nobody: shared, as asked');
  assert.deepEqual((await s.finances.snapshot()).rows.map((r) => r.account), ['Livret']);
  assert.deepEqual((await s.calendar.events()).map((e) => e.title), ['C']);
});
