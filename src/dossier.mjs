// « hearthold dossier logement »: the papers that a landlord, a bank or an administration asks for, in one ZIP file,
// and the list of what is missing. No AI, no network other than Paperless, and never an MCP tool: a command run by a person.
// The privacy rules apply as everywhere: a paper they withhold stays out and is only reported, with its link. They protect from
// the AI, and none reads this file: --with-private adds those papers, for one command, after showing which ones.
import fs from 'node:fs';
import { addMonths, isDate, today as todayUtc } from './dates.mjs';
import { ZipWriter } from './zip-write.mjs';
import { tr } from './lang.mjs';
import { INVENTORY, isPurchase, itemOf, describeItem, inventoryCsv } from './inventory.mjs';

const ID = { name: "Pièce d'identité", title: ["carte (nationale )?d.identite", '\\bcni\\b', 'passeport', 'titre de sejour'], type: ["piece d.identite"], person: true, valid: true };
const TAX = { name: "Avis d'impôt sur le revenu", title: ["^(?!.*(fonciere?|habitation)).*avis d.impo(t|sition)", 'avis de situation declarative'], months: 24, person: true };
const PAY = { name: 'Bulletin de salaire', title: ['(bulletin|fiche)s? de (salaire|paie|paye)'], type: ['(bulletin|fiche)s? de (salaire|paie|paye)'], count: 3, months: 5, person: true };
const JOB = { name: 'Contrat de travail ou attestation employeur', title: ['contrat de travail', "attestation (de l.)?employeur", "attestation d.emploi", '\\bcd[id]\\b'], person: true };
const HOME = { name: 'Justificatif de domicile', title: ['justificatif de domicile', "facture.*(electricite|energie|gaz|eau|internet)", "(electricite|energie|gaz|eau|internet).*facture", 'quittance', "attestation.*habitation"], months: 3 };
const RENT = { name: 'Quittance de loyer', title: ['quittance'], count: 3, months: 5 };
const maybe = (name, ...title) => ({ name, title, optional: true, all: true });

/** Usual lists, in French. A household changes them or adds its own in « dossiers » (configuration). */
export const DOSSIERS = {
  inventaire: INVENTORY,
  logement: { title: 'Dossier de location', papers: [ID, TAX, PAY, JOB, RENT] },
  pret: { title: 'Dossier de prêt', papers: [ID, HOME, { ...TAX, count: 2, months: 30 }, PAY, JOB,
    { name: 'Prêts en cours', title: ["tableau d.amortissement", 'offre de pret', 'echeancier.*(pret|credit)'], optional: true, all: true },
    { name: 'Relevé de compte', title: ['releve (de compte|bancaire)'], type: ['releves? (de compte|bancaire)'], count: 3, months: 5, person: true }] },
  caf: { title: 'Dossier CAF', papers: [ID, { name: 'Livret de famille', title: ['livret de famille'] }, { name: 'RIB', title: ['\\brib\\b', "releve d.identite bancaire"] },
    TAX, { name: 'Bail', title: ['\\bbail\\b', 'contrat de location'] }, { ...RENT, count: 1, months: 3 }] },
  impots: { title: 'Déclaration de revenus', year: true, papers: [{ ...TAX, name: "Avis d'impôt précédent", any_year: true }, maybe('Dons', 'recu fiscal', '\\bdons?\\b', 'cerfa.*11580'),
    maybe("Garde d'enfants", 'creche', 'assistante? maternelle', 'pajemploi', "garde d.enfants?", 'periscolaire'),
    maybe('Emploi à domicile', '\\bcesu\\b', 'urssaf.*attestation', 'attestation fiscale.*(domicile|menage|service)', 'service.*a la personne'),
    maybe('Revenus de placements (IFU)', '\\bifu\\b', 'imprime fiscal unique'), maybe('Pension alimentaire, épargne retraite', 'pension alimentaire', '\\bper\\b.*(attestation|versement)', 'epargne retraite')] },
};

