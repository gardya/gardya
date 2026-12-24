import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { classifyType, probePaperless, tokenWarnings, buildFiles, gitWarning, runInit } from '../src/init.mjs';
import { loadConfig } from '../src/config.mjs';

const TYPES = ['Facture', 'Santé', "Pièce d'identité", 'Relevé de compte', 'Divers', 'Contrat'];
const SECRET = 'S3CRET-paperless-token-0123456789abcdef';

/**
 * A fake Paperless that behaves like 3.6 (API 10): 406 when Accept asks for an old version, 302 on /api/, 403 on UI settings
 * for a minimal read-only user. Any call to /documents/ or /profile/ (which returns the API token), or any method other
 * than GET, throws.
 */
function paperless({ permissions = null, superuser = false, tokenOk = true, tags = true, calls = [] } = {}) {
  return async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(u.pathname);
    if ((opts.method || 'GET') !== 'GET') throw new Error(`write attempted: ${opts.method}`);
    if (u.pathname.includes('/documents/')) throw new Error('init must never read documents');
    if (u.pathname.includes('/profile/')) throw new Error('init must never call /api/profile/');
    const h = (extra = []) => new Map([['x-version', '3.6.2'], ['x-api-version', '10'], ...extra]);
    if (/version=/.test(opts.headers?.Accept || '')) return { ok: false, status: 406, headers: h() };
    if (u.pathname === '/api/') return { ok: false, status: 302, headers: h([['location', '/api/schema/view/']]) };
    if (!tokenOk) return { ok: false, status: 401, headers: h() };
    const ok = (body) => ({ ok: true, status: 200, headers: h(), json: async () => body });
    if (u.pathname === '/api/ui_settings/') return permissions || superuser ? ok({ user: { is_superuser: superuser }, permissions: permissions || [] }) : { ok: false, status: 403, headers: h() };
    if (u.pathname === '/api/document_types/') return ok({ results: TYPES.map((name, i) => ({ id: i + 1, name })) });
    if (u.pathname === '/api/custom_fields/') return ok({ results: [{ name: 'Notes', data_type: 'string' }, { name: 'Échéance', data_type: 'date' }, { name: 'Objet de l\'échéance', data_type: 'string' }, { name: 'Achat', data_type: 'date' }] });
    if (u.pathname === '/api/tags/') return tags ? ok({ count: 3, results: [] }) : { ok: false, status: 403, headers: h() };
    return { ok: false, status: 404, headers: h() };
  };
}

const sink = () => { let text = ''; return { stream: new Writable({ write(c, _e, cb) { text += c; cb(); } }), get text() { return text; } }; };
const lines = (...l) => Readable.from(l.length ? [l.join('\n') + '\n'] : []);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'init-'));

test('types: refused words win, accents and case ignored, unknown names refused and flagged', () => {
  assert.deepEqual(classifyType('Facture'), { decision: 'allow', keyword: 'facture', unknown: false });
  assert.equal(classifyType('FACTURE SANTÉ').decision, 'deny', 'a refused word wins over an allowed one');
  assert.equal(classifyType('Relevé de compte').decision, 'deny');
  assert.equal(classifyType('Payslip').decision, 'deny');
  assert.equal(classifyType("Pièce d'identité").decision, 'date_only');
  assert.equal(classifyType('Passport').decision, 'date_only');
  assert.equal(classifyType('Invoice').decision, 'allow');
  assert.equal(classifyType('Avis d\'impôt').decision, 'allow');
  assert.deepEqual(classifyType('Divers'), { decision: 'deny', keyword: null, unknown: true });
  assert.equal(classifyType('Décodeur TV').unknown, true, '« code » inside a word does not count');
});

