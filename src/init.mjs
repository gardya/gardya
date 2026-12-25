// hearthold init: writes a first configuration from what Paperless says about itself (type names, custom fields,
// permissions of the token). It reads names and rights only, never a document; it never writes a secret;
// it never overwrites a file without --force (and then keeps a dated backup).
import { tr } from './lang.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ENV_PREFIX, HOMEPAGE, NAME } from './meta.mjs';
import { Policy, readJson } from './privacy.mjs';
import { loadConfig } from './config.mjs';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Checked in this order: a name that matches a refused word is refused even if it also says « facture ».
const RULES = [
  ['deny', ['sante', 'medic', 'ordonnance', 'mutuelle soins', 'health', 'prescription', 'paie', 'salaire', 'payslip', 'salary', 'banque', 'bancaire', 'releve', 'rib', 'bank', 'statement',
    'juridique', 'avocat', 'legal', 'lawyer', 'code', 'mot de passe', 'secret', 'password', 'recovery']],
  ['date_only', ['identite', 'passeport', 'permis', 'carte vitale', 'titre de sejour', 'identity', 'passport', 'driving', 'licence', 'license', 'id card']],
  ['allow', ['facture', 'invoice', 'contrat', 'contract', 'attestation', 'certificat', 'certificate', 'courrier', 'lettre', 'letter', 'quittance', 'receipt', 'billet', 'reservation', 'ticket', 'booking',
    'notice', 'manuel', 'manual', 'garantie', 'warranty', 'devis', 'quote', 'impot', 'tax', 'fiscal', 'assurance', 'insurance']],
];

/** Proposed rule for a document type, from its name only. Unknown names are refused, and flagged as such. */
export function classifyType(name) {
  const n = fold(name);
  for (const [decision, words] of RULES) {
    const w = words.find((k) => new RegExp(`(^|[^a-z])${k}`).test(n));
    if (w) return { decision, keyword: w, unknown: false };
  }
  return { decision: 'deny', keyword: null, unknown: true };
}

const DEADLINE = /(echeance|deadline|due|expir|limite|renouvel|renewal)/;
const DOCS_PERMISSIONS = `${HOMEPAGE}/blob/main/docs/installation.en.md#paperless-token`;

/** What Paperless tells about itself and about the token. Never calls /documents/. */
/**
 * What Paperless tells about itself and about the token. Endpoints called: document types (also gives the version),
 * custom fields, tags, UI settings. Never /documents/, never /profile/ (it returns the user's API token).
 */
export async function probePaperless(url, token, fetchImpl = fetch) {
  const base = url.replace(/\/+$/, '') + '/api';
  // Same headers as the connector: no « version= » in Accept (Paperless 3.x answers 406 to an old API version).
  const get = (p) => fetchImpl(new URL(base + p), { headers: { Authorization: 'Token ' + token, Accept: 'application/json' }, redirect: 'error' });
  let r;
  try { r = await get('/document_types/?page_size=1000'); } catch (e) { throw new Error(`Paperless unreachable at ${url}: ${e.cause?.message || e.message}`); }
  if (r.status === 401 || r.status === 403) throw new Error(`Paperless refused the token (HTTP ${r.status})`);
  if (r.status >= 300 && r.status < 400) throw new Error(`Paperless at ${url} redirects (HTTP ${r.status}): give the address Hearthold will use, e.g. http://paperless:8000`);
  if (!r.ok) throw new Error(`Paperless at ${url}: HTTP ${r.status} on /api/document_types/`);
  const version = r.headers?.get?.('x-version') || null;
  const types = (await readJson(r, 'Paperless')).results;
  const json = async (p) => { try { const x = await get(p); return x.ok ? x.json() : null; } catch { return null; } };
  const [fields, tags, ui] = await Promise.all([json('/custom_fields/?page_size=1000'), json('/tags/?page_size=1'),
    json('/ui_settings/')]); // 403 for a minimal read-only user (no view_uisettings): permissions unknown, which is fine
  // Paperless lists Django permissions, « documents.view_document » (app label first) or bare.
  const perms = Array.isArray(ui?.permissions) ? ui.permissions.map((x) => String(x).replace(/^[a-z_]+\./, '')) : null;
  return {
    version,
    permissions: perms,
    superuser: !!ui?.user?.is_superuser,
    types: types.map((t) => t.name).sort((a, b) => a.localeCompare(b)),
    dateFields: (fields?.results || []).filter((f) => f.data_type === 'date').map((f) => f.name),
    textFields: (fields?.results || []).filter((f) => f.data_type === 'string').map((f) => f.name),
    tagsReadable: !!tags,
  };
}

