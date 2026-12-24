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

/** The table, for a spreadsheet in French: « ; » between columns, comma in amounts. */
export function inventoryCsv(plan, files = new Map()) {
  // A title comes from outside: starting with = + - @, a spreadsheet would run it as a formula.
  const cell = (v) => { const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' '); return `"${(/^\s*[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const rows = plan.lines.flatMap(({ paper, found }) => found.map((d) => [paper.name, d.title, d.correspondent, d.item.bought, d.item.price?.toFixed(2).replace('.', ','),
    d.item.warranty, d.item.warranty && (d.item.warranty_estimated ? 'estimée (2 ans après l\'achat)' : 'notée dans Paperless'), files.get(d.id), d.link]));
  return '\ufeff' + [['Catégorie', 'Objet', 'Vendeur', 'Acheté le', 'Prix lu sur la facture (à vérifier)', 'Fin de garantie', 'Origine de cette date', 'Fichier', 'Facture dans Paperless'], ...rows].map((r) => r.map(cell).join(';') + '\r\n').join('');
}
