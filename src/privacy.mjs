// Privacy engine: every rule that decides what an AI model may see lives here, in code,
// never in a prompt. Deny by default: a document type that is not explicitly allowed is withheld.

function luhn(s) {
  const d = s.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = +d[d.length - 1 - i];
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

// What may stand between two groups of a number: up to three spaces (the no-break ones of PDFs and phones too) or invisible characters,
// or one dot or dash. Not a dash between spaces: « 2026-12-25 - 2027-01-03 » is a period.
const SEP = '(?:(?:[^\\S\\r\\n]|[\\u00ad\\u200b\\u2060]){1,3}|[.\\-\\u2010-\\u2015])?';
const spaced = (source, flags = 'g') => new RegExp(source.replaceAll('_', SEP), flags);
const digits = (s) => s.replace(/\D/g, '').length;

const BUILTIN_REDACTIONS = {
  // International bank account numbers (FR76 3000 6000 0112 3456 7890 189, with or without spaces)
  iban: { re: spaced('\\b[A-Z]{2}\\d{2}(?:_[A-Z0-9]{4}){3,7}(?:_[A-Z0-9]{1,4})?\\b'), label: '[IBAN]' },
  // The same in small letters, as typed on a phone: ten digits at least, so that a plain sentence is never taken for one
  iban_typed: { re: spaced('\\b[a-z]{2}\\d{2}(?:_[a-z0-9]{4}){3,7}(?:_[a-z0-9]{1,4})?\\b', 'gi'), label: '[IBAN]', check: (s) => digits(s) >= 10 },
  // French social security number (NIR): 1 85 05 78 006 084 (36)
  fr_nir: { re: spaced('\\b[12]_\\d{2}_(?:0[1-9]|1[0-2]|[2-9]\\d)_(?:\\d{2}|2A|2B)_\\d{3}_\\d{3}(?:_\\d{2})?\\b', 'gi'), label: '[NIR]' },
  // Payment card numbers: 13 to 19 digits, grouped by 4 or not
  // (Luhn-valid only, so that other long numbers keep their own label)
  card: { re: spaced('\\b(?:\\d_){12,18}\\d\\b'), label: '[CARD]', check: luhn },
  email: { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, label: '[EMAIL]' },
  // French phone numbers: 06 12 34 56 78, +33 6 12 34 56 78
  phone: { re: spaced('(?:\\+33_|\\b0)[1-9](?:_\\d{2}){4}\\b'), label: '[PHONE]' },
  // Any remaining long number (contract, customer, tax ids): 11 digits or more
  long_numbers: { re: spaced('\\b\\d(?:_\\d){10,}\\b'), label: '[NUMBER]' },
};
const REDACTION_ORDER = ['iban', 'fr_nir', 'card', 'email', 'phone', 'long_numbers'];

export const DEFAULT_POLICY = {
  documents: {
    allowed_types: [],
    untyped: 'allow',
    date_only_types: [],
    deadline_field: 'Deadline',
    deadline_label_field: null,
    // Safety net for misfiled papers: a document of an allowed (or date-only) type whose title or text matches one of
    // these is withheld as if its type were confidential. Accents and case are ignored. Not a replacement for types.
    // Types the household chose to share although sensitive (e.g. payslips): when also in allowed_types, sensitive_patterns
    // do not apply to them. The net only catches misfiled papers, never an explicit choice.
    trusted_types: [],
    sensitive_patterns: ["bulletins? de (salaire|paie|paye)", "fiches? de (salaire|paie|paye)", "releves? (de comptes?\\b|bancaire|de carte)", "releve d.identite bancaire", "ordonnance", "arrets? de travail", "compte[- ]rendu (medical|de consultation|operatoire|d.hospitalisation)", "resultats? d.analyses?", "certificat medical", "payslip", "pay ?stub", "salary statement", "bank statement", "account statement", "sick note", "medical (report|record|certificate)", "lab results?", "discharge summary"],
  },
  block_patterns: [
    'recovery (code|key)s?', 'backup codes?', 'seed phrase', 'mnemonic phrase',
    'codes? de (r[ée]cup[ée]ration|secours)', 'cl[ée] de r[ée]cup[ée]ration', 'phrase de r[ée]cup[ée]ration',
  ],
  redact: { iban: true, fr_nir: true, card: true, email: false, phone: false, long_numbers: true },
  max_chars: 6000,
  reminders: { default_days: 7, by_type: {}, subscription_days: 3, monthly_subscriptions: false },
  // Budget figures (Actual): monthly totals per category only, never a transaction, a payee or a note.
  // subscription_checks: compare subscriptions with payments. "declared": prices paid for declared ones, and only the number
  // and total of other regular payments; "all": who those are paid to as well.
  finances: { balances: false, hidden_categories: [], max_months: 12, subscription_checks: 'off' },
  // Calendars (CalDAV): titles and times; descriptions never. Private events and calendars show as « busy » only.
  calendar: { private_calendars: [], show_location: false, max_days: 90 },
  // Photos (Immich): date, town and links only; never an image, a caption, GPS coordinates or a file name.
  photos: { show_place: true, show_people: false, include_archived: false, max_results: 12 },
};

// Patterns given with the versions up to 0.13.1, which a household has in its own configuration: read as the wider ones of today.
const WIDER = {
  'bulletin de (salaire|paie)': 'bulletins? de (salaire|paie|paye)', 'fiche de paie': 'fiches? de (salaire|paie|paye)',
  'releve (de compte|bancaire|de carte)': 'releves? (de comptes?\\b|bancaire|de carte)', 'arret de travail': 'arrets? de travail',
};
const MAX_SCAN = 200000; // never run the patterns on more text than this at once
/**
 * Does a text match one of the patterns? All of it is looked at, by overlapping slices, as it is and as a person reads it: a text layer cuts
 * « bulletin / de paie » at the end of a line, hyphenates it, writes « fi » in one character or an accent apart, or hides characters in it.
 */
export function matches(patterns, text, fold = (s) => s) {
  if (!patterns.length) return false;
  // Marks piled on one letter are cut first (ordering 200,000 of them takes a minute), and long blanks (they would hide a cut between two slices).
  text = text.replace(/(\p{M}{4})\p{M}+/gu, '$1').replace(/[^\S\n]{3,}/g, '   ').replace(/\s{20,}/g, '\n\n');
  for (let at = 0; at === 0 || at < text.length; at += MAX_SCAN - 1000) {
    const raw = text.slice(at, at + MAX_SCAN), end = /[-\u00ad\u2010-\u2015\u2212\u00ac\u0002][^\S\n]*\n\s*/g;
    const words = (t) => t.normalize('NFKC').replace(/[\p{Cf}\p{Variation_Selector}\u034f]/gu, '').replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ');
    const spaced = (t) => t.replace(/(?<![\p{L}\p{N}])\p{L}(?: \p{L}(?![\p{L}\p{N}])){1,}/gu, (m) => m.replaceAll(' ', ''));
    for (const t of new Set([raw, words(raw.replace(end, '')), words(raw.replace(end, ' ')), words(spaced(raw))].map(fold))) if (patterns.some((re) => re.test(t))) return true;
  }
  return false;
}

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null ? merge(base[k], v) : v;
  }
  return out;
}

