// Internal command used by the box installer (box/install.sh), not by people: `hearthold box-wire <app>`.
// It prepares an application the box has just installed, through its API, so that `hearthold init --yes` finds
// something sensible. Secrets are read from files (never from arguments, which `ps` shows) and never printed.
import { claudeDesktopExtension } from './claude-desktop.mjs';
import { calendarProfile } from './apple.mjs';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import { qrTerminal } from './qr.mjs';
import { tr } from './lang.mjs';
import { Llm, isLocalHost } from './llm.mjs';

const SEED = {
  fr: {
    calendar: 'Famille',
    types: ['Facture', 'Contrat', 'Courrier', 'Attestation', 'Impôts', 'Quittance', 'Garantie', 'Fiche de paie', 'Relevé bancaire', 'Santé', "Pièce d'identité"],
    deadline: 'Échéance', label: 'Échéance – objet',
  },
  en: {
    calendar: 'Family',
    types: ['Invoice', 'Contract', 'Letter', 'Certificate', 'Tax', 'Receipt', 'Warranty', 'Payslip', 'Bank statement', 'Health', 'Identity document'],
    deadline: 'Deadline', label: 'Deadline label',
  },
};
export const seedFor = (lang) => SEED[String(lang || '').toLowerCase().startsWith('fr') ? 'fr' : 'en'];

const readSecret = (file, what) => {
  if (!file) throw new Error(`${what}: file not given`);
  const v = fs.readFileSync(file, 'utf8').trim();
  if (!v) throw new Error(`${what}: empty file`);
  return v;
};

/** Wait until an HTTP endpoint answers (any status below 500), up to `tries` × `delayMs`. */
export async function waitFor(url, { fetchImpl = fetch, tries = 90, delayMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetchImpl(url, { redirect: 'manual' }); if (r.status < 500) return; } catch { /* not up yet */ }
    await sleep(delayMs);
  }
  throw new Error(tr('%s did not answer', url));
}

export const READER_WORKFLOW = 'Hearthold: the read-only account sees new documents';
export const DEADLINE_WORKFLOW = 'Hearthold: a deadline to fill in on every new document';

/**
 * Paperless, with an administrator token given by install.sh: create what is missing: the starter document types (without owner, so every
 * account with the view right sees them), the deadline custom fields, and a workflow that gives the read-only account
 * the view right on every new document (Paperless gives a document to the account that adds it, and only to it), and one that
 * puts the deadline field, empty, on it: Paperless shows a field only on the documents that carry it.
 * Idempotent: existing names are left as they are.
 */
