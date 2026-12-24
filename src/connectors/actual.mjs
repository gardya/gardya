// Actual Budget connector, read-only and without the @actual-app/api package.
// It reads the files of an Actual sync server (its user-files folder, mounted read-only):
//   file-<id>.blob        a ZIP with db.sqlite (the budget as last uploaded) and metadata.json
//   group-<id>.sqlite     the change messages synced since (CRDT: table, row, column, value)
// The budget is rebuilt in a temporary copy, the newer messages are applied on top, the figures are aggregated,
// and the copy is deleted. Nothing is ever written to the Actual folder. End-to-end encrypted budgets are refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipRead } from '../zip.mjs';
import { clean } from '../privacy.mjs';
import { today } from '../dates.mjs';
import { readPayments } from '../price-watch.mjs';

const CACHE_MS = 60e3;
const HISTORY_MONTHS = 25; // aggregates kept: this month and the 24 before

export class Actual {
  constructor({ files, budget, currency, public_url }) {
    this.dir = files;
    this.budget = budget || null;
    this.currency = currency || 'EUR';
    this.link = public_url || null;
    this.cache = { key: null, at: 0, value: null };
  }

  /** Pick the budget file: the configured one (name, group id or file id), or the only one. */
  locate() {
    const blobs = fs.readdirSync(this.dir).filter((f) => /^file-[\w-]+\.blob$/.test(f));
    const found = [];
    for (const f of blobs) {
      const zip = fs.readFileSync(path.join(this.dir, f));
      let meta;
      try { meta = JSON.parse(zipRead(zip, 'metadata.json', 1 << 20) || '{}'); } catch { continue; }
      found.push({ file: f, zip, meta, id: f.slice(5, -5) });
    }
    if (!found.length) throw new Error(`actual: no budget file (file-*.blob) in ${this.dir}`);
    const pick = this.budget
      ? found.filter((b) => [b.meta.budgetName, b.meta.groupId, b.id, b.meta.cloudFileId].includes(this.budget))
      : found;
    if (pick.length !== 1) {
      const names = found.map((b) => b.meta.budgetName || b.id).join(', ');
      throw new Error(this.budget ? `actual: budget "${this.budget}" not found (available: ${names})`
        : `actual: several budgets (${names}): set actual.budget in the configuration`);
    }
    return pick[0];
  }

  async snapshot() { return (await this.load()).totals; }

  /** Each payment with its payee: for the subscription checks only, never handed to a model as it is. */
  async payments() { return { payments: (await this.load()).payments, currency: this.currency }; }

