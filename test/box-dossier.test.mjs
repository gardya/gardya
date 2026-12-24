// « box dossier »: what a person sees and answers in a terminal, with a false Docker. The real containers are tried by box/test/e2e.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const box = path.join(import.meta.dirname, '..', 'box');
const skip = process.platform !== 'linux' || spawnSync('script', ['--version']).status !== 0 ? 'needs Linux and « script »' : false;

// Notes each call, answers as Hearthold does, and runs what is meant for Caddy here, in a folder of the test.
const DOCKER = `#!/bin/bash
printf '%s\\n' "$*" >> "$T/calls"
[ "$1" = compose ] || exit 0
while [ "$1" != exec ] && [ "$1" != run ]; do shift; done
case "$*" in
  *box-qr*) exit 0 ;;
  *'exec -d '*) exit 0 ;;
  *'box-wire immich-inventory') [ ! -e "$T/cut" ] || { trap '' INT; kill -INT 0; sleep 1; exit 130; }   # Ctrl+C, once Immich has made the key
    [ ! -e "$T/down" ] || exit 1
    printf KEY-OF-A-MOMENT; exit 0 ;;
  *'box-wire immich-inventory-done') exit 0 ;;
  *' hearthold '*) cat > "$T/stdin"; echo 'LIST OF PAPERS' >&2; case "$*" in *--dry-run*) ;; *) [ -e "$T/nothing" ] || printf 'the file' ;; esac; [ ! -e "$T/refused" ] ;;
  *) while [ "$1" != caddy ]; do shift; done; shift; exec "\${@//\\/srv\\/pair/$T/pair}" ;;
esac
`;

function trial(answers, args, { flag, apps = '' } = {}) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-bd-'));
  for (const d of ['bin', 'pair', 'lib']) fs.mkdirSync(path.join(T, d));
  fs.writeFileSync(path.join(T, 'bin/docker'), DOCKER, { mode: 0o755 });
  for (const f of ['i18n.sh', 'fr.sh']) fs.copyFileSync(path.join(box, 'lib', f), path.join(T, 'lib', f));
  fs.writeFileSync(path.join(T, 'state.env'), 'BOX_LANG=fr\nURL_HOME=https://192.168.1.10\nCAL_USER=famille\nAPPS="' + apps + '"\n');
  fs.writeFileSync(path.join(T, '.env'), '');
  if (flag) fs.writeFileSync(path.join(T, flag), '');
  // Before the last Enter, a copy of what the page offers.
  const typed = answers.map((a) => `sleep 1; printf '%s\\n' '${a}'; `).join('');
  const line = `{ ${typed}for i in $(seq 40); do ls "$T"/pair/*/index.html >/dev/null 2>&1 && break; sleep 0.1; done; sleep 1; cp -r "$T/pair" "$T/seen"; echo; sleep 1; } | script -qec "$RUN" /dev/null`;
  const r = spawnSync('bash', ['-c', line], { encoding: 'utf8', env: { ...process.env, T, RUN: `bash '${path.join(box, 'box')}' dossier ${args}`, BOX_DIR: T, BOX_MESSAGES: '', PATH: `${T}/bin:${process.env.PATH}` } });
  const [folder] = fs.readdirSync(path.join(T, 'seen')), files = folder ? fs.readdirSync(path.join(T, 'seen', folder)).sort() : [];
  const out = { said: r.stdout, files, folder, calls: fs.existsSync(path.join(T, 'calls')) ? fs.readFileSync(path.join(T, 'calls'), 'utf8') : '', left: fs.readdirSync(path.join(T, 'pair')), stdin: fs.existsSync(path.join(T, 'stdin')) ? fs.readFileSync(path.join(T, 'stdin'), 'utf8') : '',
    page: files.includes('index.html') ? fs.readFileSync(path.join(T, 'seen', folder, 'index.html'), 'utf8') : '', content: files[0]?.startsWith('dossier') ? fs.readFileSync(path.join(T, 'seen', folder, files[0]), 'utf8') : null };
  fs.rmSync(T, { recursive: true, force: true });
  return out;
}

