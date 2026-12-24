import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Policy } from '../src/privacy.mjs';
import { parseDossiers, planDossier, writeDossier, formatDossier } from '../src/dossier.mjs';
import { readPrice, isPurchase, inventoryCsv, placePhotos, addPhotos } from '../src/inventory.mjs';
import { ImmichAlbum } from '../src/connectors/immich-album.mjs';
import { loadConfig } from '../src/config.mjs';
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

const photo = (id, text, o = {}) => ({ id, type: 'IMAGE', ownerId: 'u1', localDateTime: '2026-05-01T10:00:00.000Z', visibility: 'timeline', exifInfo: { description: text, latitude: 48.1 }, ...o });
const immich = (assets, calls = []) => new ImmichAlbum({ url: 'http://immich:2283', public_url: 'https://photos.example', inventory_key: 'k', inventory_album: 'Inventaire' }, async (u, o) => {
  calls.push([o.method, u.pathname + u.search, o.body && JSON.parse(o.body), o.headers['x-api-key']]);
  if (u.pathname === '/api/albums') return Response.json([{ id: 'a0', albumName: 'Vacances' }, { id: 'a1', albumName: 'inventaire ' }]);
  if (u.pathname === '/api/search/metadata') { const { page } = JSON.parse(o.body); return Response.json({ assets: { items: assets.slice((page - 1) * 2, page * 2), nextPage: page * 2 < assets.length ? String(page + 1) : null } }); }
  return new Response(`JPEG ${u.pathname}`, { headers: { 'content-type': 'image/jpeg' } });
});

test('inventory: photos of the album chosen by the household, next to their invoice or alone', async () => {
  const calls = [], album = immich([photo('p1', 'Vélo de Sacha, n° de série 42'), photo('p2', 'Bague de grand-mère'), photo('p3', 'lave-linge'), photo('p4', ''), photo('p5', 'x', { isTrashed: true }),
    photo('p6', 'x', { visibility: 'locked' }), photo('p7', 'x', { type: 'VIDEO' })], calls);
  const { photos, videos } = await album.list();
  assert.deepEqual([photos.map((p) => p.id), videos], [['p1', 'p2', 'p3', 'p4'], 1]);
  assert.deepEqual(calls[1][2].albumIds, ['a1'], 'this album only');
  const p = placePhotos(await plan(), photos);
  assert.deepEqual(p.photos.map((x) => [x.doc, x.category]), [[2, 'Vélos, sport et musique'], [null, "Bijoux, montres et objets d'art"], [1, 'Électroménager'], [null, 'Autres objets']]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-inv-')), file = path.join(dir, 'i.zip');
  assert.equal((await writeDossier({ documents, album, plan: p, file })).files, 7);
  const zip = fs.readFileSync(file), csv = String(zipRead(zip, 'inventaire.csv'));
  assert.ok(zipEntries(zip).includes('04 - Vélos, sport et musique (photo) - 2026-05-01.jpg'));
  assert.match(csv, /"Vélo de Sacha";.*"04 - Vélos, sport et musique \(photo\) - 2026-05-01\.jpg"\r\n/); assert.match(csv, /"Bague de grand-mère";/); assert.match(csv, /"Photo sans description";/);
  assert.ok(calls.filter(([, u]) => u.includes('/assets/')).every(([m, u]) => m === 'GET' && u.endsWith('/thumbnail?size=preview')), 'never the original, which holds the place');
  assert.match(formatDossier(p, null), /Bague de grand-mère {2}\(without its invoice\)/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory: a photo that two invoices could claim stays alone; no album, no photo', async () => {
  const lines = [{ paper: { name: 'Vélos', title: [] }, found: [{ id: 1, title: 'Facture vélo Sacha' }, { id: 2, title: 'Facture vélo Camille' }] }];
  assert.deepEqual(placePhotos({ lines }, [{ text: 'vélo' }, { text: 'Le vélo de Camille' }, { text: 'de la' }]).photos.map((p) => p.doc), [null, 2, null]);
  const none = new ImmichAlbum({ url: 'http://i', inventory_key: 'k', inventory_album: 'Inventaire' }, async () => Response.json([{ id: 'a', albumName: 'Vacances' }]));
  assert.equal(await none.list(), null);
  const refused = new ImmichAlbum({ url: 'http://i', inventory_key: 'k', inventory_album: 'I' }, async () => new Response('', { status: 403 }));
  await assert.rejects(refused.list(), /album\.read, asset\.read and asset\.view/);
});

test('inventory: the key of the photos is not the one of the AI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-inv-')), file = path.join(dir, 'c.json'); fs.writeFileSync(file, '{"immich":{"url":"http://i:2283"}}');
  const env = { HEARTHOLD_IMMICH_API_KEY: 'a'.repeat(20) };
  assert.equal(loadConfig({ file, env }).immich.inventory_key, null);
  assert.throws(() => loadConfig({ file, env: { ...env, HEARTHOLD_IMMICH_INVENTORY_KEY: env.HEARTHOLD_IMMICH_API_KEY } }), /a key of its own/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('inventory: Immich stopped, or one photo refused, never costs the invoices, and it is told', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-inv-')), settings = { url: 'http://i', inventory_key: 'k', inventory_album: 'Inventaire' };
  const down = new ImmichAlbum(settings, async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
  const alone = await addPhotos(await plan(), down), r = await writeDossier({ documents, album: down, plan: alone, file: path.join(dir, 'a.zip') });
  assert.equal(r.files, 3); assert.match(formatDossier(alone, r), /WARNING: NO PHOTO in this inventory\. Immich does not answer \(ECONNREFUSED\)/);
  const ok = immich([photo('p1', 'Vélo de Sacha'), photo('p2', 'Bague')]), preview = ok.preview.bind(ok), records = [];
  ok.preview = async (id, max) => { if (id === 'p2') throw new Error('Immich HTTP 500'); return preview(id, max); };
  const both = await addPhotos(await plan(), ok), file = path.join(dir, 'b.zip'), w = await writeDossier({ documents, album: ok, plan: both, file, audit: { record: (x) => records.push(x) } });
  assert.equal(w.files, 4); assert.match(formatDossier(both, w), /WARNING: 1 photo\(s\) could not be fetched[^]*Bague, http/);
  assert.match(String(zipRead(fs.readFileSync(file), 'inventaire.csv')), /"Bague";.*"photo non récupérée"/);
  assert.deepEqual([records[0].args.photo_count, records[0].args.photos], [1, ['p1']]);
  const lost = await addPhotos({ dossier: 'inventaire', inventory: true, title: 'x', lines: [] }, ok, (p) => p.id === 'p2');
  assert.equal((await writeDossier({ documents, album: ok, plan: lost, file: path.join(dir, 'c.zip') })).file, null); assert.ok(!fs.existsSync(path.join(dir, 'c.zip')), 'no empty file');
  fs.rmSync(dir, { recursive: true, force: true });
});
