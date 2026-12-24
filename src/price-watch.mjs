// Subscriptions compared with what the bank really takes: price increases, payments made twice, regular payments that no
// subscription explains. Plain arithmetic, no AI; when a payment cannot be told apart, nothing is said about it.
import { addDays, monthlyCost, today } from './dates.mjs';
import { clean } from './privacy.mjs';

const NOISE = new Set(['the', 'les', 'des', 'and', 'com', 'www', 'net', 'org', 'sas', 'sarl', 'ltd', 'inc', 'llc', 'gmbh', 'europe', 'france', 'international',
  'abonnement', 'abo', 'subscription', 'prlv', 'prelevement', 'sepa', 'paiement', 'payment', 'carte', 'card', 'achat', 'facture', 'mensuel', 'annuel',
  'paypal', 'sumup', 'stripe', 'visa', 'mastercard', 'paris', 'mandat', 'ref', 'echeance', 'recurrent',
  'premium', 'standard', 'basic', 'famille', 'family', 'duo', 'solo', 'essentiel']);
const euros = (cents) => Math.round(cents) / 100;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const close = (a, b, share = 0.01) => Math.abs(a - b) <= Math.max(5, Math.abs(b) * share); // cents

/** The words that identify a name: « PRLV SEPA Netflix.com 0123 » → netflix */
export function words(name) {
  return new Set(String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/)
    .filter((w) => w.length > 2 && !NOISE.has(w)));
}
/** One name holds every word of the other: how many words they share, otherwise 0. */
function common(a, b) {
  const n = [...a].filter((w) => b.has(w)).length;
  return n && n === Math.min(a.size, b.size) ? n : 0;
}

/** Days between two payments of a cycle, and how far from it a real one may fall (week-ends, short months). */
function rhythm(cycle, every = 1) {
  const days = { weekly: 7, monthly: 30.4375, yearly: 365.25 }[cycle];
  return days ? { days: days * every, slack: cycle === 'weekly' ? 2 : cycle === 'monthly' ? 7 : 20 } : null;
}

/** A run of payments ending with this one, each a cycle after the one before, at the same price when there is a choice. Oldest first. */
function runTo(last, payments, r) {
  const out = [last];
  for (;;) {
    const near = payments.filter((p) => p.date < out[0].date && Math.abs(daysBetween(p.date, out[0].date) - r.days) <= r.slack);
    if (!near.length) return out;
    const off = (p) => Math.abs(daysBetween(p.date, out[0].date) - r.days) + (close(p.amount, out[0].amount) ? 0 : 1000);
    out.unshift(near.reduce((a, b) => (off(b) < off(a) ? b : a)));
  }
}

/**
 * The regular payments up to the last cycle. Several payments in that cycle (a shop also sells other things): the one at the
 * usual price is the regular one; when none is, nobody can tell which it is, and there is no answer.
 */
function regular(payments, r) {
  const last = payments.at(-1).date;
  const runs = payments.filter((p) => daysBetween(p.date, last) < r.days - r.slack).map((p) => runTo(p, payments, r));
  const usual = runs.filter((run) => run.length > 1 && close(run.at(-1).amount, run.at(-2).amount));
  if (usual.length) return usual.reduce((a, b) => (b.length >= a.length ? b : a));
  return runs.some((run) => !close(run.at(-1).amount, runs[0].at(-1).amount)) ? [] : runs.at(-1);
}

/** Prices one after the other: [{ price, times, since }]. */
function levels(run) {
  const out = [];
  for (const p of run) {
    const l = out.at(-1);
    if (l && close(-p.amount, l.price)) l.times++;
    else out.push({ price: -p.amount, times: 1, since: p.date });
  }
  return out;
}

/**
 * subscriptions: as given by the connector; payments: [{ date, amount (cents, negative when paid), payee }].
 * Returns { increases, differs, twice, declared_twice, undeclared }, amounts in the currency of the budget.
 */
