import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addMonths, nextOccurrence, monthlyCost } from '../src/dates.mjs';
import { fold, toIcs } from '../src/ics.mjs';
import { Paperless } from '../src/connectors/paperless.mjs';
import { Wallos } from '../src/connectors/wallos.mjs';
import { Policy } from '../src/privacy.mjs';
import { loadConfig } from '../src/config.mjs';

test('month arithmetic clamps to the end of the month', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(nextOccurrence('2027-03-15', 'yearly'), '2028-03-15');
  assert.equal(nextOccurrence('2027-03-15', 'once'), null);
  assert.equal(monthlyCost(120, 'yearly'), 10);
});

test('ICS lines are folded at 75 octets without breaking characters', () => {
  const long = 'SUMMARY:' + 'é'.repeat(100);
  for (const l of fold(long).split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75);
  const ics = toIcs([{ uid: 'a', date: '2027-01-10', title: 'Test; avec, virgules', source: 's', reminder: 30 }]);
  assert.match(ics, /SUMMARY:Test\\; avec\\, virgules/);
  assert.match(ics, /TRIGGER:-P29DT15H/);
});

test('Paperless: token sent, pagination stays on the configured origin', async () => {
  const seen = [];
  const fake = async (u, opts) => {
    seen.push(String(u));
    assert.equal(opts.headers.Authorization, 'Token secret');
    const p = new URL(u).pathname;
    const page = (results, next = null) => ({ ok: true, status: 200, json: async () => ({ count: results.length, next, results }) });
    if (p.endsWith('/document_types/')) return page([{ id: 1, name: 'Contrat' }]);
    if (p.endsWith('/correspondents/')) return page([{ id: 2, name: 'Assureur' }]);
    if (p.endsWith('/custom_fields/') && !new URL(u).searchParams.has('page')) return page([], 'http://evil.example/api/custom_fields/?page=2');
    if (p.endsWith('/custom_fields/')) return page([{ id: 9, name: 'Deadline' }]);
    return page([{ id: 5, title: 'Contrat', document_type: 1, correspondent: 2, created: '2026-01-02', custom_fields: [{ field: 9, value: '2027-01-01' }], content: 'x' }]);
  };
  const pl = new Paperless({ url: 'http://paperless:8000', token: 'secret' }, new Policy({}), fake);
  const r = await pl.search('contrat');
  assert.equal(r.documents[0].correspondent, 'Assureur');
  assert.equal(r.documents[0].deadline, '2027-01-01');
  assert.ok(seen.every((u) => u.startsWith('http://paperless:8000/')), 'never leaves the configured origin');
});

test('Wallos: reads an actual SQLite database, active subscriptions only', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const file = path.join(dir, 'wallos.db');
  const db = new DatabaseSync(file);
  db.exec(`create table cycles(id integer, name text); insert into cycles values (3,'Monthly'),(4,'Yearly');
    create table categories(id integer, name text); insert into categories values (1,'Maison');
    create table currencies(id integer, code text); insert into currencies values (1,'EUR');
    create table household(id integer, name text); insert into household values (1,'Camille');
    create table subscriptions(name text, price real, currency_id integer, frequency integer, cycle integer, next_payment text, notes text,
      category_id integer, auto_renew integer, cancellation_date text, inactive integer, payer_user_id integer);
    insert into subscriptions values ('Box',29.99,1,1,3,'2027-01-05',null,1,1,null,0,1),('Old',5,1,1,3,'2027-01-01',null,1,1,null,1,1),
      ('Assurance',300,1,1,4,'2027-06-01','note',1,1,null,0,null);`);
  db.close();
  const subs = await new Wallos({ db: file }).list();
  assert.deepEqual(subs.map((s) => [s.name, s.cycle, s.payer]), [['Box', 'monthly', 'Camille'], ['Assurance', 'yearly', null]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('configuration: secrets from env or _FILE, errors are explicit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
  const f = path.join(dir, 'c.json');
  fs.writeFileSync(f, JSON.stringify({ paperless: { url: 'http://paperless:8000/' } }));
  assert.throws(() => loadConfig({ file: f, env: {} }), /PAPERLESS_TOKEN/);
  fs.writeFileSync(path.join(dir, 'tok'), 'abc\n');
  const cfg = loadConfig({ file: f, env: { HEARTHOLD_PAPERLESS_TOKEN_FILE: path.join(dir, 'tok') } });
  assert.equal(cfg.paperless.token, 'abc');
  assert.equal(cfg.paperless.url, 'http://paperless:8000');
  fs.writeFileSync(f, JSON.stringify({ paperless: { url: 'file:///etc/passwd' } }));
  assert.throws(() => loadConfig({ file: f, env: { HEARTHOLD_PAPERLESS_TOKEN: 'x' } }), /http or https/);
  fs.writeFileSync(f, JSON.stringify({ actual: { files: 'actual-files', budget: 'Foyer' } }));
  assert.equal(loadConfig({ file: f, env: {} }).actual.files, path.join(dir, 'actual-files'), 'relative to the configuration file');
  fs.writeFileSync(f, JSON.stringify({ actual: {} }));
  assert.throws(() => loadConfig({ file: f, env: {} }), /actual.files/);
  fs.writeFileSync(f, JSON.stringify({ actual: { files: '/x', currency: 'euro' } }));
  assert.throws(() => loadConfig({ file: f, env: {} }), /actual.currency/);
  fs.writeFileSync(f, '{}');
  assert.throws(() => loadConfig({ file: f, env: {} }), /nothing to serve/);
  fs.rmSync(dir, { recursive: true, force: true });
});
