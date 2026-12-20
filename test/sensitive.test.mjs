import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { Policy } from '../src/privacy.mjs';
import { collectDeadlines } from '../src/tools.mjs';
import { addDays, today } from '../src/dates.mjs';

const demo = () => {
  const cfg = loadConfig({ demo: true });
  const app = buildApp(cfg, { log: () => {} });
  const call = async (name, args) => app.tools.find((t) => t.name === name).run(args);
  return { cfg, app, call };
};

test('a misfiled payslip (#112, type « Courrier ») is withheld from search, counted, and refused in reading', async () => {
  const { call } = demo();
  const r = await call('search_documents', { query: 'fiche de paie salaire' });
  assert.ok(!r.documents.some((d) => d.id === 112), 'not in the results');
  assert.ok(!JSON.stringify(r).includes('Atelier Lumière') && !JSON.stringify(r).includes('2 140'), 'nothing of it in the answer');
  assert.match(r.withheld, /confidential \(by type or content\)/);
  const before = await call('search_documents', { query: 'Atelier Lumière' });
  assert.ok(!before.documents.some((d) => d.id === 112));
  const read = await call('read_document', { id: 112 });
  assert.match(read.refused, /confidential/);
  assert.equal(read.text, undefined);
});

test('an ordinary letter still goes through', async () => {
  const { call } = demo();
  const r = await call('search_documents', { query: 'frais de tenue de compte' });
  assert.ok(r.documents.some((d) => d.id === 107), 'the bank letter about fees is not a bank statement');
  assert.ok((await call('read_document', { id: 107 })).text);
});

test('deadlines: a matching document keeps its date, never its title', async () => {
  const policy = new Policy({ documents: { allowed_types: ['Courrier'], date_only_types: ["Pièce d'identité"] } });
  const d = addDays(today(), 10);
  const documents = { withDeadlines: async () => [
    { id: 1, type: 'Courrier', title: 'Relevé de compte décembre', deadline: d, content: '', link: 'l1' },
    { id: 2, type: "Pièce d'identité", title: 'Passeport', deadline: d, content: 'Arrêt de travail joint', link: 'l2' },
    { id: 3, type: 'Courrier', title: 'Résiliation box', deadline: d, content: 'Votre contrat prend fin.', link: 'l3' },
  ] };
  const ev = await collectDeadlines({ documents, policy }, today(), addDays(today(), 30));
  const by = Object.fromEntries(ev.map((e) => [e.document_id, e]));
  assert.equal(by[1].title, 'Deadline : confidential document');
  assert.equal(by[2].title, 'Deadline : confidential document', 'date-only types too');
  assert.equal(by[3].title, 'Résiliation box');
  assert.ok(!JSON.stringify(ev).includes('Relevé') && !JSON.stringify(ev).includes('Passeport'));
});

test('patterns: accents and case ignored, on the title, the text or the search excerpt; configurable; refused types unchanged', () => {
  const p = new Policy({ documents: { allowed_types: ['Courrier'] } });
  for (const s of ['BULLETIN DE SALAIRE', 'releve de compte', 'Relevé De Carte', 'ORDONNANCE du Dr', 'Arret de travail', 'Payslip', 'bank statement'])
    assert.equal(p.classify({ type: 'Courrier', title: s, content: '' }).reason, 'sensitive content', s);
  assert.equal(p.classify({ type: 'Courrier', title: 'Courrier', content: '', highlight: 'votre bulletin de paie' }).sensitive, true, 'search excerpt');
  assert.equal(p.classify({ type: 'Courrier', title: 'x', content: 'Compte-rendu opératoire' }).sensitive, true);
  assert.equal(p.classify({ type: 'Courrier', title: 'Courrier banque', content: 'Nouvelles conditions' }).show, true);
  assert.equal(p.classify({ type: 'Santé', title: 'Ordonnance', content: '' }).reason, 'type not allowed');
  const custom = new Policy({ documents: { allowed_types: ['Courrier'], sensitive_patterns: ['dossier prud.?hom'] } });
  assert.equal(custom.classify({ type: 'Courrier', title: 'Dossier prud\'homal', content: '' }).sensitive, true);
  assert.equal(custom.classify({ type: 'Courrier', title: 'Bulletin de salaire', content: '' }).show, true, 'the list replaces the defaults');
  assert.throws(() => new Policy({ documents: { sensitive_patterns: ['('] } }), /sensitive_patterns/);
  assert.match(p.describe().withheld_by_content, /patterns/);
});

test('trusted_types: payslips shared on purpose are readable, a misfiled one stays withheld', async () => {
  const cfg = loadConfig({ demo: true });
  cfg.policy = new Policy({ ...cfg.privacy, documents: { ...cfg.privacy.documents, allowed_types: [...cfg.privacy.documents.allowed_types, 'Fiche de paie'], trusted_types: ['Fiche de paie'] } });
  const app = buildApp(cfg, { log: () => {} });
  const call = async (name, args) => app.tools.find((t) => t.name === name).run(args);
  const read = await call('read_document', { id: 201 });
  assert.match(read.text, /Net à payer/);
  assert.match(read.text, /\[NIR\]/, 'still masked');
  assert.match((await call('read_document', { id: 112 })).refused, /confidential/, 'the Courrier one is still caught');
  const only = new Policy({ documents: { allowed_types: ['Courrier'], trusted_types: ['Fiche de paie'] } });
  assert.equal(only.classify({ type: 'Fiche de paie', title: 'x', content: '' }).show, false, 'trusted but not allowed: still withheld');
  assert.equal(only.trusted.size, 0);
  assert.equal(new Policy({ documents: { allowed_types: ['Fiche de paie'], trusted_types: ['Fiche de paie'] } }).classify({ type: 'Fiche de paie', title: 'Codes de récupération', content: '' }).reason, 'secret', 'block_patterns still apply');
});
