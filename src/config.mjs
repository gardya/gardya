// Configuration: one JSON file for the settings, environment variables (or *_FILE) for the secrets.
import fs from 'node:fs';
import path from 'node:path';
import { ENV_PREFIX } from './meta.mjs';
import { Policy } from './privacy.mjs';
import { parseMembers } from './members.mjs';
import { parseHome } from './home.mjs';
import { parseTriage } from './triage.mjs';
import { parseNotify, checkNotifyUrl } from './notify.mjs';
import { parseDossiers } from './dossier.mjs';
import { checkLlmUrl, isLocalHost } from './llm.mjs';
import { parsePdf } from './pdf.mjs';

const DEFAULTS = {
  paperless: null, // { url, public_url? }
  wallos: null, //    { db, public_url? }
  actual: null, //    { files, budget?, currency?, public_url? }
  immich: null, //    { url, public_url?, english_only?, inventory_album? }
  members: [], //    [{ id, name, paperless_owners, paperless_tags, calendars, accounts, subscription_payers, photo_owners }]
  shared: {}, //      same keys: what every member may see
  members_unassigned: 'hidden', // data assigned to nobody: 'hidden' (default) or 'shared' for members
  caldav: null, //    { url, username?, calendars?, timezone?, write?, write_calendar?, write_limit_per_day?, public_url? }
  privacy: {}, //     inline rules, or a path to a JSON file
  audit: { file: null }, // JSON Lines; null = standard error only
  http: { host: '127.0.0.1', port: 8765, allowed_origins: [] },
  calendar: { name: 'Échéances', past_days: 30, future_days: 400 },
  triage: {}, //      AI triage of new documents (hearthold triage), see docs/triage.en.md
  notify: {}, //      deadline notifications (hearthold notify), see docs/notifications.en.md
  dossiers: {}, //    lists of papers for hearthold dossier, see docs/dossier.en.md
  pdf: null, //       { url } of Gotenberg: hearthold dossier --recipient, all the papers in one stamped PDF
  llm: null, //       { url, model, timeout_s?, at_home? }: any OpenAI-compatible API, for the triage and the assistant of the home screen
};

