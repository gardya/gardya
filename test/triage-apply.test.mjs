import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Policy } from '../src/privacy.mjs';
import { Audit } from '../src/audit.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { parseTriage, runTriage } from '../src/triage.mjs';
import { applyRun, undoRun, formatApply } from '../src/triage-apply.mjs';
import { addDays, today } from '../src/dates.mjs';

const policy = new Policy({ documents: { allowed_types: ['Facture'], deadline_field: 'Échéance', deadline_label_field: 'Objet' } });
const DUE = addDays(today(), 20);

/** A Paperless kept in memory: GET and PATCH only (a DELETE, POST or PUT throws), every write recorded. */
function store() {
  const docs = new Map([
    [1, { id: 1, title: 'Scan 0001', document_type: null, correspondent: null, custom_fields: [{ field: 9, value: 'autre' }], content: 'Volt Énergie facture, à régler avant le 15/01.' }],
    [2, { id: 2, title: 'IMG_0002', document_type: 1, correspondent: null, custom_fields: [{ field: 7, value: null }], content: 'Volt Énergie facture.' }],
    [3, { id: 3, title: 'Scan 0003', document_type: 1, correspondent: null, custom_fields: [], content: 'Volt Énergie facture.' }],
  ]);
  let clock = 0;
  for (const d of docs.values()) Object.assign(d, { created: today(), added: `${today()}T0${d.id}:00:00Z`, modified: `m${clock++}`, original_file_name: null });
  const events = [];
  const page = (results) => ({ ok: true, status: 200, json: async () => ({ count: results.length, next: null, results }) });
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const u = new URL(url), q = u.searchParams;
    const one = u.pathname.match(/\/documents\/(\d+)\/$/);
    if (method === 'PATCH' && one) {
      const d = docs.get(Number(one[1])), body = JSON.parse(opts.body);
      events.push({ patch: d.id, body });
      Object.assign(d, body, { modified: `m${clock++}` });
      return { ok: true, status: 200, json: async () => d };
    }
    if (method !== 'GET') throw new Error(`unexpected ${method}`);
    if (u.pathname.endsWith('/document_types/')) return page([{ id: 1, name: 'Facture' }, { id: 2, name: 'Santé' }]);
    if (u.pathname.endsWith('/correspondents/')) return page([{ id: 10, name: 'Volt Énergie' }]);
    if (u.pathname.endsWith('/custom_fields/')) return page([{ id: 7, name: 'Échéance' }, { id: 8, name: 'Objet' }, { id: 9, name: 'Note' }]);
    if (u.pathname.endsWith('/tags/')) return page([]);
    if (one) { const d = docs.get(Number(one[1])); return d ? { ok: true, status: 200, json: async () => structuredClone(d) } : { ok: false, status: 404 }; }
    if (q.get('document_type__id__in')) return page([{ correspondent: 10 }]);
    return page([...docs.values()].filter((d) => Date.parse(d.added) > Date.parse(q.get('added__gt'))).map(({ content, ...d }) => structuredClone(d)));
  };
  const pl = () => new Paperless({ url: 'http://paperless:8000', token: 't' }, policy, fetchImpl);
  return { docs, events, pl };
}

const answer = { async complete(messages) {
  const u = JSON.parse(messages[1].content), out = {};
  for (const f of u.fields) out[f] = { title: 'Facture électricité Volt', type: 'Facture', correspondent: 'Volt Énergie', deadline: DUE, deadline_label: 'Paiement' }[f];
  return { json: out, usage: null };
} };

async function proposed() {
  const s = store();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-'));
  const audit = new Audit(path.join(dir, 'audit.jsonl'), policy);
  const r = await runTriage({ documents: s.pl(), policy, triage: parseTriage({ enabled: true, untyped: 'send', write: true }), llm: answer, stateDir: dir });
  return { ...s, dir, audit, run: r.run, r };
}