export async function wirePaperless({ url, adminTokenFile, lang, reader = 'chat-ro', fetchImpl = fetch, log = () => {}, wait = {} }) {
  const api = url.replace(/\/+$/, '') + '/api';
  await waitFor(api + '/', { fetchImpl, ...wait });
  const token = readSecret(adminTokenFile, 'Paperless administrator token');
  const h = { Authorization: 'Token ' + token, Accept: 'application/json', 'Content-Type': 'application/json' };
  const list = async (p) => { const r = await fetchImpl(api + p, { headers: h }); if (!r.ok) throw new Error(tr('Paperless HTTP %s on %s', r.status, p)); return (await r.json()).results; };
  const create = async (p, body) => { const r = await fetchImpl(api + p, { method: 'POST', headers: h, body: JSON.stringify(body) }); if (!r.ok) throw new Error(tr('Paperless HTTP %s creating %s: %s', r.status, body.name, (await r.text()).slice(0, 300))); };
  const seed = seedFor(lang);
  const types = new Set((await list('/document_types/?page_size=1000')).map((x) => x.name));
  let created = 0;
  for (const name of seed.types) if (!types.has(name)) { await create('/document_types/', { name, matching_algorithm: 0, owner: null }); created++; }
  const fields = new Set((await list('/custom_fields/?page_size=1000')).map((x) => x.name));
  for (const [name, data_type] of [[seed.deadline, 'date'], [seed.label, 'string']]) if (!fields.has(name)) { await create('/custom_fields/', { name, data_type }); created++; }
  const users = await list(`/users/?username__iexact=${encodeURIComponent(reader)}`);
  const readerId = users.find((u) => u.username === reader)?.id;
  if (!readerId) throw new Error(tr('Paperless account « %s » not found', reader));
  const flows = new Set((await list('/workflows/?page_size=1000')).map((x) => x.name));
  if (!flows.has(READER_WORKFLOW)) {
    // trigger 2 = document added, no filter (matching « none ») ; action 1 = assignment
    await create('/workflows/', { name: READER_WORKFLOW, order: 0, enabled: true,
      triggers: [{ type: 2, matching_algorithm: 0, sources: [1, 2, 3] }],
      actions: [{ type: 1, assign_view_users: [readerId] }] });
    created++;
  }
  if (!flows.has(DEADLINE_WORKFLOW)) {
    const deadline = (await list('/custom_fields/?page_size=1000')).find((x) => x.name === seed.deadline)?.id;
    if (!deadline) throw new Error(tr('Paperless field « %s » not found', seed.deadline));
    await create('/workflows/', { name: DEADLINE_WORKFLOW, order: 1, enabled: true,
      triggers: [{ type: 2, matching_algorithm: 0, sources: [1, 2, 3] }],
      actions: [{ type: 1, assign_custom_fields: [deadline] }] });
    created++;
  }
  log(tr('paperless: %s starter type(s), field(s) or workflow created', created));
  return { created };
}

/**
 * Radicale: make sure the household account has a calendar, so that phones and Hearthold find one at once.
 * PROPFIND on the account creates its home; a calendar is added only if there is none.
 */
export async function wireRadicale({ url, user, passwordFile, lang, fetchImpl = fetch, log = () => {}, wait = {} }) {
  const base = url.replace(/\/+$/, '');
  await waitFor(base + '/.web/', { fetchImpl, ...wait });
  const auth = 'Basic ' + Buffer.from(`${user}:${readSecret(passwordFile, 'Radicale password')}`).toString('base64');
  const home = `${base}/${encodeURIComponent(user)}/`;
  const r = await fetchImpl(home, { method: 'PROPFIND', headers: { Authorization: auth, Depth: '1', 'Content-Type': 'application/xml' },
    body: '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>' });
  if (r.status !== 207) throw new Error(tr('Radicale refused the household account (HTTP %s)', r.status));
  if (/<[^>]*:?calendar\s*\/>/i.test(await r.text())) { log(tr('radicale: calendar already there')); return { created: 0 }; }
  const name = seedFor(lang).calendar;
  const m = await fetchImpl(`${home}${encodeURIComponent(name.toLowerCase())}/`, { method: 'MKCALENDAR', headers: { Authorization: auth, 'Content-Type': 'application/xml' },
    body: `<?xml version="1.0"?><C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:set><D:prop><D:displayname>${name}</D:displayname>`
      + '<C:supported-calendar-component-set><C:comp name="VEVENT"/><C:comp name="VTODO"/></C:supported-calendar-component-set></D:prop></D:set></C:mkcalendar>' });
  if (m.status !== 201) throw new Error(tr('Radicale: could not create the calendar (HTTP %s)', m.status));
  log(tr('radicale: calendar « %s » created', name));
  return { created: 1 };
}