export class Policy {
  constructor(rules = {}) {
    const p = merge(DEFAULT_POLICY, rules);
    if (!['allow', 'deny'].includes(p.documents.untyped)) throw new Error('privacy.documents.untyped must be "allow" or "deny"');
    if (!(Number.isInteger(p.max_chars) && p.max_chars > 0 && p.max_chars <= 100000)) throw new Error('privacy.max_chars must be an integer in 1..100000');
    this.rules = p;
    this.allowed = new Set(p.documents.allowed_types);
    this.dateOnly = new Set(p.documents.date_only_types);
    const tt = p.documents.trusted_types;
    if (!Array.isArray(tt) || tt.some((s) => typeof s !== 'string')) throw new Error('privacy.documents.trusted_types: list of document type names');
    this.trusted = new Set(tt.filter((t) => this.allowed.has(t))); // a trusted type that is not allowed changes nothing
    const sp = p.documents.sensitive_patterns;
    if (!Array.isArray(sp) || sp.some((s) => typeof s !== 'string' || s.length > 300)) throw new Error('privacy.documents.sensitive_patterns: list of patterns (300 characters max)');
    try { this.sensitive = sp.map((s) => new RegExp(unaccent(Object.hasOwn(WIDER, s) ? WIDER[s] : s).trim(), 'i')); } catch (e) { throw new Error(`privacy.documents.sensitive_patterns: ${e.message}`); }
    this.blockers = p.block_patterns.map((s) => {
      if (typeof s !== 'string' || s.length > 300) throw new Error('privacy.block_patterns: each entry must be a string (300 chars max)');
      return new RegExp(s, 'i');
    });
    for (const k of Object.keys(p.redact)) if (!REDACTION_ORDER.includes(k)) throw new Error(`privacy.redact: unknown redaction "${k}"`);
    this.redactions = REDACTION_ORDER.filter((k) => p.redact[k]).flatMap((k) => (k === 'iban' ? ['iban', 'iban_typed'] : [k])).map((k) => BUILTIN_REDACTIONS[k]);
    const f = p.finances;
    if (typeof f.balances !== 'boolean') throw new Error('privacy.finances.balances must be true or false');
    if (!Array.isArray(f.hidden_categories) || f.hidden_categories.some((c) => typeof c !== 'string')) throw new Error('privacy.finances.hidden_categories must be a list of category names');
    if (!(Number.isInteger(f.max_months) && f.max_months >= 1 && f.max_months <= 24)) throw new Error('privacy.finances.max_months must be an integer in 1..24');
    if (!['off', 'declared', 'all'].includes(f.subscription_checks)) throw new Error('privacy.finances.subscription_checks must be "off", "declared" or "all"');
    this.hiddenCats = new Set(f.hidden_categories.map(foldName));
    const c = p.calendar;
    if (!Array.isArray(c.private_calendars) || c.private_calendars.some((x) => typeof x !== 'string')) throw new Error('privacy.calendar.private_calendars must be a list of calendar names');
    if (typeof c.show_location !== 'boolean') throw new Error('privacy.calendar.show_location must be true or false');
    if (!(Number.isInteger(c.max_days) && c.max_days >= 1 && c.max_days <= 400)) throw new Error('privacy.calendar.max_days must be an integer in 1..400');
    this.privateCals = new Set(c.private_calendars.map(foldName));
    const ph = p.photos;
    for (const k of ['show_place', 'show_people', 'include_archived']) if (typeof ph[k] !== 'boolean') throw new Error(`privacy.photos.${k} must be true or false`);
    if (!(Number.isInteger(ph.max_results) && ph.max_results >= 1 && ph.max_results <= 50)) throw new Error('privacy.photos.max_results must be an integer in 1..50');
  }

