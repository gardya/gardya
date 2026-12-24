import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { Policy } from '../src/privacy.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { parseDossiers, planDossier, writeDossier, formatDossier, privatePapers, addPrivate } from '../src/dossier.mjs';
import { ZipWriter } from '../src/zip-write.mjs';
import { zipEntries, zipRead } from '../src/zip.mjs';
import { buildApp } from '../src/app.mjs';
import { loadConfig } from '../src/config.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hh-dossier-'));
const policy = new Policy({ documents: { allowed_types: ['Fiscal', 'Courrier'], date_only_types: ["Pièce d'identité"] } });
const TODAY = '2026-12-24';
const doc = (id, title, type, created, content = 'texte') => ({ id, title, type, created, content, owner: null, tags: [], link: `https://p.example/${id}` });
const DOCS = [
  doc(1, "Avis d'impôt sur le revenu 2025 (note privée)", 'Fiscal', '2026-08-01'), doc(2, 'Avis d’imposition 2024', 'Fiscal', '2025-08-01'),
  doc(3, 'Taxe foncière 2026', 'Fiscal', '2026-09-01'), doc(4, 'Carte Camille', "Pièce d'identité", '2020-01-01'),
  doc(5, 'Bulletin de salaire novembre', 'Fiche de paie', '2026-11-30'), doc(6, 'Quittance juin', 'Courrier', '2026-06-01'),
  doc(7, 'Attestation employeur', 'Courrier', '2026-12-01', 'Bulletin de salaire joint'), // allowed type, sensitive text
];
const source = (docs = DOCS, download = async (id) => ({ data: Buffer.from(`%PDF ${id}`), mime: 'application/pdf' })) => ({
  inventory: async () => docs.map((d) => ({ ...d, content: '' })), document: async (id) => docs.find((d) => d.id === id) ?? null, download });
const plan = (o = {}) => planDossier({ documents: source(), policy, dossier: parseDossiers().get('logement'), today: TODAY, ...o });
const line = (p, name) => p.lines.find((l) => l.paper.name === name);

