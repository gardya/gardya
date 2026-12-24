import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { qrMatrix } from '../src/qr.mjs';

const html = fs.readFileSync(new URL('../box/lib/guest-sheet.html', import.meta.url), 'utf8');
const lib = vm.runInNewContext(html.match(/<script id="lib">([\s\S]*?)<\/script>/)[1] + '\n;({ qrMatrix, wifiText, FIELDS, TEXTS })', { TextEncoder });

test('guest sheet: nothing can leave the page', () => {
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"/);
  assert.doesNotMatch(html, /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|innerHTML|\b(src|href)=/);
  assert.deepEqual([...new Set(html.match(/https?:\/\/[^\s'"]+/g))], ['http://www.w3.org/2000/svg'], 'a namespace, not a request');
  assert.match(html, /wifi_password: undefined \}/, 'the Wi-Fi password is never kept');
});

test('guest sheet: same QR code as src/qr.mjs', () => {
  const src = fs.readFileSync(new URL('../src/qr.mjs', import.meta.url), 'utf8');
  assert.ok(html.includes(src.slice(0, src.indexOf('/** For a terminal')).trimEnd().replaceAll('export function', 'function')), 'copy src/qr.mjs again into box/lib/guest-sheet.html');
  const text = lib.wifiText('Maison; "invités"', 'a\\b:c,d');
  assert.equal(text, 'WIFI:T:WPA;S:Maison\\; \\"invités\\";P:a\\\\b\\:c\\,d;;');
  assert.equal(lib.wifiText('Ouvert', ''), 'WIFI:T:nopass;S:Ouvert;;');
  assert.equal(JSON.stringify(lib.qrMatrix(text)), JSON.stringify(qrMatrix(text)));
});

test('guest sheet: every field has its text in both languages, nothing personal is filled in', () => {
  const names = [...lib.FIELDS].map(([n]) => n).sort();
  const shape = (o) => JSON.stringify(Object.keys(o).sort());
  for (const l of ['fr', 'en']) {
    assert.deepEqual(Object.keys(lib.TEXTS[l].fields).sort(), names);
    assert.equal(shape(lib.TEXTS[l].values), '["emergency","title"]');
  }
  assert.equal(shape(lib.TEXTS.fr), shape(lib.TEXTS.en));
});
