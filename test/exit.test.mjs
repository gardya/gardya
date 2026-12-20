import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { parseMembers } from '../src/members.mjs';
import { memberReport, exitPlan, formatReport, formatPlan } from '../src/exit.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { CalDav } from '../src/connectors/caldav.mjs';
import { Policy } from '../src/privacy.mjs';
import { Audit } from '../src/audit.mjs';

// The fictional Martin family. The tax notice (103) is tagged for both Dominique and Sacha: it is theirs jointly.
const MEMBERS = [
  { id: 'camille', name: 'Camille', paperless_tags: ['Camille'], calendars: ['Camille'], subscription_payers: ['Camille'], photo_owners: ['u-camille'] },
  { id: 'dominique', name: 'Dominique', paperless_tags: ['Dominique'], accounts: ['Compte Dominique'], subscription_payers: ['Dominique'] },
  { id: 'sacha', name: 'Sacha', paperless_tags: ['Sacha'], paperless_owners: [] },
];
const SHARED = { paperless_tags: ['Commun'], calendars: ['Famille'], accounts: ['Compte joint Banque Pivoine'] };

function demo(members = MEMBERS) {
  const cfg = loadConfig({ demo: true });
  cfg.household = parseMembers(members, SHARED);
  return { cfg, app: buildApp(cfg, { log: () => {} }) };
}

test('report: what is theirs alone, what is joint, nothing shared, no content, confidential titles withheld', async () => {
  const { cfg, app } = demo();
  const r = await memberReport(app.sources, cfg.household, 'dominique');
  assert.deepEqual(r.member, { id: 'dominique', name: 'Dominique' });
  assert.deepEqual(r.documents.own.map((d) => d.id).sort(), [107, 201]);
  assert.deepEqual(r.documents.joint.map((d) => [d.id, d.with]), [[103, ['sacha']]]);
  assert.equal(r.documents.total, 3);
  assert.equal(r.documents.own.find((d) => d.id === 201).title, null, 'payslip: number and type only');
  assert.equal(r.documents.own.find((d) => d.id === 201).type, 'Fiche de paie');
  assert.ok(!JSON.stringify(r).includes('Montant') && !JSON.stringify(r).includes('content'), 'no document content');
  assert.ok(!r.documents.own.concat(r.documents.joint).some((d) => d.id === 104), 'shared documents are not theirs');
  assert.deepEqual(r.accounts.own.map((a) => a.name), ['Compte Dominique']);
  assert.deepEqual(r.subscriptions.own.map((s) => s.name).sort(), ['Salle de sport', 'Streaming vidéo']);
  assert.equal(r.calendars.total, 0);
  const cam = await memberReport(app.sources, cfg.household, 'camille');
  assert.deepEqual(cam.calendars.own, [{ name: 'Camille', path: 'martin/camille' }]);
  assert.deepEqual(cam.photos.immich_users, ['u-camille']);
  assert.equal(cam.documents.own.find((d) => d.id === 204).title, "Carte d'identité Camille", 'date-only type: its title is allowed');
  assert.match(formatReport(r), /#201 \(title withheld by the privacy rules\) \[Fiche de paie\]/);
  assert.match(formatReport(r), /#103 .* \(jointly with sacha\)/);
  await assert.rejects(memberReport(app.sources, cfg.household, 'nobody'), /unknown member/);
});

test('plan: Hearthold configuration and secrets, a step per source, a generic checklist; writes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ex-'));
  const file = path.join(dir, 'hearthold.json');
  fs.writeFileSync(file, JSON.stringify({ members: MEMBERS, shared: SHARED }));
  const before = fs.readFileSync(file, 'utf8');
  const { cfg, app } = demo();
  const p = exitPlan(await memberReport(app.sources, cfg.household, 'dominique'), { configFile: file });
  assert.match(p.writes, /^none/);
  assert.deepEqual(p.hearthold.delete_secrets, ['HEARTHOLD_TOKEN_DOMINIQUE', 'HEARTHOLD_CALENDAR_TOKEN_DOMINIQUE']);
  assert.deepEqual(p.hearthold.remaining_members.map((m) => m.id), ['camille', 'sacha']);
  assert.deepEqual(p.steps.map((s) => s.source), ['Paperless', 'Budget (Actual)', 'Subscriptions (Wallos)']);
  for (const line of p.checklist) assert.doesNotMatch(line, /Camille|Dominique|Sacha|Martin/, 'generic checklist');
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'configuration file untouched');
  const text = formatPlan(p);
  assert.match(text, /HEARTHOLD_TOKEN_DOMINIQUE/);
  assert.match(text, /#201 \[Fiche de paie\]/);
  const empty = exitPlan(await memberReport(app.sources, parseMembers([{ id: 'nemo' }]), 'nemo'));
  assert.equal(empty.steps[0].action, 'Nothing attributed to them in the configured sources.');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('report and plan only ever read: any request other than GET, PROPFIND or REPORT fails', async () => {
  const methods = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    methods.push(method);
    if (!['GET', 'PROPFIND', 'REPORT'].includes(method)) throw new Error(`write attempted: ${method}`);
    const u = new URL(url);
    if (u.hostname === 'paperless') {
      const page = (results) => ({ ok: true, status: 200, json: async () => ({ count: results.length, next: null, results }) });
      if (u.pathname.endsWith('/tags/')) return page([{ id: 1, name: 'Dominique' }]);
      if (u.pathname.endsWith('/document_types/')) return page([{ id: 2, name: 'Courrier' }]);
      if (u.pathname.endsWith('/correspondents/') || u.pathname.endsWith('/custom_fields/')) return page([]);
      return page([{ id: 7, title: 'Lettre', document_type: 2, tags: [1], owner: null, created: '2026-01-01', custom_fields: [] }]);
    }
    return { ok: true, status: 207, text: async () => '<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/dav/dominique/perso/</d:href>'
      + '<d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Perso</d:displayname></d:prop></d:propstat></d:response></d:multistatus>' };
  };
  const policy = new Policy({ documents: { allowed_types: ['Courrier'] } });
  const sources = { policy, documents: new Paperless({ url: 'http://paperless:8000', token: 't' }, policy, fetchImpl),
    calendar: new CalDav({ url: 'https://cal.example.org/dav/', username: 'u', password: 'p', write: true, write_calendar: 'Perso' }, fetchImpl) };
  const household = parseMembers([{ id: 'dominique', paperless_tags: ['Dominique'], calendars: ['dominique/perso'] }]);
  const r = await memberReport(sources, household, 'dominique');
  exitPlan(r);
  assert.deepEqual(r.documents.own, [{ id: 7, title: 'Lettre', type: 'Courrier', link: 'http://paperless:8000/documents/7/details' }]);
  assert.deepEqual(r.calendars.own, [{ name: 'Perso', path: 'dav/dominique/perso' }]);
  assert.ok(methods.length > 0 && methods.every((m) => m === 'GET' || m === 'PROPFIND'), `only reads: ${[...new Set(methods)]}`);
});

test('report: activity of their token, from the audit log', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-'));
  const audit = new Audit(path.join(dir, 'audit.jsonl'), new Policy({}));
  audit.forClient('dominique').record({ tool: 'list_subscriptions', args: {} });
  audit.forClient('household').record({ tool: 'list_subscriptions', args: {} });
  audit.forClient('dominique').record({ tool: 'search_documents', args: { query: 'x' } });
  const { cfg, app } = demo();
  const r = await memberReport(app.sources, cfg.household, 'dominique', audit);
  assert.equal(r.activity.calls, 2);
  assert.ok(r.activity.last);
  fs.rmSync(dir, { recursive: true, force: true });
});
