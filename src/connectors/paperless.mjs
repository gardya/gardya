// Paperless-ngx connector, read-only. Use a dedicated Paperless user with view permissions only.
// The only write (patch) is used by `hearthold triage --apply/--undo`, with a separate token, never by the MCP server.
import { clean, readJson, unhtml } from '../privacy.mjs';

const foldName = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export class Paperless {
  constructor({ url, public_url, token }, policy, fetchImpl = fetch) {
    this.api = url + '/api';
    this.origin = new URL(url).origin;
    this.web = (public_url || url) + '/documents/';
    this.token = token;
    this.policy = policy;
    this.fetch = fetchImpl;
    this.meta = { at: 0 };
  }

  async get(pathOrUrl) {
    // Pagination links come from the server: only follow them on the configured origin (no SSRF through `next`).
    let u = pathOrUrl.startsWith('http') ? new URL(pathOrUrl) : new URL(this.api + pathOrUrl);
    if (u.origin !== this.origin) u = new URL(u.pathname + u.search, this.origin);
    const r = await this.fetch(u, { headers: { Authorization: 'Token ' + this.token, Accept: 'application/json' }, redirect: 'error' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Paperless HTTP ${r.status}`);
    return readJson(r, 'Paperless');
  }

  /** Every page. `each` is applied to a page before the next one is asked for: what it leaves out is not kept in memory. */
  async all(p, max = 2000, each = (d) => d) {
    let next = p, out = [];
    while (next && out.length < max) { const j = await this.get(next); if (!j) throw new Error('Paperless: not found'); out = out.concat(j.results.map(each)); next = j.next; }
    return out;
  }

  async names(fresh = false) { // types, correspondents, custom fields: cached 10 minutes
    if (!fresh && Date.now() - this.meta.at < 600e3) return this.meta;
    const [t, c, f, g] = await Promise.all([this.all('/document_types/?page_size=100'), this.all('/correspondents/?page_size=500'), this.all('/custom_fields/?page_size=100'),
      // Tags scope household members. Without the view permission on tags, members simply see no tagged document (deny).
      this.all('/tags/?page_size=500').catch(() => [])]);
    const d = this.policy.rules.documents;
    this.meta = { at: Date.now(), types: new Map(t.map((x) => [x.id, x.name])), corr: new Map(c.map((x) => [x.id, x.name])), tags: new Map(g.map((x) => [x.id, x.name])),
      deadline: f.find((x) => x.name === d.deadline_field)?.id, label: f.find((x) => x.name === d.deadline_label_field)?.id };
    return this.meta;
  }

  normalize(m, d) {
    const cf = new Map((d.custom_fields || []).map((x) => [x.field, x.value]));
    return {
      id: d.id,
      title: clean(d.title, 200),
      type: d.document_type == null ? null : m.types.get(d.document_type) ?? 'unknown',
      correspondent: m.corr.get(d.correspondent) ?? null,
      created: String(d.created || '').slice(0, 10),
      owner: Number.isInteger(d.owner) ? d.owner : null, // used to scope members, never shown
      tags: (d.tags || []).map((id) => m.tags?.get(id)).filter(Boolean),
      tags_unknown: (d.tags || []).some((id) => !m.tags?.has(id)), // private to another account, or too recent: it may name a member
      deadline: (m.deadline && cf.get(m.deadline)) || null,
      deadline_label: m.label && cf.get(m.label) ? clean(cf.get(m.label), 150) : null,
      content: d.content || '',
      highlight: d.__search_hit__?.highlights ? clean(unhtml(d.__search_hit__.highlights), 400) : null,
      link: this.web + d.id + '/details',
    };
  }

  /**
   * Full-text search. The whole text is asked for, never `truncate_content`: a paper is judged on it, and « payslip » may come late.
   * `filter` (a household member's scope) is applied BEFORE choosing whether to fall back to
   * « any word », and the total then counts only what passes it: the answer never depends on what the filter hides.
   */
  async search(query, { filter } = {}) {
    const m = await this.names();
    const run = async (q) => {
      const params = new URLSearchParams({ query: q, page_size: filter ? '100' : '30' });
      let j = await this.get('/documents/?' + params);
      if (!filter) return { total: j.count, documents: j.results.map((d) => this.normalize(m, d)) };
      const docs = []; // the papers of the others may come first: look further, up to 1000 results
      for (let page = 1; j; page++) {
        docs.push(...j.results.map((d) => this.normalize(m, d)).filter(filter));
        j = docs.length < 30 && page < 10 && j.next ? await this.get(j.next) : null;
      }
      return { total: Math.min(docs.length, 30), documents: docs.slice(0, 30) };
    };
    let r = await run(query);
    let matching = 'all words';
    const words = query.split(/\s+/).filter((w) => w.length > 2 && !/^(OR|AND|NOT)$/.test(w));
    if (!r.total && words.length > 1) { // full-text search needs every word: fall back to any word, best ranked first
      r = await run(words.join(' OR '));
      matching = 'any word';
    }
    return { total: r.total, matching, documents: r.documents };
  }

  async document(id) {
    const m = await this.names();
    const d = await this.get(`/documents/${id}/`);
    return d && this.normalize(m, d);
  }

  /** The file itself, as Paperless serves it (the PDF with its text layer when there is one). For `hearthold dossier`, never for the AI. */
  async download(id, max) {
    const r = await this.fetch(new URL(`${this.api}/documents/${id}/download/`), { headers: { Authorization: 'Token ' + this.token }, redirect: 'error' });
    if (!r.ok) throw new Error(`Paperless HTTP ${r.status} on the file of document ${id}`);
    const parts = [];
    let size = 0;
    for await (const c of r.body ?? []) {
      if ((size += c.length) > max) throw new Error(`document ${id} is larger than ${max >> 20} MB`);
      parts.push(c);
    }
    return { data: Buffer.concat(parts), mime: String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
  }

  /** Every document, without its content (for the commands, never for the AI). `judged`: with what the rules say of its whole text. */
  async inventory({ judged = false } = {}) {
    const m = await this.names();
    return this.all('/documents/?' + new URLSearchParams({ page_size: '100', fields: `id,title,document_type,correspondent,created,owner,tags,custom_fields${judged ? ',content' : ''}` }), 20000,
      (d) => { const x = this.normalize(m, d); return judged ? this.policy.judge(x) : { ...x, content: '' }; });
  }

  // --- Triage (hearthold triage, never exposed to the AI client) ---

  /** Documents added after `since` (ISO time), oldest first, without their content. */
  async triageCandidates(since) {
    const m = await this.names();
    const docs = await this.all('/documents/?' + new URLSearchParams({ ordering: 'added', added__gt: since, page_size: '100',
      fields: 'id,title,document_type,correspondent,created,added,modified,custom_fields,original_file_name' }));
    return docs.map((d) => ({ ...this.normalize(m, { ...d, content: '' }), added: d.added, modified: d.modified ?? null, original_file_name: d.original_file_name ?? null }));
  }

  /** The text of a document, or null when it is no longer of the type the list gave: somebody has just filed it, perhaps as confidential. */
  async triageText(id, type) { const d = await this.document(id); return d && d.type === type ? d.content : null; }

  /**
   * The choices offered to the model: allowed types that exist, and only the correspondents linked to at least one
   * document that may be shown, judged on its text (a doctor who only appears on health papers is never sent, even misfiled), minus the excluded ones.
   */
  async triageLists(exclude = []) {
    const m = await this.names();
    const allowed = [...m.types].filter(([, n]) => this.policy.allowed.has(n));
    const ids = new Set();
    if (allowed.length) {
      await this.all('/documents/?' + new URLSearchParams({ document_type__id__in: allowed.map(([id]) => id).join(','), fields: 'title,document_type,correspondent,content', page_size: '100' }), 50000,
        (d) => { if (d.correspondent != null && !ids.has(d.correspondent) && this.policy.classify(this.normalize(m, d)).show) ids.add(d.correspondent); return null; });
    }
    const out = new Set(exclude.map(foldName));
    const correspondents = [...ids].map((id) => m.corr.get(id)).filter((n) => n && !out.has(foldName(n))).sort();
    return { types: allowed.map(([, n]) => n).sort(), correspondents, hasDeadline: !!m.deadline, hasLabel: !!m.label };
  }

  /** The document as Paperless stores it (ids, custom fields, modified), for --apply and --undo. */
  async raw(id) { return this.get(`/documents/${id}/`); }

  async patch(id, body) {
    const r = await this.fetch(new URL(`${this.api}/documents/${id}/`), { method: 'PATCH', redirect: 'error',
      headers: { Authorization: 'Token ' + this.token, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 403) throw new Error('Paperless refused the write (HTTP 403): the write token needs the « change » permission on documents');
    if (!r.ok) throw new Error(`Paperless HTTP ${r.status} on write`);
    return readJson(r, 'Paperless');
  }

  /** The documents with a deadline, judged on their whole text page by page, then without it. */
  async withDeadlines() {
    const m = await this.names();
    if (!m.deadline) return [];
    // The box puts the field, empty, on every new document: ask only for those filled in (a Paperless too old for this query ignores it).
    const docs = await this.all('/documents/?' + new URLSearchParams({ custom_fields__id__all: String(m.deadline), custom_field_query: JSON.stringify([m.deadline, 'isnull', false]), page_size: '100' }), 2000,
      (d) => { const x = this.normalize(m, d); return x.deadline ? this.policy.judge(x) : null; });
    return docs.filter(Boolean);
  }
}
