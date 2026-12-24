// Monthly recap of the household, sent through the same channel as the deadlines (hearthold notify), once a month.
// Off by default: amounts leave the house. It is built from the tools given to the AI, so the same privacy rules apply.
import { buildTools, collectDeadlines } from './tools.mjs';
import { addDays, addMonths, today as todayIso } from './dates.mjs';
import { send, loadState, saveState } from './notify.mjs';

const WAIT_DAY = 10; // a budget not synced since last month: wait for it until then, afterwards say so
const TOP = 5;

const T = {
  fr: {
    head: (m) => `Bilan du mois : ${m}`, spent: 'Dépensé', income: 'Reçu', left: 'Reste', usual: (p) => (p > 0 ? `${p} % de plus que d'habitude` : p < 0 ? `${-p} % de moins que d'habitude` : "comme d'habitude"),
    top: 'Principales dépenses', over: 'Budget dépassé', by: (a) => `dépassé de ${a}`, subs: (n, a) => `Abonnements : ${a} par mois (${n})`, up: 'Prix en hausse', twice: 'Peut-être payé deux fois',
    next: 'Dans les 30 jours', more: (n) => `… et ${n} de plus`, masked: 'catégories masquées', none: 'sans catégorie', doc: 'un papier', sub: 'un abonnement', per: 'par an',
    hidden: { over: (n) => `Budgets dépassés : ${n}`, up: (n) => `Prix en hausse : ${n} abonnement(s)`, twice: (n) => `Peut-être payés deux fois : ${n} abonnement(s)` },
    stale: (d) => `Budget arrêté au ${d} : les chiffres peuvent être incomplets.`,
  },
  en: {
    head: (m) => `Monthly recap: ${m}`, spent: 'Spent', income: 'Received', left: 'Left', usual: (p) => (p > 0 ? `${p}% more than usual` : p < 0 ? `${-p}% less than usual` : 'as usual'),
    top: 'Main expenses', over: 'Over budget', by: (a) => `over by ${a}`, subs: (n, a) => `Subscriptions: ${a} per month (${n})`, up: 'Price increases', twice: 'Maybe paid twice',
    next: 'In the next 30 days', more: (n) => `… and ${n} more`, masked: 'hidden categories', none: 'uncategorized', doc: 'a paper', sub: 'a subscription', per: 'per year',
    hidden: { over: (n) => `Budgets exceeded: ${n}`, up: (n) => `Price increases: ${n} subscription(s)`, twice: (n) => `Maybe paid twice: ${n} subscription(s)` },
    stale: (d) => `Budget data stops on ${d}: the figures may be incomplete.`,
  },
};
const flat = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

/** The figures of a month (YYYY-MM), as the privacy rules allow them. */
export async function recapData({ documents, subscriptions, finances, policy, month, today = todayIso() }) {
  const tools = Object.fromEntries(buildTools({ documents, subscriptions, finances, policy, audit: { record() {} } }).map((t) => [t.name, t]));
  const out = { month };
  // The month told about must be within the history the rules open; the months before it give what is usual.
  const max = policy.rules.finances.max_months, ago = Math.round((Date.parse(today.slice(0, 7) + '-01') - Date.parse(month + '-01')) / (30.4375 * 864e5));
  if (tools.spending_by_category && ago < max) {
    const read = async (m) => { const r = await tools.spending_by_category.run({ month: m }); return { ...r.months[0], currency: r.currency, as_of: r.data_as_of }; };
    out.budget = await read(month);
    const before = [];
    for (let i = 1; i <= 3 && ago + i < max; i++) { const m = await read(addMonths(month + '-01', -i).slice(0, 7)); if (m.expenses > 0) before.push(m.expenses); }
    if (before.length >= 2) out.usual = before.reduce((a, b) => a + b, 0) / before.length;
  }
  if (tools.list_subscriptions) { const r = await tools.list_subscriptions.run(); out.subscriptions = { count: r.subscriptions.filter((s) => s.currency === 'EUR').length, total: r.total_per_month_eur }; }
  if (tools.check_subscriptions) { const r = await tools.check_subscriptions.run(); out.increases = r.price_increases; out.twice = r.paid_twice; }
  // Monthly payments would only be noise here; so would what is too far to act on.
  out.deadlines = (await collectDeadlines({ documents, subscriptions, policy }, today, addDays(today, 30))).filter((e) => e.reminder !== null);
  return out;
}

