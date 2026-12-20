import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Actual, decodeMessage, decodeValue } from '../src/connectors/actual.mjs';
import { zipRead, zipEntries } from '../src/zip.mjs';
import { addDays, addMonths, today } from '../src/dates.mjs';
import { Policy } from '../src/privacy.mjs';
import { buildTools } from '../src/tools.mjs';

// --- fixtures: a fictional Actual server folder built from scratch ---------------------------------

function zip(entries) { // [name, Buffer, deflate?]
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, data, deflate] of entries) {
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(deflate ? 8 : 0, 8);
    h.writeUInt32LE(zlib.crc32(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(zlib.crc32(data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(h, n, body); centrals.push(c, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, e]);
}

function pb(fields) { // protobuf strings, field numbers 1..4
  const parts = [];
  fields.forEach((s, i) => {
    const b = Buffer.from(s);
    const len = [];
    let n = b.length;
    do { len.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7; } while (n);
    parts.push(Buffer.from([((i + 1) << 3) | 2, ...len]), b);
  });
  return Buffer.concat(parts);
}

const ymd = (s) => Number(s.replaceAll('-', ''));
const cur = today().slice(0, 7);
const prev = addMonths(cur + '-01', -1).slice(0, 7);
const d = (month, day) => ymd(`${month}-${String(day).padStart(2, '0')}`);
const SYNCED = '2026-01-01T00:00:00.000Z-0000-0000000000000000';

async function makeServer(dir, { name = 'Foyer test', group = 'g1', encrypted = false, messages = true } = {}) {
  const { DatabaseSync } = await import('node:sqlite');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afx-'));
  const db = new DatabaseSync(path.join(tmp, 'db.sqlite'));
  db.exec(`
    create table accounts (id text primary key, name text, offbudget integer default 0, closed integer default 0, tombstone integer default 0, sort_order real);
    create table category_groups (id text primary key, name text, is_income integer default 0, tombstone integer default 0);
    create table categories (id text primary key, name text, is_income integer default 0, cat_group text, tombstone integer default 0);
    create table category_mapping (id text primary key, transferId text);
    create table payees (id text primary key, name text, category text, tombstone integer default 0, transfer_acct text);
    create table payee_mapping (id text primary key, targetId text);
    create table transactions (id text primary key, isParent integer default 0, isChild integer default 0, acct text, category text, amount integer,
      description text, notes text, date integer, starting_balance_flag integer default 0, tombstone integer default 0, parent_id text);
    create table zero_budgets (id text primary key, month integer, category text, amount integer default 0);
    create table preferences (id text primary key, value text);
    insert into accounts (id, name, offbudget, sort_order) values ('main', 'Compte joint', 0, 1), ('card', 'Carte', 0, 2), ('save', 'Livret', 1, 3);
    insert into accounts (id, name, closed) values ('old', 'Ancien', 1);
    insert into category_groups values ('gi', 'Revenus', 1, 0), ('gd', 'Quotidien', 0, 0);
    insert into categories values ('salary', 'Salaire', 1, 'gi', 0), ('food', 'Courses', 0, 'gd', 0), ('food2', 'Alimentation', 0, 'gd', 1),
      ('health', 'Santé', 0, 'gd', 0), ('fun', 'Loisirs', 0, 'gd', 0);
    insert into category_mapping values ('salary','salary'), ('food','food'), ('food2','food'), ('health','health'), ('fun','fun');
    insert into payees (id, name, transfer_acct) values ('p-shop', 'Supermarché', null), ('p-card', '', 'card'), ('p-save', '', 'save'), ('p-main', '', 'main');
    insert into payee_mapping values ('p-shop','p-shop'), ('p-card','p-card'), ('p-save','p-save'), ('p-main','p-main');
  `);
  const ins = db.prepare('insert into transactions (id, acct, category, amount, description, date, isParent, isChild, parent_id, starting_balance_flag, tombstone) values (?,?,?,?,?,?,?,?,?,?,?)');
  const T = (id, acct, cat, amount, payee, date, o = {}) => ins.run(id, acct, cat, amount, payee, date, o.parent ? 1 : 0, o.child ? 1 : 0, o.parentId ?? null, o.start ? 1 : 0, o.dead ? 1 : 0);
  T('start', 'main', null, 100000, null, d(prev, 1), { start: true }); //  starting balance: in the balance, not in spending
  T('pay', 'main', 'salary', 300000, null, d(prev, 1));
  T('f1', 'main', 'food', -5000, 'p-shop', d(prev, 3));
  T('f2', 'main', 'food2', -2500, 'p-shop', d(prev, 4)); //   merged category: counts as Courses
  T('tr-out', 'main', null, -10000, 'p-card', d(prev, 5)); // transfer between budget accounts: left out
  T('tr-in', 'card', null, 10000, 'p-main', d(prev, 5));
  T('save', 'main', null, -20000, 'p-save', d(prev, 6)); //   to an off-budget account: counted (uncategorized)
  T('off', 'save', 'fun', -999900, null, d(prev, 7)); //       off-budget account: ignored
  T('split', 'main', null, -6000, 'p-shop', d(prev, 8), { parent: true });
  T('s1', 'main', 'food', -4000, 'p-shop', d(prev, 8), { child: true, parentId: 'split' });
  T('s2', 'main', 'health', -2000, 'p-shop', d(prev, 8), { child: true, parentId: 'split' });
  T('dsplit', 'main', null, -700, null, d(prev, 9), { parent: true, dead: true });
  T('ds1', 'main', 'fun', -700, null, d(prev, 9), { child: true, parentId: 'dsplit' }); // child of a deleted split: ignored
  T('gone', 'main', 'fun', -1234, null, d(prev, 10), { dead: true });
  T('changed', 'main', 'fun', -1000, null, d(prev, 11)); //    its amount is changed by a message
  T('later', 'main', 'fun', -3000, null, ymd(addDays(today(), 3))); // future-dated: not in today's balance
  db.prepare('insert into zero_budgets values (?,?,?,?)').run(`${d(prev, 1) / 100 | 0}-food`, Math.floor(d(prev, 1) / 100), 'food', 15000);
  db.close();
  const meta = { budgetName: name, groupId: group, encryptKeyId: encrypted ? 'k1' : null, lastSyncedTimestamp: SYNCED };
  const id = `${group}-file`;
  fs.writeFileSync(path.join(dir, `file-${id}.blob`), zip([['db.sqlite', fs.readFileSync(path.join(tmp, 'db.sqlite')), true], ['metadata.json', Buffer.from(JSON.stringify(meta)), false]]));
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!messages) return;
  const g = new DatabaseSync(path.join(dir, `group-${group}.sqlite`));
  g.exec('create table messages_binary (timestamp text primary key, is_encrypted boolean, content bytea); create table messages_merkles (id integer primary key, merkle text)');
  const m = g.prepare('insert into messages_binary values (?,?,?)');
  let n = 0;
  const msg = (ts, ...f) => m.run(`${ts}-${String(n++).padStart(4, '0')}-0000000000000000`, 0, pb(f));
  msg('2025-12-01T00:00:00.000Z', 'transactions', 'changed', 'amount', 'N:-999999'); // older than the file: ignored
  msg('2026-02-01T00:00:00.000Z', 'transactions', 'changed', 'amount', 'N:-1500'); //  newer: applied
  for (const [col, v] of [['acct', 'S:main'], ['category', 'S:fun'], ['amount', 'N:-2500'], ['date', `N:${d(cur, 1)}`]]) msg('2026-02-02T00:00:00.000Z', 'transactions', 'new1', col, v);
  msg('2026-02-03T00:00:00.000Z', 'transactions', 'f1', 'tombstone', 'N:1'); //       deleted since the upload
  msg('2026-02-04T00:00:00.000Z', 'categories', 'fun', 'name', 'S:Sorties'); //       renamed
  msg('2026-02-05T00:00:00.000Z', 'transactions"; drop table accounts; --', 'x', 'amount', 'N:1'); // unknown table: ignored
  msg('2026-02-06T00:00:00.000Z', 'transactions', 'pay', 'amount" = 0; --', 'N:1'); //  unknown column: ignored
  msg('2026-02-07T00:00:00.000Z', 'transactions', 'pay', 'notes', '0:'); //             null value
  if (encrypted === 'message') g.prepare('insert into messages_binary values (?,?,?)').run('2026-03-01T00:00:00.000Z-0000-0000000000000000', 1, Buffer.from('x'));
  g.close();
}

const fixture = async (opts) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-'));
  await makeServer(dir, opts);
  return dir;
};
const sum = (rows, month, category) => rows.filter((r) => r.month === month && r.category === category).reduce((s, r) => s + r.amount, 0);

// --- tests -----------------------------------------------------------------------------------------

test('zip: stored and deflated entries, errors on other files', () => {
  const z = zip([['a.txt', Buffer.from('hello'), false], ['b.bin', Buffer.from('x'.repeat(5000)), true]]);
  assert.deepEqual(zipEntries(z), ['a.txt', 'b.bin']);
  assert.equal(zipRead(z, 'a.txt').toString(), 'hello');
  assert.equal(zipRead(z, 'b.bin').length, 5000);
  assert.equal(zipRead(z, 'missing'), null);
  assert.throws(() => zipRead(z, 'b.bin', 100), /too large/);
  assert.throws(() => zipEntries(Buffer.alloc(100)), /not a ZIP/);
  assert.throws(() => zipEntries(Buffer.alloc(5)), /not a ZIP/);
});

test('actual: message and value decoding', () => {
  assert.deepEqual(decodeMessage(pb(['transactions', 'r1', 'amount', 'N:-12'])), { dataset: 'transactions', row: 'r1', column: 'amount', value: 'N:-12' });
  assert.equal(decodeValue('N:-12'), -12);
  assert.equal(decodeValue('S:Courses'), 'Courses');
  assert.equal(decodeValue('0:'), null);
  assert.equal(decodeValue('N:abc'), null);
  assert.throws(() => decodeMessage(Buffer.from([0x0a, 0x05, 0x61])), /truncated|unexpected/);
});

test('actual: totals per category from the file plus the newer messages, transfers and off-budget left out', async () => {
  const dir = await fixture();
  const s = await new Actual({ files: dir, public_url: 'https://budget.example.org' }).snapshot();
  assert.equal(s.budget, 'Foyer test');
  assert.equal(s.link, 'https://budget.example.org');
  assert.equal(s.updated, '2026-02-07T00:00:00');
  assert.equal(sum(s.rows, prev, 'Salaire'), 300000);
  assert.equal(sum(s.rows, prev, 'Courses'), -2500 - 4000, 'f1 deleted by a message, f2 merged, split child counted');
  assert.equal(sum(s.rows, prev, 'Santé'), -2000);
  assert.equal(sum(s.rows, prev, 'Sorties'), -1500, 'renamed category, changed amount, deleted and dead-split rows ignored');
  assert.equal(sum(s.rows, prev, null), -20000, 'only the transfer to the off-budget account');
  assert.equal(sum(s.rows, cur, 'Sorties'), -2500 + (today().slice(0, 7) === addDays(today(), 3).slice(0, 7) ? -3000 : 0), 'transaction inserted by messages');
  assert.equal(s.rows.find((r) => r.month === prev && r.category === 'Courses' && r.account === null).budgeted, 15000, 'budget line, no account');
  assert.deepEqual(new Set(s.rows.filter((r) => r.month === prev && r.category === 'Courses' && r.amount).map((r) => r.account)), new Set(['Compte joint']));
  assert.ok(!s.rows.some((r) => r.amount === -999900), 'off-budget account ignored');
  const main = s.accounts.find((a) => a.name === 'Compte joint');
  assert.equal(main.balance, 100000 + 300000 - 2500 - 10000 - 20000 - 6000 - 1500 - 2500);
  assert.equal(main.scheduled, -3000);
  assert.equal(s.accounts.find((a) => a.name === 'Ancien').closed, true);
  assert.equal(fs.readdirSync(dir).length, 2, 'nothing written next to the Actual files');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('actual: without messages, the uploaded file alone', async () => {
  const dir = await fixture({ messages: false });
  const s = await new Actual({ files: dir }).snapshot();
  assert.equal(sum(s.rows, prev, 'Courses'), -5000 - 2500 - 4000);
  assert.equal(sum(s.rows, prev, 'Loisirs'), -1000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('actual: budget choice and refusals', async () => {
  const dir = await fixture();
  await makeServer(dir, { name: 'Autre', group: 'g2', messages: false });
  await assert.rejects(new Actual({ files: dir }).snapshot(), /several budgets \(.*Foyer test.*\)/);
  await assert.rejects(new Actual({ files: dir, budget: 'Nope' }).snapshot(), /not found/);
  assert.equal((await new Actual({ files: dir, budget: 'Autre' }).snapshot()).budget, 'Autre');
  assert.equal((await new Actual({ files: dir, budget: 'g1' }).snapshot()).budget, 'Foyer test');
  const enc = await fixture({ encrypted: true });
  await assert.rejects(new Actual({ files: enc }).snapshot(), /encrypted/);
  const encMsg = await fixture({ encrypted: 'message' });
  await assert.rejects(new Actual({ files: encMsg }).snapshot(), /encrypted/);
  await assert.rejects(new Actual({ files: fs.mkdtempSync(path.join(os.tmpdir(), 'empty-')) }).snapshot(), /no budget file/);
  for (const x of [dir, enc, encMsg]) fs.rmSync(x, { recursive: true, force: true });
});

test('budget tools: totals only, hidden categories merged, balances only when allowed', async () => {
  const dir = await fixture();
  const finances = new Actual({ files: dir });
  const entries = [];
  const audit = { record: (e) => entries.push(e) };
  const tool = (policy, name) => buildTools({ finances, policy, audit }).find((t) => t.name === name);

  const policy = new Policy({ finances: { hidden_categories: ['sante'] } });
  assert.equal(tool(policy, 'account_balances'), undefined, 'balances withheld by default');
  const r = await tool(policy, 'spending_by_category').run({ month: prev });
  const m = r.months[0];
  assert.equal(m.month, prev);
  assert.equal(m.income, 3000);
  assert.deepEqual(m.expenses_by_category.find((c) => c.category === 'Courses'), { category: 'Courses', group: 'Quotidien', spent: 65, budgeted: 150, left: 85 });
  assert.equal(m.expenses_by_category.find((c) => c.category === '(masked)').spent, 20);
  assert.ok(!JSON.stringify(r).includes('Santé'), 'hidden category name never shown');
  assert.equal(m.expenses_by_category.find((c) => c.category === '(uncategorized)').spent, 200);
  assert.equal(m.expenses, 65 + 20 + 15 + 200);
  assert.match(r.masked, /1 category/);
  assert.ok(!JSON.stringify(r).includes('Supermarché'), 'payees never shown');
  assert.equal(entries.at(-1).tool, 'spending_by_category');

  const three = await tool(policy, 'spending_by_category').run({});
  assert.equal(three.months.length, 3);
  assert.equal(three.months[0].partial, true);
  await assert.rejects(tool(policy, 'spending_by_category').run({ month: '2026-13' }), /month must/);
  await assert.rejects(tool(policy, 'spending_by_category').run({ month: '1999-01' }), /within the last/);
  assert.equal((await tool(new Policy({ finances: { max_months: 2 } }), 'spending_by_category').run({ months: 10 })).months.length, 2);

  const open = new Policy({ finances: { balances: true } });
  const b = await tool(open, 'account_balances').run();
  assert.deepEqual(b.accounts.map((a) => a.name), ['Compte joint', 'Carte', 'Livret'], 'closed account left out');
  assert.equal(b.accounts[0].scheduled, -30);
  assert.equal(b.total_on_budget, b.accounts[0].balance + b.accounts[1].balance);
  assert.equal(b.accounts[2].on_budget, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('privacy: finance rules are validated', () => {
  assert.throws(() => new Policy({ finances: { balances: 'yes' } }), /balances/);
  assert.throws(() => new Policy({ finances: { hidden_categories: 'Santé' } }), /hidden_categories/);
  assert.throws(() => new Policy({ finances: { max_months: 99 } }), /max_months/);
  const p = new Policy({ finances: { hidden_categories: ['Santé'] } });
  assert.ok(p.hiddenCategory('SANTE ') && !p.hiddenCategory('Courses') && !p.hiddenCategory(null));
  assert.ok(p.hiddenCategory('Pharmacie', 'Santé'), 'a whole group can be hidden');
  assert.ok(!p.hiddenCategory('Pharmacie', 'Quotidien'));
  assert.equal(p.describe().budget.account_balances, 'withheld');
});
