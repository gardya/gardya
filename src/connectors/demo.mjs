// Demo connectors: the fictional household of demo/household.json, with dates relative to today.
import fs from 'node:fs';
import { addDays, addMonths, today } from '../dates.mjs';

const load = () => JSON.parse(fs.readFileSync(new URL('../../demo/household.json', import.meta.url), 'utf8'));
const rel = (n) => (n === null || n === undefined ? null : addDays(today(), n));

export class DemoDocuments {
  constructor(policy = null) { this.policy = policy; this.docs = load().documents.map((d) => this.normalize(d)); }

  normalize(d) {
    return { id: d.id, title: d.title, type: d.type, correspondent: d.correspondent, created: rel(d.created_in_days),
      deadline: rel(d.deadline_in_days), deadline_label: d.deadline_label || null, highlight: null, owner: null, tags: d.tags || [],
      content: d.content.replace(/\{in:(-?\d+)\}/g, (_, n) => rel(Number(n)).split('-').reverse().join('/')), // « {in:20} » → a date in 20 days
      added: rel(d.added_in_days ?? d.created_in_days) + 'T08:00:00+00:00', original_file_name: d.file || null,
      link: `https://paperless.example.org/documents/${d.id}/details` };
  }

  async search(query, { filter } = {}) {
    const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const words = fold(query).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const score = (d) => words.filter((w) => fold(`${d.title} ${d.correspondent || ''} ${d.content}`).includes(w)).length;
    const docs = filter ? this.docs.filter(filter) : this.docs; // same contract as Paperless: scope before the fallback
    let hits = docs.map((d) => [score(d), d]).filter(([s]) => s === words.length && s > 0);
    let matching = 'all words';
    if (!hits.length) { hits = docs.map((d) => [score(d), d]).filter(([s]) => s > 0); matching = 'any word'; }
    hits.sort((a, b) => b[0] - a[0]);
    return { total: hits.length, matching, documents: hits.map(([, d]) => ({ ...d, highlight: d.content.slice(0, 160) })) };
  }

  async document(id) { return this.docs.find((d) => d.id === id) || null; }

  async inventory({ judged = false } = {}) { return this.docs.map((d) => (judged && this.policy ? this.policy.judge(d) : { ...d, content: '' })); }

  async withDeadlines() { return this.docs.filter((d) => d.deadline); }

  async triageCandidates(since) {
    return this.docs.filter((d) => Date.parse(d.added) > Date.parse(since)).sort((a, b) => Date.parse(a.added) - Date.parse(b.added) || a.id - b.id)
      .map((d) => ({ ...d, content: '', modified: d.added }));
  }

  async triageText(id, type) { const d = this.docs.find((x) => x.id === id); return d && d.type === type ? d.content : null; }

  async triageLists(exclude = []) {
    const ok = (t) => !!this.policy?.allowed.has(t);
    const out = new Set(exclude.map((s) => s.toLowerCase()));
    return { types: [...new Set(this.docs.map((d) => d.type).filter(ok))].sort(),
      correspondents: [...new Set(this.docs.filter((d) => ok(d.type)).map((d) => d.correspondent).filter((c) => c && !out.has(c.toLowerCase())))].sort(),
      hasDeadline: true, hasLabel: true };
  }
}

/** Monthly totals for the last 25 months, varying a little from month to month (deterministic), current month partial. */
export class DemoFinances {
  async payments() {
    const f = load().finances, now = today(), out = [];
    for (let i = 0; i < 12; i++) for (const p of f.payments) {
      const date = addDays(addMonths(now.slice(0, 7) + '-01', -i), p.day - 1);
      const price = p.was && i >= p.changed_months_ago ? p.was : p.amount, account = p.account || f.accounts[0].name;
      if (date <= now) out.push({ date, amount: -Math.round(price * 100), payee: p.payee, category: 'Abonnements', group: 'Quotidien', account, account_id: account });
    }
    return { payments: out, currency: 'EUR' };
  }

