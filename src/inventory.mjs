// « hearthold dossier inventaire »: what the household owns, for its insurance: proofs of purchase, date, price, end of warranty.
// Only the list of objects and the reading of an invoice are here; choosing the papers and writing the ZIP is src/dossier.mjs.
import { tr } from './lang.mjs';
import { addMonths, isDate } from './dates.mjs';

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’]/g, "'").toLowerCase();
const objects = (name, ...title) => ({ name, title, optional: true, all: true });

export const INVENTORY = { title: 'Inventaire du foyer', inventory: true, papers: [
  objects('Électroménager', '(lave|seche)[- ](linge|vaisselle)', 'refrigerateur', '\\bfrigo', 'congelateur', '\\bfours?\\b', 'micro-?ondes?', 'plaques? (de cuisson|a induction)', '\\bhotte\\b', 'aspirateur', 'cafetiere', 'machine a (cafe|laver)', 'robot (cuiseur|patissier|de cuisine)', 'climatiseur', 'chaudiere', 'chauffe-eau'),
  objects('Image, son et informatique', 'televiseur', 'television', '\\btv\\b', 'ordinateur', '\\bpc\\b', 'macbook', 'tablette', '\\bipad\\b', 'iphone', 'smartphone', 'telephone portable', 'imprimante', 'ecran', 'console', 'playstation', 'nintendo', 'xbox', 'appareil photo', 'objectif', 'enceinte', 'casque', 'videoprojecteur', '\\bdrone\\b', 'montre connectee'),
  objects('Meubles et literie', 'canape', 'fauteuil', 'matelas', 'sommier', '\\blit\\b', 'armoire', 'buffet', 'commode', 'bibliotheque', '\\btables?\\b', '\\bchaises?\\b', '\\bbureau\\b', '\\bmeubles?\\b', '\\btapis\\b'),
  objects('Vélos, sport et musique', '\\bvelos?\\b', 'trottinette', '\\bskis?\\b', 'tapis de course', 'guitare', '\\bpiano\\b', 'violon', 'instrument'),
  objects('Bijoux, montres et objets d\'art', 'bijou', '\\bbagues?\\b', 'collier', 'bracelet', 'alliance', '\\bmontres?\\b', 'tableau', 'sculpture', 'expertise'),
  objects('Outils et jardin', 'perceuse', 'visseuse', '\\bscie\\b', 'tondeuse', 'taille-haie', 'nettoyeur haute pression', 'barbecue', 'salon de jardin', 'outillage'),
] };

const PROOF = /factur|\btickets?\b|\brecus?\b|preuve d.achat|invoice|receipt|expertise/;
const NOT_OWNED = /entretien|reparation|abonnement|location|\bdevis\b|assurance|forfait|consommation|avoir\b|remboursement|livraison seule/;
/** A proof of purchase, by its title or its type; neither a manual nor a service. */
export const isPurchase = (d) => PROOF.test(`${fold(d.title)} ${fold(d.type)}`) && !NOT_OWNED.test(fold(d.title));

const AMOUNT = String.raw`[^0-9\n]{0,30}?(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d+)[.,](\d{2})(?!\d)`;
const TOTALS = [String.raw`(?:total|montant)(?: general)? t\.?t\.?c\.?`, String.raw`(?:net|total|montant) a (?:payer|regler)`, String.raw`(?<!sous[- ])(?:montant )?total(?! (?:h\.?t|tva|hors))`].map((l) => new RegExp(l + AMOUNT, 'g'))
  .concat(/(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d+)[.,](\d{2}) ?(?:€|eur(?:os)?) ?t\.?t\.?c/g);
/** The total written on an invoice, or null: the surest wording first, and nothing when it gives several amounts. */
export function readPrice(text) {
  const t = fold(text);
  for (const re of TOTALS) {
    const found = new Set([...t.matchAll(re)].map((m) => Number(m[1].replace(/\D/g, '') + '.' + m[2])).filter((n) => n > 0));
    if (found.size) return found.size === 1 ? [...found][0] : null;
  }
  return null;
}