test('probe: names and rights only, never a document; warnings on a token that can write', async () => {
  const calls = [];
  const p = await probePaperless('http://paperless:8000/', SECRET, paperless({ calls }));
  assert.equal(p.version, '3.6.2');
  assert.equal(p.permissions, null, 'minimal read-only user: UI settings refused, permissions unknown');
  assert.match(tokenWarnings(p)[0], /permissions unknown.*« view » on UI settings.*docs\/installation\.en\.md#paperless-token/);
  assert.ok(!calls.includes('/api/'), 'never /api/ (it redirects)');
  assert.deepEqual(p.types, [...TYPES].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(p.dateFields, ['Échéance', 'Achat']);
  assert.ok(calls.every((c) => !c.includes('/documents/')));
  const full = await probePaperless('http://paperless:8000', SECRET, paperless({ permissions: ['view_document', 'view_correspondent', 'view_customfield', 'view_tag', 'view_uisettings'] }));
  assert.deepEqual(tokenWarnings(full), []);
  const admin = await probePaperless('http://paperless:8000', SECRET, paperless({ superuser: true }));
  assert.match(tokenWarnings(admin)[0], /NOT read-only \(superuser\)/);
  const writer = await probePaperless('http://paperless:8000', SECRET, paperless({ tags: false, permissions: ['view_document', 'change_document', 'view_correspondent', 'view_customfield'] }));
  const w = tokenWarnings(writer);
  assert.match(w[0], /NOT read-only \(change_document\)/);
  assert.ok(w.some((x) => /tags/.test(x)));
  const labelled = await probePaperless('http://paperless:8000', SECRET, paperless({ permissions: ['documents.view_document', 'documents.delete_document', 'documents.view_correspondent', 'documents.view_customfield', 'documents.view_tag'] }));
  assert.match(tokenWarnings(labelled)[0], /NOT read-only \(delete_document\)/, 'app-label form understood');
  const noTags = await probePaperless('http://paperless:8000', SECRET, paperless({ tags: false }));
  assert.ok(tokenWarnings(noTags).some((x) => /tags/.test(x)));
  await assert.rejects(probePaperless('http://paperless:8000', SECRET, paperless({ tokenOk: false })), /refused the token \(HTTP 401\)/);
});

test('init: dialogue, files written, .env in 600 with no secret, configuration loads', async () => {
  const out = tmp(), o = sink();
  const env = { HEARTHOLD_PAPERLESS_TOKEN: SECRET, HEARTHOLD_TOKEN: 'another-secret-value-0123456789abcdef' };
  // Change « Divers » (line 2 once sorted) to allowed; accept the proposed deadline field and pick « Objet de l'échéance ».
  const sorted = [...TYPES].sort((a, b) => a.localeCompare(b));
  const r = await runInit({ opts: { out }, env, input: lines('http://paperless:8000', `${sorted.indexOf('Divers') + 1} a`, '', '', '2'), output: o.stream, fetchImpl: paperless() });
  assert.match(o.text, /Divers\s+refused\s+UNKNOWN NAME → refused: check it/, 'unknown flagged before the change');
  assert.match(o.text, /Documents without a type are refused in this profile.*"allow"/);
  const privacy = JSON.parse(fs.readFileSync(path.join(out, 'config/privacy.json'), 'utf8'));
  assert.deepEqual(privacy.documents.allowed_types, ['Contrat', 'Divers', 'Facture']);
  assert.deepEqual(privacy.documents.date_only_types, ["Pièce d'identité"]);
  assert.equal(privacy.documents.untyped, 'deny');
  assert.equal(privacy.documents.deadline_field, 'Échéance');
  assert.equal(privacy.documents.deadline_label_field, "Objet de l'échéance");
  for (const f of r.written) { const t = fs.readFileSync(f, 'utf8'); assert.ok(!t.includes(SECRET) && !t.includes(env.HEARTHOLD_TOKEN), `no secret in ${f}`); }
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(out, '.env')).mode & 0o777, 0o600);
  const cfg = loadConfig({ file: path.join(out, 'config/hearthold.json'), env });
  assert.equal(cfg.paperless.url, 'http://paperless:8000');
  assert.ok(cfg.policy.allowed.has('Divers'));
  fs.rmSync(out, { recursive: true, force: true });
});

