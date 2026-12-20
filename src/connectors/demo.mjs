// Demo connectors: the fictional household of demo/household.json, with dates relative to today.
import fs from 'node:fs';
import { addDays, today } from '../dates.mjs';

const load = () => JSON.parse(fs.readFileSync(new URL('../../demo/household.json', import.meta.url), 'utf8'));
const rel = (n) => (n === null || n === undefined ? null : addDays(today(), n));

export class DemoDocuments {
  constructor() { this.docs = load().documents.map((d) => this.normalize(d)); }

  normalize(d) {
    return { id: d.id, title: d.title, type: d.type, correspondent: d.correspondent, created: rel(d.created_in_days),
      deadline: rel(d.deadline_in_days), deadline_label: d.deadline_label || null, content: d.content, highlight: null,
      link: `https://paperless.example.org/documents/${d.id}/details` };
  }

  async search(query) {
    const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const words = fold(query).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    const score = (d) => words.filter((w) => fold(`${d.title} ${d.correspondent || ''} ${d.content}`).includes(w)).length;
    let hits = this.docs.map((d) => [score(d), d]).filter(([s]) => s === words.length && s > 0);
    let matching = 'all words';
    if (!hits.length) { hits = this.docs.map((d) => [score(d), d]).filter(([s]) => s > 0); matching = 'any word'; }
    hits.sort((a, b) => b[0] - a[0]);
    return { total: hits.length, matching, documents: hits.map(([, d]) => ({ ...d, highlight: d.content.slice(0, 160) })) };
  }

  async document(id) { return this.docs.find((d) => d.id === id) || null; }

  async withDeadlines() { return this.docs.filter((d) => d.deadline); }
}

export class DemoSubscriptions {
  async list() {
    return load().subscriptions.map((s) => ({ name: s.name, price: s.price, currency: s.currency, cycle: s.cycle, every: s.every,
      next_payment: rel(s.next_in_days), category: s.category, auto_renew: s.auto_renew, cancellation_date: rel(s.cancellation_in_days),
      notes: s.notes || null, link: 'https://wallos.example.org/' }));
  }
}
