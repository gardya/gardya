import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wirePaperless, seedFor, waitFor } from '../src/box-wire.mjs';
import { classifyType, deepMerge, runInit } from '../src/init.mjs';
import { Readable, Writable } from 'node:stream';

/** A Paperless that starts empty, gives a token for the admin account, and records what is created. */
function paperless({ password = 'pw-admin', types = [], fields = [] } = {}) {
  const st = { types: [...types], fields: [...fields], flows: [], calls: [] };
  const ok = (body, status = 200) => ({ ok: status < 300, status, headers: new Map([['x-version', '3.6.2']]), json: async () => body });
  st.fetch = async (url, opts = {}) => {
    const u = new URL(url), m = opts.method || 'GET';
    st.calls.push(`${m} ${u.pathname}`);
    if (u.pathname === '/api/') return ok({}, 302);
    if (u.pathname === '/api/token/' && m === 'POST') return JSON.parse(opts.body).password === password ? ok({ token: 'admintoken' }) : ok({}, 400);
    if (opts.headers?.Authorization !== 'Token admintoken' && !opts.headers?.Authorization?.startsWith('Token ro')) return ok({}, 401);
    if (u.pathname === '/api/document_types/') {
      if (m === 'POST') { st.types.push(JSON.parse(opts.body).name); return ok({}, 201); }
      return ok({ results: st.types.map((name, i) => ({ id: i + 1, name })) });
    }
    if (u.pathname === '/api/custom_fields/') {
      if (m === 'POST') { st.fields.push(JSON.parse(opts.body)); return ok({}, 201); }
      return ok({ results: st.fields });
    }
    if (u.pathname === '/api/users/') return ok({ results: [{ id: 7, username: 'chat-ro' }] });
    if (u.pathname === '/api/workflows/') {
      if (m === 'POST') { st.flows.push(JSON.parse(opts.body)); return ok({}, 201); }
      return ok({ results: st.flows });
    }
    if (u.pathname === '/api/tags/') return ok({ count: 0, results: [] });
    if (u.pathname === '/api/ui_settings/') return ok({}, 403);
    if (u.pathname.includes('/documents/') || u.pathname.includes('/profile/')) throw new Error(`forbidden ${u.pathname}`);
    return ok({}, 404);
  };
  return st;
}

const secretFile = (v) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-')); const f = path.join(d, 's'); fs.writeFileSync(f, v + '\n'); return f; };

test('paperless: starter types and deadline fields, by language, idempotent', async () => {
  const p = paperless({ types: ['Facture'] });
  const r = await wirePaperless({ url: 'http://paperless:8000', user: 'admin', passwordFile: secretFile('pw-admin'), lang: 'fr_FR.UTF-8', fetchImpl: p.fetch, wait: { delayMs: 0 } });
  assert.equal(r.created, seedFor('fr').types.length - 1 + 2 + 1);
  assert.deepEqual(p.flows[0].actions, [{ type: 1, assign_view_users: [7] }], 'the read-only account sees new documents');
  assert.ok(p.types.includes('Fiche de paie') && p.types.includes('Quittance'));
  assert.deepEqual(p.fields, [{ name: 'Échéance', data_type: 'date' }, { name: 'Échéance – objet', data_type: 'string' }]);
  const again = await wirePaperless({ url: 'http://paperless:8000', user: 'admin', passwordFile: secretFile('pw-admin'), lang: 'fr', fetchImpl: p.fetch, wait: { delayMs: 0 } });
  assert.equal(again.created, 0);
  assert.equal(seedFor('de_DE').deadline, 'Deadline', 'English unless French');
  await assert.rejects(wirePaperless({ url: 'http://paperless:8000', user: 'admin', passwordFile: secretFile('wrong'), lang: 'fr', fetchImpl: p.fetch, wait: { delayMs: 0 } }), /refused the admin account/);
});

test('the seeded types get the expected privacy proposals', () => {
  for (const lang of ['fr', 'en']) {
    const d = Object.fromEntries(seedFor(lang).types.map((t) => [t, classifyType(t)]));
    assert.ok(Object.values(d).every((c) => !c.unknown), `${lang}: every seeded type is recognised`);
    const deny = Object.entries(d).filter(([, c]) => c.decision === 'deny').map(([t]) => t);
    assert.equal(deny.length, 3, `${lang}: payslip, bank statement, health refused (${deny})`);
  }
  assert.equal(classifyType('RIB').decision, 'deny');
  assert.equal(classifyType('Quittance de loyer').decision, 'allow');
});

test('waitFor: retries until the service answers', async () => {
  let n = 0;
  await waitFor('http://x/', { fetchImpl: async () => { if (++n < 3) throw new Error('down'); return { status: 302 }; }, delayMs: 0 });
  assert.equal(n, 3);
  await assert.rejects(waitFor('http://x/', { fetchImpl: async () => ({ status: 502 }), tries: 2, delayMs: 0 }), /did not answer/);
});

test('init --extra merges the box blocks, --no-env writes no environment file', async () => {
  assert.deepEqual(deepMerge({ a: { b: 1, c: 2 }, d: [1] }, { a: { c: 3 }, d: [2], e: 4 }), { a: { b: 1, c: 3 }, d: [2], e: 4 });
  const p = paperless({ types: seedFor('fr').types, fields: [{ name: 'Échéance', data_type: 'date' }, { name: 'Échéance – objet', data_type: 'string' }] });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bx-'));
  const extra = path.join(out, 'extra.json');
  fs.writeFileSync(extra, JSON.stringify({ paperless: { public_url: 'https://192.168.1.10:8443' } }));
  let text = '';
  await runInit({ opts: { out, yes: true, paperlessUrl: 'http://paperless:8000', extra, noEnv: true }, env: { HEARTHOLD_PAPERLESS_TOKEN: 'ro-token' },
    input: Readable.from([]), output: new Writable({ write(c, _e, cb) { text += c; cb(); } }), fetchImpl: async (u, o) => p.fetch(u, { ...o, headers: { ...o.headers, Authorization: 'Token ro' } }) });
  const cfg = JSON.parse(fs.readFileSync(path.join(out, 'config/hearthold.json'), 'utf8'));
  assert.deepEqual(cfg.paperless, { url: 'http://paperless:8000', public_url: 'https://192.168.1.10:8443' });
  assert.ok(!fs.existsSync(path.join(out, '.env')));
  const privacy = JSON.parse(fs.readFileSync(path.join(out, 'config/privacy.json'), 'utf8'));
  assert.ok(privacy.documents.allowed_types.includes('Quittance') && !privacy.documents.allowed_types.includes('Fiche de paie'));
  assert.equal(privacy.documents.deadline_field, 'Échéance');
  fs.rmSync(out, { recursive: true, force: true });
});