/** Actual: set the server password the first time (otherwise the first visitor would choose it). */
export async function wireActual({ url, passwordFile, fetchImpl = fetch, log = () => {}, wait = {} }) {
  const base = url.replace(/\/+$/, '');
  await waitFor(base + '/', { fetchImpl, ...wait });
  const r = await fetchImpl(base + '/account/needs-bootstrap', { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(tr('Actual HTTP %s on /account/needs-bootstrap', r.status));
  if ((await r.json())?.data?.bootstrapped) { log(tr('actual: server password already set')); return { created: 0 }; }
  const b = await fetchImpl(base + '/account/bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ password: readSecret(passwordFile, 'Actual password') }) });
  const body = await b.json().catch(() => ({}));
  if (!b.ok || body.status !== 'ok') throw new Error(tr('Actual refused the server password (HTTP %s)', b.status));
  log(tr('actual: server password set'));
  return { created: 1 };
}

/**
 * Immich: create the household account the first time (the first account is the administrator), then a key that can only
 * read assets, for Hearthold. Returns the key to store, or null: already there, or an account the box did not make.
 */
export async function wireImmich({ url, user, passwordFile, haveKey, fetchImpl = fetch, log = () => {}, wait = {} }) {
  const api = url.replace(/\/+$/, '') + '/api';
  await waitFor(api + '/server/ping', { fetchImpl, ...wait });
  const call = async (path, { body, token } = {}) => {
    const r = await fetchImpl(api + path, { method: body ? 'POST' : 'GET', redirect: 'error', body: body && JSON.stringify(body),
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) } });
    return { status: r.status, ok: r.ok, body: await r.json().catch(() => ({})) };
  };
  const must = (r, what) => { if (!r.ok) throw new Error(tr('Immich: %s (HTTP %s)', what, r.status)); return r.body; };
  const password = readSecret(passwordFile, 'Immich password');
  const email = `${user}@hearthold.invalid`;
  const config = must(await call('/server/config'), tr('could not read its state'));
  if (!config.isInitialized) {
    must(await call('/auth/admin-sign-up', { body: { name: user, email, password } }), tr('refused the household account'));
    log(tr('immich: household account %s created', email));
  } else if (haveKey) { log(tr('immich: account and key already there')); return null; }
  const login = await call('/auth/login', { body: { email, password } });
  if (config.isInitialized && !login.ok) { // the password was changed, or the account made by someone else: not ours to touch
    log(tr('immich: WARNING: the box cannot sign in, so Hearthold will not read the photos. Make a key with the permission asset.read in Immich, put it in secrets/immich_api_key and run install.sh again'));
    return null;
  }
  const token = must(login, tr('refused to sign in')).accessToken;
  if (!config.isOnboarded) must(await call('/system-metadata/admin-onboarding', { token, body: { isOnboarded: true } }), tr('could not finish its setup'));
  const key = must(await call('/api-keys', { token, body: { name: 'hearthold', permissions: ['asset.read'] } }), tr('refused the read-only key')).secret;
  if (!key) throw new Error(tr('Immich: no key in its answer'));
  await call('/auth/logout', { token, body: {} });
  log(tr('immich: read-only key for Hearthold created'));
  return key;
}

const INVENTORY_KEY = 'hearthold-inventory';
/**
 * Immich, for « box dossier inventaire » alone: the album of the objects, made empty the first time, and a key that can open its
 * photos. The key lives as long as the command: it is written nowhere, the AI assistant never has it, and one left by a command
 * that was cut is removed by the next. done: remove it, nothing else. Returns the key, or null when the box cannot sign in.
 */
export async function wireImmichInventory({ url, user, passwordFile, album = 'Inventaire', done = false, fetchImpl = fetch, log = () => {} }) {
  const api = url.replace(/\/+$/, '') + '/api';
  const call = async (method, path, { body, token } = {}) => {
    const r = await fetchImpl(api + path, { method, redirect: 'error', body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) } }).catch(() => { throw new Error(tr('Immich does not answer')); });
    return { status: r.status, ok: r.ok, body: await r.json().catch(() => ({})) };
  };
  const must = (r, what) => { if (!r.ok) throw new Error(tr('Immich: %s (HTTP %s)', what, r.status)); return r.body; };
  const login = await call('POST', '/auth/login', { body: { email: `${user}@hearthold.invalid`, password: readSecret(passwordFile, 'Immich password') } });
  if (!login.ok) { log(tr('immich: the box cannot sign in, so the inventory comes without photos')); return null; }
  const token = login.body.accessToken;
  try {
    for (const k of must(await call('GET', '/api-keys', { token }), tr('could not read its keys'))) if (k.name === INVENTORY_KEY) must(await call('DELETE', `/api-keys/${encodeURIComponent(k.id)}`, { token }), tr('could not remove the key of the inventory'));
    if (done) return null;
    const same = (x) => String(x ?? '').normalize('NFC').trim().toLowerCase();
    if (!must(await call('GET', '/albums', { token }), tr('could not read its albums')).some((a) => same(a.albumName) === same(album))) {
      must(await call('POST', '/albums', { token, body: { albumName: album } }), tr('refused the album'));
      log(tr('immich: album « %s » created: put the photos of your objects in it', album));
    }
    const key = must(await call('POST', '/api-keys', { token, body: { name: INVENTORY_KEY, permissions: ['album.read', 'asset.read', 'asset.view'] } }), tr('refused the read-only key')).secret;
    if (!key) throw new Error(tr('Immich: no key in its answer'));
    return key;
  } finally { await call('POST', '/auth/logout', { token, body: {} }).catch(() => {}); }
}

