// The safety net on words as papers really write them: file names, plurals, cuts, spaced letters; and a hostile text never stops the box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Policy } from '../src/privacy.mjs';

const policy = (documents = {}) => new Policy({ documents: { allowed_types: ['Letter', 'Invoice'], ...documents } });
const shown = (p, title, content = '') => p.classify({ type: 'Letter', title, content }).show;

test('patterns: file names, plurals, cuts and spaced letters are recognised', () => {
  const p = policy();
  for (const s of ['bulletin_de_paie', 'bulletin-de-paie', 'Bulletins de paie 2026', 'fiches de paie', 'fiche_de_salaire', 'bulletin de paye', 'relevés de compte', 'releve_de_compte_2026', 'relevé de comptes', 'arrêts de travail', 'github-recovery-codes', 'google_backup_codes', 'codes-de-secours', 'Bulletin | de paie']) assert.equal(shown(p, s), false, s);
  for (const s of ['bulle\u00ad\ntin de paie', 'bulle-\r\n  tin de paie', 'bulletin\nde paie', 'bulletin \u2013\nde paie', 'bulletin\u00a0de\u2009paie', 'BULLETIN\u0085DE PAIE', '\u202ebulletin\u202c de paie', 'B U L L E T I N   D E   P A I E', 'bulletin' + ' '.repeat(3000) + 'de paie'])
    assert.equal(shown(p, 'Scan', `${'x '.repeat(500)}\n${s}`), false, JSON.stringify(s).slice(0, 60));
  for (const at of [198990, 199000, 199995, 200005]) assert.equal(shown(p, 'Scan', 'x'.repeat(at) + ' bulletin\nde paie'), false, `cut near ${at}`);
});

test('patterns: ordinary papers still show', () => {
  for (const s of ['Facture eau 2026', 'Bulletin municipal', 'Fiche technique du lave-linge', 'Relevé de compteur EDF', 'Arrêt de bus déplacé', 'Le code de la route', 'A B C D']) assert.equal(shown(policy(), s), true, s);
});

test('patterns: the ones of an older configuration are read in their wider form, a home-made one is kept as it is', () => {
  const old = policy({ sensitive_patterns: ['bulletin de (salaire|paie)', 'fiche de paie', 'releve (de compte|bancaire|de carte)', 'arret de travail', 'dossier\\S+secret'] });
  for (const s of ['bulletins de paye', 'fiches de paie', 'relevés bancaires', 'arrêts de travail', 'dossier-tres-secret']) assert.equal(shown(old, s), false, s);
  assert.equal(shown(old, 'ordonnance'), true);
});

test('patterns: a paper filed under another type is judged again', () => {
  const p = policy(), j = p.judge({ type: 'Letter', title: 'x', content: '' });
  assert.equal(p.classify(j).show, true);
  assert.equal(p.classify({ ...j, type: 'Health' }).show, false);
});

test('patterns: a hostile text does not stop the box', () => {
  const p = policy();
  for (const s of ['\u0301\u0316'.repeat(100000), 'a' + '\u0316\u0301'.repeat(100000), ' '.repeat(300000), '-\n'.repeat(100000), 'a '.repeat(150000), '\u00ad'.repeat(200000), '\ufdfa'.repeat(100000), 'a-'.repeat(100000)]) {
    const t = performance.now(); p.classify({ type: 'Letter', title: 'x', content: s });
    assert.ok(performance.now() - t < 3000, `${JSON.stringify(s.slice(0, 4))}: ${Math.round(performance.now() - t)} ms`);
  }
});
