// The MCP tools. Each tool returns only what the privacy policy allows, and records an audit entry.
import { clean } from './privacy.mjs';
import { addDays, today, nextOccurrence, monthlyCost } from './dates.mjs';

const MAX_RESULTS = 8;

export function buildTools({ documents, subscriptions, policy, audit }) {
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
          withheld: withheld.length ? `${withheld.length} document(s) of a confidential type match but cannot be shared here` : undefined };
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
        if (!policy.classify(d).show) {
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
        return { from: today(), to, overdue_since: from, deadlines: ev.map(({ uid, reminder, ...e }) => e) };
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
      if (c.show) {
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
        if (d >= from) ev.push({ uid: `sub-${s.name}-${d}`, date: d, title: `${s.name} : ${formatMoney(s.price, s.currency)}`, source: 'subscriptions',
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
