import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FR } from '../src/lang-fr.mjs';
import { tr } from '../src/lang.mjs';
import { remoteSteps } from '../src/box-wire.mjs';

const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const values = (s) => (s.match(/%s/g) ?? []).length;
// tr('…') and tr("…"): the text as JavaScript reads it.
const used = (src) => [...src.matchAll(/\btr\(('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g)].map((m) => m[1].slice(1, -1).replace(/\\n/g, '\n').replace(/\\(['"])/g, '$1'));

test('messages shown through the box: all in French, with the same values', () => {
  const texts = ['box-wire.mjs', 'cli.mjs', 'init.mjs', 'dossier.mjs', 'inventory.mjs', 'pdf.mjs'].flatMap((f) => used(f === 'cli.mjs' ? read(f).replace(/\bsay\(/g, 'tr(') : read(f)));
  assert.ok(texts.length > 60);
  assert.deepEqual([...new Set(texts)].filter((x) => !Object.hasOwn(FR, x)), [], 'without French');
  assert.deepEqual(Object.keys(FR).filter((x) => !texts.includes(x)), [], 'no longer used');
  for (const [en, fr] of Object.entries(FR)) { assert.equal(values(en), values(fr), en); assert.doesNotMatch(fr, /'/, 'French apostrophe: ’'); }
});

test('box-wire: no message written directly', () => {
  const raw = [...read('box-wire.mjs').matchAll(/(?:\blog\(|new Error\()(['"`].*)/g)].map((m) => m[1]).filter((x) => !/file not given|empty file|unknown application/.test(x));
  assert.deepEqual(raw, []);
});

test('language: French only when the box says so, values never read as a text', (c) => {
  const before = process.env.BOX_MESSAGES; c.after(() => { if (before === undefined) delete process.env.BOX_MESSAGES; else process.env.BOX_MESSAGES = before; });
  delete process.env.BOX_MESSAGES;
  assert.equal(tr('unknown member: %s', 'lea'), 'unknown member: lea');
  process.env.BOX_MESSAGES = 'fr';
  assert.equal(tr('unknown member: %s', '%s $1'), 'membre inconnu : %s $1');
  assert.equal(tr('a text nobody translated'), 'a text nobody translated');
  assert.match(remoteSteps({ BackendState: 'Running', Self: {} }, '192.168.1.10'), /La box est reliée.*cochez 192\.168\.1\.10\/32/s);
});
