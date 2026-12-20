// Household members: who may see what. Each member gets their own token; every source is narrowed to
// what belongs to them, plus what is explicitly marked as shared. This happens BEFORE the privacy rules,
// which still apply on top. Data assigned to nobody is hidden from members unless `members_unassigned`
// is "shared" (deny by default). The household token (GARDYA_TOKEN) keeps seeing everything.

export const MEMBER_ID = /^[a-z0-9_]{1,32}$/;
const KEYS = { paperless_owners: 'number', paperless_tags: 'string', calendars: 'string', accounts: 'string', subscription_payers: 'string', photo_owners: 'string' };
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Validate the `members`, `shared` and `members_unassigned` settings; returns the normalised form. */
export function parseMembers(raw = [], shared = {}, unassigned = 'hidden') {
  if (!Array.isArray(raw)) throw new Error('members: a list of { id, name, … }');
  if (!['hidden', 'shared'].includes(unassigned)) throw new Error('members_unassigned must be "hidden" or "shared"');
  const seen = new Set();
  const members = raw.map((m, i) => {
    if (!m || typeof m !== 'object') throw new Error(`members[${i}]: an object is expected`);
    if (typeof m.id !== 'string' || !MEMBER_ID.test(m.id)) throw new Error(`members[${i}].id: 1 to 32 characters among a-z, 0-9 and _`);
    if (seen.has(m.id)) throw new Error(`members: id "${m.id}" is used twice`);
    seen.add(m.id);
    return { id: m.id, name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 80) : m.id, ...matcher(m, `members[${i}]`, ['id', 'name']) };
  });
  return { members, shared: matcher(shared || {}, 'shared'), unassigned };
}

function matcher(o, where, extra = []) {
  if (typeof o !== 'object' || Array.isArray(o)) throw new Error(`${where}: an object is expected`);
  const out = {};
  for (const k of Object.keys(o)) if (![...extra, ...Object.keys(KEYS)].includes(k)) throw new Error(`${where}: unknown setting "${k}"`);
  for (const [k, type] of Object.entries(KEYS)) {
    const v = o[k] ?? [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== type || (type === 'number' && !Number.isInteger(x)))) throw new Error(`${where}.${k}: a list of ${type === 'number' ? 'integers' : 'names'}`);
    out[k] = new Set(type === 'number' ? v : v.map(fold));
  }
  return out;
}

const any = (set, values) => values.some((v) => v != null && set.has(typeof v === 'number' ? v : fold(v)));

/**
 * Who an item belongs to: 'shared', a member id, or null (nobody).
 * Explicit sharing wins; an item claimed by several members is treated as theirs jointly.
 */
export function owners(cfg, kind, item) {
  const pick = (m) => {
    switch (kind) {
      case 'document': return any(m.paperless_owners, [item.owner]) || any(m.paperless_tags, item.tags || []);
      case 'event': return any(m.calendars, [item.calendar]);
      case 'row': return any(m.accounts, [item.account]);
      case 'subscription': return any(m.subscription_payers, [item.payer]);
      case 'photo': return any(m.photo_owners, [item.owner]);
      default: return false;
    }
  };
  if (pick(cfg.shared)) return { shared: true, members: [] };
  return { shared: false, members: cfg.members.filter(pick).map((m) => m.id) };
}

export function visibleTo(cfg, memberId, kind, item) {
  const o = owners(cfg, kind, item);
  if (o.shared) return true;
  if (o.members.length) return o.members.includes(memberId);
  return cfg.unassigned === 'shared';
}

/** The same sources, narrowed to one member. Nothing outside their scope ever reaches the tools. */
export function scopeSources(sources, cfg, memberId) {
  const see = (kind) => (x) => visibleTo(cfg, memberId, kind, x);
  const s = { ...sources };
  if (sources.documents) {
    const d = sources.documents;
    s.documents = {
      async search(q) { const r = await d.search(q); const docs = r.documents.filter(see('document')); return { ...r, total: docs.length, documents: docs }; },
      async document(id) { const x = await d.document(id); return x && see('document')(x) ? x : null; }, // indistinguishable from « not found »
      async withDeadlines() { return (await d.withDeadlines()).filter(see('document')); },
    };
  }
  if (sources.subscriptions) {
    const w = sources.subscriptions;
    s.subscriptions = { async list() { return (await w.list()).filter(see('subscription')); } };
  }
  if (sources.finances) {
    const f = sources.finances;
    s.finances = {
      async snapshot() {
        const snap = await f.snapshot();
        // Budgeted amounts belong to the whole household budget (no account): they follow the unassigned rule.
        return { ...snap, rows: snap.rows.filter(see('row')), accounts: snap.accounts.filter((a) => see('row')({ account: a.name })) };
      },
    };
  }
  if (sources.calendar) {
    const c = sources.calendar;
    // A member may only write to a named calendar they can see.
    const canWrite = !!c.write && !!c.writeCalendar && see('event')({ calendar: c.writeCalendar });
    s.calendar = {
      link: c.link, write: canWrite, writeCalendar: c.writeCalendar,
      async events(from, to) { return (await c.events(from, to)).filter(see('event')); },
      async tasks() { return (await c.tasks()).filter(see('event')); },
      async createReminder(a) { if (!canWrite) throw new Error('CalDAV: writing is disabled (caldav.write)'); return c.createReminder(a); },
    };
  }
  if (sources.photos) {
    const p = sources.photos;
    s.photos = { async search(a) { return (await p.search(a)).filter(see('photo')); } };
  }
  return s;
}

/** Environment variable suffix of a member: camille → _CAMILLE. */
export const envSuffix = (id) => '_' + id.toUpperCase();
