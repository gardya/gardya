// The MCP tools. Each tool returns only what the privacy policy allows, and records an audit entry.
import { clean } from './privacy.mjs';
import { addDays, addMonths, today, isDate, nextOccurrence, monthlyCost } from './dates.mjs';
import { subscriptionChecksTool } from './price-watch.mjs';

const MAX_RESULTS = 8;
const MASKED = '(masked)';
const UNCATEGORIZED = '(uncategorized)';
const BUSY = 'Busy';
const euros = (cents) => Math.round(cents) / 100;

export function buildTools({ documents, subscriptions, finances, calendar, photos, englishOnly = true, policy, audit }) {
  const tools = [];

  const doc = (d) => ({ id: d.id, title: d.title, type: d.type ?? 'untyped', correspondent: d.correspondent, date: d.created,
    deadline: d.deadline, deadline_label: d.deadline_label, link: d.link });

  if (documents) {
    tools.push({
      name: 'search_documents',
      title: 'Search household documents',
      description: 'Full-text search in the household papers (Paperless-ngx): contracts, invoices, letters, tax notices, tickets… '
        + 'Returns titles, types, organisations, dates, deadlines and a short masked excerpt. Documents of confidential types '
        + '(payslips, bank statements, health, identity…) are never returned: only their number is reported.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words to look for, e.g. "assurance habitation"' } }, required: ['query'], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ query }) {
        const q = clean(query, 200);
        if (!q) throw new UserError('query is empty');
        const r = await documents.search(q);
        const shown = [], withheld = [];
        for (const d of r.documents) {
          if (!policy.classify(d).show) { withheld.push(d.id); continue; }
          if (shown.length < MAX_RESULTS) shown.push({ ...doc(d), excerpt: d.highlight ? policy.redact(d.highlight, 400) : null });
        }
        audit.record({ tool: 'search_documents', args: { query: q }, shown: shown.map((d) => d.id), withheld });
        return { query: q, matching: r.matching, total: r.total, documents: shown,
          withheld: withheld.length ? `${withheld.length} document(s) match but are confidential (by type or content) and cannot be shared here` : undefined };
      },
    });

    tools.push({
      name: 'read_document',
      title: 'Read a household document',
      description: 'Text of one document found with search_documents (truncated, with bank account, social security and other long numbers masked). '
        + 'Refused for confidential document types: the user must open those themselves.',
      inputSchema: { type: 'object', properties: { id: { type: 'integer', minimum: 1, description: 'Document id from search_documents' } }, required: ['id'], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ id }) {
        if (!Number.isInteger(id) || id < 1) throw new UserError('id must be a positive integer');
        const d = await documents.document(id);
        if (!d) { audit.record({ tool: 'read_document', args: { id }, error: 'not found' }); throw new UserError('document not found'); }
        if (!policy.classify(d).show) { // full content tested here, not only the search excerpt
          audit.record({ tool: 'read_document', args: { id }, withheld: [id] });
          return { id, refused: 'confidential document type: its content cannot be shared here; the user can open it directly', link: d.link };
        }
        audit.record({ tool: 'read_document', args: { id }, shown: [id] });
        const x = policy.excerpt(d.content);
        return { ...doc(d), text: x.text, truncated: x.truncated };
      },
    });
  }

  if (subscriptions) {
    tools.push({
      name: 'list_subscriptions',
      title: 'List subscriptions',
      description: 'Active subscriptions of the household (Wallos): price, cycle, monthly cost, next payment, renewal and planned cancellation, plus the total per month.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run() {
        const subs = (await subscriptions.list()).map((s) => ({ name: s.name, price: s.price, currency: s.currency, cycle: s.cycle, every: s.every,
          monthly_cost: monthlyCost(s.price, s.cycle, s.every), next_payment: s.next_payment, category: s.category,
          auto_renew: s.auto_renew, cancellation_date: s.cancellation_date, notes: s.notes ? policy.redact(clean(s.notes, 200)) : null }));
        audit.record({ tool: 'list_subscriptions', args: {}, shown: [`${subs.length} subscriptions`] });
        const total = Math.round(subs.reduce((a, s) => a + (s.currency === 'EUR' ? s.monthly_cost || 0 : 0), 0) * 100) / 100;
        return { subscriptions: subs, total_per_month_eur: total };
      },
    });
  }

  if (finances) {
    const fin = policy.rules.finances;
    tools.push({
      name: 'spending_by_category',
      title: 'Spending by category',
      description: 'Household budget (Actual Budget), month by month: total spent per category, the amount budgeted for it, '
        + 'income, total expenses and what is left. Totals only: individual transactions, payees and notes are never shared. '
        + 'Transfers between the household\'s own accounts are left out. The current month is partial.',
      inputSchema: { type: 'object', properties: {
        months: { type: 'integer', minimum: 1, maximum: fin.max_months, description: `How many months, the current one included (default 3, at most ${fin.max_months})` },
        month: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'One month only, e.g. "2026-11"' },
      }, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ months = 3, month } = {}) {
        const n = Math.min(Math.max(Number.isInteger(months) ? months : 3, 1), fin.max_months);
        const cur = today().slice(0, 7);
        let wanted = Array.from({ length: n }, (_, i) => addMonths(cur + '-01', -i).slice(0, 7));
        if (month !== undefined) {
          if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError('month must look like 2026-11');
          if (month > cur || month < addMonths(cur + '-01', 1 - fin.max_months).slice(0, 7)) throw new UserError(`month must be within the last ${fin.max_months} months`);
          wanted = [month];
        }
        const snap = await finances.snapshot();
        const masked = new Set();
        const out = wanted.map((m) => {
          const lines = new Map();
          for (const r of snap.rows) {
            if (r.month !== m || (!r.amount && r.budgeted == null)) continue;
            const hide = policy.hiddenCategory(r.category, r.group);
            if (hide) masked.add(r.category);
            const income = r.category == null ? r.amount > 0 : r.income;
            const key = `${income}|${hide ? '\u0000' : r.category ?? ''}`;
            const l = lines.get(key) ?? { category: hide ? MASKED : r.category ?? UNCATEGORIZED, group: hide ? null : r.group, income, amount: 0, budgeted: null };
            l.amount += r.amount;
            if (r.budgeted != null) l.budgeted = (l.budgeted ?? 0) + r.budgeted;
            lines.set(key, l);
          }
          const all = [...lines.values()];
          const exp = all.filter((l) => !l.income).map((l) => ({ category: l.category, group: l.group, spent: euros(-l.amount),
            budgeted: l.budgeted == null ? null : euros(l.budgeted), left: l.budgeted == null ? null : euros(l.budgeted + l.amount) }))
            .sort((a, b) => b.spent - a.spent);
          const inc = all.filter((l) => l.income).map((l) => ({ category: l.category, received: euros(l.amount) })).sort((a, b) => b.received - a.received);
          const income = all.filter((l) => l.income).reduce((s, l) => s + l.amount, 0);
          const spent = -all.filter((l) => !l.income).reduce((s, l) => s + l.amount, 0);
          return { month: m, partial: m === cur || undefined, income: euros(income), expenses: euros(spent), net: euros(income - spent),
            expenses_by_category: exp, income_by_category: inc };
        });
        audit.record({ tool: 'spending_by_category', args: { months: n, month }, shown: out.map((o) => `budget ${o.month}`), withheld: [...masked].map(() => 'masked category') });
        return { budget: snap.budget, currency: snap.currency, data_as_of: snap.updated, months: out,
          masked: masked.size ? `${masked.size} categor${masked.size > 1 ? 'ies' : 'y'} merged into "${MASKED}" by the privacy rules` : undefined,
          link: snap.link || undefined };
      },
    });

    if (fin.balances) {
      tools.push({
        name: 'account_balances',
        title: 'Account balances',
        description: 'Current balance of each open account of the household budget (Actual Budget), as of today, plus future-dated transactions already entered. '
          + 'Off-budget accounts (savings, investments, loans) are flagged.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
        async run() {
          const snap = await finances.snapshot();
          const accounts = snap.accounts.filter((a) => !a.closed).map((a) => ({ name: policy.redact(a.name, 80), on_budget: !a.offbudget,
            balance: euros(a.balance), scheduled: a.scheduled ? euros(a.scheduled) : undefined }));
          audit.record({ tool: 'account_balances', args: {}, shown: [`${accounts.length} accounts`] });
          return { budget: snap.budget, currency: snap.currency, data_as_of: snap.updated, accounts,
            total_on_budget: euros(snap.accounts.filter((a) => !a.closed && !a.offbudget).reduce((s, a) => s + a.balance, 0)) };
        },
      });
    }
  }

  if (subscriptions && finances && policy.rules.finances.subscription_checks !== 'off') tools.push(subscriptionChecksTool({ subscriptions, finances, policy, audit }));

  if (calendar) {
    const cal = policy.rules.calendar;
    const show = (e) => {
      const c = policy.classifyEvent(e);
      if (c.busy) return { busy: true, title: BUSY };
      return { title: policy.redact(e.title, 200), location: cal.show_location && e.location ? policy.redact(e.location, 200) : undefined };
    };
    tools.push({
      name: 'upcoming_events',
      title: 'Upcoming events and tasks',
      description: 'Household calendars (CalDAV): appointments and events in the coming days, with date, time and title, plus open tasks '
        + '(overdue ones first). Descriptions and attendees are never shared; private events only show as "busy".',
      inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: cal.max_days, description: `How many days ahead, today included (default 14, at most ${cal.max_days})` } }, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ days = 14 } = {}) {
        const n = Math.min(Math.max(Number.isInteger(days) ? days : 14, 1), cal.max_days);
        const from = today(), to = addDays(from, n);
        const [events, tasks] = await Promise.all([calendar.events(from, to), calendar.tasks()]);
        let busy = 0;
        const ev = events.map((e) => { const v = show(e); if (v.busy) busy++; return { date: e.date, time: e.time ?? undefined, end_date: e.end_date ?? undefined, end_time: e.end_time ?? undefined, ...v, calendar: e.calendar }; });
        const tk = tasks.filter((t) => !t.due || t.due < to).map((t) => { const v = show(t); if (v.busy) busy++; return { due: t.due, time: t.time ?? undefined, overdue: t.due && t.due < from ? true : undefined, ...v, calendar: t.calendar }; });
        audit.record({ tool: 'upcoming_events', args: { days: n }, shown: [`${ev.length} events`, `${tk.length} tasks`], withheld: busy ? [`${busy} busy only`] : [] });
        return { from, to, events: ev, tasks: tk, link: calendar.link || undefined };
      },
    });

    if (calendar.write) {
      tools.push({
        name: 'create_reminder',
        title: 'Add a reminder to the calendar',
        description: 'Add ONE event with an alarm to the household calendar, e.g. "renew the passport" on a given date. Only when the user asks for it. '
          + 'All-day unless a time is given. It never changes or deletes existing events; the number of reminders per day is limited.',
        inputSchema: { type: 'object', properties: {
          title: { type: 'string', minLength: 1, maxLength: 200, description: 'What to remember, short' },
          date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Day of the event, YYYY-MM-DD' },
          time: { type: 'string', pattern: '^\\d{2}:\\d{2}$', description: 'Start time HH:MM (local); omit for an all-day reminder' },
          duration_minutes: { type: 'integer', minimum: 5, maximum: 720, description: 'For a timed event (default 30)' },
          remind_days_before: { type: 'integer', minimum: 0, maximum: 365, description: 'Alarm this many days before (default: the same day)' },
          note: { type: 'string', maxLength: 500, description: 'Optional details' },
        }, required: ['title', 'date'], additionalProperties: false },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        async run({ title, date, time, duration_minutes = 30, remind_days_before = 0, note } = {}) {
          const t = clean(title, 200);
          if (!t) throw new UserError('title is empty');
          if (!isDate(date)) throw new UserError('date must look like 2027-03-15');
          if (date < today() || date > addDays(today(), 730)) throw new UserError('date must be between today and two years from now');
          if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) throw new UserError('time must look like 14:30');
          if (!Number.isInteger(duration_minutes) || duration_minutes < 5 || duration_minutes > 720) throw new UserError('duration_minutes must be 5..720');
          if (!Number.isInteger(remind_days_before) || remind_days_before < 0 || remind_days_before > 365) throw new UserError('remind_days_before must be 0..365');
          const n = note === undefined ? undefined : clean(note, 500);
          try {
            const r = await calendar.createReminder({ title: t, date, time, minutes: duration_minutes, remindDays: remind_days_before, note: n });
            audit.record({ tool: 'create_reminder', args: { title: t, date, time }, shown: [r.uid] });
            return { created: true, calendar: r.calendar, title: t, date, time: time ?? null, remind_days_before, link: calendar.link || undefined };
          } catch (e) {
            audit.record({ tool: 'create_reminder', args: { title: t, date, time }, error: e.message });
            if (/per day|write_calendar|disabled/.test(e.message)) throw new UserError(e.message.replace(/^CalDAV: /, ''));
            throw e;
          }
        },
      });
    }
  }

  if (photos) {
    const ph = policy.rules.photos;
    tools.push({
      name: 'search_photos',
      title: 'Search the household photos',
      description: 'Find photos and videos in the household library (Immich) from a description of what is in them, e.g. "water meter", '
        + '"birthday cake", "receipt", optionally between two dates. Returns the date, ' + (ph.show_place ? 'the town, ' : '') + 'and a link to open each one: '
        + 'no image is ever sent, the user opens the links.' + (englishOnly ? ' Write the description IN ENGLISH: the search model only understands English.' : ''),
      inputSchema: { type: 'object', properties: {
        query: { type: 'string', minLength: 1, maxLength: 200, description: englishOnly ? 'What is in the picture, in English' : 'What is in the picture' },
        from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Taken on or after this day (YYYY-MM-DD)' },
        to: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Taken on or before this day (YYYY-MM-DD)' },
        limit: { type: 'integer', minimum: 1, maximum: ph.max_results, description: `How many results (default 8, at most ${ph.max_results})` },
      }, required: ['query'], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ query, from, to, limit = 8 } = {}) {
        const q = clean(query, 200);
        if (!q) throw new UserError('query is empty');
        for (const [k, v] of [['from', from], ['to', to]]) if (v !== undefined && !isDate(v)) throw new UserError(`${k} must look like 2026-07-14`);
        if (from && to && from > to) throw new UserError('from is after to');
        const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 8, 1), ph.max_results);
        const found = await photos.search({ query: q, from, to, size: n * 2 + 5 });
        let left = 0;
        const shown = [];
        for (const a of found) {
          if (a.hidden || (a.archived && !ph.include_archived)) { left++; continue; }
          if (shown.length >= n) break;
          shown.push({ taken: a.taken, type: a.type, place: ph.show_place ? [a.city, a.country].filter(Boolean).join(', ') || null : undefined,
            people: ph.show_people && a.people.length ? a.people : undefined, favorite: a.favorite || undefined, link: a.link, id: a.id });
        }
        audit.record({ tool: 'search_photos', args: { query: q, from, to }, shown: shown.map((s) => s.id), withheld: left ? [`${left} archived or hidden`] : [] });
        return { query: q, photos: shown.map(({ id, ...s }) => s), note: 'No image is sent: open the links to see the photos.' };
      },
    });
  }

  if (documents || subscriptions) {
    tools.push({
      name: 'upcoming_deadlines',
      title: 'Upcoming deadlines',
      description: 'Everything due soon in one list: document deadlines (contract renewals, warranties, tax payments, identity document expiry…) '
        + 'and subscription payments. Includes the last 7 days, so that missed ones show up.',
      inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 400, description: 'How many days ahead (default 30)' } }, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      async run({ days = 30 } = {}) {
        const n = Math.min(Math.max(Number.isInteger(days) ? days : 30, 1), 400);
        const from = addDays(today(), -7), to = addDays(today(), n);
        const ev = await collectDeadlines({ documents, subscriptions, policy }, from, to);
        audit.record({ tool: 'upcoming_deadlines', args: { days: n }, shown: ev.filter((e) => e.document_id).map((e) => e.document_id) });
        return { from: today(), to, overdue_since: from, deadlines: ev.map(({ uid, reminder, pay, ...e }) => e) };
      },
    });
  }

  tools.push({
    name: 'privacy_rules',
    title: 'Privacy rules in force',
    description: 'What this server may and may not share with the AI. Use it to explain to the user why a document is withheld.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run() { return policy.describe(); },
  });

  return tools;
}

