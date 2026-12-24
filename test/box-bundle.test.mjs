// Archive of the box attached to a release (box/scripts/bundle.sh), read by « box update ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../box/scripts/bundle.sh', import.meta.url).pathname;
const skip = process.platform !== 'linux' && 'GNU tar needed';
const IMAGE = `ghcr.io/hearthold-app/hearthold:9.9.9-alpha.1@sha256:${'a'.repeat(64)}`;
const run = (...a) => spawnSync('bash', [SCRIPT, ...a], { encoding: 'utf8' });

test('bundle: pins the image of its own version, holds what install.sh needs, and is reproducible', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  for (const d of ['a', 'b']) { const r = run('9.9.9-alpha.1', IMAGE, path.join(dir, d)); assert.equal(r.status, 0, r.stderr); }
  const file = 'hearthold-box-9.9.9-alpha.1.tar.gz';
  assert.ok(fs.readFileSync(path.join(dir, 'a', file)).equals(fs.readFileSync(path.join(dir, 'b', file))), 'same input, same archive');
  assert.equal(spawnSync('tar', ['-xzf', path.join(dir, 'a', file), '-C', dir]).status, 0);
  const box = path.join(dir, 'hearthold-box-9.9.9-alpha.1');
  assert.equal(fs.readFileSync(path.join(box, 'VERSION'), 'utf8'), '9.9.9-alpha.1\n');
  const pins = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => /^[A-Z]/.test(l)).map((l) => l.split(/\s+/).slice(0, 2));
  const source = pins(new URL('../box/versions.lock', import.meta.url));
  assert.deepEqual(pins(path.join(box, 'versions.lock')), source.map(([n, i]) => [n, n === 'HEARTHOLD' ? IMAGE : i]), 'only the Hearthold line changes');
  const r = spawnSync('bash', [path.join(box, 'install.sh'), '--dry-run', '--install-dir', path.join(dir, 'installed'), '--ip', '192.168.1.10'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.readFileSync(path.join(dir, 'installed/.env'), 'utf8').includes(`IMG_HEARTHOLD=${IMAGE}\n`), 'installs its own version');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('get.sh: checks the signature with the same cosign as « box update »', () => {
  const read = (f) => fs.readFileSync(new URL(`../box/${f}`, import.meta.url), 'utf8');
  assert.equal(read('get.sh').match(/^COSIGN=(.*)$/m)[1], read('versions.lock').match(/^COSIGN\s+\S+:(v[\d.]+)@/m)[1]);
});

test('get.sh: the same command goes on with an installation stopped half-way, and leaves a finished one alone', { skip }, () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'get-')), have = path.join(T, 'opt'), command = path.join(T, 'box');
  fs.mkdirSync(path.join(have, 'src'), { recursive: true }); fs.mkdirSync(path.join(T, 'bin'));
  fs.writeFileSync(path.join(have, 'state.env'), '');
  fs.writeFileSync(path.join(have, 'src/install.sh'), 'echo "GOES ON $*"\n');
  fs.writeFileSync(path.join(T, 'bin/id'), '#!/bin/bash\necho 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(T, 'bin/curl'), '#!/bin/bash\necho DOWNLOADS >&2; exit 1\n', { mode: 0o755 });
  const src = fs.readFileSync(new URL('../box/get.sh', import.meta.url), 'utf8'), places = 'HAVE=/opt/hearthold-box BOX_COMMAND=/usr/local/bin/box';
  assert.ok(src.includes(places)); fs.writeFileSync(path.join(T, 'get.sh'), src.replace(places, `HAVE=${have} BOX_COMMAND=${command}`));
  const get = () => { const r = spawnSync('bash', [path.join(T, 'get.sh'), '--apps', 'wallos'], { encoding: 'utf8', input: '', env: { ...process.env, BOX_MESSAGES: 'en', PATH: `${T}/bin:${process.env.PATH}` } }); return { code: r.status, said: r.stdout + r.stderr }; };
  let r = get(); assert.equal(r.code, 0, r.said); assert.match(r.said, /going on with it\nGOES ON --apps wallos/); assert.doesNotMatch(r.said, /DOWNLOADS/);
  fs.writeFileSync(command, ''); r = get(); assert.equal(r.code, 1); assert.match(r.said, /already has a box/);
  fs.rmSync(command); fs.rmSync(path.join(have, 'src'), { recursive: true }); assert.match(get().said, /DOWNLOADS/, 'no copy left: from the beginning');
  fs.rmSync(T, { recursive: true, force: true });
});

test('bundle: refuses an image without digest and a malformed version', { skip }, () => {
  const out = path.join(os.tmpdir(), 'bundle-refused');
  assert.notEqual(run('9.9.9', 'ghcr.io/hearthold-app/hearthold:9.9.9', out).status, 0);
  assert.notEqual(run('../9.9.9', IMAGE, out).status, 0);
  assert.ok(!fs.existsSync(out), 'nothing written');
});