  async snapshot() {
    const f = load().finances;
    const now = today(), cur = now.slice(0, 7);
    const day = Number(now.slice(8, 10)), days = Number(addDays(addMonths(cur + '-01', 1), -1).slice(8, 10));
    const rows = [];
    for (let i = 0; i < 25; i++) {
      const month = addMonths(cur + '-01', -i).slice(0, 7);
      for (const c of f.categories) {
        const jitter = c.fixed ? 1 : 0.85 + (hash(`${c.name}|${month}`) % 31) / 100;
        const share = month === cur ? (c.fixed ? (day >= 5 ? 1 : 0) : day / days) : 1;
        rows.push({ month, category: c.name, group: c.group || null, income: !!c.income, account: c.account || f.accounts[0].name, account_id: c.account || f.accounts[0].name,
          amount: Math.round(c.monthly * jitter * share * 100), budgeted: null, transactions: 1 });
        if (c.budget != null) rows.push({ month, category: c.name, group: c.group || null, income: !!c.income, account: null, account_id: null, amount: 0, budgeted: Math.round(c.budget * 100), transactions: 0 });
      }
    }
    return { budget: f.budget, currency: 'EUR', link: 'https://budget.example.org/', updated: now + 'T06:00:00',
      rows, accounts: f.accounts.map((a) => ({ id: a.name, name: a.name, offbudget: !!a.offbudget, closed: !!a.closed, balance: Math.round(a.balance * 100), scheduled: Math.round((a.scheduled || 0) * 100) })) };
  }
}

const slug = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const hash = (s) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

export class DemoSubscriptions {
  async list() {
    return load().subscriptions.map((s) => ({ name: s.name, price: s.price, currency: s.currency, cycle: s.cycle, every: s.every,
      next_payment: rel(s.next_in_days), category: s.category, auto_renew: s.auto_renew, cancellation_date: rel(s.cancellation_in_days),
      notes: s.notes || null, payer: s.payer || null, link: 'https://wallos.example.org/' }));
  }
}

/** Events and tasks of the fictional household, read-only (the demo never writes). */
export class DemoCalendar {
  constructor() { this.link = 'https://cal.example.org/'; this.write = false; }

  async calendars() {
    const d = load().calendar;
    return [...new Set([...d.events, ...d.tasks].map((e) => e.calendar))].map((name) => ({ name, url: new URL(`https://cal.example.org/martin/${slug(name)}/`) }));
  }

  async events(from, to) {
    return load().calendar.events.map((e) => ({ calendar: e.calendar, calendar_path: e.path || `martin/${slug(e.calendar)}`, title: e.title, date: rel(e.in_days), time: e.time || null,
      end_date: e.end_in_days ? rel(e.end_in_days) : null, end_time: e.end_time || null, location: e.location || null, class: e.class || 'PUBLIC' }))
      .filter((e) => (e.end_date ?? e.date) >= from && e.date < to);
  }

  async tasks() {
    return load().calendar.tasks.map((t) => ({ calendar: t.calendar, calendar_path: t.path || `martin/${slug(t.calendar)}`, title: t.title, due: rel(t.due_in_days), time: null, class: t.class || 'PUBLIC' }))
      .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  }
}

/** Photos of the fictional household: matched on keywords (the real connector uses Immich smart search). */
export class DemoPhotos {
  async search({ query, from, to, size }) {
    const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    return load().photos.map((p) => ({ p, score: words.filter((w) => p.keywords.includes(w)).length }))
      .filter(({ p, score }) => score > 0 && (!from || rel(p.taken_in_days) >= from) && (!to || rel(p.taken_in_days) <= to))
      .sort((a, b) => b.score - a.score).slice(0, size)
      .map(({ p }) => ({ id: p.id, owner: p.owner || null, type: p.type || 'photo', taken: `${rel(p.taken_in_days)} 15:04`, city: p.city || null, country: p.country || null,
        people: p.people || [], archived: !!p.archived, hidden: false, favorite: !!p.favorite, link: `https://photos.example.org/photos/${p.id}` }));
  }
}
