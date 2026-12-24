import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';

const app = () => buildApp(loadConfig({ demo: true }), { log: () => {} });
const call = async (server, name, args = {}) => {
  const r = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return r.result;
};

test('initialize negotiates the protocol version', async () => {
  const { server } = app();
  const r = await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(r.result.protocolVersion, '2025-03-26');
  assert.ok(r.result.capabilities.tools);
  const r2 = await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(r2.result.protocolVersion, '2025-06-18');
});

test('notifications get no response, unknown methods an error', async () => {
  const { server } = app();
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const r = await server.handle({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
  assert.equal(r.error.code, -32601);
  const bad = await server.handle({ id: 4, method: 'ping' });
  assert.equal(bad.error.code, -32600);
});

test('batches are answered', async () => {
  const { server } = app();
  const r = await server.handle([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]);
  assert.equal(r.length, 1);
});

test('tools/list exposes the read-only tools', async () => {
  const { server } = app();
  const r = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const names = r.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['check_subscriptions', 'list_subscriptions', 'privacy_rules', 'read_document', 'search_documents', 'search_photos', 'spending_by_category', 'upcoming_deadlines', 'upcoming_events']);
  assert.ok(r.result.tools.every((t) => t.annotations.readOnlyHint));
});

test('subscriptions compared with the budget: the increase is found, the undeclared payee is only counted', async () => {
  const { server } = app();
  const r = (await call(server, 'check_subscriptions')).structuredContent;
  assert.deepEqual(r.price_increases.map((p) => [p.name, p.before, p.now]), [['Streaming vidéo', 11.99, 13.49]]);
  assert.equal(r.regular_payments_without_subscription.count, 1);
  assert.ok(!JSON.stringify(r).includes('Nuage'));
});

test('search hides confidential documents and says how many', async () => {
  const { server } = app();
  const r = await call(server, 'search_documents', { query: 'Banque du Rhône' });
  const ids = r.structuredContent.documents.map((d) => d.id);
  assert.ok(ids.includes(107));
  assert.ok(!ids.includes(202), 'bank statement must be withheld');
  assert.match(r.structuredContent.withheld, /1 document/);
});

test('recovery codes never come out, even untyped', async () => {
  const { server } = app();
  const r = await call(server, 'search_documents', { query: 'codes récupération' });
  assert.ok(!r.structuredContent.documents.some((d) => d.id === 205));
  const read = await call(server, 'read_document', { id: 205 });
  assert.ok(read.structuredContent.refused);
  assert.ok(!JSON.stringify(read).includes('usage unique'));
});

test('read_document masks numbers and refuses payslips', async () => {
  const { server } = app();
  const ok = await call(server, 'read_document', { id: 101 });
  assert.match(ok.structuredContent.text, /\[IBAN\]/);
  assert.doesNotMatch(ok.structuredContent.text, /FR76/);
  const no = await call(server, 'read_document', { id: 201 });
  assert.ok(no.structuredContent.refused);
  assert.ok(!JSON.stringify(no).includes('2 431'));
});

test('invalid arguments give a tool error, not a crash', async () => {
  const { server } = app();
  assert.equal((await call(server, 'read_document', { id: 'abc' })).isError, true);
  assert.equal((await call(server, 'read_document', {})).isError, true);
  assert.equal((await call(server, 'search_documents', { query: 'x', extra: 1 })).isError, true);
  assert.equal((await call(server, 'read_document', { id: 99999 })).isError, true);
  const r = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_everything' } });
  assert.equal(r.error.code, -32602);
});

test('deadlines merge documents and subscriptions; identity documents are date only', async () => {
  const { server } = app();
  const r = await call(server, 'upcoming_deadlines', { days: 90 });
  const d = r.structuredContent.deadlines;
  assert.ok(d.some((e) => e.source === 'subscriptions'));
  assert.ok(d.some((e) => e.document_id === 101));
  const id = d.find((e) => e.document_id === 204);
  assert.equal(id.source, 'documents (date only)');
  assert.ok(d.every((e, i) => i === 0 || d[i - 1].date <= e.date), 'sorted by date');
});

test('subscriptions with monthly total', async () => {
  const { server } = app();
  const r = await call(server, 'list_subscriptions');
  assert.equal(r.structuredContent.subscriptions.length, 6);
  assert.ok(r.structuredContent.total_per_month_eur > 100);
});

test('every call is audited, masked and without content', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-'));
  const cfg = loadConfig({ demo: true });
  cfg.audit.file = path.join(dir, 'audit.jsonl');
  const { server, audit } = buildApp(cfg, { log: () => {} });
  await call(server, 'search_documents', { query: 'FR76 3000 6000 0112 3456 7890 189' });
  await call(server, 'read_document', { id: 201 });
  const seen = audit.tail(10);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].withheld, [201]);
  assert.doesNotMatch(JSON.stringify(seen), /FR76 3000|2 431/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('demo budget: a hidden group masks all its categories, names included', async () => {
  const { server } = app();
  const r = await call(server, 'spending_by_category', { months: 2 });
  const text = r.content[0].text;
  for (const name of ['Santé', 'Pharmacie', 'Médecin']) assert.ok(!text.includes(name), `${name} never shown`);
  const out = JSON.parse(text);
  const masked = out.months[1].expenses_by_category.find((c) => c.category === '(masked)');
  assert.equal(masked.group, null);
  assert.equal(masked.budgeted, 70);
  assert.match(out.masked, /2 categories/);
  assert.ok(out.months[1].expenses_by_category.some((c) => c.category === 'Courses'));
});

test('demo: the Martin family members are defined, each with their own scope', async () => {
  const cfg = loadConfig({ demo: true });
  assert.deepEqual(cfg.household.members.map((m) => m.id), ['camille', 'dominique', 'sacha']);
  const { principals } = buildApp(cfg, { log: () => {} });
  const sacha = principals.find((p) => p.id === 'sacha');
  const r = await call(sacha.server, 'search_documents', { query: 'billets train' });
  assert.ok(JSON.parse(r.content[0].text).documents.some((d) => d.id === 105));
  const c = await call(principals.find((p) => p.id === 'camille').server, 'search_documents', { query: 'billets train' });
  assert.ok(!JSON.parse(c.content[0].text).documents.some((d) => d.id === 105));
});