const MAX_FILE = 32 << 20, MAX_TOTAL = 300 << 20, MAX_PDF = 100 << 20;   // one PDF is made in memory
/** « --out - »: made in memory and given to the caller (box dossier), never written on this disk. */
const STDOUT = '-';
const exists = (file) => new Error(tr('%s already exists: choose another name with --out', file));
const unwritable = (file, e) => new Error(tr('cannot write %s (%s): choose another place with --out', file, e.code || e.message));
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function patterns(list, where) {
  if (!Array.isArray(list) || list.some((s) => typeof s !== 'string' || !s || s.length > 300)) throw new Error(`${where}: list of patterns (300 characters max)`);
  try { return list.map((s) => new RegExp(s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), 'i')); } catch (e) { throw new Error(`${where}: ${e.message}`); }
}

const FLAGS = ['person', 'optional', 'all', 'valid', 'any_year'];
/**
 * Validate « dossiers »: { name: { title, year, papers: [{ name, title: [patterns], type: [patterns], count, months, ...FLAGS }] } }.
 * person: belongs to one adult (--for); optional: not everyone has it; all: every match, not the newest « count »;
 * inventory (of the list): proofs of purchase only, with their date, price and warranty in a table.
 * valid: too old when its deadline has passed; year: papers of one year (--year), except those with any_year.
 */
export function parseDossiers(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('dossiers: { "name": { "title": …, "papers": […] } }');
  const out = new Map();
  for (const [id, d] of Object.entries({ ...DOSSIERS, ...raw })) {
    const at = `dossiers.${id}`;
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) throw new Error(`${at}: lowercase letters, digits and dashes only`);
    if (typeof d?.title !== 'string' || !d.title.trim() || !Array.isArray(d.papers) || !d.papers.length || d.papers.length > 50) throw new Error(`${at}: a title and a list of papers (50 at most)`);
    for (const f of ['year', 'inventory']) if (d[f] !== undefined && typeof d[f] !== 'boolean') throw new Error(`${at}.${f}: true or false`);
    const papers = d.papers.map((p, i) => {
      const here = `${at}.papers[${i}]`;
      if (typeof p?.name !== 'string' || !p.name.trim() || p.name.length > 80) throw new Error(`${here}.name: a name (80 characters max)`);
      const { count = 1, months = null } = p;
      if (!(Number.isInteger(count) && count >= 1 && count <= 24)) throw new Error(`${here}.count: integer in 1..24`);
      if (months !== null && !(Number.isInteger(months) && months >= 1 && months <= 600)) throw new Error(`${here}.months: integer in 1..600`);
      const title = patterns(p.title ?? [], `${here}.title`), type = patterns(p.type ?? [], `${here}.type`);
      if (!title.length && !type.length) throw new Error(`${here}: "title" or "type" patterns are needed`);
      for (const f of FLAGS) if (p[f] !== undefined && typeof p[f] !== 'boolean') throw new Error(`${here}.${f}: true or false`);
      return { name: p.name.trim(), title, type, count, months, ...Object.fromEntries(FLAGS.map((f) => [f, !!p[f]])) };
    });
    out.set(id, { id, title: d.title, year: !!d.year, inventory: !!d.inventory, papers });
  }
  return out;
}