  async load() {
    const stat = (f) => { try { const s = fs.statSync(path.join(this.dir, f)); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } };
    const key = fs.readdirSync(this.dir).filter((f) => /^(file|group)-/.test(f)).sort().map((f) => f + stat(f)).join('|');
    if (this.cache.key === key && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const value = await this.build();
    this.cache = { key, at: Date.now(), value };
    return value;
  }

  async build() {
    const { DatabaseSync } = await import('node:sqlite');
    const b = this.locate();
    if (b.meta.encryptKeyId) throw new Error('actual: end-to-end encrypted budgets are not supported');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-'));
    try {
      const dbFile = path.join(tmp, 'db.sqlite');
      const content = zipRead(b.zip, 'db.sqlite');
      if (!content) throw new Error('actual: db.sqlite missing from the budget file');
      fs.writeFileSync(dbFile, content);
      const db = new DatabaseSync(dbFile);
      try {
        const applied = b.meta.groupId ? this.applyMessages(DatabaseSync, db, tmp, b.meta) : { count: 0, last: null };
        return { payments: readPayments(db), totals: { budget: clean(b.meta.budgetName || b.id, 80), currency: this.currency, link: this.link,
          updated: (applied.last || b.meta.lastSyncedTimestamp || '').slice(0, 19) || null, ...aggregate(db) } };
      } finally { db.close(); }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  /** Apply the synced messages newer than the uploaded file, in timestamp order (last writer wins, like Actual). */
  applyMessages(DatabaseSync, db, tmp, meta) {
    const name = `group-${meta.groupId}.sqlite`;
    if (!/^[\w-]+$/.test(meta.groupId) || !fs.existsSync(path.join(this.dir, name))) return { count: 0, last: null };
    for (const s of ['', '-wal']) if (fs.existsSync(path.join(this.dir, name + s))) fs.copyFileSync(path.join(this.dir, name + s), path.join(tmp, 'group.sqlite' + s));
    const g = new DatabaseSync(path.join(tmp, 'group.sqlite'), { readOnly: true });
    try {
      // Only tables and columns that exist in the budget are written: the message fields are never trusted as SQL.
      const schema = new Map();
      for (const { name: t } of db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all()) {
        schema.set(t, new Set(db.prepare(`select name from pragma_table_info(?)`).all(t).map((c) => c.name)));
      }
      const stmts = new Map();
      const stmt = (sql) => { if (!stmts.has(sql)) stmts.set(sql, db.prepare(sql)); return stmts.get(sql); };
      let count = 0, last = null;
      db.exec('begin');
      for (const m of g.prepare('select timestamp, is_encrypted, content from messages_binary where timestamp > ? order by timestamp')
        .all(meta.lastSyncedTimestamp || '')) {
        if (m.is_encrypted) throw new Error('actual: end-to-end encrypted budgets are not supported');
        const { dataset, row, column, value } = decodeMessage(m.content);
        last = m.timestamp;
        const cols = schema.get(dataset);
        if (!cols || !cols.has(column) || !cols.has('id') || column === 'id') continue;
        const v = decodeValue(value);
        const t = `"${dataset}"`, c = `"${column}"`;
        if (stmt(`select 1 from ${t} where id = ?`).get(row)) stmt(`update ${t} set ${c} = ? where id = ?`).run(v, row);
        else stmt(`insert into ${t} (id, ${c}) values (?, ?)`).run(row, v);
        count++;
      }
      db.exec('commit');
      return { count, last };
    } catch (e) {
      try { db.exec('rollback'); } catch { /* not in a transaction */ }
      throw e;
    } finally { g.close(); }
  }
}

/** Monthly totals per category (transfers between budget accounts left out), budgeted amounts, account balances. Cents. */
export function aggregate(db) {
  const has = (t) => !!db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(t);
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - HISTORY_MONTHS + 1, 1));
  const fromDate = first.getUTCFullYear() * 10000 + (first.getUTCMonth() + 1) * 100 + 1;
  const todayInt = Number(today().replaceAll('-', ''));
  const ym = (n) => `${String(Math.floor(n / 100)).padStart(4, '0')}-${String(n % 100).padStart(2, '0')}`;

  const cats = new Map();
  const groups = new Map(db.prepare('select id, name, is_income from category_groups').all().map((g) => [g.id, g]));
  for (const c of db.prepare('select id, name, cat_group, is_income, tombstone from categories').all()) {
    cats.set(c.id, { name: clean(c.name, 80), group: groups.has(c.cat_group) ? clean(groups.get(c.cat_group).name, 80) : null, income: !!c.is_income, deleted: !!c.tombstone });
  }

  // A child of a split counts only if its parent is alive; the parent itself never counts (its children do).
  const alive = `t.tombstone = 0 and t.isParent = 0 and t.date is not null
    and (t.isChild = 0 or (t.parent_id is not null and exists (select 1 from transactions par where par.id = t.parent_id and par.tombstone = 0)))`;
  const payeeJoin = has('payee_mapping')
    ? 'left join payee_mapping pm on pm.id = t.description left join payees p on p.id = pm.targetId'
    : 'left join payees p on p.id = t.description';
  const catJoin = has('category_mapping') ? 'left join category_mapping cm on cm.id = t.category' : '';
  const catCol = has('category_mapping') ? 'coalesce(cm.transferId, t.category)' : 't.category';
  const rows = db.prepare(`select cast(t.date / 100 as integer) as month, ${catCol} as cat_id, a.id as account_id, a.name as account, sum(t.amount) as amount, count(*) as n
    from transactions t join accounts a on a.id = t.acct and a.tombstone = 0 ${catJoin} ${payeeJoin}
    left join accounts ta on ta.id = p.transfer_acct
    where ${alive} and t.starting_balance_flag = 0 and ifnull(a.offbudget, 0) = 0 and t.date >= ?
      and not (p.transfer_acct is not null and ta.id is not null and ifnull(ta.offbudget, 0) = 0)
    group by month, cat_id, a.id`).all(fromDate);

  const pref = has('preferences') ? db.prepare("select value from preferences where id = 'budgetType'").get()?.value : null;
  const budgetTable = ['report', 'tracking'].includes(pref) ? 'reflect_budgets' : 'zero_budgets';
  const budgets = has(budgetTable) ? db.prepare(`select month, category, amount from ${budgetTable} where month >= ? and amount != 0`).all(Math.floor(fromDate / 100)) : [];

  const out = new Map();
  // One line per month, category and account (accounts let household members see only their own); budgets have no account.
  const line = (month, id, account = null, accountId = null) => {
    const k = `${month}|${id ?? ''}|${accountId ?? ''}`;
    if (!out.has(k)) {
      const c = id == null ? null : cats.get(id);
      out.set(k, { month: ym(month), category: c ? c.name : null, group: c?.group ?? null, income: c?.income ?? false, account, account_id: accountId, amount: 0, budgeted: null, transactions: 0 });
    }
    return out.get(k);
  };
  for (const r of rows) { const l = line(Number(r.month), r.cat_id, clean(r.account, 80), r.account_id); l.amount += Number(r.amount); l.transactions += Number(r.n); }
  for (const r of budgets) if (cats.has(r.category) && !cats.get(r.category).deleted) line(Number(r.month), r.category).budgeted = Number(r.amount);

  const accounts = db.prepare(`select a.id, a.name, ifnull(a.offbudget, 0) as offbudget, ifnull(a.closed, 0) as closed,
      (select ifnull(sum(t.amount), 0) from transactions t where t.acct = a.id and ${alive} and t.date <= ?) as balance,
      (select ifnull(sum(t.amount), 0) from transactions t where t.acct = a.id and ${alive} and t.date > ?) as scheduled
    from accounts a where a.tombstone = 0 order by a.offbudget, a.sort_order, a.name`).all(todayInt, todayInt)
    // Balance as of today, like Actual shows it; future-dated transactions are reported apart.
    .map((a) => ({ id: a.id, name: clean(a.name, 80), offbudget: !!a.offbudget, closed: !!a.closed, balance: Number(a.balance), scheduled: Number(a.scheduled) }));

  return { rows: [...out.values()].sort((a, b) => b.month.localeCompare(a.month) || a.amount - b.amount), accounts };
}

/** Protocol Buffers decoding of an Actual sync message: 1 dataset, 2 row, 3 column, 4 value (all strings). */
export function decodeMessage(buf) {
  const f = {};
  let i = 0;
  const varint = () => {
    let n = 0, s = 0, c;
    do { if (i >= buf.length) throw new Error('actual: truncated message'); c = buf[i++]; n += (c & 127) * 2 ** s; s += 7; } while (c & 128 && s < 56);
    return n;
  };
  while (i < buf.length) {
    const key = varint(), field = Math.floor(key / 8), wire = key & 7;
    if (wire === 2) { const n = varint(); if (i + n > buf.length) throw new Error('actual: truncated message'); f[field] = Buffer.from(buf.subarray(i, i + n)).toString('utf8'); i += n; }
    else if (wire === 0) varint();
    else throw new Error('actual: unexpected message field');
  }
  return { dataset: f[1] ?? '', row: f[2] ?? '', column: f[3] ?? '', value: f[4] ?? '0:' };
}

/** Actual value encoding: "S:text", "N:number", "0:" (null). */
export function decodeValue(v) {
  const type = v[0], rest = v.slice(2);
  if (type === 'S') return rest;
  if (type === 'N') { const n = Number(rest); return Number.isFinite(n) ? n : null; }
  return null;
}
