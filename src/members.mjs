// Household members: who may see what. Each member gets their own token; every source is narrowed to
// what belongs to them, plus what is explicitly marked as shared. This happens BEFORE the privacy rules,
// which still apply on top. Data assigned to nobody is hidden from members unless `members_unassigned`
// is "shared" (deny by default). The household token (HEARTHOLD_TOKEN) keeps seeing everything.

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
 * Who an item belongs to: shared, some members, or nobody. Explicit sharing wins; an item claimed by several
 * members is theirs jointly. A NAME that designates several distinct calendars or accounts (item.ambiguous)
 * matches nobody: the item stays unassigned, hence hidden from members. Calendars can be given by path instead
 * (« camille/perso »), which is never ambiguous.
 */
export function owners(cfg, kind, item) {
  const pick = (m) => {
    switch (kind) {
      case 'document': return any(m.paperless_owners, [item.owner]) || any(m.paperless_tags, item.tags || []);
      case 'event': return [...m.calendars].some((v) => (v.includes('/') ? pathIs(item.calendar_path, v) : !item.ambiguous && v === fold(item.calendar ?? '')));
      case 'row': return !item.ambiguous && any(m.accounts, [item.account]);
      case 'subscription': return any(m.subscription_payers, [item.payer]);
      case 'photo': return any(m.photo_owners, [item.owner]);
      default: return false;
    }
  };
  if (pick(cfg.shared)) return { shared: true, members: [] };
  return { shared: false, members: cfg.members.filter(pick).map((m) => m.id) };
}

const pathIs = (path, v) => {
  const p = fold(path ?? '').replace(/^\/+|\/+$/g, ''), w = v.replace(/^\/+|\/+$/g, '');
  return !!p && (p === w || p.endsWith('/' + w));
};

export function visibleTo(cfg, memberId, kind, item) {
  const o = owners(cfg, kind, item);
  if (o.shared) return true;
  if (o.members.length) return o.members.includes(memberId);
  return cfg.unassigned === 'shared' && !mayBelong(cfg, kind, item);
}

/** Assigned to nobody only for want of knowing: an unreadable tag, or a name given to a member but carried by two elements. */
function mayBelong(cfg, kind, item) {
  if (kind === 'document') return !!item.tags_unknown;
  if (!item.ambiguous) return false;
  return cfg.members.some((m) => (kind === 'event' ? any(m.calendars, [item.calendar]) : kind === 'row' && any(m.accounts, [item.account])));
}

/** Names used by more than one distinct element: { name → number of elements }. */
function duplicates(pairs) { // [name, distinct key]
  const by = new Map();
  for (const [name, key] of pairs) { const n = fold(name ?? ''); if (!by.has(n)) by.set(n, new Set()); by.get(n).add(key); }
  return new Map([...by].filter(([, keys]) => keys.size > 1).map(([n, keys]) => [n, keys.size]));
}

async function calendarDuplicates(c, items = []) {
  const key = (p) => fold(p ?? '').replace(/^\/+|\/+$/g, '');
  const list = typeof c.calendars === 'function' ? (await c.calendars()).map((x) => [x.name, key(decodeURIComponent(x.url.pathname))]) : [];
  return duplicates([...list, ...items.map((e) => [e.calendar, key(e.calendar_path ?? e.calendar)])]);
}
const accountDuplicates = (snap) => duplicates(snap.accounts.map((a) => [a.name, a.id ?? a.name]));

const WRAPPED = ['documents', 'subscriptions', 'finances', 'calendar', 'photos'];

/**
 * The sources, narrowed to one member. Fails closed: only the sources wrapped here are passed on, and any
 * other source refuses to start, so that a source added later can never reach members unfiltered.
 */
export function scopeSources(sources, cfg, memberId, { log = () => {} } = {}) {
  for (const [k, v] of Object.entries(sources)) {
    if (v != null && k !== 'policy' && !WRAPPED.includes(k)) throw new Error(`members: source "${k}" has no member scope`);
  }
  const see = (kind) => (x) => visibleTo(cfg, memberId, kind, x);
  const warned = new Set();
  const mark = (dups, items, nameOf) => {
    for (const [n, count] of dups) if (!warned.has(n)) { warned.add(n); log(`members: "${n}" names ${count} different elements: assigned to nobody until a path or a unique name is used`); }
    return items.map((x) => (dups.has(fold(nameOf(x) ?? '')) ? { ...x, ambiguous: true } : x));
  };
  const s = { policy: sources.policy };
  if (sources.documents) {
    const d = sources.documents;
    s.documents = {
      async search(q) { return d.search(q, { filter: see('document') }); }, // scope applied before the « any word » fallback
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
        const dups = accountDuplicates(snap);
        // Budgeted amounts belong to the whole household budget (no account): they follow the unassigned rule.
        return { ...snap, rows: mark(dups, snap.rows, (r) => r.account).filter(see('row')),
          accounts: mark(dups, snap.accounts, (a) => a.name).filter((a) => see('row')({ account: a.name, ambiguous: a.ambiguous })) };
      },
      async payments() {
        const [p, snap] = await Promise.all([f.payments(), f.snapshot()]);
        return { ...p, payments: mark(accountDuplicates(snap), p.payments, (x) => x.account).filter(see('row')) };
      },
    };
  }
  if (sources.calendar) {
    const c = sources.calendar;
    const target = c.writeCalendar ? { calendar: c.writeCalendar, calendar_path: c.writeCalendar.includes('/') ? c.writeCalendar : null } : null;
    // A member may only write to a named calendar they can see.
    const canWrite = !!c.write && !!target && see('event')(target);
    const scoped = async (items) => mark(await calendarDuplicates(c, items), items, (e) => e.calendar).filter(see('event'));
    s.calendar = {
      link: c.link, write: canWrite, writeCalendar: c.writeCalendar,
      async events(from, to) { return scoped(await c.events(from, to)); },
      async tasks() { return scoped(await c.tasks()); },
      async createReminder(a) {
        if (!canWrite) throw new Error('CalDAV: writing is disabled (caldav.write)');
        if (!target.calendar_path && (await calendarDuplicates(c)).has(fold(target.calendar))) throw new Error('CalDAV: writing is disabled (caldav.write_calendar is ambiguous)');
        return c.createReminder(a);
      },
    };
  }
  if (sources.photos) {
    const p = sources.photos;
    s.photos = { async search(a) { return (await p.search(a)).filter(see('photo')); } };
  }
  return s;
}

/** What cannot be assigned, for `hearthold check`: calendars or accounts that share a name, papers with an unreadable tag. */
export async function ambiguities(sources) {
  const out = [];
  if (sources.calendar) for (const [n, k] of await calendarDuplicates(sources.calendar)) out.push(`${k} calendars are named "${n}": give their path in members/shared (e.g. "camille/${n}")`);
  if (sources.finances) for (const [n, k] of accountDuplicates(await sources.finances.snapshot())) out.push(`${k} Actual accounts are named "${n}": rename them, otherwise they are assigned to nobody`);
  if (sources.documents?.inventory) {
    const n = (await sources.documents.inventory().catch(() => [])).filter((d) => d.tags_unknown).length; // Paperless away: said elsewhere by check
    if (n) out.push(`${n} Paperless document${n > 1 ? 's have' : ' has'} a tag that Hearthold's account cannot read: hidden from members unless assigned in another way (in Paperless, remove the owner of the tag or let this account view it)`);
  }
  return out;
}

/** Environment variable suffix of a member: camille → _CAMILLE. */
export const envSuffix = (id) => '_' + id.toUpperCase();