  /** Budget categories never shown on their own (merged into one masked line): listed by name, or by the name of their group. */
  /**
   * What may be shown of a calendar event or task: everything allowed, or only that the time is taken
   * (private calendar, CLASS:PRIVATE or CONFIDENTIAL, or a title that looks like a secret).
   */
  classifyEvent(e) {
    if (this.privateCals.has(foldName(e.calendar ?? ''))) return { busy: true, reason: 'private calendar' };
    if (e.class === 'PRIVATE' || e.class === 'CONFIDENTIAL') return { busy: true, reason: 'private event' };
    if (this.isSecret(e.title)) return { busy: true, reason: 'secret' };
    return { busy: false };
  }

  hiddenCategory(name, group = null) {
    return [name, group].some((n) => n != null && this.hiddenCats.has(foldName(n)));
  }

  /** Decide whether a document (title, type, content) may be shown to the model. */
  classify(doc) {
    if (doc.judged && doc.judged.type === (doc.type ?? null)) return doc.judged; // a list judged its papers on their text, then let go of it (see `judge`)
    const type = doc.type ?? null;
    const text = [doc.title, doc.deadline_label, doc.highlight, doc.content].map((s) => s || '').join('\n');
    if (this.isSecret(text)) return { show: false, reason: 'secret' };
    const base = type === null ? (this.rules.documents.untyped === 'allow' ? { show: true } : { show: false, reason: 'untyped' })
      : this.allowed.has(type) ? { show: true } : this.dateOnly.has(type) ? { show: false, dateOnly: true, reason: 'date-only type' } : { show: false, reason: 'type not allowed' };
    // A misfiled payslip or bank statement: tested on what we have of it (title, text or search excerpt).
    if ((base.show || base.dateOnly) && !(base.show && this.trusted.has(type)) && this.isSensitive(text)) return { show: false, sensitive: true, reason: 'sensitive content' };
    return base;
  }

  /** The same document without its text, and what the rules say of it once and for all: a list never keeps every text in memory. */
  judge(doc) { return { ...doc, content: '', judged: { ...this.classify(doc), type: doc.type ?? null } }; }