/**
 * Vaultwarden: allow one address to open an account while sign-up stays closed (« box invite »). Without a mail server,
 * nothing is sent: the invitation is only written in its database.
 */
export async function inviteToVault({ url, email, tokenFile, fetchImpl = fetch, log = () => {}, wait = {} }) {
  const address = String(email || '').trim().toLowerCase();
  if (!/^[^\s@"<>]+@[^\s@"<>]+\.[^\s@"<>]+$/.test(address)) throw new Error(tr('an e-mail address is expected, e.g. you@example.org'));
  const base = url.replace(/\/+$/, '');
  await waitFor(base + '/alive', { fetchImpl, ...wait });
  const login = await fetchImpl(base + '/admin', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: readSecret(tokenFile, 'Vaultwarden administration token') }).toString() });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  if (login.status === 429) throw new Error(tr('Vaultwarden: too many invitations in a row, try again in 5 minutes'));
  if (!cookie) throw new Error(tr('Vaultwarden refused the administration token of the box (HTTP %s)', login.status));
  const r = await fetchImpl(base + '/admin/invite', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ email: address }) });
  if (r.status === 409) throw new Error(tr('%s is already invited, or already has an account', address));
  if (!r.ok) throw new Error(tr('Vaultwarden did not accept the invitation (HTTP %s)', r.status));
  log(tr('vaultwarden: %s invited', address));
  return { invited: address };
}

