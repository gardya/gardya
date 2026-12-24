import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { qrMatrix, qrTerminal } from '../src/qr.mjs';

// Fingerprints of codes checked bit for bit against another encoder, and read back by a decoder.
const hash = (n) => createHash('sha256').update(qrMatrix('https://192.168.1.10/'.padEnd(n, 'x')).map((r) => r.join('')).join('\n')).digest('hex').slice(0, 16);
const KNOWN = { 21: 'a8517a82e3c53802', 26: '5a33105fd1882675', 42: '0dddad4bdb272ae8', 62: '9ffada1b77839721', 84: '0a9ea8952ab9e2db', 106: 'c1e57ceb36a194d9', 122: '6d3e5a4770174e4c', 152: 'ecee9957deaf2fb8', 180: '31fa047c710199fd', 213: 'dd5a03a206f6cce5' };

test('QR codes: versions 1 to 10 as checked against another encoder', () => {
  for (const [n, h] of Object.entries(KNOWN)) assert.equal(hash(Number(n)), h, `${n} bytes`);
  assert.equal(qrMatrix('x'.repeat(14)).length, 21);
  assert.equal(qrMatrix('x'.repeat(213)).length, 57);
  assert.throws(() => qrMatrix('x'.repeat(214)), /too long/);
});

test('box-qr: reads the text on standard input, prints black on white with a quiet zone, not the text', () => {
  const text = 'davx5://famille:not-a-secret@192.168.1.10:8445/famille/';
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.mjs', import.meta.url)), 'box-qr'], { input: text + '\n', encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, qrTerminal(text));
  assert.doesNotMatch(r.stdout, /not-a-secret/);
  const lines = r.stdout.trimEnd().split('\n').map((l) => l.replace(/\x1b\[[\d;]*m/g, ''));
  assert.ok(lines.every((l) => l.length === lines[0].length && l.startsWith('    ') && l.endsWith('    ')));
  assert.match(lines[0] + lines[1], /^ +$/);
});