/** Deadlines of documents and subscriptions between two dates, sorted. Shared by the tool and the ICS calendar. */
export async function collectDeadlines({ documents, subscriptions, policy }, from, to) {
  const ev = [];
  const rem = policy.rules.reminders;
  if (documents) {
    for (const d of await documents.withDeadlines()) {
      if (!d.deadline || d.deadline < from || d.deadline > to) continue;
      const c = policy.classify(d);
      if (c.sensitive) { // misfiled confidential paper: the date stays useful, the title does not leave
        ev.push({ uid: `doc-${d.id}-${d.deadline}`, date: d.deadline, title: 'Deadline : confidential document', source: 'documents (confidential)', document_id: d.id, link: d.link, reminder: policy.reminderDays(null) });
      } else if (c.show) {
        ev.push({ uid: `doc-${d.id}-${d.deadline}`, date: d.deadline, title: d.deadline_label ? `${d.deadline_label} : ${d.title}` : d.title,
          correspondent: d.correspondent, source: 'documents', document_id: d.id, link: d.link, reminder: policy.reminderDays(d.type) });
      } else if (c.dateOnly) {
        ev.push({ uid: `doc-${d.id}-${d.deadline}`, date: d.deadline, title: `${d.deadline_label || 'Deadline'} : ${d.title}`,
          source: 'documents (date only)', document_id: d.id, link: d.link, reminder: policy.reminderDays(d.type) });
      }
    }
  }
  if (subscriptions) {
    for (const s of await subscriptions.list()) {
      let d = s.next_payment;
      for (let i = 0; d && d <= to && i < 400; i++) {
        if (d >= from) ev.push({ uid: `sub-${s.name}-${d}`, date: d, title: `${s.name} : ${formatMoney(s.price, s.currency)}`, source: 'subscriptions', pay: { name: s.name, amount: s.price, currency: s.currency },
          link: s.link, reminder: s.cycle === 'monthly' && !rem.monthly_subscriptions ? null : rem.subscription_days });
        d = nextOccurrence(d, s.cycle, s.every);
      }
      if (s.cancellation_date && s.cancellation_date >= from && s.cancellation_date <= to)
        ev.push({ uid: `sub-${s.name}-end-${s.cancellation_date}`, date: s.cancellation_date, title: `Fin prévue : ${s.name}`, source: 'subscriptions', link: s.link, reminder: 7 });
    }
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

const formatMoney = (p, cur) => (cur === 'EUR' ? `${p.toFixed(2).replace('.', ',')} €` : `${p.toFixed(2)} ${cur}`);

export class UserError extends Error {}
