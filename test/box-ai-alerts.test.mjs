// « box ai » and « box alerts on --phones », run for real with a Docker that only writes down what it is asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const lib = path.join(import.meta.dirname, '..', 'box', 'lib'), skip = process.platform !== 'linux' && 'needs Linux';
const KEY = 'sk-very-secret-key';
const DOCKER = `#!/bin/bash
printf '%s\\n' "$*" >> "$T/calls"
case "$*" in
  *BOX_AI=show*) cat "$T/show" ;;
  *BOX_AI=try*) cat > "$T/stdin"; [ ! -e "$T/bad" ] || { echo 'the service refused the key' >&2; exit 1; } ;;
  *BOX_AI=on*) cat "$BOX_DIR/secrets/llm_key" > "$T/key-during"; [ ! -e "$T/cut" ] || { kill -9 $PPID; exit 1; }; echo '{"new":1}' > "$BOX_DIR/hearthold/config/hearthold.json" ;;
  *BOX_AI=off*) echo '{"off":1}' > "$BOX_DIR/hearthold/config/hearthold.json" ;;
  *--force-recreate*) [ ! -e "$T/broken" ] || exit 1 ;;
  *'home alert'*) [ ! -e "$T/nobody" ] || exit 3; cat >> "$T/told"; echo >> "$T/told" ;;
  'info '*) echo "$T" ;;
  *'config --services'*) printf 'caddy\\nwallos\\n' ;;
  *' ps '*) printf 'caddy|running|\\n'; [ -e "$T/down" ] || printf 'wallos|running|\\n' ;;
esac
`;
function make() {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-ai-')), B = path.join(T, 'box'), D = path.join(T, 'my data'), bin = path.join(T, 'bin');
  for (const d of [bin, path.join(B, 'secrets'), path.join(B, 'home'), path.join(B, 'hearthold/config'), D]) fs.mkdirSync(d, { recursive: true });
  fs.cpSync(lib, path.join(B, 'lib'), { recursive: true });
  const alerts = path.join(B, 'lib/alerts.sh'), sh = fs.readFileSync(alerts, 'utf8');
  assert.ok(sh.includes('UNIT=/etc/systemd/system/') && sh.includes('exec 9> /run/') && sh.includes('[ -d /run/systemd/system ]'));
  fs.writeFileSync(alerts, sh.replace('UNIT=/etc/systemd/system/', `UNIT=${T}/`).replace('exec 9> /run/', `exec 9> ${T}/`).replace('[ -d /run/systemd/system ]', 'true'));   // never the machine of the test
  for (const [name, text] of [['systemctl', '#!/bin/bash\n'], ['docker', DOCKER], ['id', '#!/bin/bash\necho 0\n'], ['curl', '#!/bin/bash\ncat > /dev/null\n[ ! -e "$T/nonet" ] || exit 7\necho sent >> "$T/ntfy"\n']]) fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  for (const [f, text] of [['state.env', `BOX_LANG=en\nAPPS=paperless\nDATA_DIR=${D.replace(/ /g, '\\ ')}\n`], ['.env', 'BOX_PUBLIC=0\n'], ['compose.yaml', ''], ['secrets/paperless_chat_ro', 'x'], ['secrets/llm_key', ''], ['hearthold/config/hearthold.json', '{"old":1}\n']]) fs.writeFileSync(path.join(B, f), text);
  fs.writeFileSync(path.join(D, '.hearthold-box'), ''); fs.writeFileSync(path.join(T, 'show'), '');
  const env = { ...process.env, T, BOX_DIR: B, BOX_LOCK_HELD: '1', BOX_MESSAGES: 'en', PATH: `${bin}:${process.env.PATH}` };
  const read = (f) => { try { return fs.readFileSync(path.join(f.startsWith('/') ? T : B, f), 'utf8'); } catch { return null; } };
  return { T, B, read, flag: (f, on = true) => (on ? fs.writeFileSync(path.join(T, f), '') : fs.rmSync(path.join(T, f))),
    put: (f, s) => fs.writeFileSync(path.join(T, f), s),
    run: (script, ...args) => { const r = spawnSync('bash', [path.join(B, 'lib', script), ...args], { encoding: 'utf8', input: '', env }); return { code: r.status, said: r.stdout + r.stderr }; },
    typed: (script, args, lines) => spawnSync('bash', ['-c', `{ ${lines.map((l) => `sleep 0.7; printf '%s\\n' '${l}'`).join('; ')}; sleep 1.5; } | script -qec "bash '${B}/lib/${script}' ${args}" /dev/null`], { encoding: 'utf8', env }).stdout,
    end: () => fs.rmSync(T, { recursive: true, force: true }) };
}
const CFG = 'hearthold/config/hearthold.json', ON = ['on', '--url', 'https://api.example.com/v1', '--model', 'm'];

