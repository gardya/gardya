// Every message of the box exists in French, with the same values in the same order, and holds no variable of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const box = path.join(import.meta.dirname, '..', 'box'), read = (f) => fs.readFileSync(path.join(box, f), 'utf8');
const LITERAL = /^(?:'([^']*)'|"([^"$`\\]*)")(?=$|[\s;)|&}])/;
const values = (s) => (s.replace(/%%/g, '').match(/%./g) ?? []).join(' ');
const words = (s) => /[a-z]{2}/i.test(s.replace(/%[%a-z]/g, ''));    // « %s » or « --- » has nothing to translate

export function check(sources, table) {
  const fr = new Map(), used = new Set(['WARNING: ', 'ERROR: ']), errors = [];
  table.split('\n').forEach((line, i) => {
    if (!line || line.startsWith('#')) return;
    const m = /^FR\[(?:'([^']*)'|"([^"$`\\]*)")\]=(?:'([^']*)'|"([^"$`\\]*)")$/.exec(line), key = m && (m[1] ?? m[2]);
    if (!m) errors.push(`fr.sh:${i + 1}: line not understood`);
    else if (fr.has(key)) errors.push(`fr.sh:${i + 1}: twice « ${key} »`);
    else fr.set(key, m[3] ?? m[4]);
  });
  for (const [name, source] of Object.entries(sources)) source.split('\n').forEach((line, i) => {
    if (/^\s*#/.test(line) || line.includes('$(t "$q")') || /^\s*(say|step|warn|die|ask_yn|t|problem)\(\)/.test(line)) return;
    for (const m of line.matchAll(/(?:^|[;&|{()!]|\b(?:then|else|do|if))\s*(say|step|warn|die|ask_yn|t|problem[ \t]+(?:\w+|"[^"]*"))[ \t]+/g)) {
      const at = `${name}:${i + 1}`, lit = LITERAL.exec(line.slice(m.index + m[0].length));
      if (!lit) { errors.push(`${at}: ${m[1]}: a text without any variable is expected`); continue; }
      const text = lit[1] ?? lit[2]; used.add(text);
      if (!words(text)) continue;
      if (!fr.has(text)) errors.push(`${at}: no French for « ${text} »`);
      else if (values(text) !== values(fr.get(text))) errors.push(`${at}: other values in French for « ${text} »`);
    }
  });
  for (const key of fr.keys()) if (!used.has(key)) errors.push(`fr.sh: used nowhere « ${key} »`);
  return errors;
}

test('messages of the box: the check sees what is forgotten', () => {
  const table = "FR['a %s']='un %s'\nFR['both %s %d']='deux %d %s'\nFR['old']='vieux'\nnot a line";
  assert.deepEqual(check({ x: "say 'a %s' 1; die 'new'\n[ x ] || { warn \"b $v\"; die 'both %s %d' 1 2; }\nsay '%s' \"$v\"\n# say 'comment'\nx=\"$(t 'inside')\"" }, table).sort(), [
    'fr.sh:4: line not understood', 'fr.sh: used nowhere « old »', 'x:1: no French for « new »',
    'x:2: other values in French for « both %s %d »', 'x:2: warn: a text without any variable is expected', 'x:5: no French for « inside »'].sort());
});

const SCRIPTS = ['install.sh', 'box', ...fs.readdirSync(path.join(box, 'lib')).filter((f) => f.endsWith('.sh') && !['i18n.sh', 'fr.sh'].includes(f)).map((f) => `lib/${f}`)];
test('messages of the box: all in French', { skip: !fs.existsSync(path.join(box, 'lib/fr.sh')) }, () => {
  const translated = SCRIPTS.filter((f) => f === 'lib/disk.sh' || /^\s*\. .*i18n\.sh/m.test(read(f))); // disk.sh: sourced by backup.sh
  assert.deepEqual(check(Object.fromEntries(translated.map((f) => [f, read(f)])), fs.existsSync(path.join(box, 'lib/fr.sh')) ? read('lib/fr.sh') : ''), []);
});

test('help of the commands: the same options in both languages', () => {
  for (const f of ['box', 'install.sh', 'lib/backup.sh', 'lib/update.sh']) {
    const [fr, en] = [...read(f).split('usage() {')[1].split('\n}')[0].matchAll(/<<'(EO[FT])'\n([\s\S]*?)\n\1/g)]
      .map((m) => m[2].split('\n').map((l) => l.replace(/ :$/, ':').split(/(?<=\S) {2,}/)[0]));
    assert.deepEqual(fr, en, f);
  }
});

test('a French warning of the installation is still told after an update', () => {
  const pattern = /grep -aE '([^']+)'/.exec(read('lib/update.sh'))[1];
  assert.match('ATTENTION : x', new RegExp(pattern)); assert.match('WARNING: x', new RegExp(pattern));
  assert.match(read('lib/fr.sh'), /^FR\['WARNING: '\]='ATTENTION : '$/m);
});

test('get.sh, alone when it runs: each text in both languages, with the same values', () => {
  const src = read('get.sh').replace(/ \\\n\s*/g, ' ').split('\n').filter((l) => !/^(#|say\(\)|die\(\))/.test(l)).join('\n');
  const calls = [...src.matchAll(/(?:^|[;&|{( ])(?:say|die) (?=['"$])/gm)], pairs = [...src.matchAll(/(?:^|[;&|{( ])(?:say|die) '([^']*)' '([^']*)'/gm)];
  assert.ok(pairs.length >= 12); assert.equal(pairs.length, calls.length, 'two texts without any variable at each message');
  for (const [, en, fr] of pairs) { assert.equal(values(en), values(fr), en); assert.notEqual(en, fr); }
  assert.doesNotMatch(src, /\becho "|printf '[^'%]*[A-Z][a-z]+ [a-z]/, 'a text printed directly');
});

test('in French, an empty line does not stop the script', { skip: process.platform === 'win32' }, () => {
  const r = spawnSync('bash', ['--norc', '-euc', `unset BOX_MESSAGES; . "${path.join(box, 'lib/i18n.sh')}"; load_lang fr; say ''; say 'Checking'; echo end`], { encoding: 'utf8' });
  assert.equal(r.stdout, '\nContrôles\nend\n'); assert.doesNotMatch(r.stderr, /subscript/); assert.equal(r.status, 0);
});

test('in French, each text can be shown: none stops the script', { skip: process.platform === 'win32' }, () => {
  const r = spawnSync('bash', ['--norc', '-euo', 'pipefail', '-c', `unset BOX_MESSAGES; . "${path.join(box, 'lib/i18n.sh')}"; load_lang fr
    n=0; for k in "\${!FR[@]}"; do shown=$(t "$k" 1 2 3 4 5 6); [ -n "$shown" ] || { echo "nothing shown: $k"; exit 1; }; n=$((n + 1)); done; echo "$n of \${#FR[@]}"`], { encoding: 'utf8' });
  assert.match(r.stdout, /^([1-9]\d{2,}) of \1\n$/, r.stdout + r.stderr); assert.equal(r.stderr, ''); assert.equal(r.status, 0);
});