export function formatRecap(d, { titles = true, lang = 'fr', today = todayIso() } = {}) {
  const t = T[lang], locale = lang === 'fr' ? 'fr-FR' : 'en-GB', currency = d.budget?.currency || 'EUR';
  const money = (n, cur = currency) => new Intl.NumberFormat(locale, { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(Math.round(n) || 0).replace(/[\u00a0\u202f]/g, ' ');
  const exact = (n) => new Intl.NumberFormat(locale, { style: 'currency', currency }).format(n).replace(/[\u00a0\u202f]/g, ' ');
  const day = (s) => (lang === 'fr' ? s.slice(0, 10).split('-').reverse().slice(0, 2).join('/') : s.slice(0, 10));
  const label = (c) => (c === '(masked)' ? t.masked : c === '(uncategorized)' ? t.none : flat(c));
  const blocks = [t.head(new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(d.month + '-01T00:00:00Z')))];
  const list = (head, items) => { if (items.length) blocks.push([`${head}${lang === 'fr' ? ' :' : ':'}`, ...items.map((x) => `• ${x}`)].join('\n')); };
  const b = d.budget;
  if (b && (b.expenses || b.income)) {
    const usual = d.usual ? ` (${t.usual(Math.round((b.expenses / d.usual - 1) * 100))})` : '';
    const colon = lang === 'fr' ? ' : ' : ': ';
    blocks.push([`${t.spent}${colon}${money(b.expenses)}${usual}`, ...(b.income ? [`${t.income}${colon}${money(b.income)} · ${t.left}${colon}${money(Math.round(b.income) - Math.round(b.expenses))}`] : []),
      ...(stale(d) ? [t.stale(day(b.as_of))] : [])].join('\n'));
    // What the rules hide stays one line without a name, and says nothing about its budget.
    const over = b.expenses_by_category.filter((c) => c.budgeted > 0 && c.left <= -1 && c.category !== '(masked)');
    if (titles) {
      list(t.top, b.expenses_by_category.filter((c) => c.spent > 0).slice(0, TOP).map((c) => `${label(c.category)} ${money(c.spent)}`));
      list(t.over, over.map((c) => `${label(c.category)}, ${t.by(money(-c.left))}`));
    } else if (over.length) blocks.push(t.hidden.over(over.length));
  }
  if (d.subscriptions?.count) blocks.push(t.subs(d.subscriptions.count, money(d.subscriptions.total, 'EUR')));
  if (titles) {
    list(t.up, (d.increases || []).map((x) => `${flat(x.name)} ${exact(x.before)} → ${exact(x.now)} (+${money(x.more_per_year)} ${t.per})`));
    list(t.twice, (d.twice || []).map((x) => `${flat(x.name)} ${exact(x.price)}`));
  } else {
    if (d.increases?.length) blocks.push(t.hidden.up(d.increases.length));
    if (d.twice?.length) blocks.push(t.hidden.twice(d.twice.length));
  }
  const next = d.deadlines.slice(0, 10).map((e) => `${day(e.date)} — ${titles ? flat(e.title) : e.source.startsWith('subscriptions') ? t.sub : t.doc}`);
  if (d.deadlines.length > next.length) next.push(t.more(d.deadlines.length - next.length));
  list(t.next, next);
  return blocks.length > 1 ? blocks.join('\n\n') : null;
}
/** The budget was last changed before the end of the month told about. */
const stale = (d) => !!d.budget?.as_of && d.budget.as_of.slice(0, 7) <= d.month;

/**
 * Send last month's recap, once. Called every day by « hearthold notify »: nothing happens once it is sent.
 * It is remembered only after a successful send, like the deadlines.
 */
export async function runRecap({ documents, subscriptions, finances, policy, notify, url = null, stateFile = null, dryRun = false, today = todayIso(), audit = null, fetchImpl = fetch }) {
  const month = addMonths(today.slice(0, 7) + '-01', -1).slice(0, 7), key = `recap:${month}`;
  const state = stateFile ? loadState(stateFile) : {};
  if (!dryRun && Object.hasOwn(state, key)) return { sent: 0, text: null };
  const data = await recapData({ documents, subscriptions, finances, policy, month, today });
  if (!dryRun && stale(data) && Number(today.slice(8)) < WAIT_DAY) return { sent: 0, text: null, waiting: 'the budget has not been updated since last month' };
  const text = formatRecap(data, { titles: notify.titles, lang: notify.lang, today });
  if (!text) return { sent: 0, text: null };
  if (dryRun) return { sent: 0, text, dryRun: true };
  await send({ format: notify.format, url, title: notify.title, text, notices: [], timeout_s: notify.timeout_s }, fetchImpl);
  state[key] = today;
  if (stateFile) saveState(stateFile, state);
  audit?.record({ tool: 'recap', args: { month, format: notify.format, titles: notify.titles }, shown: data.deadlines.filter((e) => e.document_id).map((e) => e.document_id) });
  return { sent: 1, text };
}
