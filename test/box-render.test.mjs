import { test } from 'node:test';
import { parseHome } from '../src/home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../box/install.sh', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
process.env.BOX_MESSAGES = 'en';    // messages are read here in English, whatever the language of the box
const bash = spawnSync('bash', ['--version']);
const skip = bash.error ? 'bash not available' : false;
// Git Bash on Windows wants /c/... paths
const tmp = (p) => (process.platform === 'win32' ? p.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/') : p);

function dryRun(...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', ...args], { encoding: 'utf8', env: { ...process.env, LANG: 'fr_FR.UTF-8' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  return { dir, read, out: r.stdout };
}

test('dry run: every file of the box, images pinned by digest, no secret outside secrets/', { skip }, () => {
  const { dir, read } = dryRun();
  const env = read('.env');
  for (const name of ['CADDY', 'POSTGRES', 'REDIS', 'PAPERLESS', 'TIKA', 'GOTENBERG', 'RADICALE', 'ACTUAL', 'WALLOS', 'VAULTWARDEN', 'ADGUARD', 'TAILSCALE', 'IMMICH', 'IMMICHML', 'IMMICHDB', 'VALKEY', 'HEARTHOLD']) assert.match(env, new RegExp(`^IMG_${name}=\\S+@sha256:[0-9a-f]{64}$`, 'm'), name);
  assert.match(env, /^PAPERLESS_URL=https:\/\/192\.168\.1\.10:8443$/m);
  assert.match(env, /^PAPERLESS_OCR_LANGUAGE=fra\+eng$/m);
  assert.match(env, /^PAPERLESS_ALLOWED_HOSTS=192\.168\.1\.10,paperless,localhost$/m);
  const secrets = fs.readdirSync(path.join(dir, 'secrets'));
  assert.deepEqual(secrets.sort(), ['actual_password', 'hearthold_token', 'immich_api_key', 'immich_db_password', 'immich_password', 'llm_key', 'paperless_admin_password', 'paperless_chat_ro', 'paperless_db_password', 'paperless_deposit', 'paperless_secret_key', 'radicale_family_password', 'radicale_hearthold_password', 'vaultwarden_admin_token']);
  assert.match(env, /^COMPOSE_PROFILES=paperless,radicale,actual,wallos,vaultwarden,immich$/m);
  const values = secrets.map((s) => read(`secrets/${s}`)).filter(Boolean);
  assert.ok(values.every((v) => v.length >= 24), 'long random secrets');
  for (const f of ['.env', 'state.env', 'caddy/Caddyfile', 'home/index.html', 'hearthold/extra.json', 'compose.yaml']) for (const v of values) assert.ok(!read(f).includes(v), `no secret in ${f}`);
  if (process.platform !== 'win32') for (const s of secrets) assert.equal(fs.statSync(path.join(dir, 'secrets', s)).mode & 0o777, 0o600);
  const caddy = read('caddy/Caddyfile');
  assert.match(caddy, /^\(local_only\) \{\n\t@outside not remote_ip private_ranges\n\tabort @outside\n\}/m);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8443 \{\n\timport local_only\n\ttls internal\n(?:\trequest_header Cookie .*\n)*\treverse_proxy paperless:8000/);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8444 \{\n\timport local_only\n\ttls internal\n(?:\trequest_header Cookie .*\n)*\treverse_proxy hearthold:8765/);
  assert.equal(caddy.match(/import local_only/g).length, 8, 'every site is local only');
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8445 \{\n\timport local_only\n\ttls internal\n(?:\trequest_header Cookie .*\n)*\treverse_proxy radicale:5232/);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8446 \{[^}]*reverse_proxy actual:5006/);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8447 \{[^}]*reverse_proxy wallos:80/);
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8449 \{[^}]*@admin path \/admin \/admin\/\*\n\trespond @admin 404\n(?:\trequest_header Cookie .*\n)*\treverse_proxy vaultwarden:80/);
  assert.equal(caddy.match(/@admin path/g).length, 1, 'only for Vaultwarden');
  assert.match(caddy, /@authority path \/hearthold-box-root\.crt\n\theader @authority Content-Type application\/x-x509-ca-cert\n/, 'Caddy gives this file no type by itself: Safari would show it as text');
  assert.match(env, /^URL_VAULTWARDEN=https:\/\/192\.168\.1\.10:8449$/m);
  const extra = JSON.parse(read('hearthold/extra.json'));
  assert.deepEqual(Object.keys(extra), ['paperless', 'caldav', 'actual', 'wallos', 'immich', 'pdf', 'home'], 'passwords are never linked to Hearthold');
  assert.equal(extra.home.enabled, true); assert.equal(extra.home.public_url, 'https://192.168.1.10:8444');
  assert.deepEqual(extra.home.links.map((l) => `${l.name} ${l.url.slice(-4)}`), ['Papiers 8443', 'Budget 8446', 'Abonnements 8447', 'Photos 8448', 'Coffre 8449']);
  parseHome(extra.home); assert.equal(extra.home.notifications, true); assert.equal(extra.home.assistant, undefined, 'no AI until it is chosen');
  assert.equal(extra.caldav.url, 'http://radicale:5232/famille/');
  assert.equal(extra.caldav.username, 'hearthold');
  assert.equal(extra.caldav.write, false);
  assert.equal(extra.actual.files, '/actual/user-files');
  assert.equal(extra.wallos.db, '/wallos/wallos.db');
  assert.match(caddy, /https:\/\/192\.168\.1\.10:8448 \{[^}]*reverse_proxy immich:2283/);
  assert.deepEqual(extra.immich, { url: 'http://immich:2283', public_url: 'https://192.168.1.10:8448' });
  const users = read('radicale/users');
  assert.match(users, /^famille:\S{20,}\nhearthold:\S{40,}\n$/, 'household account and read-only account');
  assert.match(read('radicale/rights'), /^\[hearthold\]\nuser: hearthold\ncollection: \.\*\npermissions: Rr$/m, 'Hearthold only reads');
  const home = read('home/index.html');
  assert.match(home, /guest-sheet.html\?lang=fr/); assert.match(read('home/guest-sheet.html'), /Content-Security-Policy/);
  assert.match(home, /sudo box secrets show agenda/);
  assert.match(home, /fetch\('status\.json'/, 'the state of the box');
  assert.match(home, /href="https:\/\/192\.168\.1\.10:8444\/home\/"/);
  assert.match(home, /href="https:\/\/192\.168\.1\.10:8443"/);
  assert.match(home, /hearthold-box-root\.crt/);
  // The certificate: the device that reads the page comes first, open; the others stay there, closed.
  const script = home.match(/<script>\n(\/\* The device[\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(script, /fetch|XMLHttp|sendBeacon|src/, 'nothing is sent');
  for (const [userAgent, maxTouchPoints, device] of [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 0, 'windows'], ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36', 10, 'windows'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36', 5, 'android'], ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1', 5, 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15', 5, 'ios'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15', 0, 'mac'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 0, 'linux'], ['something else', 0, null]]) {
    let first = null; const seen = {};
    let saved = true;
    const document = { querySelector: (q) => (seen[q] = { parentNode: { prepend: (e) => { first = e; } } }), getElementById: (id) => { assert.equal(id, 'crt'); return { removeAttribute: (n) => { assert.equal(n, 'download'); saved = false; } }; } };
    new Function('navigator', 'document', script)({ userAgent, maxTouchPoints }, document);
    assert.equal(saved, device !== 'ios', 'Safari opens the certificate, the others save it');
    assert.deepEqual(Object.keys(seen), device ? [`[data-device=${device}]`] : [], userAgent);
    if (device) { assert.equal(first.open, true); assert.ok(home.includes(`data-device="${device}"`)); }
  }
  assert.match(home, /sudo box backup setup/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dry run again: secrets kept; with a domain: Let\'s Encrypt names, no certificate help; English', { skip }, () => {
  const first = dryRun();
  const token = first.read('secrets/hearthold_token');
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(first.dir), '--ip', '192.168.1.10', '--domain', 'maison.example.org', '--lang', 'en'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(first.read('secrets/hearthold_token'), token, 'same secret on a re-run');
  const caddy = first.read('caddy/Caddyfile');
  assert.match(caddy, /^paperless\.maison\.example\.org \{\n\timport local_only\n/m);
  assert.equal(caddy.match(/import local_only/g).length, 8, 'local network only, even with a domain');
  assert.match(caddy, /^cal\.maison\.example\.org \{\n\timport local_only\n\treverse_proxy radicale:5232/m);
  assert.doesNotMatch(caddy, /tls internal/);
  assert.doesNotMatch(first.read('home/index.html'), /hearthold-box-root\.crt/);
  assert.match(first.read('.env'), /^PAPERLESS_OCR_LANGUAGE=eng$/m);
  assert.match(first.read('state.env'), /^URL_HEARTHOLD=https:\/\/hearthold\.maison\.example\.org\/mcp$/m);
  fs.rmSync(first.dir, { recursive: true, force: true });
});

test('compose: every image comes from the lock file, every long-running service but the stateless ones has a healthcheck', () => {
  const compose = fs.readFileSync(new URL('../box/compose.yaml', import.meta.url), 'utf8');
  const images = [...compose.matchAll(/^\s+image: (.+)$/gm)].map((m) => m[1]);
  assert.ok(images.length >= 14 && images.every((i) => /^\$\{IMG_[A-Z]+\}$/.test(i)), 'images only through IMG_* variables');
  const lock = fs.readFileSync(new URL('../box/versions.lock', import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  for (const l of lock) assert.match(l, /^[A-Z]+\s+\S+@sha256:[0-9a-f]{64}\s+# \S/, l);
  for (const svc of ['paperless-db', 'paperless-redis', 'paperless']) assert.match(compose.split(`\n  ${svc}:\n`)[1].split('\n  ')[0] + compose.split(`\n  ${svc}:\n`)[1], /healthcheck:/, svc);
});

test('--public opens every site to all, with a warning; malformed --ip, --domain and folders are refused', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  const run = (...a) => spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), ...a], { encoding: 'utf8' });
  let r = run('--ip', '192.168.1.10', '--domain', 'Maison.Example.org', '--public');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--public: every application but the administration of AdGuard will answer anyone/);
  const caddy = fs.readFileSync(path.join(dir, 'caddy/Caddyfile'), 'utf8');
  assert.doesNotMatch(caddy, /local_only/);
  assert.match(caddy, /^maison\.example\.org \{/m, 'domain lower-cased');
  for (const [args, msg] of [[['--ip', '192.168.1.300'], /IPv4 address is expected/], [['--ip', '10.0.0.1"><script>'], /IPv4 address is expected/],
    [['--ip', '192.168.1.10', '--domain', 'evil.org {\n}'], /domain name is expected/], [['--ip', '192.168.1.10', '--domain', 'localhost'], /domain name is expected/]]) {
    r = run(...args);
    assert.notEqual(r.status, 0, args.join(' '));
    assert.match(r.stderr, msg);
  }
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  fs.writeFileSync(path.join(other, 'not-ours.txt'), 'x');
  r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(other), '--ip', '192.168.1.10'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already holds files not made by the box/);
  // An installation stopped early leaves its secrets, and maybe some files: the next one goes on.
  fs.rmSync(path.join(other, 'not-ours.txt')); fs.mkdirSync(path.join(other, 'secrets'));
  fs.writeFileSync(path.join(other, 'secrets', 'paperless_db_password'), 'x\n'); fs.writeFileSync(path.join(other, 'avahi-daemon.conf.before'), '');
  fs.writeFileSync(path.join(other, 'compose.yaml'), '');   // cut while the files were written
  r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(other), '--ip', '192.168.1.10'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', 'relative/dir', '--ip', '192.168.1.10'], { encoding: 'utf8' });
  assert.match(r.stderr, /absolute path/);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

test('--apps: only the chosen applications, Paperless always', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  let r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', '--apps', 'actual'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  assert.match(read('.env'), /^COMPOSE_PROFILES=paperless,actual$/m);
  assert.deepEqual(Object.keys(JSON.parse(read('hearthold/extra.json'))), ['paperless', 'actual', 'pdf', 'home']);
  assert.deepEqual(JSON.parse(read('hearthold/extra.json')).home.links.map((l) => l.url.slice(-4)), ['8443', '8446'], 'links to the installed applications only');
  assert.doesNotMatch(read('caddy/Caddyfile'), /reverse_proxy (radicale|wallos|immich|vaultwarden|adguard)/);
  assert.doesNotMatch(read('home/index.html'), /Calendars|Subscriptions|Photos/);
  r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', '--apps', 'none'], { encoding: 'utf8' });
  assert.match(read('.env'), /^COMPOSE_PROFILES=paperless$/m);
  r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', '--apps', 'jellyfin'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unknown application « jellyfin »/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ports: only those of the applications chosen, only 80 and 443 with a domain', { skip }, () => {
  const ports = (...a) => { const { dir, read } = dryRun(...a); const c = read('compose.yaml'); fs.rmSync(dir, { recursive: true, force: true });
    assert.match(c, /\n {4}volumes:\n {6}- \.\/caddy\/Caddyfile/, 'the rest of the file is kept'); return [...c.matchAll(/"\$\{BOX_BIND:-\$\{BOX_LISTEN:-\$\{BOX_IP\}\}\}:(\d+):\1"/g)].map((m) => +m[1]); };
  assert.deepEqual(ports(), [80, 443, 8443, 8444, 8445, 8446, 8447, 8448, 8449]);
  assert.deepEqual(ports('--apps', 'actual'), [80, 443, 8443, 8444, 8446]);
  assert.deepEqual(ports('--apps', 'adguard'), [80, 443, 8443, 8444, 8450]);
  assert.deepEqual(ports('--domain', 'maison.example.org'), [80, 443]);
});

test('--name: the box answers to its name and to its address, everything it writes uses the name', { skip }, () => {
  const { dir, read } = dryRun('--name', 'Maison.local', '--apps', 'wallos,vaultwarden');
  const caddy = read('caddy/Caddyfile');
  assert.match(caddy, /^https:\/\/192\.168\.1\.10:443, https:\/\/maison\.local:443, https:\/\/localhost:443 \{$/m);
  for (const p of [8443, 8444, 8447, 8449]) assert.ok(caddy.includes(`https://192.168.1.10:${p}, https://maison.local:${p} {`), String(p));
  assert.match(read('.env'), /^BOX_LISTEN=0\.0\.0\.0$/m);
  assert.match(read('.env'), /^PAPERLESS_ALLOWED_HOSTS=maison\.local,192\.168\.1\.10,paperless,localhost$/m);
  assert.match(read('.env'), /^PAPERLESS_TRUSTED_ORIGINS=https:\/\/192\.168\.1\.10:8443$/m, 'signing in by the address');
  assert.match(read('.env'), /^URL_VAULTWARDEN=https:\/\/maison\.local:8449$/m);
  assert.match(read('home/index.html'), /href="https:\/\/maison\.local:8443"/);
  assert.doesNotMatch(read('home/index.html'), /DHCP/, 'no address to reserve');
  fs.rmSync(dir, { recursive: true, force: true });
  for (const bad of ['a b', 'localhost', '-x', 'a.b']) assert.notEqual(spawnSync('bash', [SCRIPT, '--dry-run', '--yes', '--ip', '192.168.1.10', '--name', bad], { encoding: 'utf8' }).status, 0, bad);
});

test('Tailscale: only when asked for, no privilege, the address of the box only, away from the applications', { skip }, () => {
  const { dir, read } = dryRun('--apps', 'tailscale');
  assert.match(read('.env'), /^COMPOSE_PROFILES=paperless,tailscale$/m);
  assert.doesNotMatch(read('caddy/Caddyfile'), /tailscale/);
  const block = read('compose.yaml').match(/\n {2}tailscale:\n(?: {4}.*\n)+/)[0];
  for (const l of ['cap_drop: [ALL]', 'networks: [remote]', 'TS_ROUTES: ${BOX_IP}/32', 'TS_USERSPACE: "true"', 'TS_BOOT_TIMEOUT: 24h']) assert.ok(block.includes(l), l);
  assert.doesNotMatch(block, /ports:|devices:|cap_add|privileged/);
  assert.equal(read('compose.yaml').match(/networks: \[[^\]]*remote/g).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AdGuard: only when asked for', { skip }, () => {
  const { dir, read } = dryRun('--apps', 'radicale,adguard');
  assert.match(read('.env'), /^COMPOSE_PROFILES=paperless,radicale,adguard$/m);
  assert.match(read('caddy/Caddyfile'), /https:\/\/192\.168\.1\.10:8450 \{\n\timport local_only\n\ttls internal\n(?:\trequest_header Cookie .*\n)*\treverse_proxy adguard:80/);
  assert.match(read('home/index.html'), /sudo box secrets show dns/);
  assert.ok(read('secrets/adguard_password').length >= 24);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('run again without options: the settings of the box are kept; --local, --domain none and --apps change them', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const run = (...a) => { const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', ...a], { encoding: 'utf8', env: { ...process.env, LANG: 'fr_FR.UTF-8' } }); assert.equal(r.status, 0, r.stderr); };
  run('--data-dir', '/srv/family papers', '--domain', 'maison.example.org', '--lang', 'en', '--apps', 'actual', '--public');
  const files = ['.env', 'caddy/Caddyfile', 'home/index.html'];
  const before = files.map(read);
  run();
  assert.deepEqual(files.map(read), before);
  assert.match(read('.env'), /^DATA_DIR=\/srv\/family papers$/m);
  // Installed by a version that did not write BOX_PUBLIC: the Caddyfile tells.
  fs.writeFileSync(path.join(dir, '.env'), read('.env').replace(/^BOX_PUBLIC=.*\n/m, ''));
  run();
  assert.deepEqual(files.map(read), before);
  const sourced = spawnSync('bash', ['-c', '. "$1/state.env" && printf %s "$DATA_DIR"', '-', tmp(dir)], { encoding: 'utf8' });
  assert.equal(sourced.stdout, '/srv/family papers', sourced.stderr);
  run('--local');
  assert.match(read('caddy/Caddyfile'), /import local_only/);
  assert.match(read('.env'), /^BOX_DOMAIN=maison\.example\.org$/m);
  run('--lang', 'fr', '--apps', 'radicale,actual');
  assert.match(read('.env'), /^BOX_LANG=fr$/m);
  assert.match(read('state.env'), /^CAL_USER=family$/m);
  assert.match(read('radicale/users'), /^family:/m, 'the household account keeps its name in another language');
  assert.doesNotMatch(read('radicale/users'), /^famille:/m);
  run('--domain', 'none', '--apps', 'none');
  assert.match(read('.env'), /^BOX_DOMAIN=$/m);
  assert.match(read('.env'), /^COMPOSE_PROFILES=paperless$/m);
  assert.match(read('.env'), /^BOX_PUBLIC=0$/m);
  const bad = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', '--data-dir', '/srv/a$b'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /are not accepted/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dry run: a link in hearthold/ is refused, what it points to is neither read nor written', { skip: skip || (process.platform === 'win32' && 'no symbolic links on Windows') }, () => {
  const { dir } = dryRun();
  const target = path.join(dir, 'outside'), extra = path.join(dir, 'hearthold', 'extra.json');
  fs.writeFileSync(target, 'keep', { mode: 0o600 });
  fs.renameSync(extra, extra + '.old'); fs.symlinkSync(target, extra);
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', dir, '--ip', '192.168.1.10'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /is not a plain file/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep'); assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(path.join(dir, 'hearthold', 'written.json')));
});

test('dry run: --public opens the applications, never the administration of AdGuard', { skip }, () => {
  const { read, out } = dryRun('--public', '--apps', 'wallos,adguard');
  const caddy = read('caddy/Caddyfile');
  assert.equal(caddy.match(/^\timport local_only$/gm).length, 1);
  assert.match(caddy, /:8450 \{\n\timport local_only\n\ttls internal\n(?:\trequest_header Cookie .*\n)*\treverse_proxy adguard:80/);
  assert.match(caddy, /^\(local_only\) \{/m);
  assert.ok(out);
  assert.doesNotMatch(dryRun('--public', '--apps', 'wallos').read('caddy/Caddyfile'), /local_only/);
});

test('one address for all the applications: each receives its own session cookies only', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  const r = spawnSync('bash', [SCRIPT, '--dry-run', '--install-dir', tmp(dir), '--ip', '192.168.1.10', '--apps', 'radicale,actual,wallos,immich,vaultwarden,adguard'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const sites = [...fs.readFileSync(path.join(dir, 'caddy/Caddyfile'), 'utf8').matchAll(/request_header Cookie "\(\^\|;\\s\*\)\((.*)\)=\[\^;\]\*" ""\n\trequest_header Cookie "\^;\\s\*" ""\n\treverse_proxy ([a-z]+):/g)];
  assert.equal(sites.length, 8);
  const sent = { paperless: ['sessionid', 'csrftoken'], hearthold: ['__Secure-hearthold_home'], immich: ['immich_access_token'], wallos: ['PHPSESSID', 'wallos_login'], adguard: ['agh_session'], radicale: [], actual: [], vaultwarden: [] };
  const all = Object.values(sent).flat();
  for (const [, others, app] of sites) {
    const left = [...all, 'theme', 'mysessionid'].map((c) => `${c}=1`).join('; ').replace(new RegExp(`(^|;\\s*)(${others})=[^;]*`, 'g'), '').replace(/^;\s*/, '').split('; ').map((c) => c.slice(0, -2));
    assert.deepEqual(left, [...all.filter((c) => sent[app].includes(c)), 'theme', 'mysessionid'], app);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pages read at the same time by Paperless: as many as the cores and the memory allow, at least one', { skip }, () => {
  const f = fs.readFileSync(SCRIPT, 'utf8').match(/^enabled\(\).*$/m)[0] + '\n' + fs.readFileSync(SCRIPT, 'utf8').match(/^ocr_tasks\(\)[^]*?^}/m)[0];
  const n = (apps, cores, mb) => Number(spawnSync('bash', ['-c', `set -eu; APPS='${apps}'; ${f}\nocr_tasks ${cores} ${mb}`], { encoding: 'utf8' }).stdout);
  for (const [cores, mb, want] of [[2, 1900, 1], [2, 2979, 2], [4, 2979, 3], [16, 2979, 3], [16, 3900, 6], [4, 7800, 4], [1, 16000, 1]]) assert.equal(n('paperless', cores, mb), want, `${cores} cores, ${mb} MB`);
  for (const [cores, mb, want] of [[4, 5800, 2], [4, 7800, 4], [16, 7800, 9], [16, 15955, 16]]) assert.equal(n('paperless immich', cores, mb), want, `photos, ${cores} cores, ${mb} MB`);
  const { dir, read } = dryRun(); assert.match(read('.env'), /^PAPERLESS_OCR_TASKS=[1-9]\d*$/m); fs.rmSync(dir, { recursive: true, force: true });
});

const lib = (name) => new URL(`../box/lib/${name}`, import.meta.url).pathname;
const sh = (code) => spawnSync('bash', ['-c', code], { encoding: 'utf8', env: { ...process.env, BOX_MESSAGES: 'en' } });

test('disk of the backups: one still plugged in is never closed, one that is gone is opened again', { skip }, () => {
  const run = (found, block) => sh(`set -eu; . '${lib('i18n.sh')}'; . '${lib('disk.sh')}'
    findmnt() { ${found}; }; is_block() { ${block}; }; umount() { echo "umount $*"; }; mount() { echo "mount $*"; }
    BACKUP_LOCAL=1 BACKUP_MOUNT=/home BACKUP_REPO=/nowhere; mount_again`).stdout;
  assert.equal(run('echo /dev/sda2', 'true'), '');
  assert.equal(run('echo nas:/share', 'false'), '');
  assert.equal(run('echo /dev/sdb1', 'false'), 'umount -l /home\nmount /home\n');
  assert.equal(run('return 1', 'false'), 'mount /home\n');
});

test('a disk that cannot be read is not said to be empty, nor formatted', { skip }, () => {
  const f = fs.readFileSync(lib('disk.sh'), 'utf8').match(/^format_disk\(\)[^]*?^}/m)[0].replace('[ -t 0 ]', 'true');
  const r = sh(`set -eu; . '${lib('i18n.sh')}'; . '${lib('disk.sh')}'; die() { echo "$1"; exit 1; }; mkfs.ext4() { echo FORMATTED; }; ${f}\nformat_disk /dev/none 2000000000 x </dev/null`);
  assert.match(r.stdout, /cannot be read/); assert.doesNotMatch(r.stdout, /looks empty|FORMATTED/); assert.notEqual(r.status, 0);
});

test('new address of a box with a name: said only when AdGuard or Tailscale keep the former one', { skip }, () => {
  const src = fs.readFileSync(new URL('../box/box', import.meta.url), 'utf8').match(/^check_address\(\)[^]*?^}/m)[0];
  const run = (name, apps) => sh(`set -eu; . '${lib('i18n.sh')}'; ip() { if [ "$2" = -o ]; then echo '2: eth0 inet 192.168.1.20/24 x'; else echo '1.1.1.1 src 192.168.1.20 uid 0'; fi; }
    env_of() { case $1 in BOX_IP) echo 192.168.1.10 ;; BOX_NAME) echo '${name}' ;; COMPOSE_PROFILES) echo '${apps}' ;; esac; }\n${src}\ncheck_address`);
  assert.equal(run('maison', 'paperless,wallos').stderr, '');
  assert.match(run('maison', 'paperless,adguard').stderr, /new address \(192\.168\.1\.20, before: 192\.168\.1\.10\).*maison\.local/);
  assert.match(run('', 'paperless').stderr, /no longer an address/);
});

test('--name: a name refused stops before any setting is written, and never stops a box that has it already', { skip }, () => {
  const src = fs.readFileSync(SCRIPT, 'utf8'), main = src.match(/^main\(\)[^]*?^}/m)[0];
  const at = (s) => main.lastIndexOf(`\n  ${s}`);
  assert.ok(at('announce ') > 0 && at('announce ') < at('secrets\n') && at('secrets\n') < at('render\n'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avahi-')), conf = path.join(dir, 'conf').replaceAll('\\', '/');
  const f = src.match(/^announce\(\)[^]*?^}/m)[0].replace('/etc/avahi/avahi-daemon.conf', conf);
  const run = (before, state, got) => { fs.writeFileSync(conf, before); return sh(`set -euo pipefail; . '${lib('i18n.sh')}'; INSTALL_DIR='${dir}/box'; LOCAL_NAME=maison; BOX_IP=192.168.1.10
    avahi-daemon() { :; }; sleep() { :; }; systemctl() { ${state === '' ? 'return 1' : ':'}; }; busctl() { case "$*" in *GetState) echo '${state}' ;; *) echo 's "${got}"' ;; esac; }
    ${f}\nannounce`); };
  const fresh = '[server]\n#host-name=foo\n[publish]\n', named = '[server]\nhost-name=maison\n[publish]\n';
  assert.equal(run(fresh, 'i 2', 'maison').status, 0); assert.match(fs.readFileSync(conf, 'utf8'), /^host-name=maison$/m);
  assert.ok(fs.existsSync(path.join(dir, 'box', 'avahi-daemon.conf.before'))); fs.rmSync(path.join(dir, 'box'), { recursive: true });
  for (const [state, got] of [['i 2', 'maison-2'], ['', '']]) {
    const r = run(fresh, state, got); assert.notEqual(r.status, 0); assert.match(r.stderr, /did not take the name/); assert.equal(fs.readFileSync(conf, 'utf8'), fresh);
    assert.ok(!fs.existsSync(path.join(dir, 'box')), 'nothing left that would refuse the next try');
    const kept = run(named, state, got); assert.equal(kept.status, 0, kept.stderr); assert.match(kept.stderr, /WARNING/); fs.rmSync(path.join(dir, 'box'), { recursive: true });
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// Pieces of install.sh, run alone with what surrounds them replaced.
const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r/g, '');
const piece = (name) => source.match(new RegExp(`^${name}\\(\\) \\{.*\\}$`, 'm'))?.[0] ?? source.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?\\n\\}$`, 'm'))[0];
const run = (code) => spawnSync('bash', ['-c', `set -euo pipefail; t() { printf -- "$@"; }; say() { t "$@"; echo; }; step() { :; }; die() { say "$@" >&2; exit 1; }\n${code}`], { encoding: 'utf8' });

test('installation: a command that fails with its own code ends in 1, with what to do; Ctrl+C and refusals as they were', { skip }, () => {
  for (const [code, end] of [[0, 0], [1, 1], [2, 2], [130, 130], [6, 1], [100, 1], [127, 1], [137, 1]]) {
    const r = run(`CLOSED=0 PENDING=0\n${piece('closed_notice')}\ntrap closed_notice EXIT\n(exit ${code})`);
    assert.equal(r.status, end, `code ${code}`); assert.equal(/run the same command again/.test(r.stderr), code !== end, `code ${code}: ${r.stderr}`);
  }
});

test('installation: Docker that cannot be installed is said in plain words, whichever command fails', { skip: skip || !fs.existsSync('/etc/os-release') }, () => {
  for (const bad of ['update', 'install -y ca-certificates', 'nothing']) {
    const r = run(`apt-get() { [ "$DEBIAN_FRONTEND" = noninteractive ] || exit 9; case "$*" in *"${bad}"*) return 100 ;; esac; }; curl() { return 6; }; install() { :; }\n${piece('docker_failed')}\n${piece('install_docker')}\ninstall_docker`);
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /^Docker could not be installed: .*run the same command again$/m);
  }
});