const LAN = ['127.0.0.0/8', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', 'fe80::/10'];
const FACTORY_UPSTREAM = 'https://cloudflare-dns.com/dns-query';
/** Several providers everywhere: one that refuses this home (seen with Quad9) must not cut its Internet. */
const HOME_DNS = {
  upstream_dns: ['https://unfiltered.joindns4.eu/dns-query'], fallback_dns: [FACTORY_UPSTREAM], bootstrap_dns: ['86.54.11.100', '1.1.1.1', '9.9.9.9'],
  ratelimit: 0, // 20 requests a second by default, counted for the whole /24: one home. Only local clients are answered.
};
async function resolvesThrough(host, name) {
  const r = new dns.Resolver({ timeout: 5000, tries: 2 });
  r.setServers([(await dns.lookup(host, 4)).address]);
  return (await r.resolve4(name)).length > 0;
}

/**
 * AdGuard Home: first run (household account), then settings for a home: local clients only, one day of history (90 by
 * default: what each person visits), a European upstream with a fallback. Settings changed since are never touched.
 */
export async function wireAdguard({ url, user, passwordFile, fetchImpl = fetch, log = () => {}, wait = {}, resolves = resolvesThrough }) {
  const base = url.replace(/\/+$/, ''), setup = base.replace(/:\d+$/, '') + ':3000', password = readSecret(passwordFile, 'AdGuard password');
  const headers = { Authorization: 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64'), 'Content-Type': 'application/json' };
  const sleep = wait.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  // Before its first run it answers on port 3000 only, afterwards on 80 only.
  let first = null;
  for (let i = 0; i < 60 && first === null; i++) {
    for (const [u, isFirst] of [[base, false], [setup, true]]) {
      try { if ((await fetchImpl(u + '/control/status', { redirect: 'manual' })).status < 500) { first = isFirst; break; } } catch { /* not this port */ }
    }
    if (first === null) await sleep(2000);
  }
  if (first === null) throw new Error(tr('AdGuard did not answer'));
  if (first) {
    const r = await fetchImpl(setup + '/control/install/configure', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ web: { ip: '0.0.0.0', port: 80 }, dns: { ip: '0.0.0.0', port: 53 }, username: user, password }) });
    if (!r.ok) throw new Error(tr('AdGuard refused its first configuration (HTTP %s)', r.status));
    await waitFor(base + '/control/status', { fetchImpl, ...wait });
  }
  const call = async (p, method, body) => {
    const r = await fetchImpl(base + '/control' + p, { method, headers, body: body && JSON.stringify(body) });
    if (!r.ok) throw Object.assign(new Error(tr('AdGuard HTTP %s on %s', r.status, p)), { status: r.status });
    return r;
  };
  let now;
  try { now = await (await call('/dns_info', 'GET')).json(); } catch (e) {
    if (e.status !== 401) throw e;
    log(tr('adguard: password changed since the installation, settings left as they are')); return { configured: false };
  }
  // « first »: settings to do, whatever the defaults of this version. The defaults only tell an installation cut half-way.
  const factory = first || (now.upstream_dns?.length === 1 && now.upstream_dns[0] === FACTORY_UPSTREAM && !now.fallback_dns?.length && now.ratelimit === 20);
  if (factory) { // the DNS settings come last: an installation cut before them starts again here
    await call('/access/set', 'POST', { allowed_clients: LAN, disallowed_clients: [], blocked_hosts: ['version.bind', 'id.server', 'hostname.bind'] });
    await call('/querylog/config/update', 'PUT', { enabled: true, interval: 86400000, anonymize_client_ip: false, ignored: [] });
    await call('/dns_config', 'POST', HOME_DNS);
    log(tr('adguard: household account and settings done'));
  } else log(tr('adguard: already set up, kept'));
  const ok = await resolves(new URL(base).hostname, 'example.com').catch(() => false);
  if (!ok) log(tr('adguard: WARNING: it does not find names on the Internet. Do not give it to your router as DNS yet; see its settings, « Upstream DNS servers »'));
  return { configured: factory, resolves: ok };
}

/** « box remote »: from the state Tailscale gives, what is done and what is left to do. */
export function remoteSteps(status, ip, { now = new Date() } = {}) {
  const url = String(status.AuthURL || '');
  if (status.BackendState !== 'Running') {
    if (!/^https:\/\/login\.tailscale\.com\/[\w/-]+$/.test(url)) return tr('Tailscale is not ready yet (%s). Try again in a minute; if it stays so: box logs tailscale\n', status.BackendState || tr('no answer'));
    return tr('1. Scan this code, or open %s\n   Sign in to Tailscale (or open an account) and accept « hearthold-box ».\n\n%s\n2. Then run again: sudo box remote\n', url, qrTerminal(url));
  }
  const self = status.Self || {}, route = `${ip}/32`;
  const approved = [...(self.PrimaryRoutes || []), ...(self.AllowedIPs || [])].includes(route);
  const out = [tr('The box is connected to your Tailscale account.')];
  if (!approved) {
    out.push('', tr('Left to do, on https://login.tailscale.com/admin/machines : « hearthold-box » → menu « … » → Edit route settings → tick %s.', route),
      tr('Then run again: sudo box remote'));
    return out.join('\n') + '\n';
  }
  out.push(tr('Phones signed in to the same account (Tailscale app) reach it from anywhere, at the same addresses as at home: https://%s', ip));
  if (self.KeyExpiry) out.push('', tr('It will be signed out on %s%s. To avoid it, on the same page: « hearthold-box » → menu « … » → Disable key expiry.', new Date(self.KeyExpiry).toISOString().slice(0, 10), new Date(self.KeyExpiry) < now ? tr(' (already past)') : ''));
  return out.join('\n') + '\n';
}

