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

test('bundle: refuses an image without digest and a malformed version', { skip }, () => {
  const out = path.join(os.tmpdir(), 'bundle-refused');
  assert.notEqual(run('9.9.9', 'ghcr.io/hearthold-app/hearthold:9.9.9', out).status, 0);
  assert.notEqual(run('../9.9.9', IMAGE, out).status, 0);
  assert.ok(!fs.existsSync(out), 'nothing written');
});