export function watch({ subscriptions, payments, currency = 'EUR', now = today() }) {
  const subs = subscriptions.map((s) => ({ s, words: words(s.name), rhythm: rhythm(s.cycle, s.every), paid: [] }));
  const byPayee = new Map();
  for (const p of payments) {
    if (!p.payee || p.date > now) continue;
    const w = words(p.payee), key = [...w].sort().join(' ');
    if (!key) continue;
    if (!byPayee.has(key)) byPayee.set(key, { payee: p.payee, words: w, paid: [], refunds: [] });
    byPayee.get(key)[p.amount < 0 ? 'paid' : 'refunds'].push(p);
  }
  for (const g of byPayee.values()) {
    g.paid.sort((a, b) => a.date.localeCompare(b.date));
    // Money back for the same amount within 45 days: that payment does not count.
    for (const r of g.refunds) {
      const i = g.paid.findLastIndex((p) => close(-p.amount, r.amount) && p.date <= r.date && daysBetween(p.date, r.date) <= 45);
      if (i >= 0) g.paid.splice(i, 1);
    }
    const scored = subs.map((x) => [common(x.words, g.words), x]).filter(([n]) => n > 0);
    const best = Math.max(0, ...scored.map(([n]) => n));
    g.subs = scored.filter(([n]) => n === best).map(([, x]) => x);
  }

  const increases = [], differs = [], twice = [];
  for (const x of subs) {
    if (!x.rhythm || x.s.currency !== currency) continue;
    const price = Math.round(x.s.price * 100);
    if (!(price > 0)) continue;
    // Payees that point to this subscription only, and amounts that look like it: a shop also sells other things.
    const paid = [...byPayee.values()].filter((g) => g.subs.length === 1 && g.subs[0] === x).flatMap((g) => g.paid)
      .filter((p) => -p.amount >= price * 0.4 && -p.amount <= price * 2.5).sort((a, b) => a.date.localeCompare(b.date));
    if (!paid.length || daysBetween(paid.at(-1).date, now) > x.rhythm.days + 2 * x.rhythm.slack) continue; // stopped, or not seen yet
    const yearly = x.rhythm.days > 180, run = regular(paid, x.rhythm);
    if (run.length < (yearly ? 2 : 3)) continue;
    const l = levels(run), cur = l.at(-1), before = l.at(-2);
    // A bill that changes every time (energy, phone) has no price: the one before must have been paid at least twice.
    const steady = l.length === 1 || yearly || before.times >= 2;
    if (!steady) continue;
    if (before && cur.price > before.price && daysBetween(cur.since, now) <= (yearly ? 400 : 190)) {
      const a = euros(before.price), b = euros(cur.price);
      increases.push({ name: x.s.name, before: a, now: b, since: cur.since.slice(0, 7), percent: Math.round((b / a - 1) * 100),
        more_per_year: Math.round((monthlyCost(b, x.s.cycle, x.s.every) - monthlyCost(a, x.s.cycle, x.s.every)) * 12 * 100) / 100 });
    }
    if (!close(cur.price, price)) differs.push({ name: x.s.name, declared: x.s.price, paid: euros(cur.price) });
    // Same price again long before the next one was due, twice at least or within three days.
    const near = paid.filter((p) => daysBetween(p.date, now) <= Math.max(100, x.rhythm.days * 1.5));
    const extra = near.filter((p, i) => i > 0 && close(p.amount, near[i - 1].amount) && daysBetween(near[i - 1].date, p.date) < (x.rhythm.days - x.rhythm.slack) * 0.7);
    const sameDays = extra.some((p) => { const i = near.indexOf(p); return daysBetween(near[i - 1].date, p.date) <= 3; });
    if (extra.length >= 2 || sameDays) twice.push({ name: x.s.name, price: euros(cur.price), extra_payments: extra.length, last: extra.at(-1).date.slice(0, 7) });
  }

  const declared_twice = [];
  subs.forEach((x, i) => {
    const same = subs.slice(i + 1).find((y) => x.words.size && x.words.size === y.words.size && common(x.words, y.words) === x.words.size);
    if (same) declared_twice.push({ names: [x.s.name, same.s.name], different_payers: x.s.payer !== same.s.payer || undefined });
  });

  const undeclared = [];
  for (const g of byPayee.values()) {
    if (g.subs.length || g.paid.length < 2) continue;
    for (const [cycle, min] of [['monthly', 3], ['yearly', 2]]) {
      const r = rhythm(cycle), run = regular(g.paid, r);
      if (run.length < min || daysBetween(run.at(-1).date, now) > r.days + 2 * r.slack) continue;
      // Only what is paid at that rhythm and about the same price each time: not a shop where one goes often.
      const during = g.paid.filter((p) => p.date >= run[0].date).length;
      const mid = run.map((p) => -p.amount).sort((a, b) => a - b)[run.length >> 1];
      if (during > run.length + 1 || run.some((p) => !close(-p.amount, mid, 0.25))) continue;
      undeclared.push({ payee: g.payee, ...(g.paid.some((p) => p.category == null) && { unsorted: true }), cycle, amount: euros(-run.at(-1).amount), times: run.length });
      break;
    }
  }
  undeclared.sort((a, b) => monthlyCost(b.amount, b.cycle) - monthlyCost(a.amount, a.cycle));
  return { increases, differs, twice, declared_twice, undeclared };
}

