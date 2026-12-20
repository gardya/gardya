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
