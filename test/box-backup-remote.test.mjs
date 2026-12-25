// Backups in a remote storage: what a person reads when it does not work, with the words of restic 0.20 as they were seen
// against real S3 and SFTP servers. And the alert when backups are made but cannot be checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const box = path.join(import.meta.dirname, '..', 'box');
const skip = process.platform !== 'linux' && 'needs Linux';

// restic answers with what the test wrote in « says » and « code »; ssh-keygen and ssh-keyscan as the real ones do.
const DOCKER = `#!/bin/bash
printf '%s\\n' "$*" >> "$T/calls"
case "$*" in
  *'-lf /keys/'*) f="\${!#}"; f="$BOX_DIR/secrets/\${f##*/}"; awk '{print "256 SHA256:" $3 " " $1 " (" $2 ")"}' "$f" ;;
  *ssh-keygen*) echo PRIVATE > "$BOX_DIR/secrets/backup_ssh_key"; echo 'ssh-ed25519 AAAAPUBLIC hearthold-box' > "$BOX_DIR/secrets/backup_ssh_key.pub" ;;
  *ssh-keyscan*) cat "$T/host" 2>/dev/null || echo 'nas ssh-ed25519 AAAAHOST' ;;
  *' backup --tag'*) [ -e "$T/lost" ] || exit 0
    for i in 1 2 3; do echo 'Save(<data/91eb20bdfc>) returned error, retrying after 5.4s: dial tcp 192.168.1.9:9000: connect: no route to host' >&2; done
    echo 'Fatal: unable to save snapshot: dial tcp 192.168.1.9:9000: connect: no route to host' >&2; exit 1 ;;
  *pg_dump*) echo '-- PostgreSQL database dump complete' ;;
  *'cat config'*) cat "$T/says" >&2; exit "$(cat "$T/code")" ;;
  'info '*) echo "$T" ;;
  *'config --services'*) echo caddy ;;
  *' ps '*) echo 'caddy|running|' ;;
esac
`;

function make({ says = '', code = 0 } = {}) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-br-')), B = path.join(T, 'box'), D = path.join(T, 'data');
  for (const d of [path.join(T, 'bin'), path.join(B, 'secrets'), path.join(B, 'home'), D]) fs.mkdirSync(d, { recursive: true });
  fs.cpSync(path.join(box, 'lib'), path.join(B, 'lib'), { recursive: true });
  // The nightly timer is written next to the test, never in the machine that runs it.
  const lib = path.join(B, 'lib/backup.sh'), sh = fs.readFileSync(lib, 'utf8'), unit = 'UNIT=/etc/systemd/system/';
  assert.ok(sh.includes(unit)); fs.writeFileSync(lib, sh.replace(unit, `UNIT=${T}/`));
  fs.writeFileSync(path.join(T, 'bin/systemctl'), '#!/bin/bash\n', { mode: 0o755 });
  fs.writeFileSync(path.join(T, 'bin/docker'), DOCKER, { mode: 0o755 });
  fs.writeFileSync(path.join(T, 'bin/id'), '#!/bin/bash\necho 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(D, '.hearthold-box'), '');
  fs.writeFileSync(path.join(B, 'state.env'), `BOX_LANG=en\nAPPS=paperless\nCAL_USER=famille\nDATA_DIR=${D}\n`);
  fs.writeFileSync(path.join(B, '.env'), 'BOX_PUBLIC=0\n');
  fs.writeFileSync(path.join(B, 'compose.yaml'), '');
  fs.writeFileSync(path.join(B, 'versions.lock'), 'RESTIC restic-image\n');
  const answer = (s, c) => { fs.writeFileSync(path.join(T, 'says'), s); fs.writeFileSync(path.join(T, 'code'), String(c)); };
  answer(says, code);
  const run = (script, ...args) => {
    const r = spawnSync('bash', [path.join(B, 'lib', script), ...args], { encoding: 'utf8', input: '', env: { ...process.env, T, BOX_DIR: B, BOX_LOCK_HELD: '1', BOX_LOCK_WAIT: '', BOX_MESSAGES: 'en', PATH: `${T}/bin:${process.env.PATH}` } });
    return { code: r.status, said: r.stdout + r.stderr };
  };
  return { T, B, answer, run, calls: () => fs.readFileSync(path.join(T, 'calls'), 'utf8'), end: () => fs.rmSync(T, { recursive: true, force: true }) };
}