/** The MCP tool. privacy.finances.subscription_checks: "off" (default), "declared", or "all" (names the undeclared payees). */
export function subscriptionChecksTool({ subscriptions, finances, policy, audit }) {
  const named = policy.rules.finances.subscription_checks === 'all';
  return {
    name: 'check_subscriptions',
    title: 'Check subscriptions against the budget',
    description: 'Compares the declared subscriptions (Wallos) with what was really paid (Actual Budget): price increases, prices that differ from the '
      + 'declared one, payments made twice, subscriptions declared twice, and regular payments that match no declared subscription'
      + (named ? '. ' : ' (their number and total only, never who is paid). ')
      + 'Computed in code; these are leads to check, not certainties: rent, insurance or a loan are regular payments too.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run() {
      const [subs, { payments, currency }] = await Promise.all([subscriptions.list(), finances.payments()]);
      const seen = payments.filter((p) => !policy.hiddenCategory(p.category, p.group));
      const r = watch({ subscriptions: subs, payments: seen, currency });
      // Without a category, nobody knows whether a payment belongs to a hidden one: its payee is not named.
      const name = (s) => policy.redact(clean(s, 80));
      const rename = (l) => l.map((x) => ({ ...x, name: name(x.name) }));
      const found = r.increases.length + r.differs.length + r.twice.length + r.declared_twice.length;
      const perMonth = Math.round(r.undeclared.reduce((s, u) => s + monthlyCost(u.amount, u.cycle), 0) * 100) / 100;
      audit.record({ tool: 'check_subscriptions', args: {}, shown: [`${found} finding(s) on declared subscriptions`, ...(named ? [`${r.undeclared.length} undeclared payee(s)`] : [])],
        withheld: [...(named || !r.undeclared.length ? [] : [`${r.undeclared.length} undeclared payee(s)`]), ...(seen.length < payments.length ? ['payments of hidden categories'] : [])] });
      return {
        currency, price_increases: rename(r.increases), different_from_declared: rename(r.differs), paid_twice: rename(r.twice),
        declared_twice: r.declared_twice.map((d) => ({ ...d, names: d.names.map(name) })),
        regular_payments_without_subscription: { count: r.undeclared.length, total_per_month: perMonth,
          payments: named ? r.undeclared.map(({ unsorted, ...u }) => ({ ...u, payee: unsorted && policy.hiddenCats.size ? '(uncategorized)' : name(u.payee) })) : undefined },
        left_out: seen.length < payments.length ? 'payments of the categories hidden by the privacy rules' : undefined,
        subscriptions_compared: subs.filter((s) => s.currency === currency).length,
      };
    },
  };
}

/** Payments (cents, negative when paid) from the budget database: transfers and off-budget accounts left out. */
export function readPayments(db, months = 25) {
  const has = (t) => !!db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(t);
  const from = Number(addDays(today(), -Math.round(months * 30.4375)).replaceAll('-', ''));
  const pm = has('payee_mapping'), cm = has('category_mapping');
  return db.prepare(`select t.date, t.amount, p.name as payee, c.name as category, g.name as grp, a.id as account_id, a.name as account
    from transactions t join accounts a on a.id = t.acct and a.tombstone = 0
    left join transactions par on par.id = t.parent_id
    ${pm ? 'left join payee_mapping pm on pm.id = coalesce(t.description, par.description)' : ''}
    join payees p on p.id = ${pm ? 'pm.targetId' : 'coalesce(t.description, par.description)'}
    ${cm ? 'left join category_mapping cm on cm.id = t.category' : ''}
    left join categories c on c.id = ${cm ? 'coalesce(cm.transferId, t.category)' : 't.category'} left join category_groups g on g.id = c.cat_group
    where t.tombstone = 0 and t.isParent = 0 and (t.isChild = 0 or (par.id is not null and par.tombstone = 0)) and t.starting_balance_flag = 0
      and p.transfer_acct is null and ifnull(a.offbudget, 0) = 0 and t.amount != 0 and t.date >= ? order by t.date`).all(from)
    .map((t) => ({ date: String(t.date).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), amount: Number(t.amount), payee: clean(t.payee, 80),
      category: t.category == null ? null : clean(t.category, 80), group: t.grp == null ? null : clean(t.grp, 80), account: clean(t.account, 80), account_id: t.account_id }));
}