/** Warnings about the token: it should only be able to view. */
export function tokenWarnings(p) {
  const w = [];
  if (!p.permissions) {
    w.push(`permissions unknown (the user cannot read its UI settings, usual for a minimal read-only user): check by hand that it can only VIEW, or give it « view » on UI settings so that init checks; see ${DOCS_PERMISSIONS}`);
    if (!p.tagsReadable) w.push('the token cannot view tags: household members scoped by tag will see no tagged document');
    return w;
  }
  const write = p.permissions.filter((x) => /^(add|change|delete)_document$/.test(x));
  if (p.superuser || write.length) w.push(`this token is NOT read-only (${p.superuser ? 'superuser' : write.join(', ')}): create a dedicated user that can only view, see ${DOCS_PERMISSIONS}`);
  for (const [perm, what] of [['view_document', 'documents'], ['view_correspondent', 'correspondents'], ['view_customfield', 'custom fields']]) {
    if (!p.superuser && !p.permissions.includes(perm)) w.push(`the token cannot view ${what} (${perm} missing)`);
  }
  if (!p.tagsReadable) w.push('the token cannot view tags: household members scoped by tag will see no tagged document');
  return w;
}

/** The three files, as text. No secret ever goes in them: .env lists the names, empty. */
export function buildFiles({ paperlessUrl, decisions, deadline = null, label = null }) {
  const pick = (d) => Object.entries(decisions).filter(([, v]) => v === d).map(([k]) => k).sort((a, b) => a.localeCompare(b));
  const privacy = {
    documents: { allowed_types: pick('allow'), untyped: 'deny', date_only_types: pick('date_only'), deadline_field: deadline, deadline_label_field: label },
    redact: { iban: true, fr_nir: true, card: true, email: false, phone: false, long_numbers: true },
    max_chars: 6000,
  };
  const config = { paperless: { url: paperlessUrl }, privacy: 'privacy.json', audit: { file: '/data/audit.jsonl' }, triage: { enabled: false } };
  const env = [
    `# Written by hearthold init. Fill in the values; never commit this file.`,
    `# Access token for /mcp (32+ characters): hearthold token`,
    `${ENV_PREFIX}TOKEN=`,
    `# API token of the dedicated Paperless user that can only VIEW (see ${DOCS_PERMISSIONS})`,
    `${ENV_PREFIX}PAPERLESS_TOKEN=`,
    `# Optional: key for /calendar.ics?key=… (deadlines in a phone calendar): hearthold token`,
    `${ENV_PREFIX}CALENDAR_TOKEN=`,
    '',
  ].join('\n');
  return { 'config/hearthold.json': JSON.stringify(config, null, 2) + '\n', 'config/privacy.json': JSON.stringify(privacy, null, 2) + '\n', '.env': env };
}

/** Objects merged key by key; anything else from `over` wins. */
export function deepMerge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over) || !base || typeof base !== 'object' || Array.isArray(base)) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) if (!['__proto__', 'constructor', 'prototype'].includes(k)) out[k] = k in base ? deepMerge(base[k], v) : v;
  return out;
}

/** Is `dir` inside a git work tree whose .gitignore does not ignore .env? */
export function gitWarning(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) {
      const gi = path.join(d, '.gitignore');
      const lines = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8').split(/\r?\n/).map((l) => l.trim()) : [];
      return lines.some((l) => ['.env', '/.env', '*.env', '.env*', '**/.env'].includes(l)) ? null : `${d} is a git repository and its .gitignore does not ignore .env: add a line « .env » before anything else`;
    }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/** Write the files; refuse to overwrite unless force, which keeps a dated backup first. */
export function writeFiles(out, files, { force = false, now = new Date() } = {}) {
  const targets = Object.keys(files).map((f) => path.join(out, f));
  const existing = targets.filter((f) => fs.existsSync(f));
  if (existing.length && !force) throw new Error(`already exists: ${existing.join(', ')} (use --force to replace, with a backup)`);
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const backups = [];
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(out, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f)) { const b = `${f}.bak-${stamp}`; fs.copyFileSync(f, b); if (rel === '.env') fs.chmodSync(b, 0o600); backups.push(b); }
    fs.writeFileSync(f, text, { mode: rel === '.env' ? 0o600 : 0o644 });
    if (rel === '.env') fs.chmodSync(f, 0o600); // also when the file existed with wider rights
  }
  return { written: targets, backups };
}

