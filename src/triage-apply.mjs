// Applying a triage run to Paperless, and undoing it. Only with triage.write and a separate write token,
// only on the run named by its id, only on fields that are still empty, and only if the document has not
// changed since the proposal. Never a deletion, never a new type or correspondent.
import fs from 'node:fs';
import path from 'node:path';
import { clean } from './privacy.mjs';

const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

function runPath(stateDir, run) {
  if (!RUN_ID.test(String(run))) throw new Error('triage: the run id looks like 20261220-140126-e1ec (as printed by hearthold triage)');
  const file = path.join(stateDir, 'triage', run + '.json');
  if (!fs.existsSync(file)) throw new Error(`triage: no run ${run} in ${path.dirname(file)} (runs are deleted after triage.keep_runs_days)`);
  return file;
}

function saveRun(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const idOf = (map, name) => [...map].find(([, n]) => n === name)?.[0];
const cfValue = (doc, field) => (doc.custom_fields || []).find((x) => x.field === field)?.value ?? null;
const empty = (v) => v == null || v === '';

/** What a field holds now, in the terms of the proposal (names, dates, texts). */
function current(m, doc, field) {
  switch (field) {
    case 'title': return clean(doc.title, 200);
    case 'type': return doc.document_type == null ? null : m.types.get(doc.document_type) ?? '?';
    case 'correspondent': return doc.correspondent == null ? null : m.corr.get(doc.correspondent) ?? '?';
    case 'deadline': return m.deadline ? cfValue(doc, m.deadline) : '?';
    case 'deadline_label': return m.label ? cfValue(doc, m.label) : '?';
    default: return '?';
  }
}

/** The custom field of a proposal is on the document, even empty: the box puts the deadline on every new one. */
const carries = (m, doc, field) => (doc.custom_fields || []).some((x) => x.field === { deadline: m.deadline, deadline_label: m.label }[field]);

/** Add one field to a PATCH body; without a value, a custom field is taken off, or left there empty (`keep`). Returns a reason when it cannot be written. */
function setField(m, doc, body, field, value, keep = false) {
  const cf = () => (body.custom_fields ??= (doc.custom_fields || []).map((x) => ({ field: x.field, value: x.value })));
  const put = (id) => { const l = cf(), x = l.find((e) => e.field === id); if (x) x.value = value; else l.push({ field: id, value }); };
  switch (field) {
    case 'title': body.title = value; return null;
    case 'type': { if (value == null) { body.document_type = null; return null; } const id = idOf(m.types, value); if (id == null) return 'type no longer exists'; body.document_type = id; return null; }
    case 'correspondent': { if (value == null) { body.correspondent = null; return null; } const id = idOf(m.corr, value); if (id == null) return 'correspondent no longer exists'; body.correspondent = id; return null; }
    case 'deadline': case 'deadline_label': {
      const id = field === 'deadline' ? m.deadline : m.label;
      if (!id) return `custom field for ${field} not found`;
      if (value == null && !keep) body.custom_fields = cf().filter((e) => e.field !== id); else put(id);
      return null;
    }
    default: return 'unknown field';
  }
}

async function readRun(stateDir, run) {
  const file = runPath(stateDir, run);
  return { file, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

/**
 * Write the proposals of a run. `recap` receives the summary before the first write (no interactive confirmation:
 * naming the run is the confirmation). The audit gets ids and field names only; the values stay in the run file.
 */
export async function applyRun({ paperless, stateDir, run, write = false, audit = null, recap = () => {} }) {
  if (!write) throw new Error('triage.write is false: proposals are not written (see docs/triage.en.md)');
  const { file, data } = await readRun(stateDir, run);
  if (data.applied?.some((a) => !a.undone)) throw new Error(`run ${run} was already applied (hearthold triage --undo ${run} first)`);
  const proposals = data.proposals || [];
  const nf = proposals.reduce((n, p) => n + Object.keys(p.changes).length, 0);
  recap(`${nf} field(s) on ${proposals.length} document(s) to write from run ${run}; a field is written only if still empty and the document unchanged since the proposal.`);
  const m = await paperless.names(true);
  const applied = [], skipped = [];
  let failed = null;
  data.applied ||= [];
  try {
    for (const p of proposals) {
      const doc = await paperless.raw(p.id);
      if (!doc) { skipped.push({ id: p.id, reason: 'document not found' }); continue; }
      if (!p.modified || doc.modified !== p.modified) { skipped.push({ id: p.id, reason: 'changed since the proposal' }); continue; }
      const body = {}, fields = [];
      for (const [field, c] of Object.entries(p.changes)) {
        const now = current(m, doc, field);
        if (field === 'title' ? now !== c.before : !empty(now)) { skipped.push({ id: p.id, field, reason: 'no longer empty' }); continue; }
        const why = setField(m, doc, body, field, c.after);
        if (why) { skipped.push({ id: p.id, field, reason: why }); continue; }
        fields.push({ id: p.id, field, before: field === 'title' ? doc.title : null, after: c.after, ...(carries(m, doc, field) ? { held: true } : {}) });
      }
      if (!fields.length) continue;
      await paperless.patch(p.id, body); // re-checked `modified` just above: Paperless has no conditional write
      const done = fields.map((f) => ({ ...f, at: new Date().toISOString().slice(0, 19) }));
      applied.push(...done);
      data.applied.push(...done);
      saveRun(file, data); // after EACH write: if a later one fails, --undo still knows about this one
    }
  } catch (e) {
    failed = e.message;
    throw new Error(`${e.message} — ${applied.length} field(s) written before the error are recorded: hearthold triage --undo ${run} can put them back`);
  } finally {
    audit?.record({ tool: 'triage.apply', args: { run, written: applied.map((a) => `${a.id}:${a.field}`).join(' ') }, shown: [...new Set(applied.map((a) => a.id))],
      withheld: [...new Set(skipped.map((s) => s.id))], client: 'triage', ...(failed ? { error: failed } : {}) });
  }
  return { run, written: applied.length, documents: new Set(applied.map((a) => a.id)).size, applied, skipped };
}

/** Put back the original values of a run, field by field, only where the value is still the one Hearthold wrote. */
export async function undoRun({ paperless, stateDir, run, write = false, audit = null }) {
  if (!write) throw new Error('triage.write is false');
  const { file, data } = await readRun(stateDir, run);
  const todo = (data.applied || []).filter((a) => !a.undone);
  if (!todo.length) throw new Error(`run ${run}: nothing to undo`);
  const m = await paperless.names(true);
  const restored = [], skipped = [];
  let failed = null;
  try {
    for (const id of [...new Set(todo.map((a) => a.id))]) {
      const doc = await paperless.raw(id);
      if (!doc) { skipped.push({ id, reason: 'document not found' }); continue; }
      const body = {}, done = [];
      for (const a of todo.filter((x) => x.id === id)) {
        if (current(m, doc, a.field) !== a.after) { skipped.push({ id, field: a.field, reason: 'changed since the triage: left as it is' }); continue; }
        const why = setField(m, doc, body, a.field, a.field === 'title' ? a.before : null, a.held);
        if (why) { skipped.push({ id, field: a.field, reason: why }); continue; }
        done.push(a);
      }
      if (!done.length) continue;
      await paperless.patch(id, body);
      for (const a of done) { a.undone = new Date().toISOString().slice(0, 19); restored.push({ id, field: a.field }); }
      saveRun(file, data); // after each write, as for --apply
    }
  } catch (e) {
    failed = e.message;
    throw new Error(`${e.message} — ${restored.length} field(s) put back before the error are recorded; run --undo again for the rest`);
  } finally {
    audit?.record({ tool: 'triage.undo', args: { run, restored: restored.map((a) => `${a.id}:${a.field}`).join(' ') }, shown: [...new Set(restored.map((a) => a.id))],
      withheld: [...new Set(skipped.map((s) => s.id))], client: 'triage', ...(failed ? { error: failed } : {}) });
  }
  return { run, restored, skipped };
}

export function formatApply(r, verb = 'written') {
  const list = r.applied ?? r.restored;
  const L = [`Run ${r.run}: ${list.length} field(s) ${verb} on ${new Set(list.map((a) => a.id)).size} document(s).`];
  for (const a of list) L.push(`   #${a.id} ${a.field}`);
  if (r.skipped.length) L.push('Skipped:', ...r.skipped.map((s) => `   #${s.id}${s.field ? ` ${s.field}` : ''}: ${s.reason}`));
  return L.join('\n');
}