/**
 * Add to an existing Hearthold configuration the blocks of applications installed since, and follow a new address or domain
 * of the box; nothing else changes. `writtenFile` holds the blocks as the box last wrote them: a public_url still equal to
 * the one there comes from the box and follows it, any other was changed by hand and stays.
 */
export function mergeMissing({ configFile, extraFile, writtenFile, log = () => {} }) {
  const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const extra = JSON.parse(fs.readFileSync(extraFile, 'utf8'));
  const added = Object.keys(extra).filter((k) => !(k in cfg) && !['__proto__', 'constructor', 'prototype'].includes(k));
  let written = {};
  if (writtenFile && fs.existsSync(writtenFile)) {
    try { written = JSON.parse(fs.readFileSync(writtenFile, 'utf8')); } catch { log(tr('hearthold: record of the last addresses unreadable, addresses left as they are')); }
  }
  const moved = Object.keys(extra).filter((k) => !added.includes(k) && Object.hasOwn(cfg, k) && cfg[k]?.public_url && extra[k]?.public_url
    && cfg[k].public_url === written[k]?.public_url && cfg[k].public_url !== extra[k].public_url);
  for (const k of added) cfg[k] = extra[k];
  for (const k of moved) cfg[k].public_url = extra[k].public_url;
  const save = (file, data) => { fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2) + '\n', { mode: 0o644 }); fs.renameSync(file + '.tmp', file); };
  // The links of the home screen follow too, one by one: those the box wrote, not those changed or added by hand.
  const list = (o) => (Array.isArray(o?.home?.links) ? o.home.links : []);
  if (!added.includes('home') && list(cfg).length && list(written).length && extra.home) {
    const own = (l) => list(written).find((w) => w.name === l.name && w.url === l.url);
    const links = [...list(cfg).flatMap((l) => (own(l) ? list(extra).filter((e) => e.name === l.name) : [l])),
      ...list(extra).filter((e) => !list(written).some((w) => w.name === e.name) && !list(cfg).some((l) => l.name === e.name))];
    if (JSON.stringify(links) !== JSON.stringify(cfg.home.links)) {
      cfg.home.links = links;
      if (!moved.includes('home')) moved.push('home');
    }
  }
  // Notifications came after the first boxes: offered there too, since each phone still has to say yes. A « false » written by hand stays.
  if (!added.includes('home') && cfg.home && extra.home?.notifications && !('notifications' in cfg.home)) {
    cfg.home.notifications = true; cfg.home.timezone ??= extra.home.timezone;
    added.push('home.notifications');
  }
  if (added.length || moved.length) save(configFile, cfg);
  if (writtenFile) save(writtenFile, extra);
  if (!added.length && !moved.length) log(tr('hearthold: configuration already there, kept'));
  if (added.length) log(tr('hearthold: configuration kept, added: %s', added.join(', ')));
  if (moved.length) log(tr('hearthold: new address of the box for %s', moved.join(', ')));
  return { added, moved };
}

/** « box devices add --deposit »: let phones add papers (or not any more), in a configuration already there. */
export function setDeposit({ configFile, on, log = () => {} }) {
  const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  if (on && !cfg.home?.enabled) throw new Error(tr('the screen of the household (home) is off in hearthold.json'));
  if (!!cfg.home?.deposit === on) return { changed: false };
  cfg.home.deposit = on;
  fs.writeFileSync(configFile + '.tmp', JSON.stringify(cfg, null, 2) + '\n', { mode: 0o644 }); fs.renameSync(configFile + '.tmp', configFile);
  log(tr('hearthold: papers added from a phone: %s', on ? tr('allowed, phone by phone') : tr('off')));
  return { changed: true };
}