/** Questions on a stream, one line per answer (an injected stream in tests, stdin otherwise). */
export function prompter(input, output) {
  const lines = [], waiting = [];
  let ended = false;
  const rl = readline.createInterface({ input, terminal: false });
  rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
  rl.on('close', () => { ended = true; while (waiting.length) waiting.shift()(''); });
  return {
    async ask(q, def = '') {
      output.write(`${q}${def ? ` [${def}]` : ''}: `);
      const a = lines.length ? lines.shift() : ended ? '' : await new Promise((res) => waiting.push(res));
      output.write('\n');
      return a.trim() || def;
    },
    close() { rl.close(); },
  };
}

const LABEL = { allow: 'allowed', date_only: 'date only', deny: 'refused' };

function table(types, decisions, why) {
  const w = Math.max(4, ...types.map((t) => t.length));
  return types.map((t, i) => `  ${String(i + 1).padStart(2)}. ${t.padEnd(w)}  ${LABEL[decisions[t]].padEnd(9)}  ${why[t]}`).join('\n');
}
const boxTable = (types, decisions) => {
  const label = { allow: tr('may read'), date_only: tr('title and dates only'), deny: tr('hidden') };
  return ['allow', 'date_only', 'deny'].filter((d) => types.some((t) => decisions[t] === d)).map((d) => `  ${label[d]}: ${types.filter((t) => decisions[t] === d).join(', ')}`).join('\n');
};

/**
 * The whole dialogue. opts: { out, yes, force, paperlessUrl, acceptWriteToken, demo }. Returns { files, written, warnings }.
 * In demo mode, no Paperless and nothing written: the types of the fictional household, and what would be written.
 */
