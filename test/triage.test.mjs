import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Policy } from '../src/privacy.mjs';
import { Audit } from '../src/audit.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { Llm, LlmRefused, checkLlmUrl, isLocalHost } from '../src/llm.mjs';
import { parseTriage, runTriage, validate, formatTriage } from '../src/triage.mjs';
import { addDays, today } from '../src/dates.mjs';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { FakeLlm } from '../src/triage.mjs';

const TYPES = [{ id: 1, name: 'Facture' }, { id: 2, name: 'Santé' }, { id: 3, name: "Pièce d'identité" }, { id: 4, name: 'Courrier' }];
const CORR = [{ id: 10, name: 'Volt Énergie' }, { id: 11, name: 'Dr Exemple' }, { id: 12, name: 'Banque Pivoine' }, { id: 13, name: 'Cabinet Avocat' }];
const policy = new Policy({ documents: { allowed_types: ['Facture', 'Courrier'], date_only_types: ["Pièce d'identité"], deadline_field: 'Échéance' } });

/** A fake Paperless: every method other than GET throws, so nothing can ever be written. */
function paperless(docs, { methods = [] } = {}) {
  const page = (results) => ({ ok: true, status: 200, json: async () => ({ count: results.length, next: null, results }) });
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    methods.push(method);
    if (method !== 'GET') throw new Error(`write attempted on Paperless: ${method}`);
    const u = new URL(url), q = u.searchParams;
    if (u.pathname.endsWith('/document_types/')) return page(TYPES);
    if (u.pathname.endsWith('/correspondents/')) return page(CORR);
    if (u.pathname.endsWith('/custom_fields/')) return page([{ id: 7, name: 'Échéance' }]);
    if (u.pathname.endsWith('/tags/')) return page([]);
    const one = u.pathname.match(/\/documents\/(\d+)\/$/);
    if (one) { const d = docs.find((x) => x.id === Number(one[1])); return d ? { ok: true, status: 200, json: async () => d } : { ok: false, status: 404 }; }
    if (q.get('document_type__id__in')) { const ids = q.get('document_type__id__in').split(',').map(Number); return page(docs.filter((d) => ids.includes(d.document_type)).map((d) => ({ correspondent: d.correspondent }))); }
    const since = Date.parse(q.get('added__gt'));
    return page(docs.filter((d) => Date.parse(d.added) > since).sort((a, b) => Date.parse(a.added) - Date.parse(b.added)).map(({ content, ...d }) => d));
  };
  return new Paperless({ url: 'http://paperless:8000', token: 't' }, policy, fetchImpl);
}

let n = 0;
const doc = (o) => ({ id: ++n + 100, title: 'Scan 0001', document_type: null, correspondent: null, created: today(), added: `${today()}T0${(n % 9) + 1}:00:00Z`, modified: null,
  custom_fields: [], original_file_name: null, content: 'Volt Énergie facture électricité, à régler avant le 15/01.', ...o });

/** A fake model that records what it is sent. */
function model(answer = () => ({})) {
  const sent = [];
  return { sent, async complete(messages) { const u = JSON.parse(messages[1].content); sent.push(u); return { json: answer(u), usage: { input: 100, output: 20 } }; } };
}
const T = (o = {}) => parseTriage({ enabled: true, ...o });

test('llm: local hosts, http refused with a key to a remote host, warning without', () => {
  for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.9', 'nas.local', 'ollama', '::1']) assert.ok(isLocalHost(h), h);
  for (const h of ['api.mistral.ai', '8.8.8.8', '172.32.0.1', '192.169.1.1']) assert.ok(!isLocalHost(h), h);
  assert.throws(() => checkLlmUrl('http://api.example.com/v1', { hasKey: true }), /plain http/);
  assert.match(checkLlmUrl('http://api.example.com/v1').warning, /unencrypted/);
  assert.equal(checkLlmUrl('http://ollama:11434/v1', { hasKey: true }).warning, null);
  assert.equal(checkLlmUrl('https://api.example.com/v1/').url, 'https://api.example.com/v1/chat/completions');
  assert.throws(() => checkLlmUrl('https://u:p@api.example.com/v1'), /not in the URL/);
  assert.throws(() => new Llm({ url: 'https://x.example/v1', model: 'm', demo: true }), /demo mode never calls/);
  assert.throws(() => new Llm({ url: 'https://x.example/v1' }), /no default model/);
});

