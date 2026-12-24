// « hearthold dossier logement »: the papers that a landlord, a bank or an administration asks for, in one ZIP file,
// and the list of what is missing. No AI, no network other than Paperless, and never an MCP tool: a command run by a person.
// The privacy rules apply as everywhere: a paper they withhold stays out and is only reported, with its link. They protect from
// the AI, and none reads this file: --with-private adds those papers, for one command, after showing which ones.
import fs from 'node:fs';
import { addMonths, isDate, today as todayUtc } from './dates.mjs';
import { ZipWriter } from './zip-write.mjs';

const ID = { name: "Pièce d'identité", title: ["carte (nationale )?d.identite", '\\bcni\\b', 'passeport', 'titre de sejour'], type: ["piece d.identite"] };
const TAX = { name: "Avis d'imposition", title: ["avis d.impo(t|sition)", 'avis de situation declarative'], months: 24 };
const PAY = { name: 'Bulletin de salaire', title: ['(bulletin|fiche) de (salaire|paie)'], type: ['(bulletin|fiche)s? de (salaire|paie)'], count: 3, months: 5 };
const JOB = { name: 'Contrat de travail ou attestation employeur', title: ['contrat de travail', "attestation (de l.)?employeur", "attestation d.emploi"] };
const HOME = { name: 'Justificatif de domicile', title: ['justificatif de domicile', "facture.*(electricite|energie|gaz|eau|internet)", "attestation.*habitation"], months: 3 };
const RENT = { name: 'Quittance de loyer', title: ['quittance'], count: 3, months: 5 };

/** Usual lists, in French. A household changes them or adds its own in « dossiers » (configuration). */
export const DOSSIERS = {
  logement: { title: 'Dossier de location', papers: [ID, TAX, PAY, JOB, RENT] },
  pret: { title: 'Dossier de prêt', papers: [ID, HOME, { ...TAX, count: 2, months: 30 }, PAY, JOB,
    { name: 'Relevé de compte', title: ['releve (de compte|bancaire)'], type: ['releves? (de compte|bancaire)'], count: 3, months: 5 }] },
  caf: { title: 'Dossier CAF', papers: [ID, { name: 'Livret de famille', title: ['livret de famille'] }, { name: 'RIB', title: ['\\brib\\b', "releve d.identite bancaire"] },
    TAX, { name: 'Bail', title: ['\\bbail\\b', 'contrat de location'] }, { ...RENT, count: 1, months: 3 }] },
};

const MAX_FILE = 32 << 20, MAX_TOTAL = 300 << 20;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function patterns(list, where) {
  if (!Array.isArray(list) || list.some((s) => typeof s !== 'string' || !s || s.length > 300)) throw new Error(`${where}: list of patterns (300 characters max)`);
  try { return list.map((s) => new RegExp(s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), 'i')); } catch (e) { throw new Error(`${where}: ${e.message}`); }
}