test('init --yes: proposals accepted; never overwrites without --force, which keeps a backup', async () => {
  const out = tmp();
  const run = (opts) => runInit({ opts: { out, yes: true, paperlessUrl: 'http://paperless:8000', ...opts }, env: { HEARTHOLD_PAPERLESS_TOKEN: SECRET }, input: lines(), output: sink().stream, fetchImpl: paperless() });
  await run({});
  const privacy = JSON.parse(fs.readFileSync(path.join(out, 'config/privacy.json'), 'utf8'));
  assert.deepEqual(privacy.documents.allowed_types, ['Contrat', 'Facture'], 'unknown « Divers » stays refused');
  fs.writeFileSync(path.join(out, '.env'), 'HEARTHOLD_TOKEN=filled-by-the-user\n');
  await assert.rejects(run({}), /already exists.*--force/);
  assert.equal(fs.readFileSync(path.join(out, '.env'), 'utf8'), 'HEARTHOLD_TOKEN=filled-by-the-user\n');
  const r = await run({ force: true });
  assert.ok(r.written.length === 3);
  const backup = fs.readdirSync(out).find((f) => f.startsWith('.env.bak-'));
  assert.equal(fs.readFileSync(path.join(out, backup), 'utf8'), 'HEARTHOLD_TOKEN=filled-by-the-user\n');
  fs.rmSync(out, { recursive: true, force: true });
});

test('init stops on a token that can write (unless told), and explains how to get a token', async () => {
  const out = tmp(), o = sink();
  await assert.rejects(runInit({ opts: { out, yes: true, paperlessUrl: 'http://paperless:8000' }, env: { HEARTHOLD_PAPERLESS_TOKEN: SECRET }, input: lines(), output: o.stream, fetchImpl: paperless({ superuser: true }) }), /read-only token/);
  assert.equal(fs.readdirSync(out).length, 0, 'nothing written');
  const ok = await runInit({ opts: { out, yes: true, paperlessUrl: 'http://paperless:8000', acceptWriteToken: true }, env: { HEARTHOLD_PAPERLESS_TOKEN: SECRET }, input: lines(), output: sink().stream, fetchImpl: paperless({ superuser: true }) });
  assert.equal(ok.written.length, 3);
  const n = sink();
  const r = await runInit({ opts: { out: tmp(), yes: true, paperlessUrl: 'http://paperless:8000' }, env: {}, input: lines(), output: n.stream, fetchImpl: async () => { throw new Error('no network without a token'); } });
  assert.ok(r.needToken);
  assert.match(n.text, /only the « view » permission/);
  fs.rmSync(out, { recursive: true, force: true });
});

test('git: warns when .env is not ignored', () => {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'deploy'));
  assert.match(gitWarning(path.join(repo, 'deploy')), /does not ignore \.env/);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.env\n');
  assert.equal(gitWarning(path.join(repo, 'deploy')), null);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('demo: the Martin family types, what would be written, nothing written, no network', async () => {
  const before = fs.readdirSync(process.cwd());
  const o = sink();
  const r = await runInit({ opts: { demo: true, yes: true }, env: {}, input: lines(), output: o.stream, demoTypes: ['Facture', 'Santé', 'Divers'],
    fetchImpl: async () => { throw new Error('network in demo'); } });
  assert.deepEqual(r.written, []);
  assert.match(o.text, /--- config\/privacy\.json \(would be written\) ---/);
  assert.match(o.text, /Divers\s+refused\s+UNKNOWN NAME/);
  assert.deepEqual(fs.readdirSync(process.cwd()), before);
  assert.deepEqual(JSON.parse(buildFiles({ paperlessUrl: 'http://p', decisions: { A: 'allow' } })['config/privacy.json']).documents.allowed_types, ['A']);
});