test('llm: 401, 403 and 429 stop at once; 5xx and time-outs get one retry; 400 drops response_format', async () => {
  const run = async (statuses) => {
    const calls = [];
    const llm = new Llm({ url: 'https://x.example/v1', model: 'm', key: 'k' }, async (u, o) => {
      calls.push(JSON.parse(o.body));
      const s = statuses[calls.length - 1] ?? 200;
      if (s === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }
      return { ok: s < 300, status: s, text: async () => 'bad request', json: async () => ({ choices: [{ message: { content: '```json\n{"type":"Facture"}\n```' } }], usage: { prompt_tokens: 50, completion_tokens: 5 } }) };
    });
    try { return { r: await llm.complete([{ role: 'user', content: 'x' }]), calls }; } catch (e) { return { e, calls }; }
  };
  for (const s of [401, 403, 429]) { const { e, calls } = await run([s]); assert.ok(e instanceof LlmRefused, String(s)); assert.equal(calls.length, 1); }
  assert.deepEqual((await run([503])).r.json, { type: 'Facture' });
  assert.match((await run([503, 502])).e.message, /HTTP 502/);
  assert.equal((await run(['timeout', 200])).calls.length, 2);
  assert.match((await run(['timeout', 'timeout'])).e.message, /timed out/);
  const { r, calls } = await run([400]);
  assert.ok(calls[0].response_format && !calls[1].response_format);
  assert.deepEqual(r.usage, { input: 50, output: 5 });
});

test('privacy: refused, date-only, secrets, never_send and untyped documents never reach the model; text is masked', async () => {
  const docs = [doc({ document_type: 2, title: 'Compte-rendu', correspondent: 11 }), doc({ document_type: 3, title: 'Carte' }),
    doc({ document_type: 1, content: 'Vos codes de récupération : 1234-5678' }), doc({ document_type: 4, content: 'Bulletin de salaire de novembre' }),
    doc({ document_type: null, title: 'Scan 0002' }), doc({ document_type: 1, content: 'Volt Énergie, prélèvement sur FR76 3000 6000 0112 3456 7890 189 avant le 15/01.' })];
  const methods = [], m = model();
  const r = await runTriage({ documents: paperless(docs, { methods }), policy, triage: T(), llm: m });
  assert.equal(m.sent.length, 1, 'only the invoice');
  const body = JSON.stringify(m.sent[0]);
  assert.ok(!body.includes('FR76') && body.includes('[IBAN]'), 'masked');
  assert.deepEqual(r.not_sent.map((x) => x.reason), ['type not allowed', 'date-only type', 'looks like secrets (block_patterns)', 'sensitive content (privacy.documents.sensitive_patterns)', 'no type (triage.untyped is "deny")']);
  assert.equal(r.not_sent[0].title, null, 'title of a refused type withheld');
  assert.equal(r.untyped_not_sent, 1);
  assert.match(formatTriage(r, T()), /1 document\(s\) without a type were not sent: .*triage\.untyped to "send"/);
  assert.ok(methods.every((x) => x === 'GET'));
  const m2 = model();
  await runTriage({ documents: paperless(docs), policy, triage: T({ untyped: 'send' }), llm: m2 });
  assert.equal(m2.sent.length, 2, 'untyped sent only when asked');
});

test('correspondents: only those linked to an allowed type are offered; excluded ones never', async () => {
  const docs = [doc({ document_type: 2, correspondent: 11 }), doc({ document_type: 1, correspondent: 10 }), doc({ document_type: 4, correspondent: 13 }),
    doc({ document_type: 1, title: 'Scan 0009', correspondent: null })];
  const m = model();
  await runTriage({ documents: paperless(docs), policy, triage: T({ exclude_correspondents: ['cabinet avocat'] }), llm: m });
  for (const u of m.sent) {
    assert.ok(!JSON.stringify(u).includes('Dr Exemple'), 'a correspondent seen only on health papers is never sent');
    if (u.correspondents) assert.deepEqual(u.correspondents, ['Volt Énergie']);
    if (u.types) assert.deepEqual(u.types, ['Courrier', 'Facture']);
  }
  assert.ok(m.sent.some((u) => u.correspondents));
});