export async function runInit({ opts = {}, env = process.env, input = process.stdin, output = process.stdout, fetchImpl = fetch, demoTypes = null }) {
  const say = (...lines) => output.write((lines.length ? lines : ['']).join('\n') + '\n');
  const q = prompter(input, output);
  const warnings = [], box = !!opts.noEnv; // run by the installer of the box: short, in its language, without what only concerns other installations
  try {
    let url, probe;
    if (opts.demo) {
      url = 'http://paperless:8000';
      probe = { version: 'demo', permissions: ['view_document', 'view_correspondent', 'view_customfield', 'view_tag', 'view_documenttype'], superuser: false,
        types: demoTypes, dateFields: ['Échéance'], textFields: ['Échéance – objet'], tagsReadable: true };
      say('Demo: the Martin family\'s Paperless (fictional), nothing will be written.');
    } else {
      url = opts.paperlessUrl || env[ENV_PREFIX + 'INIT_PAPERLESS_URL'] || (opts.yes ? '' : await q.ask('Paperless URL', 'http://paperless:8000'));
      if (!/^https?:\/\/[^/]/.test(url || '')) throw new Error('a Paperless URL such as http://paperless:8000 is needed (--paperless-url)');
      const token = (env[ENV_PREFIX + 'PAPERLESS_TOKEN'] || (env[ENV_PREFIX + 'PAPERLESS_TOKEN_FILE'] && fs.existsSync(env[ENV_PREFIX + 'PAPERLESS_TOKEN_FILE']) ? fs.readFileSync(env[ENV_PREFIX + 'PAPERLESS_TOKEN_FILE'], 'utf8') : '')).trim();
      if (!token) {
        say(`No Paperless token yet. In Paperless:\n  1. create a user for Hearthold with only the « view » permission on documents, document types, correspondents, tags and custom fields;\n  2. create its API token (Profile → API token);\n  3. export ${ENV_PREFIX}PAPERLESS_TOKEN=<the token> (or ${ENV_PREFIX}PAPERLESS_TOKEN_FILE=<file>), then run hearthold init again.\nDetails: ${DOCS_PERMISSIONS}`);
        return { files: null, written: [], warnings, needToken: true };
      }
      probe = await probePaperless(url, token, fetchImpl);
      if (!box) say(`Paperless ${probe.version || ''} at ${url}: ${probe.types.length} document types, ${probe.dateFields.length} date fields.`);
    }
    for (const w of tokenWarnings(probe)) { warnings.push(w); say(`WARNING: ${w}`); }
    if (warnings.some((w) => /NOT read-only/.test(w)) && !opts.acceptWriteToken) {
      const go = opts.yes ? 'n' : await q.ask('Continue anyway? (y/N)', 'n');
      if (!/^y/i.test(go)) throw new Error('stopped: use a read-only token (or --accept-write-token if you really mean it)');
    }

    // Privacy rules from the type names.
    const decisions = {}, why = {};
    for (const t of probe.types) {
      const c = classifyType(t);
      decisions[t] = c.decision;
      why[t] = c.unknown ? 'UNKNOWN NAME → refused: check it' : `« ${c.keyword} »`;
    }
    if (box) say('', tr('What the AI may read, by type of document:'), boxTable(probe.types, decisions));
    else say('', 'What the AI may read, by document type (proposed from the names; refused unless recognised):', table(probe.types, decisions, why));
    if (!opts.yes) {
      for (;;) {
        const a = await q.ask('Change a line: its number then a (allowed), d (date only) or r (refused); Enter to accept', '');
        if (!a) break;
        const m = a.match(/^(\d+)\s*([adr])$/i);
        const t = m && probe.types[Number(m[1]) - 1];
        if (!t) { say('  e.g. « 3 a »'); continue; }
        decisions[t] = { a: 'allow', d: 'date_only', r: 'deny' }[m[2].toLowerCase()];
        why[t] = 'your choice';
        say(table(probe.types, decisions, why));
      }
    }
    const unknown = probe.types.filter((t) => why[t].startsWith('UNKNOWN'));
    if (unknown.length && !box) say(`${unknown.length} type(s) refused only because their name was not recognised: ${unknown.join(', ')}.`);

    // Deadline field.
    const choose = async (list, what) => {
      const cands = list.filter((n) => DEADLINE.test(fold(n)));
      if (!list.length) return null;
      const def = cands[0] || '';
      if (opts.yes) return def || null;
      const a = await q.ask(`${what} (${list.map((n, i) => `${i + 1}. ${n}`).join(', ')}; « - » for none)`, def);
      if (a === '-') return null;
      return list[Number(a) - 1] ?? list.find((n) => n === a) ?? null;
    };
    const deadline = await choose(probe.dateFields, 'Custom field holding the deadline (date)');
    const label = deadline ? await choose(probe.textFields, 'Custom field saying what the deadline is about (text)') : null;

    const files = buildFiles({ paperlessUrl: url, decisions, deadline, label });
    new Policy(JSON.parse(files['config/privacy.json'])); // the generated rules must load
    if (box) say(tr('A document without a type is never shown to it. To change this: hearthold/config/privacy.json in the folder of the box, then sudo box down and sudo box up.'), '');
    else say('', 'Documents without a type are refused in this profile (stricter than the examples): set documents.untyped to "allow" in config/privacy.json to change it.');
    if (opts.demo) {
      for (const [f, text] of Object.entries(files)) say('', `--- ${f} (would be written) ---`, text.trimEnd());
      return { files, written: [], warnings };
    }
    const out = opts.out || '.';
    const gw = gitWarning(out);
    if (gw) { warnings.push(gw); say(`WARNING: ${gw}`); }
    if (opts.extra) { // the box adds the blocks of the applications it installed (public URLs, other sources)
      const cfg = deepMerge(JSON.parse(files[`config/${NAME}.json`]), JSON.parse(fs.readFileSync(opts.extra, 'utf8')));
      files[`config/${NAME}.json`] = JSON.stringify(cfg, null, 2) + '\n';
    }
    if (opts.noEnv) delete files['.env']; // the box keeps its secrets in files of its own
    const w = writeFiles(out, files, { force: opts.force });
    // and the whole configuration; secrets are not checked here (init never sees them), only their place
    const placeholders = Object.fromEntries(['PAPERLESS_TOKEN', 'CALDAV_PASSWORD', 'IMMICH_API_KEY'].map((k) => [ENV_PREFIX + k, 'checked-by-init']));
    loadConfig({ file: path.join(out, 'config/hearthold.json'), env: placeholders });
    if (box) return { files, written: w.written, warnings };
    say('', `Configuration valid. Written: ${w.written.join(', ')}${w.backups.length ? ` (backups: ${w.backups.join(', ')})` : ''}.`);
    say('Next: fill in .env (hearthold token gives a token), read config/privacy.json once more, run hearthold check, then docker compose up -d.',
      'Optional, later: household members (docs/membres.en.md), AI triage of new papers (docs/triage.en.md), other sources (README).');
    return { files, written: w.written, warnings };
  } finally {
    q.close();
  }
}
