import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runRecap, recapData, formatRecap } from '../src/recap.mjs';
import { runNotify, parseNotify } from '../src/notify.mjs';
import { Policy } from '../src/privacy.mjs';
import { addDays, addMonths, today } from '../src/dates.mjs';

// The tools read the real date: the fixtures follow it.
const CUR = today().slice(0, 7), LAST = addMonths(CUR + '-01', -1).slice(0, 7), DAY = (n) => `${CUR}-${String(n).padStart(2, '0')}`;
const back = (n) => addMonths(CUR + '-01', -n).slice(0, 7);
const row = (month, category, amount, o = {}) => ({ month, category, group: null, income: false, account: 'J', account_id: 'j', amount: amount * 100, budgeted: null, transactions: 1, ...o });
const sources = ({ updated = DAY(1) + 'T05:00:00', health = true } = {}) => ({
  finances: { async snapshot() { return { budget: 'B', currency: 'EUR', updated, accounts: [], link: null, rows: [
    row(LAST, 'Salaire', 3000, { income: true }), row(LAST, 'Courses', -660), row(LAST, 'Courses', 0, { budgeted: 50000 }), row(LAST, 'Loyer', -800), row(LAST, 'Loyer', 0, { budgeted: 79990 }), ...(health ? [row(LAST, 'Psy', -140, { group: 'Santé' })] : []),
    ...[2, 3, 4].map((n) => row(back(n), 'Courses', -1000))] }; } },
  subscriptions: { async list() { return [{ name: 'Presse\n@everyone', price: 9.9, currency: 'EUR', cycle: 'monthly', every: 1, next_payment: null, link: null },
    { name: 'Assurance', price: 120, currency: 'EUR', cycle: 'yearly', every: 1, next_payment: addDays(today(), 12), link: null }]; } },
  policy: new Policy({ finances: { hidden_categories: ['Santé'] } }),
});
const notify = parseNotify({ enabled: true, format: 'discord', monthly_recap: true });

test('recap: figures, usual spending, exceeded budget, subscriptions, deadlines', async () => {
  const text = formatRecap(await recapData({ ...sources(), month: LAST }));
  assert.match(text, /^Bilan du mois : \p{L}+ \d{4}\n/u);
  assert.match(text, /Dépensé : 1 600 € \(60 % de plus que d'habitude\)\nReçu : 3 000 € · Reste : 1 400 €/);
  assert.match(text, /Principales dépenses :\n• Loyer 800 €\n• Courses 660 €\n• catégories masquées 140 €/);
  assert.match(text, /Budget dépassé :\n• Courses, dépassé de 160 €/);
  assert.match(text, /Abonnements : 20 € par mois \(2\)/);
  assert.match(text, /Dans les 30 jours :\n• \d\d\/\d\d — Assurance : 120,00 €$/);
  assert.doesNotMatch(text, /Psy|Santé|NaN|undefined|null/);
});

test('recap: titles off keeps no name; English', async () => {
  const text = formatRecap(await recapData({ ...sources(), month: LAST }), { titles: false, lang: 'en' });
  assert.match(text, /Spent: €1,600 \(60% more than usual\)/);
  assert.match(text, /Budgets exceeded: 1/);
  assert.match(text, /a subscription/);
  assert.doesNotMatch(text, /Courses|Loyer|Assurance|Presse/);
});

test('recap: nothing about the budget beyond the history the rules open, or without a budget', async () => {
  const s = sources();
  s.policy = new Policy({ finances: { max_months: 1 } });
  assert.equal((await recapData({ ...s, month: LAST })).budget, undefined);
  s.policy = new Policy({ finances: { max_months: 2 } });
  const d = await recapData({ ...s, month: LAST });
  assert.equal(d.budget.expenses, 1600); assert.equal(d.usual, undefined, 'no older month allowed');
  assert.match(formatRecap(await recapData({ ...s, finances: null, month: LAST })), /Abonnements/);
  assert.equal(formatRecap(await recapData({ policy: s.policy, month: LAST })), null, 'nothing to tell: no message');
});

test('recap: sent once, retried after a failure, waits for a late budget, and lives with the deadlines', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recap-')), stateFile = path.join(dir, 's.json'), calls = [], entries = [];
  const ok = async (u, i) => { calls.push(JSON.parse(i.body)); return { ok: true, status: 200 }; };
  const go = (o = {}) => runRecap({ ...sources(o.src), notify, url: 'https://hook.example/x', stateFile, today: DAY(3), fetchImpl: ok, audit: { record: (e) => entries.push(e) }, ...o });
  await assert.rejects(go({ fetchImpl: async () => ({ ok: false, status: 500 }) }), /HTTP 500/);
  assert.ok(!fs.existsSync(stateFile), 'a failed send is not remembered');
  const late = { src: { updated: LAST + '-20T05:00:00' } };
  assert.match((await go(late)).waiting, /not been updated/);
  assert.match((await go({ ...late, today: DAY(10), dryRun: true })).text, /Budget arrêté au 20\//);
  assert.equal(calls.length, 0);
  assert.equal((await go()).sent, 1);
  assert.deepEqual(calls[0].allowed_mentions, { parse: [] });
  await runNotify({ ...sources(), notify, url: 'https://hook.example/x', stateFile, today: DAY(3), fetchImpl: ok });
  const n = calls.length;
  assert.equal((await go({ today: DAY(4) })).sent, 0);
  assert.equal(calls.length, n, 'once a month, whatever the deadlines wrote meanwhile');
  assert.equal(entries[0].tool, 'recap');
  assert.ok(!JSON.stringify(entries).includes('1600'), 'no amount in the audit log');
  assert.throws(() => parseNotify({ monthly_recap: 'yes' }), /monthly_recap/);
  assert.equal(parseNotify().monthly_recap, false);
  fs.rmSync(dir, { recursive: true, force: true });
});