test('validation: names from the lists only, plausible dates, clean titles, unknown keys ignored', () => {
  const lists = { types: ['Facture'], correspondents: ['Volt Énergie'] };
  const asked = ['title', 'type', 'correspondent', 'deadline', 'deadline_label'];
  const ok = validate({ title: 'Facture électricité décembre', type: 'facture', correspondent: 'volt energie', deadline: addDays(today(), 20), deadline_label: 'Paiement', owner: 3 }, asked, lists, policy);
  assert.deepEqual(ok.changes, { title: 'Facture électricité décembre', type: 'Facture', correspondent: 'Volt Énergie', deadline: addDays(today(), 20), deadline_label: 'Paiement' });
  const bad = validate({ title: 'voir https://evil.example', type: 'Santé', correspondent: 'Nouveau SA', deadline: '2099-01-01', deadline_label: 'x' }, asked, lists, policy);
  assert.deepEqual(bad.changes, {});
  assert.equal(bad.rejected.length, 5);
  assert.match(validate({ title: 'IBAN FR76 3000 6000 0112 3456 7890 189' }, ['title'], lists, policy).rejected[0], /identifier/);
  assert.deepEqual(validate({ deadline_label: 'Paiement' }, ['deadline', 'deadline_label'], lists, policy).changes, {}, 'a label alone means nothing');
  assert.match(validate(null, asked, lists, policy).rejected[0], /not a JSON object/);
  assert.equal(validate({ deadline: '2026-02-30' }, ['deadline'], lists, policy).rejected.length, 1);
});

test('caps and cursor: a limit of 2 on 5 documents leaves 3 for the next run; refused documents are not re-evaluated', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-'));
  const docs = [doc({ document_type: 2 }), ...[1, 2, 3, 4, 5].map(() => doc({ document_type: 1 }))];
  const src = paperless(docs);
  const audit = new Audit(path.join(dir, 'audit.jsonl'), policy);
  const t = T({ max_docs_per_day: 2 });
  const m = model((u) => ({ title: 'Facture électricité', correspondent: 'Volt Énergie' }));
  const r1 = await runTriage({ documents: src, policy, triage: t, llm: m, stateDir: dir, audit });
  assert.equal(r1.calls, 2);
  assert.equal(r1.remaining, 3);
  assert.match(r1.stopped, /2 documents/);
  assert.equal(r1.proposals.length, 2);
  assert.equal((fs.statSync(r1.file).mode & 0o777).toString(8), process.platform === 'win32' ? (fs.statSync(r1.file).mode & 0o777).toString(8) : '600');
  // Next day: the 3 others, and the health document (already marked processed) is not looked at again.
  const tomorrow = new Date(Date.now() + 864e5);
  const r2 = await runTriage({ documents: src, policy, triage: T({ max_docs_per_day: 20 }), llm: m, stateDir: dir, audit, now: tomorrow });
  assert.equal(r2.calls, 3);
  assert.equal(r2.not_sent.length, 0);
  assert.equal(r2.remaining, 0);
  const r3 = await runTriage({ documents: src, policy, triage: T(), llm: m, stateDir: dir, audit, now: tomorrow });
  assert.equal(r3.calls, 0);
  // Same day as r1: the daily counter is kept.
  fs.writeFileSync(path.join(dir, 'triage', 'state.json'), JSON.stringify({ cursor: null, day: today(), docs: 2, tokens: 0 }));
  assert.equal((await runTriage({ documents: src, policy, triage: t, llm: m, stateDir: dir })).calls, 0);
  // Token cap, checked before the call.
  fs.rmSync(path.join(dir, 'triage', 'state.json'));
  const r4 = await runTriage({ documents: src, policy, triage: T({ max_tokens_per_day: 1000 }), llm: m, stateDir: dir });
  assert.match(r4.stopped, /tokens/);
  // Audit: identifiers only; values and titles stay in the run file.
  const lines = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8');
  assert.ok(!lines.includes('Facture électricité') && !lines.includes('Volt'));
  assert.deepEqual(JSON.parse(lines.split('\n')[0]).shown, [docs[1].id, docs[2].id]);
  assert.ok(JSON.parse(fs.readFileSync(r1.file, 'utf8')).proposals[0].changes.title);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a refused key stops the run and keeps the document for later; old run files are purged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-'));
  fs.mkdirSync(path.join(dir, 'triage'), { recursive: true });
  const old = path.join(dir, 'triage', '20260101-000000-abcd.json');
  fs.writeFileSync(old, '{}');
  fs.utimesSync(old, new Date('2026-01-01'), new Date('2026-01-01'));
  const docs = [doc({ document_type: 1 }), doc({ document_type: 1 })];
  const llm = { async complete() { throw new LlmRefused('the model provider refused the key (HTTP 401)'); } };
  const r = await runTriage({ documents: paperless(docs), policy, triage: T(), llm, stateDir: dir });
  assert.ok(r.refused);
  assert.equal(r.remaining, 2);
  assert.equal(r.purged, 1);
  assert.ok(!fs.existsSync(old));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'triage', 'state.json'), 'utf8')).cursor, null, 'cursor not advanced');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('configuration: defaults, validation; payslips and the like come from privacy.documents.sensitive_patterns', () => {
  const t = parseTriage();
  assert.equal(t.enabled, false);
  assert.equal(t.untyped, 'deny');
  for (const s of ['Bulletin de salaire', 'Relevé de compte', 'Ordonnance', "Avis d'arrêt de travail", 'Payslip', 'Bank statement']) assert.ok(policy.isSensitive(s), s);
  assert.ok(t.neverSend.some((re) => re.test('Votre mot de passe provisoire')), 'never_send keeps its own additions');
  assert.throws(() => parseTriage({ untyped: 'allow' }), /untyped/);
  assert.throws(() => parseTriage({ fields: ['owner'] }), /fields/);
  assert.throws(() => parseTriage({ never_send: ['('] }), /never_send/);
  assert.throws(() => parseTriage({ price_per_mtok: { input: 1 } }), /price_per_mtok/);
  for (const s of ['Scan 0001', 'IMG_4512', '20261218', 'Document 3', 'numérisation 12-12']) assert.ok(t.generic.some((re) => re.test(s)), s);
  assert.ok(!t.generic.some((re) => re.test('Facture électricité')));
});