test('remote storage: the reason in plain words, and nothing kept', { skip }, () => {
  const retry = (s) => `Stat(<config/>) returned error, retrying after 5.2s: Stat: ${s}\nsignal terminated received, cleaning up\nFatal: unable to open config file: context canceled\n`;
  for (const [says, expected] of [
    [retry('The request signature we calculated does not match the signature you provided. Check your key and signing method.'), /refuses these keys/],
    ['Fatal: unable to open repository: s3.getCredentials: Fatal: no credentials found.', /refuses these keys/],
    [retry('Get "http://192.168.1.9:9000/": dial tcp 192.168.1.9:9000: connect: no route to host'), /does not answer: is it on/],
    [retry('Get "https://x.invalid/": dial tcp: lookup x.invalid on 127.0.0.11:53: no such host'), /address is not known/],
    [retry('something nobody has seen yet'), /something nobody has seen yet/],
  ]) {
    const x = make({ says, code: 130 }), r = x.run('backup.sh', 'setup', '--repo', 's3:https://s.example/box', '--yes');
    assert.equal(r.code, 1); assert.match(r.said, expected); assert.match(r.said, /cannot be used\. Nothing was changed/);
    assert.match(x.calls(), /--entrypoint timeout restic-image 60 restic cat config/, 'never a silence of a quarter of an hour');
    assert.deepEqual(fs.readdirSync(path.join(x.B, 'secrets')), []);
    assert.ok(!fs.existsSync(path.join(x.B, 'backup.env')));
    x.end();
  }
});

test('SFTP: a key made by the box, shown until it is accepted, and the machine recognised after', { skip }, () => {
  const x = make({ says: 'subprocess ssh: nas@nas: Permission denied (publickey).\nFatal: unable to open repository', code: 1 });
  const setup = (repo) => x.run('backup.sh', 'setup', '--repo', repo, '--yes');
  let r = setup('sftp:nas@nas:/box');
  assert.equal(r.code, 1); assert.match(r.said, /authorized keys[\s\S]*ssh-ed25519 AAAAPUBLIC hearthold-box[\s\S]*run the same command again/);
  assert.doesNotMatch(r.said, /PRIVATE/);
  assert.deepEqual(fs.readdirSync(path.join(x.B, 'secrets')).sort(), ['backup_ssh_key', 'backup_ssh_key.pub'], 'the key stays for the next try, nothing else');
  assert.equal(fs.statSync(path.join(x.B, 'secrets/backup_ssh_key')).mode & 0o777, 0o600);
  x.answer('', 0);
  r = setup('sftp://nas@nas:2222//box');
  assert.equal(r.code, 0, r.said);
  assert.match(x.calls(), /ssh-keyscan .*-p 2222 nas/);
  assert.match(x.calls(), /StrictHostKeyChecking=yes/);
  assert.equal(x.calls().match(/-t ed25519/g).length, 1, 'the same key');
  assert.match(fs.readFileSync(path.join(x.B, 'secrets/backup_ssh_hosts'), 'utf8'), /AAAAHOST/);
  x.answer('@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@\nHost key verification failed.', 1);
  assert.match(x.run('backup.sh', 'list').said, /not the one of the first time/);
  for (const bad of ['sftp:nas/box', 'sftp:-oProxyCommand=x@nas:/box', 'sftp:nas@-oProxyCommand=x:/box', 'sftp:nas@nas:/a b']) assert.match(setup(bad).said, /for SFTP, write/, bad);
  fs.writeFileSync(path.join(x.T, 'host'), '');
  assert.match(setup('sftp:nas@nas:/box').said, /does not answer by SFTP/);
  x.end();
});

