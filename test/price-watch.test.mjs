import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watch, words, subscriptionChecksTool, readPayments } from '../src/price-watch.mjs';
import { Policy } from '../src/privacy.mjs';
import { parseMembers, scopeSources } from '../src/members.mjs';
import { buildTools } from '../src/tools.mjs';
import { addDays, addMonths, today } from '../src/dates.mjs';

const NOW = '2026-12-20';
const sub = (name, price, o = {}) => ({ name, price, currency: 'EUR', cycle: 'monthly', every: 1, payer: null, ...o });
/** One payment a month on the 5th, oldest first: the last price is this month's. */
const monthly = (payee, prices, o = {}) => prices.map((p, i) => ({ date: addMonths(NOW.slice(0, 8) + '05', i - prices.length + 1), amount: -Math.round(p * 100), payee, ...o }));
const run = (subscriptions, payments, now = NOW) => watch({ subscriptions, payments: payments.map((p) => ({ category: 'Divers', ...p })), now });

test('names: what identifies a payee', () => {
  assert.deepEqual([...words('PRLV SEPA Netflix.com 0123')], ['netflix']);
  assert.deepEqual([...words('Électricité de France SAS')], ['electricite']);
  assert.equal(words('SEPA 42').size, 0);
});

test('bank labels: the subscription is recognised, its neighbour is not', () => {
  const labels = { 'CB NETFLIX.COM 05/12 PARIS': 'Netflix', 'PRLV SEPA NETFLIX INTERNATIONAL B.V. REF 0012345': 'Netflix Standard', 'PAYPAL *SPOTIFY 35314369001': 'Spotify Famille',
    'CARTE 04/12 DEEZER.COM 75PARIS': 'Deezer', 'PRLV SEPA FREE MOBILE 0612': 'Free Mobile', 'PRLV SEPA FREE TELECOM ECHEANCE 12/2026': 'Free', 'ACHAT CB CANAL+ 03.12.26': 'Canal Plus',
    'PRELEVEMENT EUROPEEN BASICFIT0412': 'Basicfit', 'STRIPE*LEMONDE.FR': 'Lemonde', 'SUMUP *YOGA DU PARC': 'Yoga du parc', 'SALLE FORME MANDAT 88812': 'Salle Forme' };
  const missed = [];
  for (const [label, name] of Object.entries(labels)) {
    const others = ['Free', 'Free Mobile', 'Disney Plus', 'Prime Video'].filter((n) => n !== name).map((n) => sub(n, 10));
    const r = run([sub(name, 10), ...others], monthly(label, [10, 10, 10, 12]));
    if (r.increases.length !== 1 || r.increases[0].name !== name || r.undeclared.length) missed.push(label);
  }
  assert.deepEqual(missed, []);
});

test('a price increase is found, with what it costs per year', () => {
  const r = run([sub('Netflix Premium', 13.49)], monthly('NETFLIX.COM', [11.99, 11.99, 11.99, 11.99, 13.49, 13.49]));
  assert.deepEqual(r.increases, [{ name: 'Netflix Premium', before: 11.99, now: 13.49, since: '2026-11', percent: 13, more_per_year: 18 }]);
  assert.deepEqual([r.differs, r.twice, r.undeclared], [[], [], []]);
});

test('declared price out of date', () => {
  const r = run([sub('Spotify', 10.99)], monthly('Spotify', [12.14, 12.14, 12.14, 12.14]));
  assert.deepEqual(r.differs, [{ name: 'Spotify', declared: 10.99, paid: 12.14 }]);
  assert.deepEqual(r.increases, [], 'always the same price: no increase');
});

test('no false increase: variable bills, shops, price going down, old increase, stopped payment', () => {
  assert.deepEqual(run([sub('Énergie Verte', 60)], monthly('ENERGIE VERTE', [55, 61, 58, 72, 80, 91])).increases, [], 'a bill that changes every month');
  const shop = [...monthly('AMAZON', [6.99, 6.99, 6.99, 6.99]), { date: '2026-12-12', amount: -1599, payee: 'Amazon' }, { date: '2026-12-15', amount: -8990, payee: 'Amazon' }];
  assert.deepEqual(run([sub('Amazon Prime', 6.99)], shop.sort((a, b) => a.date.localeCompare(b.date))).increases, [], 'a purchase at the same merchant');
  const raised = [...monthly('AMAZON', [6.99, 6.99, 6.99, 8.99]), { date: '2026-12-12', amount: -1599, payee: 'Amazon' }];
  assert.deepEqual(run([sub('Amazon Prime', 6.99)], raised).increases, [], 'an increase or a purchase? nothing is said');
  assert.deepEqual(run([sub('Mobile', 9.99)], monthly('Mobile', [12.99, 12.99, 9.99, 9.99])).increases, []);
  assert.deepEqual(run([sub('Presse', 9)], monthly('Presse', [7, 7, 9, 9, 9, 9, 9, 9, 9, 9, 9])).increases, [], 'nine months ago');
  assert.deepEqual(run([sub('Presse', 9)], monthly('Presse', [7, 7, 7, 9]), '2027-04-01').increases, [], 'no longer paid');
});

