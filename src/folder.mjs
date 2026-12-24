// « hearthold folder »: which papers a household has for a file to hand in (renting, borrowing, taxes), which are missing or too old.
// A command for people, never a tool of the AI: most of these papers are confidential, and even their existence is not told to a model.
// It reads titles and types only, and writes nothing in Paperless.
import { addMonths, today as todayIso } from './dates.mjs';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’]/g, "'").toLowerCase();
const ID = { label: "Pièce d'identité", find: /carte (nationale )?d'identite|\bcni\b|passeport|titre de sejour|piece d'identite|identity (card|document)|passport/, valid: true, each: true };
const PAY = { label: 'Fiches de paie', find: /(bulletins?|fiches?) de (paie|paye|salaire)|payslip/, count: 3, months: 4, each: true };
const TAX = { label: "Avis d'impôt sur le revenu", find: /avis d'(impot|imposition)(?!.*(fonciere?|habitation))|income tax/, months: 24, each: true };
const WORK = { label: 'Contrat de travail ou attestation employeur', find: /contrat de travail|attestation (de l')?employeur|\b(cdi|cdd)\b|employment contract/, each: true };
const home = (months) => ({ label: 'Justificatif de domicile', months,
  find: /quittance|facture.*(electricite|gaz|eau|internet|box|energie)|(electricite|gaz|eau|internet|energie).*facture|taxe fonciere|assurance habitation|attestation d'hebergement/ });

// Usual lists, to be checked against what the landlord, the bank or the tax office really asks for.
export const FOLDERS = {
  location: { title: 'Dossier de location', items: [ID, home(3), WORK, PAY, TAX],
    note: "Un propriétaire ne peut pas tout demander (pas de relevé de compte, par exemple) : la liste officielle est sur service-public.fr." },
  pret: { title: 'Dossier de prêt immobilier', items: [ID, home(3), WORK, PAY, { ...TAX, count: 2, months: 36 },
    { label: 'Relevés de compte', find: /releves? (de compte|bancaire)|bank statement/, count: 3, months: 4, each: true },
    { label: 'Prêts en cours (tableau d\'amortissement)', find: /tableau d'amortissement|offre de pret|echeancier.*(pret|credit)/, optional: true }],
    note: 'Chaque banque a sa propre liste.' },
  impots: { title: "Déclaration d'impôts", year: true, items: [
    { label: "Avis d'impôt précédent", find: TAX.find, months: 24, anyYear: true },
    { label: 'Dons', find: /recu fiscal|\bdons?\b|cerfa.*11580/, optional: true, all: true },
    { label: "Garde d'enfants", find: /creche|assistante? maternelle|pajemploi|garde d'enfants?|periscolaire/, optional: true, all: true },
    { label: 'Emploi à domicile', find: /\bcesu\b|urssaf.*attestation|attestation fiscale.*(domicile|menage|service)|service.*a la personne/, optional: true, all: true },
    { label: 'Revenus de placements (IFU)', find: /\bifu\b|imprime fiscal unique/, optional: true, all: true },
    { label: "Pensions, épargne retraite", find: /pension alimentaire|\bper\b.*(attestation|versement)|epargne retraite/, optional: true, all: true }],
    note: "Selon votre situation, d'autres justificatifs peuvent compter. Les montants et les cases restent à vérifier sur impots.gouv.fr." },
};

/**
 * Sort the papers of the household into a folder. `person`: words that the title, the tags or the correspondent must hold for
 * the papers that belong to one person (identity, pay…). `year`: the year of the income, for the taxes.
 */
export function buildFolder(kind, docs, { person = null, year = null, today = todayIso() } = {}) {
  const def = FOLDERS[kind];
  if (!def) throw new Error(`unknown folder "${kind}": ${Object.keys(FOLDERS).join(', ')}`);
  const y = def.year ? Number(year ?? today.slice(0, 4) - 1) : null;
  if (def.year && !(y >= 2000 && y <= Number(today.slice(0, 4)))) throw new Error('--year: a year such as 2026');
  const who = person ? fold(person).split(/\s+/).filter(Boolean) : [];
  const words = (s) => new Set(fold(s).split(/[^a-z0-9]+/));
  const items = def.items.map((it) => {
    // The title first: a type such as « Fiscal (avis d'impôt, IFU) » holds several kinds of papers and would match them all.
    const named = docs.filter((d) => it.find.test(fold(d.title)));
    const byType = docs.filter((d) => !named.includes(d) && d.type && !/[(,/]/.test(d.type) && it.find.test(fold(d.type)));
    let found = [...named, ...byType].sort((a, b) => b.created.localeCompare(a.created) || b.id - a.id);
    if (it.each && who.length) found = found.filter((d) => { const w = words([d.title, d.correspondent, ...(d.tags || [])].join(' ')); return who.every((x) => w.has(x)); });
    if (def.year && !it.anyYear) found = found.filter((d) => { // the year named by the title, or else the date: papers for a year arrive until the next spring
      const years = d.title.match(/\b20\d\d\b/g);
      return years ? years.includes(String(y)) : d.created >= `${y}-01-01` && d.created < `${y + 1}-07-01`;
    });
    const old = (d) => (it.valid ? !!d.deadline && d.deadline < today : !!it.months && d.created < addMonths(today, -it.months));
    const good = found.filter((d) => !old(d)), count = it.count || 1;
    const papers = (it.all ? good : good.slice(0, count)).map((d) => ({ id: d.id, title: d.title, date: d.created, link: d.link }));
    return { label: it.label, wanted: count, papers, too_old: papers.length ? undefined : found.filter(old).slice(0, 1).map((d) => ({ id: d.id, title: d.title, date: d.created, link: d.link }))[0],
      status: papers.length >= count ? 'ok' : papers.length ? 'partial' : it.optional ? 'none' : 'missing' };
  });
  return { folder: kind, title: def.title + (y ? `, revenus ${y}` : ''), person: person || undefined, items, note: def.note };
}

export function formatFolder(f) {
  const mark = { ok: '✓', partial: '~', missing: '✗', none: '-' };
  const L = [f.title + (f.person ? ` — ${f.person}` : ''), ''];
  for (const it of f.items) {
    const say = it.status === 'partial' ? ` : ${it.papers.length} sur ${it.wanted}` : it.status === 'missing' ? ' : introuvable' : it.status === 'none' ? ' : rien trouvé (si cela vous concerne)' : '';
    L.push(`${mark[it.status]} ${it.label}${say}`);
    for (const p of it.papers) L.push(`    ${p.date}  ${p.title}\n                ${p.link}`);
    if (it.too_old) L.push(`    trop ancien : ${it.too_old.date}  ${it.too_old.title}`);
  }
  const missing = f.items.filter((i) => ['missing', 'partial'].includes(i.status)).length;
  L.push('', missing ? `${missing} point(s) à compléter.` : 'Tout ce qui est attendu a été trouvé.', 'Le tri se fait sur les titres et les types : ouvrez chaque papier avant de l\'envoyer.', f.note);
  return L.join('\n');
}