test('demo: proposals from a fake model, no network at all', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network used in demo'); };
  try {
    const cfg = loadConfig({ demo: true });
    assert.equal(cfg.triage.enabled, true);
    const { sources, audit } = buildApp(cfg, { log: () => {} });
    const r = await runTriage({ documents: sources.documents, policy: cfg.policy, triage: cfg.triage, llm: new FakeLlm(), audit });
    assert.deepEqual(r.proposals.map((p) => p.id).sort(), [110, 113]);
    assert.equal(r.proposals.find((p) => p.id === 110).changes.correspondent.after, 'Ménagerie Express');
    assert.deepEqual(r.not_sent.map((x) => x.id).sort(), [111, 112]);
    assert.equal(r.file, null, 'nothing saved in demo');
  } finally { globalThis.fetch = real; }
});

test('an excluded correspondent never leaves: not as the correspondent, not in its title or text', async () => {
  const docs = [doc({ document_type: 1, correspondent: 13, title: 'Scan 0042', content: 'CABINET AVOCAT — honoraires, à régler avant le 15/01. Cabinet  Avocat, Lyon.' }),
    doc({ document_type: 1, correspondent: 13, title: 'Note Cabinet Avocat 0001', content: 'Courrier.' })];
  const m = model();
  await runTriage({ documents: paperless(docs), policy, triage: T({ exclude_correspondents: ['Cabinet Avocat'] }), llm: m });
  assert.equal(m.sent.length, 2);
  for (const u of m.sent) {
    assert.doesNotMatch(JSON.stringify(u), /avocat/i);
    assert.equal(u.document.correspondent, null);
  }
  assert.match(m.sent[0].document.text, /\[CORRESPONDENT\]/);
  const kept = model();
  await runTriage({ documents: paperless([doc({ document_type: 1, correspondent: 10, title: 'Scan 0043' })]), policy, triage: T(), llm: kept });
  assert.equal(kept.sent[0].document.correspondent, 'Volt Énergie', 'other correspondents are still sent');
});
