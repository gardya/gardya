import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Gotenberg, checkRecipient, parsePdf, PdfUnavailable } from '../src/pdf.mjs';
import { writeDossierPdf, formatDossier } from '../src/dossier.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hh-pdf-'));
const doc = (id, o = {}) => ({ id, title: `Titre privé ${id}`, created: '2026-01-01', link: `https://p.example/${id}`, ...o });
const plan = (docs, o = {}) => ({ dossier: 'x', title: 'X', lines: [{ paper: { name: 'Avis', count: 1 }, found: docs, withheld: [], missing: 0 }], ...o });
const command = (...a) => new Promise((ok) => execFile(process.execPath, ['src/cli.mjs', 'dossier', ...a], { env: { ...process.env, HEARTHOLD_PAPERLESS_TOKEN: 't' } }, (e, out, err) => ok(out + err)));

/** Gotenberg as measured on 8.40: 500 on a damaged or protected file, names decide the order. */
function fake({ version = '8.40.0', status } = {}) {
  const calls = [];
  const fetchImpl = async (url, { body } = {}) => {
    const p = new URL(url).pathname;
    if (p === '/version') return new Response(version);
    const files = await Promise.all(body.getAll('files').map(async (f) => ({ name: f.name, text: await f.text() })));
    calls.push({ path: p, files, stamp: body.get('stampExpression') });
    if (status) return new Response('', { status });
    if (p.includes('libreoffice')) return new Response('%PDF-image');
    if (files.some((f) => !f.text.startsWith('%PDF-') || f.text.includes('protected'))) return new Response('Internal Server Error', { status: 500 });
    return new Response(files.length > 1 ? '%PDF-all ' + files.map((f) => f.text).join('|') : `${files[0].text}+${body.get('stampExpression')}`);
  };
  return { calls, pdf: new Gotenberg({ url: 'http://gotenberg:3000' }, fetchImpl) };
}
const source = (files) => ({ download: async (id) => ({ mime: 'application/pdf', data: Buffer.from(`%PDF-${id}`), ...files?.[id] }) });

test('one PDF: every paper stamped with the name, in the order of the list, what cannot go in is told', async () => {
  const file = path.join(tmp(), 'd.pdf'), { calls, pdf } = fake(), records = [];
  const files = { 2: { mime: 'image/jpeg', data: Buffer.from('jpeg') }, 3: { data: Buffer.from('%PDF-protected') }, 4: { mime: 'text/plain', data: Buffer.from('x') } };
  const p = plan([doc(1), doc(2), doc(3), doc(4), doc(5, { private: true })], { with_private: true });
  const r = await writeDossierPdf({ documents: source(files), plan: p, file, pdf, recipient: 'Agence Dupont', audit: { record: (e) => records.push(e) } });
  const mark = '+Document exclusivement destiné à\\nAgence Dupont';
  assert.equal(fs.readFileSync(file, 'utf8'), `%PDF-all %PDF-1${mark}|%PDF-image${mark}|%PDF-5${mark}`);
  assert.deepEqual(calls.at(-1).files.map((f) => f.name), ['0001.pdf', '0002.pdf', '0003.pdf']);
  assert.ok(calls.every((c) => !JSON.stringify(c).includes('Titre')), 'no title is sent');
  assert.deepEqual([r.files, r.private, r.skipped.map((s) => s.link)], [3, 1, ['https://p.example/3', 'https://p.example/4']]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual([records[0].shown, records[0].args], [[1, 2, 5], { dossier: 'x', pdf: true, with_private: true, private: [5] }], 'the name of the recipient is not logged');
  const text = formatDossier(p, r);
  assert.match(text, /NOT IN THE PDF .*Avis, https:\/\/p\.example\/3/);
  assert.match(text, /3 paper\(s\), each page marked for « Agence Dupont », in .*Open it and check/);
  assert.match(text, /WARNING: 1 private paper/);
  await assert.rejects(writeDossierPdf({ documents: source(), plan: p, file, pdf, recipient: 'A' }), /already exists/);
});

test('one PDF: no file without a stamp, nor when Gotenberg is away', async () => {
  const run = (o, documents = source()) => {
    const file = path.join(tmp(), 'd.pdf');
    return writeDossierPdf({ documents, plan: plan([doc(1), doc(2)]), file, recipient: 'A', ...o }).finally(() => assert.ok(!fs.existsSync(file)));
  };
  for (const version of ['8.27.0', '7.10.1', '9.16.0', '', '<html>']) await assert.rejects(run({ pdf: fake({ version }).pdf }), /from 8\.28.*ZIP/, version);
  await assert.rejects(run({ pdf: fake({ status: 503 }).pdf }), PdfUnavailable);
  const away = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); };
  await assert.rejects(run({ pdf: new Gotenberg({ url: 'http://gotenberg:3000' }, away) }), /ECONNREFUSED.*ZIP/);
  const bad = { data: Buffer.from('x') }, none = await run({ pdf: fake().pdf }, source({ 1: bad, 2: bad }));
  assert.deepEqual([none.file, none.files, none.skipped.length], [null, 0, 2]);
  await assert.rejects(run({ pdf: fake().pdf }, source({ 1: { data: Buffer.alloc(101 << 20) } })), /more than 100 MB/);
});

