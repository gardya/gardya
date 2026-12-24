import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFolder, formatFolder, FOLDERS } from '../src/folder.mjs';
import { buildTools } from '../src/tools.mjs';
import { Policy } from '../src/privacy.mjs';

const TODAY = '2026-12-24';
let n = 0;
const d = (title, created, o = {}) => ({ id: ++n, title, type: null, correspondent: null, tags: [], created, deadline: null, link: `https://p/${n}`, ...o });
const FISCAL = "Fiscal (avis d'impôt, IFU)";
const get = (f, label) => f.items.find((i) => i.label.startsWith(label));

test('folder: ready, incomplete, missing and too old', () => {
  const f = buildFolder('location', [
    d("Carte d'identité Camille", '2017-01-01', { deadline: '2026-01-01' }), d('Passeport Camille', '2020-01-01', { deadline: '2030-01-01' }),
    d('Bulletin de salaire novembre', '2026-11-30'), d('Scan', '2026-10-31', { type: 'Fiche de paie' }), d('Bulletin de paie janvier', '2026-01-31'),
    d('Avis d’impôt sur le revenu 2026', '2026-08-01', { type: FISCAL }), d('Taxe foncière 2026', '2026-09-20', { type: FISCAL }), d('Quittance de loyer', '2026-05-01')], { today: TODAY });
  assert.deepEqual(get(f, "Pièce d'identité").papers.map((p) => p.title), ['Passeport Camille'], 'the expired card is left out');
  assert.equal(get(f, 'Fiches de paie').status, 'partial'); assert.equal(get(f, 'Fiches de paie').papers.length, 2, 'by title or by type, recent ones only');
  assert.deepEqual(get(f, "Avis d'impôt").papers.map((p) => p.title), ['Avis d’impôt sur le revenu 2026'], 'the property tax has the same type');
  assert.equal(get(f, 'Contrat de travail').status, 'missing');
  assert.equal(get(f, 'Justificatif').status, 'missing'); // the property tax is 3 months and 4 days old
  assert.match(formatFolder(f), /✗ Justificatif de domicile : introuvable\n\s+trop ancien : 2026-09-20 {2}Taxe foncière 2026/);
});

test('folder: papers of one person, by title or tag; shared ones stay', () => {
  const f = buildFolder('location', [d('Passeport', '2024-01-01', { tags: ['Camille'] }), d('Passeport Camilleri', '2025-01-01'), d('Quittance', '2026-12-01')], { person: 'camille', today: TODAY });
  assert.deepEqual(get(f, "Pièce d'identité").papers.map((p) => p.title), ['Passeport']);
  assert.equal(get(f, 'Justificatif').status, 'ok');
});

test('folder: taxes, by year', () => {
  const docs = [d('Reçu fiscal don 2026', '2027-02-01'), d('Reçu fiscal don 2025', '2026-02-01'), d('Reçu fiscal association', '2027-01-15'), d('Abandon de poste', '2026-05-01'), d("Avis d'impôt 2026", '2026-08-01')];
  const f = buildFolder('impots', docs, { today: '2027-04-10' });
  assert.match(f.title, /revenus 2026$/);
  assert.deepEqual(get(f, 'Dons').papers.map((p) => p.title), ['Reçu fiscal don 2026', 'Reçu fiscal association']);
  assert.equal(get(f, "Avis d'impôt").status, 'ok'); assert.equal(get(f, 'Garde').status, 'none');
  assert.throws(() => buildFolder('impots', docs, { year: 'x' }), /--year/);
  assert.throws(() => buildFolder('autre', docs), /unknown folder/);
});

test('folder: never a tool of the AI', () => {
  const tools = buildTools({ documents: {}, subscriptions: null, policy: new Policy({}), audit: { record() {} } });
  assert.ok(!tools.some((t) => /folder|dossier/i.test(t.name + t.description)));
  assert.deepEqual(Object.keys(FOLDERS), ['location', 'pret', 'impots']);
});
