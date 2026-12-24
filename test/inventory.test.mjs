import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Policy } from '../src/privacy.mjs';
import { parseDossiers, planDossier, writeDossier, formatDossier } from '../src/dossier.mjs';
import { readPrice, isPurchase, inventoryCsv } from '../src/inventory.mjs';
import { zipEntries, zipRead } from '../src/zip.mjs';

const doc = (id, title, created, content = '', o = {}) => ({ id, title, type: 'Facture', created, content, correspondent: 'Magasin', owner: null, tags: [], deadline: null, deadline_label: null, link: `https://p.example/${id}`, ...o });
const DOCS = [
  doc(1, 'Facture lave-linge', '2025-01-20', 'Sous-total 499,17\nTVA 99,83\nTotal TTC : 599,00 €', { deadline: '2030-01-20', deadline_label: 'Fin de la garantie (5 ans)' }),
  doc(2, 'Vélo de Sacha', '2026-03-31', 'TOTAL 1 249,90 €', { deadline: '2026-05-01', deadline_label: 'Paiement' }),
  doc(3, 'Notice lave-linge', '2025-01-20', '', { type: 'Notice / information' }), doc(4, 'Facture entretien chaudière', '2026-01-01'),
  doc(5, 'Facture ordinateur', '2024-02-29', 'illisible', { correspondent: '=HYPERLINK("x")' }), doc(6, 'Facture électricité', '2026-01-01'),
  doc(7, 'Bague, expertise', '2020-01-01', '', { type: 'Privé' }),
];
const documents = { inventory: async () => DOCS.map((d) => ({ ...d, content: '' })), document: async (id) => DOCS.find((d) => d.id === id) ?? null, download: async (id) => ({ data: Buffer.from(`%PDF ${id}`), mime: 'application/pdf' }) };
const plan = () => planDossier({ documents, policy: new Policy({ documents: { allowed_types: ['Facture', 'Notice / information'] } }), dossier: parseDossiers().get('inventaire'), today: '2026-12-24' });

test('inventory: the price is the total written on the invoice, or nothing', () => {
  const cases = { 'Total TTC : 1 299,00 €': 1299, 'TOTAL T.T.C 1.299,00': 1299, 'Net à payer 89.90 EUR': 89.9, 'Total HT 100,00\nTotal TVA 20,00\nMontant total TTC 120,00': 120, 'Sous-total 45,00': null,
    'Total 10,00\nTotal 20,00': null, 'Total 59,90 Total 59,90': 59.9, 'Lave-linge 9 kg, 549,00 € TTC.': 549, 'Total TTC\n599,00': null, 'Total 12': null, '': null, 'Total TTC 0,00': null, 'Total 1\u202f050,50 €': 1050.5 };
  for (const [text, price] of Object.entries(cases)) assert.equal(readPrice(text), price, text);
  assert.equal(readPrice(undefined), null);
});

test('inventory: proofs of purchase only', () => {
  const yes = (title, type = null) => isPurchase({ title, type });
  assert.ok(yes('Facture four') && yes('Four Bosch', 'Facture') && yes('Ticket de caisse perceuse') && yes('Reçu canapé'));
  assert.ok(!yes('Notice four') && !yes('Facture réparation vélo') && !yes('Location ordinateur', 'Facture') && !yes('Devis meubles', 'Facture'));
});

test('inventory: objects by category, warranty from Paperless or estimated, the rules still apply', async () => {
  const p = await plan(), items = Object.fromEntries(p.lines.flatMap((l) => l.found.map((d) => [d.id, d.item])));
  assert.deepEqual(items, {
    1: { bought: '2025-01-20', price: 599, warranty: '2030-01-20', warranty_estimated: false },
    2: { bought: '2026-03-31', price: 1249.9, warranty: '2028-03-31', warranty_estimated: true },
    5: { bought: '2024-02-29', price: null, warranty: '2026-02-28', warranty_estimated: true } });
  assert.deepEqual(p.lines.flatMap((l) => l.withheld.map((w) => w.id)), [7]);
  const text = formatDossier(p, null);
  assert.match(text, /Facture lave-linge\n +599\.00 \(to check\), warranty until 2030-01-20\n/);
  assert.match(text, /3 proof\(s\) of purchase, 1 without a price read\./);
  assert.match(text, /price not read, warranty until 2026-02-28 \(estimated\)/);
});

test('inventory: the ZIP holds the invoices and a table that no spreadsheet runs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-inv-')), file = path.join(dir, 'i.zip');
  await writeDossier({ documents, plan: await plan(), file });
  const zip = fs.readFileSync(file), names = zipEntries(zip);
  assert.equal(names.length, 4); assert.ok(names.includes('inventaire.csv'));
  const csv = String(zipRead(zip, 'inventaire.csv'));
  assert.match(csv, /^\ufeff"Catégorie";"Objet"/);
  assert.match(csv, /"Électroménager";"Facture lave-linge";"Magasin";"2025-01-20";"599,00";"2030-01-20";"notée dans Paperless";"01 - Électroménager - 2025-01-20\.pdf";/);
  assert.match(csv, /;"'=HYPERLINK\(""x""\)";/);
  assert.equal(inventoryCsv({ lines: [] }).split('\r\n').length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