/** « box ai »: what is accepted as a model. The key is never part of the address. */
export function checkAi({ url, model, atHome = false, key = '' }) {
  let u; try { u = new URL(url); } catch { throw new Error(tr('an address like https://api.example.com/v1 is expected')); }
  if (u.username || u.password || u.search || u.hash) throw new Error(tr('no key, password nor « ? » in the address'));
  if (/^(localhost|127\..*|\[::1\]|0\.0\.0\.0)$/.test(u.hostname)) throw new Error(tr('this address means « myself » for each program: give the one of the machine on your network'));
  const local = isLocalHost(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error(tr('plain http is for the home network only: use https'));
  if (atHome && !local) throw new Error(tr('this address is not at home: do not say that nothing leaves the house'));
  if (!/^[\x21-\x7e]{1,200}$/.test(model || '')) throw new Error(tr('the name of the model is missing, or holds a space'));
  if (!/^[\x21-\x7e]{0,1000}$/.test(key)) throw new Error(tr('this key holds a space or an accent: copy it again'));
}

/** One very short question, with a tool: the address, the key and the model are right before anything is changed. */
export async function tryAi({ url, model, atHome, key = '', fetchImpl = fetch, log = () => {} }) {
  checkAi({ url, model, atHome, key });
  let r;
  try {
    r = await new Llm({ url, model, key, timeout_s: 120 }, fetchImpl).chat([{ role: 'user', content: 'Call the tool hearthold_test. Nothing else.' }],
      [{ type: 'function', function: { name: 'hearthold_test', description: 'Tells that the connection works.', parameters: { type: 'object', properties: {} } } }], { max_tokens: 1000 });
  } catch (e) {
    const http = Number(/HTTP (\d+)/.exec(e.message)?.[1]);
    throw new Error(http === 429 ? tr('the service says that the quota or the limit is reached') : http === 401 || http === 403 ? tr('the service refused the key')
      : http === 404 ? tr('nothing at this address: check it (it often ends with /v1) and the name of the model')
        : http === 400 ? tr('the service refused the question: does this model exist, and does it accept tools?') : tr('no usable answer: %s', e.message));
  }
  const tools = r.calls.some((c) => c.function.name === 'hearthold_test');
  log(tools ? tr('the model answers, and knows how to call a tool') : tr('WARNING: the model answers, but did not call the tool: it may not find your papers'));
  return { tools };
}

/** « box ai on | off » in a configuration already there. Off: nothing is sent to a model any more, sorting included. */
export function setAi({ configFile, on, url, model, atHome = false }) {
  const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  if (on) {
    if (!cfg.home?.enabled) throw new Error(tr('the screen of the household (home) is off in hearthold.json'));
    checkAi({ url, model, atHome });
    cfg.llm = { url, model, ...(cfg.llm?.timeout_s ? { timeout_s: cfg.llm.timeout_s } : {}), ...(atHome ? { at_home: true } : {}) };
    cfg.home.assistant = true;
  } else {
    delete cfg.llm;
    if (cfg.home?.assistant) cfg.home.assistant = false;
    if (cfg.triage?.enabled) cfg.triage.enabled = false;
  }
  fs.writeFileSync(configFile + '.tmp', JSON.stringify(cfg, null, 2) + '\n', { mode: 0o644 }); fs.renameSync(configFile + '.tmp', configFile);
}

export async function boxWire(app, { env = process.env, fetchImpl = fetch, log = (m) => process.stderr.write(m + '\n') } = {}) {
  switch (app) {
    case 'paperless':
      return wirePaperless({ url: env.BOX_PAPERLESS_URL || 'http://paperless:8000', adminTokenFile: env.BOX_PAPERLESS_ADMIN_TOKEN_FILE, lang: env.BOX_LANG, fetchImpl, log });
    case 'radicale':
      return wireRadicale({ url: env.BOX_RADICALE_URL || 'http://radicale:5232', user: env.BOX_RADICALE_USER, passwordFile: env.BOX_RADICALE_PASSWORD_FILE, lang: env.BOX_LANG, fetchImpl, log });
    case 'actual':
      return wireActual({ url: env.BOX_ACTUAL_URL || 'http://actual:5006', passwordFile: env.BOX_ACTUAL_PASSWORD_FILE, fetchImpl, log });
    case 'immich': {
      const key = await wireImmich({ url: env.BOX_IMMICH_URL || 'http://immich:2283', user: env.BOX_IMMICH_USER, passwordFile: env.BOX_IMMICH_PASSWORD_FILE, haveKey: env.BOX_IMMICH_HAVE_KEY === '1', fetchImpl, log });
      if (key) process.stdout.write(`HEARTHOLD_BOX_IMMICH_KEY ${key}\n`); // read by install.sh, never shown
      return key;
    }
    case 'immich-inventory': case 'immich-inventory-done': {
      const key = await wireImmichInventory({ url: env.BOX_IMMICH_URL || 'http://immich:2283', user: env.BOX_IMMICH_USER, passwordFile: env.BOX_IMMICH_PASSWORD_FILE, done: app === 'immich-inventory-done', fetchImpl, log });
      if (key) process.stdout.write(key); // goes to « dossier » through a pipe, never shown
      return key;
    }
    case 'adguard':
      return wireAdguard({ url: env.BOX_ADGUARD_URL || 'http://adguard:80', user: env.BOX_ADGUARD_USER, passwordFile: env.BOX_ADGUARD_PASSWORD_FILE, fetchImpl, log });
    case 'iphone-calendars': // the password comes on standard input
      return process.stdout.write(calendarProfile({ url: env.BOX_CALENDARS_URL, user: env.BOX_CALENDARS_USER, password: fs.readFileSync(0, 'utf8').trim() }));
    case 'claude-desktop': // the certificate comes on standard input, empty with a domain
      return process.stdout.write(claudeDesktopExtension({ url: env.BOX_HEARTHOLD_URL, certificate: fs.readFileSync(0, 'utf8').trim(), lang: env.BOX_LANG }));
    case 'remote':
      return process.stdout.write(remoteSteps(JSON.parse(fs.readFileSync(0, 'utf8')), env.BOX_IP));
    case 'vault-invite':
      return inviteToVault({ url: env.BOX_VAULTWARDEN_URL || 'http://vaultwarden:80', email: env.BOX_VAULT_EMAIL, tokenFile: env.BOX_VAULT_TOKEN_FILE, fetchImpl, log });
    case 'config':
      return mergeMissing({ configFile: env.BOX_CONFIG, extraFile: env.BOX_EXTRA, writtenFile: env.BOX_WRITTEN, log });
    case 'deposit':
      return setDeposit({ configFile: env.BOX_CONFIG, on: env.BOX_DEPOSIT === 'on', log });
    case 'ai': {
      const ai = { url: env.BOX_AI_URL, model: env.BOX_AI_MODEL, atHome: env.BOX_AI_HOME === '1' };
      if (env.BOX_AI === 'try') return tryAi({ ...ai, key: fs.readFileSync(0, 'utf8').trim(), fetchImpl, log }); // the key comes on standard input
      if (env.BOX_AI === 'on' || env.BOX_AI === 'off') return setAi({ configFile: env.BOX_CONFIG, on: env.BOX_AI === 'on', ...ai });
      const c = JSON.parse(fs.readFileSync(env.BOX_CONFIG, 'utf8')).llm;
      return process.stdout.write(c ? `${c.url}\n${c.model}\n${c.at_home ? 1 : 0}\n` : '');
    }
    default:
      throw new Error(`box-wire: unknown application "${app}"`);
  }
}