test('dossier: the newest papers by title, the rules keep the rest out, what is missing is said', async () => {
  const p = await plan();
  const tax = line(p, "Avis d'impôt sur le revenu");
  assert.deepEqual(tax.found.map((d) => d.id), [1], 'not the property tax, although its type is « Fiscal »');
  assert.equal(tax.more, 1);
  assert.equal(line(p, "Pièce d'identité").withheld[0].reason, 'date-only type');
  assert.deepEqual([line(p, 'Bulletin de salaire').withheld.length, line(p, 'Bulletin de salaire').missing], [1, 2]);
  assert.equal(line(p, 'Contrat de travail ou attestation employeur').withheld[0].reason, 'sensitive content', 'the text is read too');
  assert.deepEqual([line(p, 'Quittance de loyer').missing, line(p, 'Quittance de loyer').too_old], [3, '2026-06-01']);
  const text = formatDossier(p, null);
  assert.match(text, /\[x\] Avis d'impôt sur le revenu/); assert.match(text, /KEPT OUT by the privacy rules \(type not allowed\), add it with --with-private or yourself: https:\/\/p\.example\/5/);
  assert.match(text, /too old or has expired \(2026-06-01\)/); assert.match(text, /1 of 5 requests complete/);
  assert.doesNotMatch(text, /novembre|Camille/, 'no title of a withheld paper');
  assert.deepEqual((await plan({ sees: (d) => d.id !== 1 })).lines[1].found.map((d) => d.id), [2], 'a member: only what they may see');
});

test('dossier: the ZIP holds the allowed files under neutral names, is private, and replaces nothing', async () => {
  const dir = tmp(), file = path.join(dir, 'd.zip'), records = [], asked = [];
  const documents = source(DOCS, async (id) => { asked.push(id); return { data: Buffer.from(`%PDF ${id}`), mime: 'application/pdf' }; });
  const p = await plan();
  const r = await writeDossier({ documents, plan: p, file, audit: { record: (e) => records.push(e) } });
  assert.equal(r.files, 1); assert.deepEqual(asked, [1], 'a withheld file is not even downloaded');
  const buf = fs.readFileSync(file);
  assert.deepEqual(zipEntries(buf), ["01 - Avis d'impôt sur le revenu - 2026-08-01.pdf"]);
  assert.equal(zipRead(buf, zipEntries(buf)[0]).toString(), '%PDF 1');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(records[0].shown, [1]); assert.deepEqual(records[0].withheld, [4, 5, 7]);
  await assert.rejects(writeDossier({ documents, plan: p, file }), /already exists/);
  assert.deepEqual(fs.readFileSync(file), buf);
  await assert.rejects(writeDossier({ documents, plan: p, file: path.join(dir, 'none', 'd.zip') }), /cannot write/);
  const cut = path.join(dir, 'cut.zip');
  await assert.rejects(writeDossier({ documents: source(DOCS, async () => { throw new Error('HTTP 500'); }), plan: p, file: cut }), /HTTP 500/);
  assert.ok(!fs.existsSync(cut), 'no half-written file');
  const empty = await planDossier({ documents: source([]), policy, dossier: parseDossiers().get('caf'), today: TODAY });
  assert.deepEqual(await writeDossier({ documents, plan: empty, file: cut }), { file: null, files: 0 });
  assert.ok(!fs.existsSync(cut));
});

test('dossier: --with-private adds the withheld papers, never recovery codes nor a paper without a known type', async () => {
  const docs = [...DOCS, doc(8, 'Passeport', null, '2026-01-01', 'bulletin de salaire'), doc(9, 'Quittance décembre', 'Courrier', '2026-12-05', 'codes de récupération'), doc(10, 'Contrat de travail', 'unknown', '2026-12-10')];
  const records = [], file = path.join(tmp(), 'p.zip'), p = await plan({ documents: source(docs) });
  assert.deepEqual(privatePapers(p).map((x) => x.doc.id), [5], 'not 8 (no type), 9 (codes) nor 10 (unknown type)');
  assert.deepEqual(p.lines.flatMap((l) => l.found.map((d) => d.id)), [1], 'nothing is added before the answer');
  const q = addPrivate(p);
  assert.deepEqual(q.lines.flatMap((l) => l.withheld.map((w) => w.id)).sort((a, b) => a - b), [8, 9, 10]);
  const r = await writeDossier({ documents: source(docs), plan: q, file, audit: { record: (e) => records.push(e) } });
  assert.deepEqual([r.files, r.private], [2, 1]);
  assert.deepEqual(records[0].args, { dossier: 'logement', with_private: true, private: [5] });
  assert.match(formatDossier(q, r), /WARNING: 1 private paper.*delete the file/);
});

test('dossier command: private papers only with --with-private', () => {
  const run = (...a) => { try { return { code: 0, out: execFileSync(process.execPath, ['src/cli.mjs', 'dossier', 'logement', ...a], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, HEARTHOLD_PAPERLESS_TOKEN: 't' } }) }; } catch (e) { return { code: e.status, out: e.stderr }; } };
  assert.match(run('--demo', '--with-private').out, /Bulletin de salaire novembre {2}\(PRIVATE\)/);
  assert.doesNotMatch(run('--demo').out, /PRIVATE\)|novembre/);
});

test('dossier: --for keeps the personal papers of one adult, an expired identity card is refused', async () => {
  const docs = [doc(1, "Avis d'impôt 2026 Camille", 'Fiscal', '2026-08-01'), doc(2, "Avis d'impôt 2026 Noé", 'Fiscal', '2026-08-02'), { ...doc(3, 'Passeport', 'Courrier', '2016-01-01'), deadline: '2026-01-01', tags: ['Camille'] },
    doc(4, 'Quittance décembre', 'Courrier', '2026-12-01'), doc(5, 'Taxe foncière : avis d’impôt Camille', 'Fiscal', '2026-09-01')];
  const p = await plan({ documents: source(docs), person: 'camille' });
  assert.deepEqual(line(p, "Avis d'impôt sur le revenu").found.map((d) => d.id), [1]);
  assert.deepEqual([line(p, "Pièce d'identité").missing, line(p, "Pièce d'identité").too_old], [1, '2016-01-01']);
  assert.deepEqual(line(p, 'Quittance de loyer').found.map((d) => d.id), [4], 'a shared paper needs no name');
  const other = await plan({ documents: source(docs), person: 'Inconnu' });
  assert.equal(line(other, "Avis d'impôt sur le revenu").other_names, 2);
  await assert.rejects(plan({ person: ' - ' }), /--for/);
});

