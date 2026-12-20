// Internal command used by the box installer (box/install.sh), not by people: `hearthold box-wire <app>`.
// It prepares an application the box has just installed, through its API, so that `hearthold init --yes` finds
// something sensible. Secrets are read from files (never from arguments, which `ps` shows) and never printed.
import fs from 'node:fs';

const SEED = {
  fr: {
    types: ['Facture', 'Contrat', 'Courrier', 'Attestation', 'Impôts', 'Quittance', 'Garantie', 'Fiche de paie', 'Relevé bancaire', 'Santé', "Pièce d'identité"],
    deadline: 'Échéance', label: 'Échéance – objet',
  },
  en: {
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
  throw new Error(`${url} did not answer`);
}

export const READER_WORKFLOW = 'Hearthold: the read-only account sees new documents';

/**
 * Paperless: get an admin token, then create what is missing: the starter document types (without owner, so every
 * account with the view right sees them), the deadline custom fields, and a workflow that gives the read-only account
 * the view right on every new document (Paperless gives a document to the account that adds it, and only to it).
 * Idempotent: existing names are left as they are.
 */
export async function wirePaperless({ url, user, passwordFile, lang, reader = 'chat-ro', fetchImpl = fetch, log = () => {}, wait = {} }) {
  const api = url.replace(/\/+$/, '') + '/api';
  await waitFor(api + '/', { fetchImpl, ...wait });
  const password = readSecret(passwordFile, 'Paperless admin password');
  const t = await fetchImpl(api + '/token/', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ username: user, password }) });
  if (!t.ok) throw new Error(`Paperless refused the admin account (HTTP ${t.status})`);
  const { token } = await t.json();
  const h = { Authorization: 'Token ' + token, Accept: 'application/json', 'Content-Type': 'application/json' };
  const list = async (p) => { const r = await fetchImpl(api + p, { headers: h }); if (!r.ok) throw new Error(`Paperless HTTP ${r.status} on ${p}`); return (await r.json()).results; };
  const create = async (p, body) => { const r = await fetchImpl(api + p, { method: 'POST', headers: h, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`Paperless HTTP ${r.status} creating ${body.name}: ${(await r.text()).slice(0, 300)}`); };
  const seed = seedFor(lang);
  const types = new Set((await list('/document_types/?page_size=1000')).map((x) => x.name));
  let created = 0;
  for (const name of seed.types) if (!types.has(name)) { await create('/document_types/', { name, matching_algorithm: 0, owner: null }); created++; }
  const fields = new Set((await list('/custom_fields/?page_size=1000')).map((x) => x.name));
  for (const [name, data_type] of [[seed.deadline, 'date'], [seed.label, 'string']]) if (!fields.has(name)) { await create('/custom_fields/', { name, data_type }); created++; }
  const users = await list(`/users/?username__iexact=${encodeURIComponent(reader)}`);
  const readerId = users.find((u) => u.username === reader)?.id;
  if (!readerId) throw new Error(`Paperless account « ${reader} » not found`);
  const flows = new Set((await list('/workflows/?page_size=1000')).map((x) => x.name));
  if (!flows.has(READER_WORKFLOW)) {
    // trigger 2 = document added, no filter (matching « none ») ; action 1 = assignment
    await create('/workflows/', { name: READER_WORKFLOW, order: 0, enabled: true,
      triggers: [{ type: 2, matching_algorithm: 0, sources: [1, 2, 3] }],
      actions: [{ type: 1, assign_view_users: [readerId] }] });
    created++;
  }
  log(`paperless: ${created} starter type(s), field(s) or workflow created`);
  return { created };
}

export async function boxWire(app, { env = process.env, fetchImpl = fetch, log = (m) => process.stderr.write(m + '\n') } = {}) {
  switch (app) {
    case 'paperless':
      return wirePaperless({ url: env.BOX_PAPERLESS_URL || 'http://paperless:8000', user: env.BOX_PAPERLESS_ADMIN_USER || 'admin',
        passwordFile: env.BOX_PAPERLESS_ADMIN_PASSWORD_FILE, lang: env.BOX_LANG, fetchImpl, log });
    default:
      throw new Error(`box-wire: unknown application "${app}"`);
  }
}