const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/tiff': 'tif', 'image/webp': 'webp' };
/** Name inside the ZIP: what was asked and the date, never the title in Paperless (it may hold a private note). */
function entryName(n, paper, doc, mime) {
  const name = paper.name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${String(n).padStart(2, '0')} - ${name}${isDate(doc.created) ? ` - ${doc.created}` : ''}.${EXT[mime] ?? 'bin'}`;
}

// What --with-private may add. Never what looks like recovery codes, never a paper whose type is unknown.
const PRIVATE = ['type not allowed', 'date-only type', 'sensitive content'];

const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Which documents answer each request: the newest ones, recent enough, each used once, minus what the privacy rules withhold.
 * person: words found in the title, the correspondent or the tags of the papers that belong to one adult.
 * year: the year named by the title or, without one, papers dated from that year to the next June.
 */
export async function planDossier({ documents, policy, dossier, sees = () => true, person = null, year = null, today = todayUtc() }) {
  if (!documents?.inventory) throw new Error(tr('dossier needs Paperless (paperless.url)'));
  const who = words(person ?? ''), y = dossier.year ? Number(year ?? today.slice(0, 4) - 1) : null;
  if (person != null && !who.length) throw new Error(tr('--for: a name, as written in the titles or the tags'));
  if (!dossier.year && year != null) throw new Error(tr('--year: not used by the dossier « %s »', dossier.id));
  if (dossier.year && !(Number.isInteger(y) && y >= 2000 && y <= Number(today.slice(0, 4)))) throw new Error(tr('--year: a year such as 2025'));
  const named = (d) => { const w = new Set(words([d.title, d.correspondent, ...(d.tags || [])].join(' '))); return who.every((x) => w.has(x)); };
  const inYear = (d) => { const l = String(d.title).match(/\b20\d\d\b/g); return l ? l.includes(String(y)) : d.created >= `${y}-01-01` && d.created < `${y + 1}-07-01`; };
  const all = (await documents.inventory()).filter((d) => sees(d) && (!dossier.inventory || isPurchase(d))).sort((a, b) => String(b.created).localeCompare(String(a.created)) || b.id - a.id);
  const used = new Set(), lines = [];
  for (const paper of dossier.papers) {
    const from = paper.months ? addMonths(today, -paper.months) : null;
    const match = all.filter((d) => !used.has(d.id) && (!y || paper.any_year || inYear(d))
      && (paper.title.some((re) => re.test(fold(d.title))) || (d.type != null && paper.type.some((re) => re.test(fold(d.type))))));
    const hits = who.length && paper.person ? match.filter(named) : match;
    const recent = hits.filter((d) => (!from || (isDate(d.created) && d.created >= from)) && !(paper.valid && d.deadline && d.deadline < today));
    const max = paper.all ? 50 : paper.count;
    const line = { paper, found: [], withheld: [], missing: 0, more: Math.max(0, recent.length - max), too_old: recent.length ? null : hits[0]?.created || null, other_names: hits.length ? 0 : match.length };
    for (const hit of recent.slice(0, max)) {
      used.add(hit.id);
      const now = await documents.document(hit.id), full = now && sees(now) ? now : null; // the rules look at the text too, and at whose paper it is by now
      const d = dossier.inventory ? { ...hit, item: itemOf(hit, full?.content) } : hit;
      const c = full ? policy.classify(full) : { show: false, reason: 'no longer in Paperless' };
      if (c.show) line.found.push(d);
      else line.withheld.push({ id: d.id, link: d.link, reason: c.reason, can_add: !!full && d.type != null && d.type !== 'unknown' && PRIVATE.includes(c.reason), doc: d });
    }
    const got = line.found.length + line.withheld.length;
    line.missing = paper.optional ? 0 : Math.max(0, (paper.all ? 1 : paper.count) - got);
    line.none = paper.optional && !got;
    lines.push(line);
  }
  return { dossier: dossier.id, inventory: dossier.inventory, title: dossier.title + (y ? ` ${y}` : '') + (person ? `, ${person}` : ''), lines };
}

/** The withheld papers that --with-private would add. */
export const privatePapers = (plan) => plan.lines.flatMap((l) => l.withheld.filter((w) => w.can_add).map((w) => ({ paper: l.paper, reason: w.reason, doc: w.doc })));

/** The same plan with those papers in it, marked as private. Only after the person said yes. */
export function addPrivate(plan) {
  return { ...plan, with_private: true, lines: plan.lines.map((l) => ({ ...l, withheld: l.withheld.filter((w) => !w.can_add),
    found: [...l.found, ...l.withheld.filter((w) => w.can_add).map((w) => ({ ...w.doc, private: true }))].sort((a, b) => String(b.created).localeCompare(String(a.created))) })) };
}

/** Write the ZIP file. An existing file is never replaced; a file that could not be completed is removed. */
export async function writeDossier({ documents, album = null, plan, file, audit = null }) {
  const found = plan.lines.flatMap((l) => l.found.map((doc) => ({ paper: l.paper, doc })));
  const photos = plan.photos ?? [], lost = [];
  if (!found.length && !photos.length) return { file: null, files: 0 };
  let zip;
  const memory = file === STDOUT, limit = memory ? MAX_PDF : MAX_TOTAL;
  try { zip = new ZipWriter(memory ? null : file); } catch (e) {
    throw e.code === 'EEXIST' ? exists(file) : unwritable(file, e);
  }
  const discard = () => { zip.close(); if (!memory) fs.rmSync(file, { force: true }); };
  const cut = () => { discard(); process.exit(130); }; // Ctrl-C: a half-written file could hold private papers
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, cut);
  let data;
  try {
    let n = 0;
    const names = new Map();
    for (const { paper, doc } of found) {
      const f = await documents.download(doc.id, MAX_FILE);
      if (zip.at + f.data.length > limit) throw new Error(tr('dossier: more than %s MB, ask for fewer papers', limit >> 20));
      const name = entryName(++n, paper, doc, f.mime);
      zip.add(name, f.data); names.set(doc.id, name);
    }
    for (const p of photos) {
      let f;
      try { f = await album.preview(p.id, MAX_FILE); } catch { lost.push(p); continue; } // told at the end; the rest is still worth having
      if (zip.at + f.data.length > limit) throw new Error(tr('dossier: more than %s MB, put fewer photos in the album', limit >> 20));
      const name = entryName(++n, { name: `${p.category} (photo)` }, { created: p.taken }, f.mime);
      zip.add(name, f.data); names.set(p.id, name);
    }
    if (!n) { discard(); return { file: null, files: 0, photos_lost: lost }; }
    if (plan.inventory) zip.add(`${plan.dossier}.csv`, Buffer.from(inventoryCsv(plan, names)));
    data = zip.end();
  } catch (e) {
    discard();
    throw e;
  } finally { for (const sig of ['SIGINT', 'SIGTERM']) process.off(sig, cut); }
  const sent = photos.filter((p) => !lost.includes(p)).map((p) => p.id);
  audit?.record({ tool: 'dossier', args: { dossier: plan.dossier, ...(sent.length ? { photo_count: sent.length, photos: sent } : {}), ...(plan.with_private ? { with_private: true, private: found.filter((x) => x.doc.private).map((x) => x.doc.id) } : {}) }, shown: found.map((x) => x.doc.id), withheld: plan.lines.flatMap((l) => l.withheld.map((w) => w.id)), client: 'command' });
  return { file, ...(memory ? { data } : {}), files: found.length + sent.length, private: found.filter((x) => x.doc.private).length, photos_lost: lost };
}

/** The same papers in one PDF, each page stamped with the recipient. A paper that cannot go in it is told, never dropped in silence. */
export async function writeDossierPdf({ documents, plan, file, pdf, recipient, audit = null }) {
  const found = plan.lines.flatMap((l) => l.found.map((doc) => ({ paper: l.paper, doc })));
  if (!found.length) return { file: null, files: 0 };
  const memory = file === STDOUT;
  if (!memory && fs.existsSync(file)) throw exists(file);
  await pdf.check();
  const pages = [], inside = [], skipped = [];
  let size = 0;
  for (const { paper, doc } of found) {
    const f = await documents.download(doc.id, MAX_FILE);
    if ((size += f.data.length) > MAX_PDF) throw new Error(tr('dossier: more than %s MB, ask for fewer papers', MAX_PDF >> 20));
    const data = await pdf.stamped(f, recipient);
    if (data) { pages.push(data); inside.push(doc); } else skipped.push({ paper: paper.name, link: doc.link });
  }
  let data;
  if (pages.length) {
    data = await pdf.merge(pages);
    if (!memory) try { fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600 }); } catch (e) {
      if (e.code !== 'EEXIST') fs.rmSync(file, { force: true });
      throw e.code === 'EEXIST' ? exists(file) : unwritable(file, e);
    }
    audit?.record({ tool: 'dossier', args: { dossier: plan.dossier, pdf: true, ...(plan.with_private ? { with_private: true, private: inside.filter((d) => d.private).map((d) => d.id) } : {}) }, shown: inside.map((d) => d.id), withheld: plan.lines.flatMap((l) => l.withheld.map((w) => w.id)), client: 'command' });
  }
  return { file: pages.length ? file : null, ...(memory ? { data } : {}), files: inside.length, private: pages.length ? inside.filter((d) => d.private).length : 0, recipient, skipped };
}

// Why the privacy rules keep a paper out (src/privacy.mjs), in the language of the box.
const reasons = () => ({ 'type not allowed': tr('type not allowed'), 'date-only type': tr('date-only type'), 'sensitive content': tr('sensitive content'), untyped: tr('untyped'), secret: tr('secret'), 'no longer in Paperless': tr('no longer in Paperless') });
export const reasonText = (r) => reasons()[r] ?? r;

/** result: null when only the list was asked. */
export function formatDossier(plan, result) {
  const L = [plan.title, ''];
  for (const { paper, found, withheld, missing, none, more, too_old, other_names } of plan.lines) {
    L.push(`${none ? '[-]' : missing || withheld.length ? '[ ]' : '[x]'} ${paper.name}${paper.count > 1 && !paper.all ? ` (${found.length}/${paper.count})` : ''}${none ? tr(': nothing found, if it applies to you') : ''}`);
    for (const d of found) L.push(`      ${d.created || tr('no date')}  ${d.title}${d.private ? tr('  (PRIVATE)') : ''}`, ...(d.item ? [`                  ${describeItem(d.item)}`] : []));
    for (const w of withheld) L.push('      ' + (w.can_add ? tr('KEPT OUT by the privacy rules (%s), add it with --with-private or yourself: %s', reasonText(w.reason), w.link) : tr('KEPT OUT by the privacy rules (%s), add it yourself: %s', reasonText(w.reason), w.link)));
    if (missing) L.push('      ' + (too_old ? tr('MISSING: %s, the latest one is too old or has expired (%s)', missing, too_old) : tr('MISSING: %s', missing)));
    if (other_names) L.push('      ' + tr('%s match(es) without that name in the title, the correspondent or the tags', other_names));
    if (more) L.push('      ' + tr('%s other(s) also match, the newest are taken', more));
  }
  if (plan.photos) {
    L.push(`[${plan.photos.length ? 'x' : '-'}] Photos`);
    for (const p of plan.photos) L.push(`      ${p.taken || tr('no date')}  ${p.text || tr('no description')}  (${p.doc === null ? tr('without its invoice') : tr('with invoice %s', p.doc)})`);
  }
  if (plan.photos_note) L.push(`      ${plan.photos_note}`);
  const asked = plan.lines.filter((l) => !l.none), ok = asked.filter((l) => !l.missing && !l.withheld.length).length;
  const items = plan.lines.flatMap((l) => l.found);
  L.push('', plan.inventory ? tr('%s proof(s) of purchase, %s without a price read.', items.length, items.filter((d) => d.item.price === null).length) : tr('%s of %s requests complete.', ok, asked.length));
  for (const s of result?.skipped ?? []) L.push(tr('NOT IN THE PDF (protected by a password, damaged, or neither a PDF nor a photo), send it yourself: %s, %s', s.paper, s.link));
  const where = result?.file === '-' ? tr('the file') : result?.file;
  if (!result) L.push(tr('(list only: no file written)'));
  else if (!where) L.push(tr('No file written: nothing to put in it.'));
  else L.push((result.recipient ? tr('%s paper(s), each page marked for « %s », in %s.', result.files, result.recipient, where) : tr('%s file(s) in %s.', result.files, where)) + ' ' + tr('Open it and check every paper before sending it.') + (plan.inventory ? ' ' + tr('%s.csv in it is the table.', plan.dossier) : ''));
  if (plan.photos_failed) L.push(tr('WARNING: NO PHOTO in this inventory. %s. The invoices are complete; run it again once Immich works.', plan.photos_failed));
  if (result?.photos_lost?.length) L.push(tr('WARNING: %s photo(s) could not be fetched from Immich and are not in the file:', result.photos_lost.length), ...result.photos_lost.map((p) => `      ${p.text || tr('no description')}, ${p.link}`));
  if (result?.private) L.push(tr('WARNING: %s private paper(s) in it, not encrypted: delete the file once it is sent.', result.private));
  return L.join('\n');
}