  /** Does a text look like recovery codes, a seed phrase…? */
  isSecret(text) { return matches(this.blockers, String(text ?? '')); }

  /** Does a text look like a payslip, a bank statement, a medical paper…? (accents and case ignored) */
  isSensitive(text) { return matches(this.sensitive, String(text ?? ''), unaccent); }

  /** Mask identifiers in a text. The input is truncated first, so patterns never run on huge strings. */
  redact(text, max = MAX_SCAN) {
    let t = String(text ?? '').slice(0, max);
    for (const r of this.redactions) t = t.replace(r.re, (m) => (!r.check || r.check(m) ? r.label : m));
    return t;
  }

  /** Text excerpt that is safe to hand to the model: cleaned, truncated, then masked. */
  excerpt(text) {
    const full = clean(text, MAX_SCAN).replace(/\n{3,}/g, '\n\n');
    const max = this.rules.max_chars;
    return { text: this.redact(full.slice(0, max + 200)).slice(0, max), truncated: full.length > max };
  }

  reminderDays(type) {
    const r = this.rules.reminders;
    return Object.hasOwn(r.by_type, type ?? '') ? r.by_type[type] : r.default_days;
  }

  /**
   * Human-readable summary of the rules, for the privacy_rules tool and « hearthold check ».
   * names: with the names of the hidden categories and private calendars. On the box only: to the AI and the members, they are what is hidden.
   */
  describe({ names = false } = {}) {
    const d = this.rules.documents, hidden = this.rules.finances.hidden_categories, busy = this.rules.calendar.private_calendars;
    return {
      default: 'deny: a document type that is not listed below is never shown',
      shown_document_types: [...this.allowed],
      untyped_documents: d.untyped === 'allow' ? 'shown' : 'withheld',
      date_only_types: [...this.dateOnly].map((t) => `${t}: only its title and deadline date, never its content`),
      blocked_whatever_the_type: 'documents whose title or text looks like recovery codes, backup codes or seed phrases',
      withheld_by_content: `${this.sensitive.length} patterns (payslip, bank statement, medical papers…): a misfiled document that matches is withheld whatever its type`
        + (this.trusted.size ? `, except for the types shared on purpose: ${[...this.trusted].join(', ')}` : ''),
      masked_in_text: REDACTION_ORDER.filter((k) => this.rules.redact[k]),
      max_characters_per_document: this.rules.max_chars,
      budget: {
        shown: 'monthly totals per category and budgeted amounts only; never a transaction, a payee or a note'
          + { off: '', declared: ', except the prices paid for the subscriptions declared in Wallos', all: ', except the prices paid for subscriptions, and who receives the other regular payments' }[this.rules.finances.subscription_checks],
        hidden_categories: hidden.length
          ? `${names ? hidden.join(', ') : hidden.length} (categories or whole groups): merged into one masked line` : 'none',
        account_balances: this.rules.finances.balances ? 'shown' : 'withheld',
        max_months: this.rules.finances.max_months,
      },
      calendar: {
        shown: 'date, time, title' + (this.rules.calendar.show_location ? ' and place' : '') + ' of events and tasks; descriptions and attendees never',
        busy_only: ['events marked private or confidential', ...(names ? busy.map((c) => `calendar ${c}`) : busy.length ? [`${busy.length} private calendar(s)`] : [])],
        max_days_ahead: this.rules.calendar.max_days,
      },
      photos: {
        shown: 'date taken, type and link' + (this.rules.photos.show_place ? ', town and country' : '') + (this.rules.photos.show_people ? ', names of recognised people' : '')
          + '; never an image, a caption, GPS coordinates or a file name',
        archived_photos: this.rules.photos.include_archived ? 'searchable' : 'left out',
        max_results: this.rules.photos.max_results,
      },
    };
  }
}

const unaccent = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const foldName = (s) => unaccent(s).trim().toLowerCase();

/** The JSON of an answer. A damaged one is only named: the error of the language quotes a piece of it, which would end up in the logs. */
export async function readJson(r, app) {
  try { return await r.json(); } catch (e) { throw e instanceof SyntaxError ? new Error(`${app}: the answer is damaged or is not JSON`) : e; }
}

export function clean(s, n) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, n);
}

export function unhtml(s) {
  return String(s ?? '').replace(/<[^>]*>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(+d))
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
/** A code point as a character, or nothing if it is not a valid one (no RangeError on hostile entities). */
export const safeChar = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