test('yearly: one earlier payment is enough', () => {
  const p = [['2024-12-10', 95], ['2025-12-09', 99], ['2026-12-11', 119]].map(([date, a]) => ({ date, amount: -a * 100, payee: 'MAIF Habitation' }));
  const r = run([sub('Maif habitation', 119, { cycle: 'yearly' })], p);
  assert.equal(r.increases.length, 1);
  assert.equal(r.increases[0].more_per_year, 20.04);
});

test('paid twice: same days, or month after month; money back and two declared contracts are fine', () => {
  const s = [sub('Salle Forme', 30)], once = monthly('Salle Forme', [30, 30, 30, 30]);
  const twin = { date: '2026-12-06', amount: -3000, payee: 'SALLE FORME' };
  const sorted = (l) => l.sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(run(s, once).twice, []);
  assert.deepEqual(run(s, sorted([...once, twin])).twice, [{ name: 'Salle Forme', price: 30, extra_payments: 1, last: '2026-12' }]);
  assert.deepEqual(run(s, sorted([...once, twin, { date: '2026-12-15', amount: 3000, payee: 'Salle Forme' }])).twice, [], 'given back');
  const second = once.map((p) => ({ ...p, date: addDays(p.date, 12) }));
  assert.equal(run(s, sorted([...once, ...second])).twice[0].extra_payments >= 2, true);
  const two = run([sub('Salle Forme', 30, { payer: 'A' }), sub('salle forme', 30, { payer: 'B' })], sorted([...once, ...second]));
  assert.deepEqual(two.twice, [], 'two contracts: two payments');
  assert.deepEqual(two.declared_twice, [{ names: ['Salle Forme', 'salle forme'], different_payers: true }]);
});

test('regular payments without a subscription: not shops, not one-off payments, not ambiguous names', () => {
  const pays = [...monthly('Stockage Nuage', [2.99, 2.99, 2.99, 2.99]), ...monthly('Google', [1.99, 1.99, 1.99]),
    ...Array.from({ length: 30 }, (_, i) => ({ date: addDays('2026-09-20', i * 3), amount: -4000, payee: 'Supermarché' })),
    { date: '2025-11-28', amount: -4500, payee: 'Domaine Exemple' }, { date: '2026-11-29', amount: -4700, payee: 'Domaine Exemple' }, { date: '2026-12-01', amount: -900, payee: 'Cinéma' }]
    .sort((a, b) => a.date.localeCompare(b.date));
  const r = run([sub('Google One', 1.99), sub('Google Workspace', 6.9)], pays);
  assert.deepEqual(r.undeclared, [{ payee: 'Domaine Exemple', cycle: 'yearly', amount: 47, times: 2 }, { payee: 'Stockage Nuage', cycle: 'monthly', amount: 2.99, times: 4 }]);
});

// --- the tool --------------------------------------------------------------------------------------
const recent = (payee, prices, o) => prices.map((p, i) => ({ date: addDays(today(), -3 - 30 * (prices.length - 1 - i)), amount: -Math.round(p * 100), payee, category: 'Abonnements', group: null, account: 'Joint', account_id: 'j', ...o }));
const sources = () => ({
  subscriptions: { async list() { return [sub('Netflix', 13.49)]; } },
  finances: { async snapshot() { return { rows: [], accounts: [{ id: 'j', name: 'Joint' }, { id: 'c', name: 'Camille' }] }; },
    async payments() { return { currency: 'EUR', payments: [...recent('Netflix', [11.99, 11.99, 11.99, 13.49]), ...recent('Secret Club', [20, 20, 20, 20], { account: 'Camille', account_id: 'c' }),
      ...recent('Cabinet Kiné', [25, 25, 25, 25], { category: 'Kiné', group: 'Santé' })] }; } },
});
const tool = (finances, src = sources()) => {
  const entries = [], policy = new Policy({ finances });
  return { entries, t: buildTools({ ...src, policy, audit: { record: (e) => entries.push(e) } }).find((x) => x.name === 'check_subscriptions') };
};