test('box ai: the key from a file reaches the trial and its file, never a command nor the screen', { skip }, () => {
  const x = make(); x.put('key', KEY + '\n');
  const r = x.run('ai.sh', ...ON, '--key-file', path.join(x.T, 'key'));
  assert.equal(r.code, 0, r.said);
  assert.equal(x.read('/stdin'), KEY); assert.equal(x.read('secrets/llm_key'), KEY);
  assert.equal(fs.statSync(path.join(x.B, 'secrets/llm_key')).mode & 0o777, 0o600);
  assert.ok(!x.read('/calls').includes(KEY)); assert.ok(!r.said.includes(KEY)); assert.match(x.read(CFG), /new/);
  assert.deepEqual(fs.readdirSync(path.join(x.B, 'secrets')).sort(), ['llm_key', 'paperless_chat_ro']); assert.deepEqual(fs.readdirSync(path.join(x.B, 'hearthold/config')), ['hearthold.json']);
  // Another address does not get the key of the first one; the same address keeps it.
  x.put('show', 'https://api.example.com/v1\nm\n0\n');
  x.run('ai.sh', 'on', '--url', 'https://other.example/v1', '--model', 'm'); assert.equal(x.read('/stdin'), '');
  fs.writeFileSync(path.join(x.B, 'secrets/llm_key'), KEY); x.run('ai.sh', ...ON); assert.equal(x.read('/stdin'), KEY);
  const off = x.run('ai.sh', 'off'); assert.equal(off.code, 0, off.said); assert.equal(x.read('secrets/llm_key'), ''); assert.match(x.read(CFG), /off/);
  x.end();
});

test('box ai: refused by the service, or Hearthold does not start: everything as before', { skip }, () => {
  const x = make(); x.put('key', KEY); fs.writeFileSync(path.join(x.B, 'secrets/llm_key'), 'before');
  x.flag('bad'); let r = x.run('ai.sh', ...ON, '--key-file', path.join(x.T, 'key'));
  assert.equal(r.code, 1); assert.match(r.said, /refused the key/); assert.equal(x.read('secrets/llm_key'), 'before'); assert.match(x.read(CFG), /old/); assert.doesNotMatch(x.read('/calls'), /recreate/);
  x.flag('bad', false); x.flag('broken'); r = x.run('ai.sh', ...ON, '--key-file', path.join(x.T, 'key'));
  assert.equal(r.code, 1); assert.match(r.said, /put back/); assert.equal(x.read('secrets/llm_key'), 'before'); assert.match(x.read(CFG), /old/);
  for (const [args, why] of [[['on', '--key', KEY], /never the key/], [['on', '--url', 'https://a:b@c.example/v1', '--model', 'm'], /no key/], [['on'], /give the address/], [['on', '--what'], /box ai/]]) {
    r = x.run('ai.sh', ...args); assert.notEqual(r.code, 0); assert.match(r.said, why); assert.ok(!r.said.includes(KEY));
  }
  x.end();
});

test('box ai: a full disk changes nothing, a cut never leaves a key with another address, « off » erases every copy', { skip }, () => {
  const x = make(), key = path.join(x.B, 'secrets/llm_key'), args = [...ON, '--key-file', path.join(x.T, 'key')]; x.put('key', KEY); fs.writeFileSync(key, 'before');
  // A copy that stops half way, as on a full disk.
  fs.writeFileSync(path.join(x.T, 'bin/cp'), '#!/bin/bash\ncase "${@: -1}" in *hearthold.json*) : > "${@: -1}"; exit 1 ;; esac\nexec /bin/cp "$@"\n', { mode: 0o755 });
  let r = x.run('ai.sh', ...args); assert.equal(r.code, 1); assert.match(r.said, /disk full/); assert.match(x.read(CFG), /old/); assert.equal(x.read('secrets/llm_key'), 'before');
  assert.deepEqual(fs.readdirSync(path.join(x.B, 'secrets')).sort(), ['llm_key', 'paperless_chat_ro']); assert.doesNotMatch(x.read('/calls'), /BOX_AI=on|recreate/); fs.rmSync(path.join(x.T, 'bin/cp'));
  x.flag('cut'); r = x.run('ai.sh', ...args); assert.notEqual(r.code, 0); assert.equal(x.read('/key-during'), '', 'no key while the address changes'); assert.match(x.read(CFG), /old/); assert.equal(x.read('secrets/llm_key'), '');
  x.flag('cut', false);
  const old = [path.join(x.B, '.update/failed-1/secrets'), path.join(x.T, 'my data/.replaced-1/box/secrets')]; for (const d of old) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'llm_key'), KEY); fs.writeFileSync(path.join(d, 'other'), 'kept'); }
  assert.equal(x.run('ai.sh', 'off').code, 0); assert.equal(spawnSync('grep', ['-rlE', 'before$|' + KEY, x.B, path.join(x.T, 'my data'), '--include=llm_key*'], { encoding: 'utf8' }).stdout, '');
  for (const d of old) assert.equal(fs.readFileSync(path.join(d, 'other'), 'utf8'), 'kept');
  x.end();
});

