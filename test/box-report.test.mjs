import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../box/lib/report.sh', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const skip = process.platform === 'win32' || spawnSync('bash', ['--version']).error ? 'needs Linux' : false;
// Everything a box knows about a household, planted wherever the report looks.
const PRIVATE = ['s3cr3t-jeton-0123456789', 'Ordonnance Camille', 'camille.martin@example.org', 'maison-martin.example', '203.0.113.77', '192.168.7.42', 'Martin', '/mnt/disque-de-camille', 'journal-intime'];
const [SECRET, TITLE, MAIL, DOMAIN, PUBLIC_IP, IP, NAME, DISK, CONTAINER] = PRIVATE;

function box({ docker = '', hostile = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-')), bin = path.join(dir, 'bin'), root = path.join(dir, 'box');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(root, 'secrets'), { recursive: true });
  const put = (f, s) => fs.writeFileSync(path.join(root, f), s);
  put('state.env', `BOX_VERSION=${hostile ? NAME : '0.8.0-alpha.1'}\nAPPS="paperless"\nDATA_DIR=${DISK}\nURL_HOME=https://${DOMAIN}\nCAL_USER=${NAME}\nINSTALLED_AT=${hostile ? TITLE : '2026-12-01T10:00:00Z'}\n`);
  put('.env', `BOX_IP=${IP}\nBOX_DOMAIN=${DOMAIN}\nBOX_PUBLIC=1\n`);
  put('compose.yaml', ''); put('secrets/hearthold_token', SECRET); put('backup.env', `RESTIC_REPOSITORY=${DISK}\n`); put('backup.last', hostile ? SECRET : String(Math.floor(Date.now() / 1000) - 3 * 86400));
  const log = [`ERROR could not consume ${TITLE}.pdf for ${NAME}`, `login failed: ${MAIL} from ${PUBLIC_IP}`, `fatal: ${SECRET}: No space left on device`, `GET https://${DOMAIN}/?t=${SECRET}`, 'errorless line'].join('\n');
  const row = hostile ? `paperless|id1|${TITLE}|${NAME}|${SECRET}|${DOMAIN}/${NAME}:${NAME}` : 'paperless|id1|running|unhealthy|0|ghcr.io/x/paperless:3.6.2@sha256:ab';
  fs.writeFileSync(path.join(bin, 'docker'), docker || `#!/bin/bash
case "$*" in
  info) echo "${NAME}" ;;
  version*) echo "${hostile ? NAME : '29.1.0+' + NAME}" ;;
  "compose version"*) echo "v5.0.1" ;;
  *" ps "*) printf '%s\\n' "${row}" "${CONTAINER}|id2|running||0|${DOMAIN}/${CONTAINER}:1" ;;
  inspect*) echo "${hostile ? `${TITLE} ${NAME}` : '4 true'}" ;;
  *" logs "*) cat <<'L'
${log}
L
  ;;
esac
`, { mode: 0o755 });
  let lang = 'en';
  const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', cwd: dir, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BOX_DIR: root, SUDO_UID: '', BOX_MESSAGES: lang } });
  return { dir, root, run, french: () => { lang = 'fr'; } };
}
const clean = (text) => { for (const p of [...PRIVATE, 'Camille', 'martin', 'consume']) assert.ok(!text.includes(p), `« ${p} » is in the report:\n${text}`); };

test('box report: useful, and nothing of the household in it', { skip }, () => {
  const { dir, run } = box(), r = run();
  assert.equal(r.status, 0, r.stderr); clean(r.stdout + r.stderr);
  for (const re of [/^version +0\.8\.0-alpha\.1$/m, /^installed on +2026-12-01$/m, /^own domain +yes$/m, /^open to the Internet +yes$/m, /^data folder found +no$/m, /^backup +last one 3 day/m, /^docker +29\.1\.0$/m,
    /^paperless +running +unhealthy +0 +4 +yes +3\.6\.2 +2, disk full: 1$/m, /^and 1 container\(s\) that the box did not make$/m, /^MemTotal +\d+ MB$/m, /^system disk +\d+ GB, \d+ GB free/m]) assert.match(r.stdout, re);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['bin', 'box'], 'without a terminal, only shown');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('box report: in French for a French box, the English names kept, and still nothing private', { skip }, () => {
  for (const hostile of [false, true]) {
    const { dir, run, french } = box({ hostile }), en = run().stdout.trim().split('\n'); french();
    const r = run(), fr = r.stdout.trim().split('\n'); assert.equal(r.status, 0, r.stderr); clean(r.stdout + r.stderr);
    for (const l of en.slice(2).filter((x) => /^[A-Za-z][A-Za-z ]{0,24} {2,}/.test(x) && !/^(SERVICE|paperless) /.test(x))) assert.ok(fr.some((f) => f.includes(`[${l.slice(0, 26).trim()}]`)), `no French for: ${l}`);
    if (hostile) continue;
    for (const re of [/^version de la box \[version\] +0\.8\.0-alpha\.1$/m, /^ouverte à Internet \[open to the Internet\] +oui$/m, /^sauvegarde \[backup\] +la dernière il y a 3 jour\(s\)$/m, /^disque du système \[system disk\] +\d+ Go, \d+ Go libres, \d+ % occupés/m,
      /^paperless +running +unhealthy +0 +4 +yes +3\.6\.2 +2, disk full: 1$/m, /^et 1 conteneur\(s\)/m, /Pour lire ce tableau/]) assert.match(r.stdout, re);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('box report: a private value where a version or a state was expected does not come out', { skip }, () => {
  const { dir, run } = box({ hostile: true }), r = run();
  assert.equal(r.status, 0, r.stderr); clean(r.stdout + r.stderr);
  assert.match(r.stdout, /^version +\?$/m); assert.match(r.stdout, /^paperless +\? +\? +\? +\? +\? +\? +2/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('box report: saved only where nothing is, never through a link', { skip }, () => {
  const { dir, run } = box(), f = path.join(dir, 'r.txt');
  const r = run('--out', f);
  assert.equal(r.status, 0, r.stderr); clean(fs.readFileSync(f, 'utf8'));
  assert.equal(run('--out', f).status, 1, 'an existing file is kept');
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(dir, 'link'));
  assert.equal(run('--out', path.join(dir, 'link')).status, 1);
  assert.ok(!fs.existsSync(path.join(dir, 'elsewhere')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('box report: Docker away, logs that fail, no box at all', { skip }, () => {
  const away = box({ docker: '#!/bin/bash\nexit 1\n' }), a = away.run();
  assert.equal(a.status, 0, a.stderr); assert.match(a.stdout, /Docker does not answer/);
  const broken = box({ docker: '#!/bin/bash\ncase "$*" in *" logs "*) exit 1 ;; *" ps "*) echo "caddy|x|running||0|caddy:2-alpine" ;; esac\n' }), b = broken.run();
  assert.match(b.stdout, /^caddy +running +none +0 +\? +\? +2 +\?$/m, 'unknown is not « 0 errors »');
  fs.rmSync(path.join(away.root, 'state.env')); assert.match(away.run().stdout, /not installed, or the installation did not finish/);
  for (const x of [away, broken]) fs.rmSync(x.dir, { recursive: true, force: true });
});

test('box report: a translation that fails leaves the English report', { skip }, () => {
  const { dir, run, french } = box(); french();
  fs.writeFileSync(path.join(dir, 'bin', 'awk'), '#!/bin/bash\ncase "$*" in *"Rapport de la box"*) exit 2 ;; esac\nexec /usr/bin/awk "$@"\n', { mode: 0o755 });
  const r = run(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^Hearthold box report, [\s\S]*\[applications\]/); clean(r.stdout + r.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});