test('SFTP: another machine at the same address is never accepted without a person', { skip }, () => {
  const x = make(), kept = path.join(x.B, 'secrets/backup_ssh_hosts'), host = (s) => fs.writeFileSync(path.join(x.T, 'host'), s);
  const setup = (where = 'nas') => x.run('backup.sh', 'setup', '--repo', `sftp:nas@${where}:/box`, '--yes');
  host('# nas:22\nnas ssh-ed25519 AAAAHOST\nnas ssh-rsa AAAARSA\n');
  let r = setup();
  assert.equal(r.code, 0, r.said); assert.match(r.said, /Identity of this machine[\s\S]*SHA256:AAAAHOST \(ssh-ed25519\)/);
  const before = fs.readFileSync(kept, 'utf8');
  // The same one, its keys in another order, or with a kind of key never seen: nothing said, and nothing added.
  host('nas ssh-rsa AAAARSA\nnas ecdsa-sha2-nistp256 AAAANEW\nnas ssh-ed25519 AAAAHOST\n');
  r = setup(); assert.equal(r.code, 0, r.said); assert.doesNotMatch(r.said, /Identity|NOT the machine/); assert.equal(fs.readFileSync(kept, 'utf8'), before);
  for (const other of ['nas ssh-ed25519 AAAAOTHER\n', 'nas ssh-ed25519 AAAAHOST\nnas ssh-rsa AAAAOTHER\n', 'nas ecdsa-sha2-nistp256 AAAAOTHER\n']) {
    host(other); r = setup();
    assert.equal(r.code, 1, other); assert.match(r.said, /Before:[\s\S]*SHA256:AAAAHOST[\s\S]*Now:[\s\S]*SHA256:AAAAOTHER/); assert.match(r.said, /NOT the machine of the first time[\s\S]*in a terminal\. Nothing was changed/);
    assert.equal(fs.readFileSync(kept, 'utf8'), before); assert.ok(!fs.existsSync(kept + '.new'));
  }
  const typed = (word) => spawnSync('bash', ['-c', `{ sleep 2; echo ${word}; sleep 1; } | script -qec "bash '${x.B}/lib/backup.sh' setup --repo sftp:nas@nas:/box --yes" /dev/null`],
    { encoding: 'utf8', env: { ...process.env, T: x.T, BOX_DIR: x.B, BOX_LOCK_HELD: '1', BOX_MESSAGES: 'en', PATH: `${x.T}/bin:${process.env.PATH}` } });
  typed('oui'); assert.equal(fs.readFileSync(kept, 'utf8'), before);
  typed('remplacer'); assert.match(fs.readFileSync(kept, 'utf8'), /AAAAOTHER/);
  host('nas2 ssh-ed25519 AAAATWO\n'); r = setup('nas2'); assert.equal(r.code, 0, r.said); assert.match(r.said, /Identity of this machine/);
  host('nas ssh-ed25519 AAAATHIRD\n'); r = setup(); assert.equal(r.code, 1, 'back to the first address: still known'); assert.match(r.said, /NOT the machine/);
  x.end();
});

test('storage lost in the middle of a copy: our words for a person, those of restic for the journal', { skip }, () => {
  const x = make();
  fs.writeFileSync(path.join(x.B, 'backup.env'), 'BACKUP_REPO=s3:https://s.example/box\nBACKUP_LOCAL=\n'); fs.writeFileSync(path.join(x.T, 'lost'), '');
  const night = x.run('backup.sh', 'run');
  assert.equal(night.code, 1); assert.match(night.said, /retrying after 5\.4s[\s\S]*Fatal: unable to save/); assert.match(night.said, /does not answer: is it on, and connected\?\n.*not complete/);
  const seen = spawnSync('script', ['-qec', `bash '${x.B}/lib/backup.sh' run`, '/dev/null'], { encoding: 'utf8', input: '', env: { ...process.env, T: x.T, BOX_DIR: x.B, BOX_LOCK_HELD: '1', BOX_MESSAGES: 'en', PATH: `${x.T}/bin:${process.env.PATH}` } });
  assert.equal(seen.status, 1); assert.doesNotMatch(seen.stdout, /Save\(|Fatal|dial tcp/);
  assert.equal(seen.stdout.match(/the box tries again/g).length, 1); assert.match(seen.stdout, /is it on, and connected\?[\s\S]*not complete/);
  assert.ok(!fs.existsSync(path.join(x.B, 'backup.last')));
  x.end();
});

test('alerts: backups that are made but cannot be checked', { skip }, () => {
  const x = make(), now = Math.floor(Date.now() / 1000), days = (n) => String(now - n * 86400);
  const put = (f, s) => fs.writeFileSync(path.join(x.B, f), s);
  put('backup.env', 'BACKUP_REPO=x\n'); put('backup.last', days(0)); put('backup.checked', days(8));
  assert.doesNotMatch(x.run('alerts.sh', 'check').said, /backup/);
  put('backup.checked', days(12));
  const r = x.run('alerts.sh', 'check');
  assert.equal(r.code, 1); assert.match(r.said, /could not be checked for 12 days/);
  assert.match(fs.readFileSync(path.join(x.B, 'home/status.json'), 'utf8'), /could not be checked for 12 days/, 'on the home page too');
  put('backup.last', days(5));
  assert.match(x.run('alerts.sh', 'check').said, /no backup for 5 days/);
  assert.doesNotMatch(x.run('alerts.sh', 'check').said, /could not be checked/, 'one message is enough');
  x.end();
});