test('box alerts on --phones --to: an address that fails tells no phone', { skip }, () => {
  const x = make(), on = ['on', '--phones', '--to', 'https://ntfy.sh/topic'];
  x.flag('nonet'); let r = x.run('alerts.sh', ...on); assert.equal(r.code, 1); assert.match(r.said, /nothing was changed/); assert.equal(x.read('/told'), null); assert.equal(x.read('alerts.phones'), null);
  x.flag('nonet', false); x.flag('nobody'); r = x.run('alerts.sh', ...on); assert.equal(r.code, 1); assert.match(r.said, /on at this address, but no phone/); assert.equal(x.read('alerts.phones'), null); assert.ok(x.read('secrets/alert_url'));
  x.flag('nobody', false); assert.equal(x.run('alerts.sh', ...on).code, 0); assert.notEqual(x.read('alerts.phones'), null);
  x.end();
});

test('box ai: typed on a terminal, the key is not shown, and « at home » is only what the person says', { skip }, () => {
  const x = make();
  let seen = x.typed('ai.sh', 'on', ['http://192.168.1.20:11434/v1', 'm', KEY, 'y']);
  assert.match(seen, /not shown/); assert.ok(!seen.includes(KEY), seen); assert.equal(x.read('/stdin'), KEY); assert.match(x.read('/calls'), /BOX_AI=on .*BOX_AI_HOME=1/);
  seen = x.typed('ai.sh', 'on', ['http://192.168.1.20:11434/v1', 'm', '', '']);
  assert.match(x.read('/calls').trim().split('\n').filter((l) => l.includes('BOX_AI=on')).at(-1), /BOX_AI_HOME=0/); assert.match(seen, /What leaves/);
  x.end();
});

test('box alerts on --phones: told once, tried again when nobody could be told, and together with ntfy', { skip }, () => {
  const x = make(), told = () => (x.read('/told') || '').split('\n').filter(Boolean), ntfy = () => (x.read('/ntfy') || '').split('\n').filter(Boolean).length;
  x.flag('nobody'); let r = x.run('alerts.sh', 'on', '--phones');
  assert.equal(r.code, 1); assert.match(r.said, /no phone could be told/); assert.equal(x.read('alerts.phones'), null);
  x.flag('nobody', false); r = x.run('alerts.sh', 'on', '--phones');
  assert.equal(r.code, 0, r.said); assert.equal(told().length, 1); assert.match(r.said, /this way stops too/);
  x.flag('down'); x.run('alerts.sh', 'watch'); assert.equal(told().length, 1, 'not before it lasts');
  x.flag('nobody'); assert.notEqual(x.run('alerts.sh', 'watch').code, 0); assert.doesNotMatch(x.read('alerts.state'), /^sent app/m, 'nobody told: not marked as told');
  x.flag('nobody', false); x.run('alerts.sh', 'watch'); x.run('alerts.sh', 'watch');
  assert.equal(told().length, 2); assert.match(told()[1], /wallos does not work/);
  x.flag('down', false); x.run('alerts.sh', 'watch'); assert.match(told()[2], /All is well again/);
  // Both ways: one that fails does not stop the other, nor makes it repeat.
  r = x.run('alerts.sh', 'on', '--to', 'https://ntfy.sh/topic'); assert.equal(r.code, 0, r.said); assert.notEqual(x.read('alerts.phones'), null); assert.equal(ntfy(), 1);
  x.flag('down'); x.flag('nobody'); for (let i = 0; i < 3; i++) x.run('alerts.sh', 'watch');
  assert.equal(ntfy(), 2); assert.equal(told().length, 3);
  x.flag('nobody', false); x.flag('nonet'); assert.equal(x.run('alerts.sh', 'test').code, 0); assert.equal(told().length, 4);
  x.flag('nobody'); assert.equal(x.run('alerts.sh', 'test').code, 1);
  x.run('alerts.sh', 'off'); assert.equal(x.read('alerts.phones'), null); assert.match(x.run('alerts.sh', 'test').said, /alerts are off/);
  x.end();
});