test('box dossier: the name is asked for, the file is on a page, then nothing is left', { skip }, () => {
  const r = trial(['Agence Dupont & Fils'], 'logement');
  assert.match(r.said, /À qui ce dossier est-il destiné/);
  assert.match(r.calls, /dossier --config \/config\/hearthold\.json logement --recipient=Agence Dupont & Fils --out=-/);
  assert.match(r.files[0], /^dossier-logement-\d{4}-\d\d-\d\d\.pdf$/);
  assert.equal(r.content, 'the file');
  assert.match(r.folder, /^[a-z2-9]{12}$/);
  assert.ok(r.said.includes(`https://192.168.1.10/pair/${r.folder}/`));
  assert.ok(r.page.includes(`<a class="get" href="${r.files[0]}" download="${r.files[0]}">Télécharger le fichier</a>`));
  assert.match(r.calls, /exec -d caddy .*\/srv\/pair\/\S+ 300$/m, 'taken away by the container itself, even if this command is killed');
  assert.deepEqual(r.left, []);
  assert.match(r.said, /la box ne garde aucune copie/);
});

test('box dossier: Enter alone gives a ZIP file', { skip }, () => {
  const r = trial([''], 'pret --for "Camille Martin"');
  assert.match(r.calls, /pret --for=Camille Martin --out=-/);
  assert.match(r.files[0], /^dossier-pret-.*\.zip$/);
});

test('box dossier: private papers are shown, then put in only after a yes', { skip }, () => {
  const no = trial(['n'], 'logement --zip --with-private');
  assert.match(no.said, /LIST OF PAPERS[\s\S]*Mettre dans le fichier les papiers privés/);
  assert.doesNotMatch(no.calls, /--out=-/);
  const yes = trial(['o'], 'logement --zip --with-private');
  assert.match(yes.calls, /--with-private --dry-run/);
  assert.match(yes.calls, /--with-private --yes --out=-/);
});

test('box dossier inventaire: a key of Immich for the time of the command, by the standard input only', { skip: skip || (process.getuid() !== 0 && 'needs root') }, () => {
  const r = trial([], 'inventaire', { apps: 'actual immich' });
  assert.equal(r.stdin, 'KEY-OF-A-MOMENT');
  assert.ok(!r.calls.includes('KEY-OF-A-MOMENT') && !r.said.includes('KEY-OF-A-MOMENT'));
  assert.equal(r.calls.match(/immich-inventory-done/g).length, 1);
  assert.ok(r.calls.indexOf('immich-inventory-done') < r.calls.indexOf('index.html'), 'the key is gone before the page is shown');
  assert.match(r.files[0], /^dossier-inventaire-.*\.zip$/);
  assert.match(trial([], 'inventaire', { apps: 'immich', flag: 'refused' }).calls, /immich-inventory-done/, 'removed after a failure too');
  const cut = trial([], 'inventaire', { apps: 'immich', flag: 'cut' });
  assert.match(cut.calls, /immich-inventory-done/, 'removed after Ctrl+C while it was being made'); assert.doesNotMatch(cut.calls, /--out=-/);
  const down = trial([], 'inventaire', { apps: 'immich', flag: 'down' });
  assert.match(down.said, /SANS photos/); assert.match(down.calls, /immich-inventory-done/, 'the key may have been made before the failure'); assert.match(down.files[0], /\.zip$/, 'the invoices all the same'); assert.doesNotMatch(r.said, /SANS photos/);
  assert.doesNotMatch(trial([], 'logement --zip', { apps: 'immich' }).calls, /immich-inventory/);
});

test('box dossier: no page when there is no file', { skip }, () => {
  for (const flag of ['nothing', 'refused']) {
    const r = trial([], 'logement --zip', { flag });
    assert.ok(!r.files.includes('index.html'), flag);
    assert.doesNotMatch(r.said, /https:/, flag);
    assert.deepEqual(r.left, [], flag);
  }
  assert.match(trial([], '../x --zip').said, /inconnu/);
});