/** Validate « dossiers »: { name: { title, papers: [{ name, title: [patterns], type: [patterns], count, months }] } }. */
export function parseDossiers(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('dossiers: { "name": { "title": …, "papers": […] } }');
  const out = new Map();
  for (const [id, d] of Object.entries({ ...DOSSIERS, ...raw })) {
    const at = `dossiers.${id}`;
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) throw new Error(`${at}: lowercase letters, digits and dashes only`);
    if (typeof d?.title !== 'string' || !d.title.trim() || !Array.isArray(d.papers) || !d.papers.length || d.papers.length > 50) throw new Error(`${at}: a title and a list of papers (50 at most)`);
    const papers = d.papers.map((p, i) => {
      const here = `${at}.papers[${i}]`;
      if (typeof p?.name !== 'string' || !p.name.trim() || p.name.length > 80) throw new Error(`${here}.name: a name (80 characters max)`);
      const { count = 1, months = null } = p;
      if (!(Number.isInteger(count) && count >= 1 && count <= 24)) throw new Error(`${here}.count: integer in 1..24`);
      if (months !== null && !(Number.isInteger(months) && months >= 1 && months <= 600)) throw new Error(`${here}.months: integer in 1..600`);
      const title = patterns(p.title ?? [], `${here}.title`), type = patterns(p.type ?? [], `${here}.type`);
      if (!title.length && !type.length) throw new Error(`${here}: "title" or "type" patterns are needed`);
      return { name: p.name.trim(), title, type, count, months };
    });
    out.set(id, { id, title: d.title, papers });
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

/** Which documents answer each request: the newest ones, recent enough, each used once, minus what the privacy rules withhold. */
export async function planDossier({ documents, policy, dossier, sees = () => true, today = todayUtc() }) {
  if (!documents?.inventory) throw new Error('dossier needs Paperless (paperless.url)');
  const all = (await documents.inventory()).filter(sees).sort((a, b) => String(b.created).localeCompare(String(a.created)) || b.id - a.id);
  const used = new Set(), lines = [];
  for (const paper of dossier.papers) {
    const from = paper.months ? addMonths(today, -paper.months) : null;
    const hits = all.filter((d) => !used.has(d.id)
      && (paper.title.some((re) => re.test(fold(d.title))) || (d.type != null && paper.type.some((re) => re.test(fold(d.type))))));
    const recent = hits.filter((d) => !from || (isDate(d.created) && d.created >= from));
    const line = { paper, found: [], withheld: [], missing: 0, more: Math.max(0, recent.length - paper.count), too_old: recent.length ? null : hits[0]?.created || null };
    for (const d of recent.slice(0, paper.count)) {
      used.add(d.id);
      const full = await documents.document(d.id); // the rules look at the text too
      const c = full ? policy.classify(full) : { show: false, reason: 'no longer in Paperless' };
      if (c.show) line.found.push(d);
      else line.withheld.push({ id: d.id, link: d.link, reason: c.reason, can_add: !!full && d.type != null && d.type !== 'unknown' && PRIVATE.includes(c.reason), doc: d });
    }
    line.missing = paper.count - line.found.length - line.withheld.length;
    lines.push(line);
  }
  return { dossier: dossier.id, title: dossier.title, lines };
}

/** The withheld papers that --with-private would add. */
export const privatePapers = (plan) => plan.lines.flatMap((l) => l.withheld.filter((w) => w.can_add).map((w) => ({ paper: l.paper, reason: w.reason, doc: w.doc })));

/** The same plan with those papers in it, marked as private. Only after the person said yes. */
export function addPrivate(plan) {
  return { ...plan, with_private: true, lines: plan.lines.map((l) => ({ ...l, withheld: l.withheld.filter((w) => !w.can_add),
    found: [...l.found, ...l.withheld.filter((w) => w.can_add).map((w) => ({ ...w.doc, private: true }))].sort((a, b) => String(b.created).localeCompare(String(a.created))) })) };
}

/** Write the ZIP file. An existing file is never replaced; a file that could not be completed is removed. */
export async function writeDossier({ documents, plan, file, audit = null }) {
  const found = plan.lines.flatMap((l) => l.found.map((doc) => ({ paper: l.paper, doc })));
  if (!found.length) return { file: null, files: 0 };
  let zip;
  try { zip = new ZipWriter(file); } catch (e) {
    throw new Error(e.code === 'EEXIST' ? `${file} already exists: choose another name with --out` : `cannot write ${file} (${e.code || e.message}): choose another place with --out`);
  }
  try {
    let n = 0;
    for (const { paper, doc } of found) {
      const f = await documents.download(doc.id, MAX_FILE);
      if (zip.at + f.data.length > MAX_TOTAL) throw new Error('dossier: more than 300 MB, ask for fewer papers');
      zip.add(entryName(++n, paper, doc, f.mime), f.data);
    }
    zip.end();
  } catch (e) {
    zip.close();
    fs.rmSync(file, { force: true });
    throw e;
  }
  audit?.record({ tool: 'dossier', args: { dossier: plan.dossier, ...(plan.with_private ? { with_private: true, private: found.filter((x) => x.doc.private).map((x) => x.doc.id) } : {}) }, shown: found.map((x) => x.doc.id), withheld: plan.lines.flatMap((l) => l.withheld.map((w) => w.id)), client: 'command' });
  return { file, files: found.length, private: found.filter((x) => x.doc.private).length };
}

/** result: null when only the list was asked. */
export function formatDossier(plan, result) {
  const L = [plan.title, ''];
  for (const { paper, found, withheld, missing, more, too_old } of plan.lines) {
    L.push(`${missing || withheld.length ? '[ ]' : '[x]'} ${paper.name}${paper.count > 1 ? ` (${found.length}/${paper.count})` : ''}`);
    for (const d of found) L.push(`      ${d.created || 'no date'}  ${d.title}${d.private ? '  (PRIVATE)' : ''}`);
    for (const w of withheld) L.push(`      KEPT OUT by the privacy rules (${w.reason}), ${w.can_add ? 'add it with --with-private or yourself' : 'add it yourself'}: ${w.link}`);
    if (missing) L.push(`      MISSING: ${missing}${too_old ? `, the latest one is from ${too_old} (asked: ${paper.months} months old at most)` : ''}`);
    if (more) L.push(`      ${more} other(s) also match, the newest are taken`);
  }
  const ok = plan.lines.filter((l) => !l.missing && !l.withheld.length).length;
  L.push('', `${ok} of ${plan.lines.length} requests complete.`);
  L.push(!result ? '(list only: no file written)' : result.file ? `${result.files} file(s) in ${result.file}. Open it and check every paper before sending it.` : 'No file written: nothing to put in it.');
  if (result?.private) L.push(`WARNING: ${result.private} private paper(s) in it, not encrypted: delete the file once it is sent.`);
  return L.join('\n');
}
