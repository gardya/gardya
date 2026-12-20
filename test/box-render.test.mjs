import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../box/install.sh', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const bash = spawnSync('bash', ['--version']);
const skip = bash.error ? 'bash not available' : false;

function dryRun(...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', dir, '--ip', '192.168.1.10', ...args], { encoding: 'utf8', env: { ...process.env, LANG: 'fr_FR.UTF-8' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  return { dir, read, out: r.stdout };
}

test('dry run: every file of the box, images pinned by digest, no secret outside secrets/', { skip }, () => {
  const { dir, read } = dryRun();
  const env = read('.env');
  for (const name of ['CADDY', 'POSTGRES', 'REDIS', 'PAPERLESS', 'TIKA', 'GOTENBERG', 'HEARTHOLD']) assert.match(env, new RegExp(`^IMG_${name}=\\S+@sha256:[0-9a-f]{64}$`, 'm'), name);
  assert.match(env, /^COMPOSE_PROFILES=paperless$/m);
  assert.match(env, /^PAPERLESS_URL=https:\/\/192\.168\.1\.10:8443$/m);
  assert.match(env, /^PAPERLESS_OCR_LANGUAGE=fra\+eng$/m);
  assert.match(env, /^PAPERLESS_ALLOWED_HOSTS=192\.168\.1\.10,paperless,localhost$/m);
  const secrets = fs.readdirSync(path.join(dir, 'secrets'));
  assert.deepEqual(secrets.sort(), ['hearthold_token', 'paperless_admin_password', 'paperless_chat_ro', 'paperless_db_password', 'paperless_secret_key']);
  const values = secrets.map((s) => read(`secrets/${s}`)).filter(Boolean);
  assert.ok(values.every((v) => v.length >= 24), 'long random secrets');
  for (const f of ['.env', 'state.env', 'caddy/Caddyfile', 'home/index.html', 'hearthold/extra.json', 'compose.yaml']) for (const v of values) assert.ok(!read(f).includes(v), `no secret in ${f}`);
  if (process.platform !== 'win32') for (const s of secrets) assert.equal(fs.statSync(path.join(dir, 'secrets', s)).mode & 0o777, 0o600);
  const caddy = read('caddy/Caddyfile');
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8443 \{\n\ttls internal\n\treverse_proxy paperless:8000/);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8444 \{\n\ttls internal\n\treverse_proxy hearthold:8765/);
  const home = read('home/index.html');
  assert.match(home, /href="https:\/\/192\.168\.1\.10:8443"/);
  assert.match(home, /hearthold-box-root\.crt/);
  assert.match(home, /Android.*iPhone.*Windows.*macOS/s);
  assert.match(home, /No automatic backup yet \(version 0\.7\)/);
  assert.deepEqual(JSON.parse(read('hearthold/extra.json')), { paperless: { public_url: 'https://192.168.1.10:8443' } });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dry run again: secrets kept; with a domain: Let\'s Encrypt names, no certificate help; English', { skip }, () => {
  const first = dryRun();
  const token = first.read('secrets/hearthold_token');
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', first.dir, '--ip', '192.168.1.10', '--domain', 'maison.example.org', '--lang', 'en'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(first.read('secrets/hearthold_token'), token, 'same secret on a re-run');
  const caddy = first.read('caddy/Caddyfile');
  assert.match(caddy, /^paperless\.maison\.example\.org \{/m);
  assert.doesNotMatch(caddy, /tls internal/);
  assert.doesNotMatch(first.read('home/index.html'), /hearthold-box-root\.crt/);
  assert.match(first.read('.env'), /^PAPERLESS_OCR_LANGUAGE=eng$/m);
  assert.match(first.read('state.env'), /^URL_HEARTHOLD=https:\/\/hearthold\.maison\.example\.org\/mcp$/m);
  fs.rmSync(first.dir, { recursive: true, force: true });
});

test('compose: every image comes from the lock file, every long-running service but the stateless ones has a healthcheck', () => {
  const compose = fs.readFileSync(new URL('../box/compose.yaml', import.meta.url), 'utf8');
  const images = [...compose.matchAll(/^\s+image: (.+)$/gm)].map((m) => m[1]);
  assert.ok(images.length >= 7 && images.every((i) => /^\$\{IMG_[A-Z]+\}$/.test(i)), 'images only through IMG_* variables');
  const lock = fs.readFileSync(new URL('../box/versions.lock', import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  for (const l of lock) assert.match(l, /^[A-Z]+\s+\S+@sha256:[0-9a-f]{64}\s+# \S/, l);
  for (const svc of ['paperless-db', 'paperless-redis', 'paperless']) assert.match(compose.split(`\n  ${svc}:\n`)[1].split('\n  ')[0] + compose.split(`\n  ${svc}:\n`)[1], /healthcheck:/, svc);
});