test('tool: off by default; undeclared payees are only counted unless allowed; hidden categories left out', async () => {
  assert.equal(tool({}).t, undefined);
  const { t, entries } = tool({ subscription_checks: 'declared', hidden_categories: ['Santé'] });
  const r = await t.run();
  assert.equal(r.price_increases[0].now, 13.49);
  assert.deepEqual(r.regular_payments_without_subscription, { count: 1, total_per_month: 20, payments: undefined });
  assert.ok(!/Secret|Kin/.test(JSON.stringify([r, entries])), 'no payee, in the answer or in the audit log');
  assert.match(r.left_out, /hidden/);
  const all = await tool({ subscription_checks: 'all', hidden_categories: ['Santé'] }).t.run();
  assert.deepEqual(all.regular_payments_without_subscription.payments.map((p) => p.payee), ['Secret Club']);
  const unsorted = sources();
  unsorted.finances.payments = async () => ({ currency: 'EUR', payments: recent('Docteur Exemple', [30, 30, 30, 30], { category: null }) });
  const named = async (hidden_categories) => (await tool({ subscription_checks: 'all', hidden_categories }, unsorted).t.run()).regular_payments_without_subscription.payments.map((p) => p.payee);
  assert.deepEqual(await named(['Santé']), ['(uncategorized)'], 'it could belong to a hidden category');
  assert.deepEqual(await named([]), ['Docteur Exemple']);
  assert.throws(() => new Policy({ finances: { subscription_checks: true } }), /subscription_checks/);
  assert.match(new Policy({ finances: { subscription_checks: 'declared' } }).describe().budget.shown, /except the prices paid/);
});

test('tool: a member only gets the payments of the accounts they see', async () => {
  const cfg = parseMembers([{ id: 'camille', accounts: ['Camille'] }, { id: 'alex' }], { accounts: ['Joint'] });
  const as = async (id) => (await tool({ subscription_checks: 'all' }, scopeSources(sources(), cfg, id)).t.run()).regular_payments_without_subscription.payments.map((p) => p.payee);
  assert.ok((await as('camille')).includes('Secret Club'));
  assert.ok(!(await as('alex')).includes('Secret Club'));
});

test('payments read from the budget: transfers, deleted, off-budget and dead splits left out', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`create table accounts (id text, name text, offbudget integer, tombstone integer default 0); insert into accounts (id, name, offbudget) values ('a', 'Joint', 0), ('o', 'Livret', 1);
    create table payees (id text, name text, transfer_acct text); insert into payees values ('n', 'Netflix', null), ('t', '', 'o');
    create table payee_mapping (id text, targetId text); insert into payee_mapping values ('n', 'n'), ('n-old', 'n'), ('t', 't');
    create table category_groups (id text, name text); create table categories (id text, name text, cat_group text);
    insert into category_groups values ('g', 'Quotidien'); insert into categories values ('c', 'Abonnements', 'g');
    create table transactions (id text, acct text, amount integer, description text, date integer, category text, isParent integer default 0, isChild integer default 0, parent_id text, starting_balance_flag integer default 0, tombstone integer default 0)`);
  const d = Number(today().replaceAll('-', ''));
  const ins = (o) => db.prepare(`insert into transactions (${Object.keys(o).join(',')}) values (${Object.keys(o).map(() => '?').join(',')})`).run(...Object.values(o));
  const base = { acct: 'a', description: 'n', date: d, category: 'c' };
  ins({ ...base, id: '1', amount: -100 }); ins({ ...base, id: '2', amount: -200, description: 'n-old' }); ins({ ...base, id: '3', amount: -300, tombstone: 1 });
  ins({ ...base, id: '4', amount: -400, acct: 'o' }); ins({ ...base, id: '5', amount: -500, description: 't' }); ins({ ...base, id: '6', amount: -600, isParent: 1 });
  ins({ ...base, id: '7', amount: -700, isChild: 1, parent_id: '6', description: null }); ins({ ...base, id: '8', amount: -800, isParent: 1, tombstone: 1 }); ins({ ...base, id: '9', amount: -900, isChild: 1, parent_id: '8' });
  assert.deepEqual(readPayments(db).map((p) => p.amount).sort((a, b) => b - a), [-100, -200, -700]);
  assert.deepEqual(readPayments(db)[0], { date: today(), amount: -100, payee: 'Netflix', category: 'Abonnements', group: 'Quotidien', account: 'Joint', account_id: 'a' });
  db.close();
});