/** Read a secret from NAME or from the file named by NAME_FILE (Docker secrets). */
export function secret(name, env = process.env) {
  const full = ENV_PREFIX + name;
  if (env[full]) return env[full].trim();
  if (env[full + '_FILE']) return fs.readFileSync(env[full + '_FILE'], 'utf8').trim();
  return '';
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read ${file}: ${e.message}`);
  }
}

function checkUrl(u, what) {
  let x;
  try { x = new URL(u); } catch { throw new Error(`${what}: invalid URL`); }
  if (!['http:', 'https:'].includes(x.protocol)) throw new Error(`${what}: http or https only`);
  return x.origin + x.pathname.replace(/\/+$/, '');
}

export function loadConfig({ file, demo = false, env = process.env } = {}) {
  let raw = {};
  let base = process.cwd();
  if (file) { raw = readJson(file); base = path.dirname(path.resolve(file)); }
  const cfg = { ...DEFAULTS, ...raw, http: { ...DEFAULTS.http, ...raw.http }, audit: { ...DEFAULTS.audit, ...raw.audit },
    calendar: { ...DEFAULTS.calendar, ...raw.calendar }, demo };
  if (typeof cfg.privacy === 'string') cfg.privacy = readJson(path.resolve(base, cfg.privacy));
  if (demo && !file) {
    cfg.privacy = readJson(new URL('../config/privacy.fr.json', import.meta.url));
    const h = readJson(new URL('../demo/household.json', import.meta.url)); // the Martin family, to try the member features
    cfg.privacy.finances.subscription_checks = 'declared'; // off by default elsewhere
    cfg.members = h.members;
    cfg.shared = h.shared;
  }
  cfg.policy = new Policy(cfg.privacy);
  cfg.warnings = [];
  cfg.triage = parseTriage(raw.triage);
  if (demo && !file) cfg.triage.enabled = true; // with a fake model: the demo never calls one
  const asks = raw.home?.enabled === true && raw.home?.assistant === true;
  if (cfg.triage.enabled && !cfg.paperless && !demo) throw new Error('triage.enabled needs paperless');
  if ((cfg.triage.enabled || asks) && !demo) {
    if (!cfg.llm?.url || !cfg.llm?.model) throw new Error(`${cfg.triage.enabled ? 'triage.enabled' : 'home.assistant'} needs llm.url and llm.model (no default model is imposed)`);
    cfg.llm.key = secret('LLM_KEY', env);
    const { warning } = checkLlmUrl(cfg.llm.url, { hasKey: !!cfg.llm.key });
    if (warning) cfg.warnings.push(warning);
    cfg.llm.timeout_s ??= 30;
    if (![undefined, true, false].includes(cfg.llm.at_home)) throw new Error('llm.at_home: true or false');
    if (cfg.llm.at_home && !isLocalHost(new URL(cfg.llm.url).hostname)) throw new Error('llm.at_home: true, but llm.url is not at home');
    if (!(Number.isInteger(cfg.llm.timeout_s) && cfg.llm.timeout_s >= 5 && cfg.llm.timeout_s <= 600)) throw new Error('llm.timeout_s: integer in 5..600');
  }
  cfg.triage.state_dir = path.resolve(base, cfg.triage.state_dir);
  cfg.dossiers = parseDossiers(raw.dossiers);
  cfg.pdf = parsePdf(raw.pdf);
  cfg.notify = parseNotify(raw.notify);
  cfg.notify.state_file = path.resolve(base, cfg.notify.state_file);
  if (cfg.notify.enabled && !demo) {
    const u = secret('NOTIFY_URL', env);
    if (!u) throw new Error(`notify.enabled needs ${ENV_PREFIX}NOTIFY_URL (the ntfy topic, Discord webhook or webhook URL)`);
    cfg.notify.url = checkNotifyUrl(u);
  }
  cfg.home = parseHome(raw.home ?? (demo ? { enabled: true, budget: true, assistant: true } : {}));
  cfg.home.state_dir = path.resolve(base, cfg.home.state_dir);
  cfg.household = parseMembers(cfg.members, cfg.shared, cfg.members_unassigned);

  if (!demo) {
    if (cfg.paperless) {
      cfg.paperless.url = checkUrl(cfg.paperless.url, 'paperless.url');
      cfg.paperless.public_url = cfg.paperless.public_url ? checkUrl(cfg.paperless.public_url, 'paperless.public_url') : cfg.paperless.url;
      cfg.paperless.token = secret('PAPERLESS_TOKEN', env);
      if (!cfg.paperless.token) throw new Error(`paperless is configured but ${ENV_PREFIX}PAPERLESS_TOKEN is empty`);
    }
    if (cfg.home.enabled && cfg.home.deposit) {
      if (!cfg.paperless) throw new Error('home.deposit needs paperless');
      const t = secret('PAPERLESS_DEPOSIT_TOKEN', env);
      if (!t) throw new Error(`home.deposit needs ${ENV_PREFIX}PAPERLESS_DEPOSIT_TOKEN: the token of a Paperless account that can only add documents`);
      if (t === cfg.paperless.token) throw new Error(`${ENV_PREFIX}PAPERLESS_DEPOSIT_TOKEN must not be the token used for reading: the AI would share an account that can write`);
      if (t === secret('PAPERLESS_WRITE_TOKEN', env)) throw new Error(`${ENV_PREFIX}PAPERLESS_DEPOSIT_TOKEN must not be the token that applies the triage: it can change documents, not only add them`);
    }
    if (cfg.wallos) {
      if (!cfg.wallos.db) throw new Error('wallos.db: path to wallos.db is required');
      cfg.wallos.db = path.resolve(base, cfg.wallos.db);
      if (cfg.wallos.public_url) cfg.wallos.public_url = checkUrl(cfg.wallos.public_url, 'wallos.public_url');
    }
    if (cfg.actual) {
      if (!cfg.actual.files) throw new Error('actual.files: path to the user-files folder of the Actual server is required');
      cfg.actual.files = path.resolve(base, cfg.actual.files);
      if (cfg.actual.budget != null && typeof cfg.actual.budget !== 'string') throw new Error('actual.budget: budget name or id, as a string');
      if (cfg.actual.currency != null && !/^[A-Z]{3}$/.test(cfg.actual.currency)) throw new Error('actual.currency: ISO code such as EUR');
      if (cfg.actual.public_url) cfg.actual.public_url = checkUrl(cfg.actual.public_url, 'actual.public_url');
    }
    if (cfg.caldav) {
      const c = cfg.caldav;
      c.url = checkUrl(c.url, 'caldav.url');
      if (c.public_url) c.public_url = checkUrl(c.public_url, 'caldav.public_url');
      c.password = secret('CALDAV_PASSWORD', env);
      if (c.username && !c.password) throw new Error(`caldav.username is set but ${ENV_PREFIX}CALDAV_PASSWORD is empty`);
      if (c.calendars != null && !(Array.isArray(c.calendars) && c.calendars.every((x) => typeof x === 'string'))) throw new Error('caldav.calendars: list of calendar names');
      c.timezone ??= 'Europe/Paris';
      try { new Intl.DateTimeFormat('en', { timeZone: c.timezone }); } catch { throw new Error('caldav.timezone: unknown time zone'); }
      if (c.write != null && typeof c.write !== 'boolean') throw new Error('caldav.write: true or false');
      c.write_limit_per_day ??= 10;
      if (!(Number.isInteger(c.write_limit_per_day) && c.write_limit_per_day >= 1 && c.write_limit_per_day <= 100)) throw new Error('caldav.write_limit_per_day: integer in 1..100');
    }
    if (cfg.immich) {
      cfg.immich.url = checkUrl(cfg.immich.url, 'immich.url');
      cfg.immich.public_url = cfg.immich.public_url ? checkUrl(cfg.immich.public_url, 'immich.public_url') : cfg.immich.url;
      cfg.immich.api_key = secret('IMMICH_API_KEY', env);
      if (!cfg.immich.api_key) throw new Error(`immich is configured but ${ENV_PREFIX}IMMICH_API_KEY is empty`);
      cfg.immich.inventory_key = secret('IMMICH_INVENTORY_KEY', env) || null; // for « dossier inventaire » alone, never given to the AI
      if (cfg.immich.inventory_key && cfg.immich.inventory_key === cfg.immich.api_key) throw new Error(`${ENV_PREFIX}IMMICH_INVENTORY_KEY: a key of its own is needed, not the one of ${ENV_PREFIX}IMMICH_API_KEY`);
      cfg.immich.inventory_album ??= 'Inventaire';
      if (typeof cfg.immich.inventory_album !== 'string' || !cfg.immich.inventory_album.trim()) throw new Error('immich.inventory_album: the name of an album');
      cfg.immich.english_only ??= true;
      if (typeof cfg.immich.english_only !== 'boolean') throw new Error('immich.english_only: true or false');
    }
    if (!cfg.paperless && !cfg.wallos && !cfg.actual && !cfg.caldav && !cfg.immich) throw new Error('nothing to serve: configure paperless, wallos, actual, caldav and/or immich, or use --demo');
  }
  if (cfg.audit.file) cfg.audit.file = path.resolve(base, cfg.audit.file);
  const port = Number(env[ENV_PREFIX + 'PORT'] || cfg.http.port);
  if (!(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('http.port: invalid');
  cfg.http.port = port;
  cfg.http.host = env[ENV_PREFIX + 'HOST'] || cfg.http.host;
  return cfg;
}