test('the recipient: what cannot be written is refused, never dropped', () => {
  assert.equal(checkRecipient('  Agence  Dûpont & Fils – l’Œuvre, 3 € '), 'Agence Dûpont & Fils – l’Œuvre, 3 €');
  assert.equal(checkRecipient('Cre\u0301dit'), 'Crédit');
  for (const bad of ['', '  ', 'x'.repeat(61), 'Łódź', 'Банк', 'remise 10%p', 'a\\nb', 'a\u200bb', '😀']) assert.throws(() => checkRecipient(bad), /--recipient/, bad);
});

test('pdf.url: private papers stay on the local network', () => {
  assert.equal(parsePdf(undefined), null);
  assert.deepEqual(parsePdf({ url: 'http://paperless-gotenberg:3000/' }), { url: 'http://paperless-gotenberg:3000' });
  for (const url of ['https://demo.gotenberg.dev', 'http://8.8.8.8:3000', 'ftp://gotenberg', 'http://u:p@gotenberg', undefined, 'x']) assert.throws(() => parsePdf({ url }), /pdf\.url/, String(url));
});

test('command: --recipient without Gotenberg says what to do, --demo writes nothing', async () => {
  const cfg = path.join(tmp(), 'c.json');
  fs.writeFileSync(cfg, JSON.stringify({ paperless: { url: 'http://127.0.0.1:9' } }));
  assert.match(await command('logement', '--recipient', 'A', '--config', cfg), /needs Gotenberg.*ZIP/);
  assert.match(await command('inventaire', '--recipient', 'A', '--demo'), /ZIP file only/);
  assert.match(await command('logement', '--recipient', 'A', '--demo'), /list only/);
});

// The real one, when it is there: HEARTHOLD_TEST_GOTENBERG=http://127.0.0.1:3000 node --test test/dossier-pdf.test.mjs
const REAL = process.env.HEARTHOLD_TEST_GOTENBERG;
test('real Gotenberg: the command, a fake Paperless, one PDF', { skip: !REAL && 'no Gotenberg here' }, async (c) => {
  const page = async (text) => {
    const form = new FormData();
    form.append('files', new Blob([`<h1>${text}</h1>`]), 'index.html');
    return Buffer.from(await (await fetch(`${REAL}/forms/chromium/convert/html`, { method: 'POST', body: form })).arrayBuffer());
  };
  const bodies = [await page('AVIS'), await page('DECEMBRE'), Buffer.from('damaged')];
  const papers = [["Avis d'impôt 2026", '2026-08-01'], ['Quittance décembre', '2026-12-01'], ['Quittance novembre', '2026-11-01']]
    .map(([title, created], i) => ({ id: i + 1, title, created, document_type: 1, content: 'texte', custom_fields: [], tags: [] }));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), one = u.pathname.match(/^\/api\/documents\/(\d+)\/(download\/)?$/);
    if (one?.[2]) { res.setHeader('content-type', 'application/pdf'); return res.end(bodies[one[1] - 1]); }
    res.setHeader('content-type', 'application/json');
    const results = u.pathname === '/api/document_types/' ? [{ id: 1, name: 'Fiscal' }] : u.pathname === '/api/documents/' ? papers : [];
    res.end(JSON.stringify(one ? papers[one[1] - 1] : { count: results.length, next: null, results }));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  c.after(() => server.close());
  const dir = tmp(), out = path.join(dir, 'd.pdf'), cfg = path.join(dir, 'c.json');
  fs.writeFileSync(cfg, JSON.stringify({ paperless: { url: `http://127.0.0.1:${server.address().port}` }, pdf: { url: REAL }, privacy: { documents: { allowed_types: ['Fiscal'] } } }));
  const said = await command('logement', '--recipient', 'Agence Dûpont', '--out', out, '--config', cfg);
  assert.match(said, /2 paper\(s\), each page marked/, said);
  assert.match(said, /NOT IN THE PDF.*Quittance de loyer/);
  assert.equal(fs.readFileSync(out).subarray(0, 5).toString(), '%PDF-');
  if (process.env.HEARTHOLD_TEST_KEEP) fs.copyFileSync(out, process.env.HEARTHOLD_TEST_KEEP);
});