test('dossier: Ctrl-C while writing leaves no file', { skip: process.platform === 'win32' && 'no signals on Windows' }, async () => {
  const file = path.join(tmp(), 'cut.zip');
  const code = `import { writeDossier } from ${JSON.stringify(new URL('../src/dossier.mjs', import.meta.url).href)};
    const doc = (id) => ({ id, created: '2026-01-01' }), plan = { dossier: 'x', lines: [{ paper: { name: 'n' }, found: [doc(1), doc(2)], withheld: [] }] };
    setInterval(() => {}, 1000);
    await writeDossier({ plan, file: ${JSON.stringify(file)}, documents: { download: async (id) => { if (id === 2) { console.log('half'); await new Promise(() => {}); } return { data: Buffer.from('x'), mime: 'application/pdf' }; } } });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok) => child.stdout.once('data', ok));
  assert.ok(fs.existsSync(file));
  child.kill('SIGINT');
  assert.equal(await new Promise((ok) => child.once('exit', ok)), 130);
  assert.ok(!fs.existsSync(file));
});

test('dossier impots: one year of income, optional papers are not missing', async () => {
  const docs = [doc(1, 'Reçu fiscal Croix-Bleue', 'Courrier', '2026-02-10'), doc(2, 'Reçu fiscal 2024', 'Courrier', '2025-03-01'), doc(3, 'Reçu fiscal 2025', 'Courrier', '2026-03-01'), doc(4, 'Reçu fiscal été', 'Courrier', '2026-07-15'),
    doc(5, "Avis d'impôt 2025", 'Fiscal', '2026-08-01')];
  const dossier = parseDossiers().get('impots'), run = (o) => planDossier({ documents: source(docs), policy, dossier, today: TODAY, ...o });
  const p = await run({});
  assert.deepEqual(line(p, 'Dons').found.map((d) => d.id), [3, 1]); assert.match(p.title, /2025$/);
  assert.deepEqual(line(p, "Avis d'impôt précédent").found.map((d) => d.id), [5]);
  assert.equal(line(p, "Garde d'enfants").missing, 0); assert.match(formatDossier(p, null), /\[-\] Garde d'enfants: nothing found/); assert.match(formatDossier(p, null), /2 of 2 requests complete/);
  assert.deepEqual(line(await run({ year: '2024' }), 'Dons').found.map((d) => d.id), [2]);
  for (const year of ['25', 'x', '2027', '1999']) await assert.rejects(run({ year }), /--year/);
  await assert.rejects(plan({ year: '2025' }), /not used by/);
});

test('zip writer: accents, several entries, an empty one, read back by an independent tool', (t) => {
  const file = path.join(tmp(), 'z.zip'), z = new ZipWriter(file), big = Buffer.alloc(300000, 'é');
  z.add('01 - Pièce.txt', Buffer.from('un')); z.add('vide', Buffer.alloc(0)); z.add('gros.bin', big); z.end();
  const buf = fs.readFileSync(file);
  assert.deepEqual(zipEntries(buf), ['01 - Pièce.txt', 'vide', 'gros.bin']);
  assert.deepEqual(zipRead(buf, 'gros.bin'), big);
  let out;
  try { out = execFileSync('unzip', ['-t', file], { encoding: 'utf8' }); } catch (e) { if (e.code === 'ENOENT') return t.skip('unzip not installed'); throw e; }
  assert.match(out, /No errors detected/);
});

test('dossier: lists of the household, validated', () => {
  const papers = [{ name: 'Vaccins', title: ['Vaccin'], type: ['^santé$'] }];
  const d = parseDossiers({ creche: { title: 'Crèche', papers } });
  assert.ok(d.has('logement')); assert.ok(d.get('creche').papers[0].type[0].test('sante'));
  for (const bad of [[], { 'A b': { title: 'x', papers } }, { a: { title: 'x', papers: [] } }, { a: { papers } }, { a: { title: 'x', papers: [{ name: 'n' }] } },
    { a: { title: 'x', papers: [{ name: 'n', title: ['('] }] } }, { a: { title: 'x', papers: [{ name: 'n', title: ['x'], count: 0 }] } }, { a: { title: 'x', papers: [{ name: 'n', title: ['x'], months: 1.5 }] } }]) {
    assert.throws(() => parseDossiers(bad), /dossiers/, JSON.stringify(bad));
  }
});

test('paperless: the file is read with a size limit; the AI has no such tool', async () => {
  let url;
  const make = (body, status = 200) => new Paperless({ url: 'http://paperless:8000', token: 't' }, policy, async (u) => { url = String(u); return new Response(body, { status, headers: { 'content-type': 'application/pdf; charset=x' } }); });
  const f = await make('%PDF-1').download(7, 100);
  assert.equal(f.data.toString(), '%PDF-1'); assert.equal(f.mime, 'application/pdf'); assert.equal(url, 'http://paperless:8000/api/documents/7/download/');
  await assert.rejects(make('x'.repeat(101)).download(7, 100), /larger than/);
  await assert.rejects(make('', 404).download(7, 100), /HTTP 404/);
  assert.ok(!buildApp(loadConfig({ demo: true }), { log() {} }).tools.some((t) => /dossier/i.test(t.name)));
});