/** What an insurer asks about an object, from its invoice. */
export function itemOf(doc, text) {
  const bought = isDate(doc.created) ? doc.created : null;
  const known = doc.deadline && /garantie|warranty/.test(fold(doc.deadline_label));
  return { bought, price: readPrice(text), warranty: known ? doc.deadline : bought && addMonths(bought, 24), warranty_estimated: !known };
}

export const describeItem = ({ price, warranty, warranty_estimated }) => [price === null ? tr('price not read') : tr('%s (to check)', price.toFixed(2)),
  warranty ? (warranty_estimated ? tr('warranty until %s (estimated)', warranty) : tr('warranty until %s', warranty)) : null].filter(Boolean).join(', ');

const LINK_WORDS = new Set(['les', 'des', 'une', 'pour', 'avec', 'the', 'and', 'serie', 'numero']);
const significant = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !LINK_WORDS.has(w));
/**
 * Each photo next to its invoice when its description, up to the first comma, names only one: « Vélo de Sacha, n° 123 » and
 * « Facture vélo Sacha ». In doubt it stays alone: a photo beside the wrong invoice is worse than one without any.
 */
export function placePhotos(plan, photos) {
  const invoices = plan.lines.flatMap(({ paper, found }) => found.map((d) => ({ paper, id: d.id, words: new Set(significant(`${d.title} ${d.correspondent ?? ''}`)) })));
  return { ...plan, photos: photos.map((p) => {
    const words = significant(p.text.split(/[,;\n(]/)[0]);
    const match = words.length ? invoices.filter((d) => words.every((w) => d.words.has(w))) : [];
    const one = match.length === 1 ? match[0] : null;
    return { ...p, doc: one?.id ?? null, category: (one?.paper ?? plan.lines.find((l) => l.paper.title.some((re) => re.test(fold(p.text))))?.paper)?.name ?? 'Autres objets' };
  }) };
}

/** The plan with the photos of the album. Immich that does not answer never costs the invoices: the reason is told instead. */
export async function addPhotos(plan, album, sees = () => true) {
  let found;
  try { found = await album.list(); } catch (e) { return { ...plan, photos_failed: e.cause?.code ? tr('Immich does not answer (%s)', e.cause.code) : e.message }; }
  if (!found) return { ...plan, photos_note: tr('no album « %s » in Immich: no photo', album.album) };
  const notes = [found.videos && tr('%s video(s) left out', found.videos), found.more && tr('only the first %s photos are taken', found.photos.length)].filter(Boolean);
  return { ...placePhotos(plan, found.photos.filter(sees)), ...(notes.length ? { photos_note: notes.join('; ') } : {}) };
}

/** The table, for a spreadsheet in French: « ; » between columns, comma in amounts. */
export function inventoryCsv(plan, files = new Map()) {
  // A title comes from outside: starting with = + - @, a spreadsheet would run it as a formula.
  const cell = (v) => { const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' '); return `"${(/^\s*[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const rows = plan.lines.flatMap(({ paper, found }) => found.map((d) => [paper.name, d.title, d.correspondent, d.item.bought, d.item.price?.toFixed(2).replace('.', ','),
    d.item.warranty, d.item.warranty && (d.item.warranty_estimated ? 'estimée (2 ans après l\'achat)' : 'notée dans Paperless'), files.get(d.id), d.link, (plan.photos ?? []).filter((p) => p.doc === d.id).map((p) => files.get(p.id) ?? 'photo non récupérée').join(', ')]));
  for (const p of plan.photos ?? []) if (p.doc === null) rows.push([p.category, p.text || 'Photo sans description', '', '', '', '', '', '', '', files.get(p.id) ?? 'photo non récupérée']);
  return '\ufeff' + [['Catégorie', 'Objet', 'Vendeur', 'Acheté le', 'Prix lu sur la facture (à vérifier)', 'Fin de garantie', 'Origine de cette date', 'Fichier', 'Facture dans Paperless', 'Photo'], ...rows].map((r) => r.map(cell).join(';') + '\r\n').join('');
}
