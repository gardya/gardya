import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Policy } from '../src/privacy.mjs';

const fr = new Policy(JSON.parse(fs.readFileSync(new URL('../config/privacy.fr.json', import.meta.url), 'utf8')));

test('deny by default: an unlisted type is withheld', () => {
  assert.equal(fr.classify({ title: 'Bulletin de salaire', type: 'Fiche de paie' }).show, false);
  assert.equal(new Policy({}).classify({ title: 'x', type: 'Contrat' }).show, false);
});

test('listed types are shown, untyped follows the setting', () => {
  assert.equal(fr.classify({ title: 'Contrat habitation', type: 'Contrat' }).show, true);
  assert.equal(fr.classify({ title: 'Scan', type: null }).show, true);
  assert.equal(new Policy({ documents: { untyped: 'deny' } }).classify({ title: 'Scan', type: null }).show, false);
});

test('date-only types are withheld but flagged', () => {
  const c = fr.classify({ title: "Carte d'identité", type: "Pièce d'identité" });
  assert.equal(c.show, false);
  assert.equal(c.dateOnly, true);
});

test('recovery codes are blocked whatever the type, in title or text', () => {
  assert.equal(fr.classify({ title: 'Codes de récupération Google', type: 'Courrier' }).show, false);
  assert.equal(fr.classify({ title: 'Courrier', type: 'Courrier', content: 'Voici vos backup codes' }).show, false);
  assert.equal(fr.classify({ title: 'Seed phrase wallet', type: null }).show, false);
});

test('IBAN, NIR, card and long numbers are masked', () => {
  const t = fr.redact('IBAN FR76 3000 6000 0112 3456 7890 189, sécu 1 85 05 78 006 084 36, carte 4111 1111 1111 1111, contrat 4471 2209 8813');
  assert.match(t, /\[IBAN\]/);
  assert.match(t, /\[NIR\]/);
  assert.match(t, /\[CARD\]/);
  assert.match(t, /\[NUMBER\]/);
  assert.doesNotMatch(t, /3000 6000|006 084|4111|2209/);
});

test('short numbers, amounts and dates are kept', () => {
  assert.equal(fr.redact('Prime 312,40 € le 24/01/2027, 69003 Lyon'), 'Prime 312,40 € le 24/01/2027, 69003 Lyon');
});

test('a number that fails the Luhn check is not called a card', () => {
  assert.equal(fr.redact('ref 4970 1012 3456 7890'), 'ref [NUMBER]');
});

test('email and phone masking are opt-in', () => {
  const p = new Policy({ redact: { email: true, phone: true } });
  assert.equal(p.redact('a.b@example.org ou 06 12 34 56 78'), '[EMAIL] ou [PHONE]');
  assert.equal(fr.redact('a.b@example.org'), 'a.b@example.org');
});

test('excerpt truncates before masking and reports it', () => {
  const p = new Policy({ max_chars: 20 });
  const x = p.excerpt('a'.repeat(50));
  assert.equal(x.text.length, 20);
  assert.equal(x.truncated, true);
});

test('invalid rules are refused', () => {
  assert.throws(() => new Policy({ redact: { passport: true } }), /unknown redaction/);
  assert.throws(() => new Policy({ max_chars: 0 }), /max_chars/);
  assert.throws(() => new Policy({ documents: { untyped: 'maybe' } }), /untyped/);
});

test('prototype pollution keys are ignored when merging rules', () => {
  const p = new Policy(JSON.parse('{"__proto__": {"polluted": true}}'));
  assert.equal(p.rules.polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('reminder days per type with a default', () => {
  assert.equal(fr.reminderDays('Contrat'), 30);
  assert.equal(fr.reminderDays('Autre'), 7);
  assert.equal(fr.reminderDays(null), 7);
});

test('numbers are masked whatever stands between their groups, and in small letters', () => {
  const all = new Policy({ redact: { phone: true } }), numbers = { IBAN: ['FR76 3000 6000 0112 3456 7890 189', 'NL91 ABNA 0417 1643 00'], NIR: ['1 85 05 78 006 084 36', '1 85 05 2A 006 084 36'], CARD: ['4111 1111 1111 1111'], PHONE: ['06 12 34 56 78', '+33 6 12 34 56 78'], NUMBER: ['4471 2209 8813'] };
  for (const [label, list] of Object.entries(numbers)) for (const n of list) for (const sep of [' ', '\u00a0', '\u202f', '\u2009', '\t', '-', '\u2011', '\u2013', '.', '\u200b', '  ', '\u00a0 ', ' \u202f ', '\ufeff', ''])
    for (const v of [n, n.toLowerCase()]) assert.equal(all.redact(`Voici ${v.replaceAll(' ', sep)}.`), `Voici [${label}].`, `${label} ${JSON.stringify(sep)} ${v}`);
  assert.match(all.excerpt('Compte : fr76\u00a03000\u202f6000 0112 3456 7890 189').text, /^Compte : \[IBAN\]$/);
});

test('ordinary sentences, dates and amounts are left as they are', () => {
  for (const s of ['Du 12 mars 2026 pour deux mois', 'le12 mars 2026 pour nous deux', 'Payé 1\u202f234,56 € le 24/12/2026', 'DU 12 MARS 2026 POUR LE LOYER', 'Réf. AB12, 2 pages, 2025-2026', 'De 2020 à 2026, 12 000 km', 'Séjour 2026-12-25 - 2027-01-03', '12/03/2026 12/04/2026'])
    assert.equal(fr.redact(s), s);
});

test('masking stays fast on a hostile text', () => {
  const t = Date.now();
  for (const s of ['1 ', 'aa11 ', 'A1', '1\u00a0', '1   ', 'aa11   ', '0 1.']) new Policy({ redact: { phone: true, email: true } }).redact(s.repeat(100000));
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});