test('apply: summary first, then only the empty fields, in one PATCH per document; nothing created or deleted', async () => {
  const { docs, events, pl, dir, audit, run, r } = await proposed();
  assert.equal(r.proposals.length, 3);
  const recaps = [];
  const a = await applyRun({ paperless: pl(), stateDir: dir, run, write: true, audit, recap: (m) => { recaps.push(m); events.push({ recap: m }); } });
  assert.match(recaps[0], /^13 field\(s\) on 3 document\(s\)/);
  assert.ok(events[0].recap, 'summary printed before the first write');
  assert.equal(events.filter((e) => e.patch).length, 3);
  assert.deepEqual(docs.get(1), { ...docs.get(1), title: 'Facture électricité Volt', document_type: 1, correspondent: 10 });
  assert.deepEqual(docs.get(1).custom_fields, [{ field: 9, value: 'autre' }, { field: 7, value: DUE }, { field: 8, value: 'Paiement' }], 'other custom fields kept');
  assert.equal(a.written, 13);
  assert.match(formatApply(a), /13 field\(s\) written on 3 document\(s\)/);
  // Audit: ids and field names, never a value.
  const line = fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8');
  assert.ok(!line.includes('Volt') && !line.includes('Facture') && !line.includes(DUE));
  assert.match(line, /"1:title/);
  await assert.rejects(applyRun({ paperless: pl(), stateDir: dir, run, write: true }), /already applied/);
});

test('apply skips a document changed since the proposal and a field filled in the meantime', async () => {
  const { docs, events, pl, dir, run } = await proposed();
  docs.get(1).modified = 'edited by hand';
  docs.get(2).correspondent = 10; // filled, and the document unchanged as far as `modified` says
  const a = await applyRun({ paperless: pl(), stateDir: dir, run, write: true });
  assert.ok(a.skipped.some((s) => s.id === 1 && s.reason === 'changed since the proposal'));
  assert.ok(a.skipped.some((s) => s.id === 2 && s.field === 'correspondent' && s.reason === 'no longer empty'));
  assert.equal(docs.get(1).title, 'Scan 0001');
  assert.equal(docs.get(2).title, 'Facture électricité Volt');
  assert.ok(!events.some((e) => e.patch === 1));
});

test('apply refuses without triage.write, and refuses a run id that is not one', async () => {
  const { events, pl, dir, run } = await proposed();
  await assert.rejects(applyRun({ paperless: pl(), stateDir: dir, run }), /triage.write is false/);
  await assert.rejects(applyRun({ paperless: pl(), stateDir: dir, run: '../../etc/passwd', write: true }), /run id/);
  await assert.rejects(applyRun({ paperless: pl(), stateDir: dir, run: '20200101-000000-abcd', write: true }), /no run/);
  assert.equal(events.length, 0);
});

test('undo puts back exactly what was there, and leaves alone a field changed since', async () => {
  const { docs, pl, dir, audit, run } = await proposed();
  const before = structuredClone([...docs.values()].map(({ modified, ...d }) => d));
  await applyRun({ paperless: pl(), stateDir: dir, run, write: true });
  docs.get(3).title = 'Renamed by hand';
  const u = await undoRun({ paperless: pl(), stateDir: dir, run, write: true, audit });
  assert.ok(u.skipped.some((s) => s.id === 3 && s.field === 'title' && /left as it is/.test(s.reason)));
  const after = [...docs.values()].map(({ modified, ...d }) => d);
  assert.deepEqual(after[0], before[0], 'document 1 back to its original state, other custom field included');
  assert.deepEqual(after[1], before[1], 'an empty deadline is empty again, not taken off');
  assert.equal(after[2].title, 'Renamed by hand');
  assert.equal(after[2].correspondent, null);
  const twice = await undoRun({ paperless: pl(), stateDir: dir, run, write: true });
  assert.equal(twice.restored.length, 0, 'the hand-renamed title stays as it is');
  await assert.rejects(applyRun({ paperless: pl(), stateDir: dir, run, write: true }), /already applied/, 'not re-applied while a field is still Hearthold\'s');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a write that fails half-way: what was written is recorded, audited, and can be undone', async () => {
  const { docs, pl, dir, audit, run } = await proposed();
  const original = structuredClone(docs.get(1));
  const p = pl();
  let n = 0;
  const patch = p.patch.bind(p);
  p.patch = async (id, body) => { if (++n === 2) throw new Error('Paperless HTTP 502 on write'); return patch(id, body); };
  await assert.rejects(applyRun({ paperless: p, stateDir: dir, run, write: true, audit }), /502.*5 field\(s\) written before the error are recorded/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'triage', run + '.json'), 'utf8'));
  assert.deepEqual([...new Set(saved.applied.map((a) => a.id))], [1], 'the first document is recorded');
  const entry = JSON.parse(fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').trim().split('\n').at(-1));
  assert.equal(entry.tool, 'triage.apply');
  assert.deepEqual(entry.shown, [1]);
  assert.match(entry.error, /502/);
  const u = await undoRun({ paperless: pl(), stateDir: dir, run, write: true });
  assert.equal(u.restored.length, 5);
  const { modified, ...now } = docs.get(1);
  const { modified: m0, ...was } = original;
  assert.deepEqual(now, was, 'document 1 back to its original state');
  fs.rmSync(dir, { recursive: true, force: true });
});
