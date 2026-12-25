// Trial: does this version of immich-go bring a Google export into the version of Immich the box pins?
//   node box/test/immich-go.mjs IMMICH_GO TAKEOUT_DIR EXPECTED.json      (an empty Immich on :2283)
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const [bin, dir, expected] = process.argv.slice(2), want = JSON.parse(fs.readFileSync(expected, 'utf8')), base = 'http://127.0.0.1:2283';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let auth = {}, bad = 0;
async function api(method, where, body) {
  const r = await fetch(`${base}/api${where}`, { method, headers: { 'Content-Type': 'application/json', ...auth }, body: body && JSON.stringify(body) }), t = await r.text();
  if (!r.ok) throw new Error(`${method} ${where}: HTTP ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const check = (what, ok, seen) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok && seen === undefined ? '' : `: ${JSON.stringify(seen)}`}`); };

const me = { email: 'trial@example.com', password: 'only-for-this-trial', name: 'Trial' };
await api('POST', '/auth/admin-sign-up', me);
auth = { Authorization: `Bearer ${(await api('POST', '/auth/login', me)).accessToken}` };
// The permissions of its documentation, without asset.delete nor the ones of the administrator.
const key = await api('POST', '/api-keys', { name: 'import', permissions: ['asset.read', 'asset.statistics', 'asset.update', 'asset.upload', 'asset.copy', 'asset.download', 'album.create', 'album.read', 'albumAsset.create', 'server.about', 'user.read', 'tag.create', 'tag.read', 'tag.asset', 'stack.create'] });

function run(label, more = [], cut = 0) {
  return new Promise((resolve) => {
    console.log(`\n=== ${label}`);
    const zips = fs.readdirSync(dir).filter((f) => f.endsWith('.zip')).sort().map((f) => `${dir}/${f}`);
    const log = `${dir}/log-${Date.now()}.txt`;
    const p = spawn(bin, ['upload', 'from-google-photos', `--log-file=${log}`, `--server=${base}`, `--api-key=${key.secret}`, '--no-ui', '--pause-immich-jobs=false', '--concurrent-tasks=2', ...more, ...zips], { stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '', over = false;
    for (const s of [p.stdout, p.stderr]) s.on('data', (b) => { said += b; });
    p.on('close', (code, signal) => { over = true; const lines = said.replaceAll(key.secret, '***').split(/[\r\n]+/).filter(Boolean); console.log(lines.slice(-60).join('\n')); console.log(`exit ${code} ${signal ?? ''}`); resolve({ code, signal, said: said + (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '') }); });
    if (cut) (async () => { while (!over) { if ((await api('GET', '/assets/statistics')).total >= cut) return p.kill('SIGKILL'); await wait(50); } })();
  });
}
async function assets(visibility) {
  const all = [];
  for (let page = 1; page;) { const r = await api('POST', '/search/metadata', { page, size: 500, visibility, withExif: true }); all.push(...r.assets.items); page = Number(r.assets.nextPage) || 0; }
  return all;
}
const everything = async () => [...await assets('timeline'), ...await assets('archive')];
const names = (l) => l.map((a) => a.originalFileName.normalize('NFC')).sort();

const cut = await run('cut on the way (kill -9)', [], 40), partial = await everything();
check('the first run was really cut', cut.signal === 'SIGKILL' && partial.length > 0 && partial.length < want.files - 10, partial.length);
const again = await run('the same command again');
let all = await everything(); const left = [...want.trashed, ...want.withoutSidecar];
check('exit 0', again.code === 0, again.code);
check('all but the bin and the files without a sidecar', all.length === want.files - left.length, [all.length, want.files - left.length]);
check('nothing twice', new Set(all.map((a) => a.checksum)).size === all.length);
for (const n of left) console.log('  its log:', again.said.normalize('NFC').split('\n').filter((l) => l.includes(n)).slice(0, 4).join('\n           ').replaceAll(key.secret, '***'));
check('left out: named in the log of immich-go', left.every((n) => again.said.normalize('NFC').includes(n)), left.filter((n) => !again.said.normalize('NFC').includes(n)));
await run('with the files without a sidecar', ['--include-unmatched']);
all = await everything();
check('all but the bin', all.length === want.files - want.trashed.length, [all.length, want.files - want.trashed.length]);
const once = names(all).join();
await run('once more', ['--include-unmatched']);
all = await everything(); check('once more adds nothing', names(all).join() === once, all.length);

for (let i = 0; i < 60; i++) { if ((await assets('timeline')).every((a) => a.exifInfo?.dateTimeOriginal)) break; await wait(2000); } // the jobs of the server
all = await everything();
const one = (n) => all.find((a) => a.originalFileName.normalize('NFC') === n);
check('no photo of the bin', want.trashed.every((n) => !one(n)));
check('favourite', want.favourite.every((n) => one(n)?.isFavorite), want.favourite.map((n) => one(n)?.isFavorite));
check('archived', JSON.stringify(names(await assets('archive'))) === JSON.stringify(want.archived), names(await assets('archive')));
check('date of the sidecar', one('plage.png')?.exifInfo?.dateTimeOriginal?.startsWith('2025-07-14'), one('plage.png')?.exifInfo?.dateTimeOriginal);
check('place of the sidecar', Math.abs((one('plage.png')?.exifInfo?.latitude ?? 0) - 48.65) < 0.001, one('plage.png')?.exifInfo?.latitude);
const albums = await api('GET', '/albums');
console.log('albums:', JSON.stringify(albums.map((a) => [a.albumName, a.assetCount])));
check('albums: as many as in the export', albums.length === Object.keys(want.albums).length, albums.map((a) => a.albumName));
for (const [title, files] of Object.entries(want.albums)) {
  const a = albums.find((x) => x.albumName.normalize('NFC') === title), r = a && await api('POST', '/search/metadata', { size: 500, albumIds: [a.id] });
  check(`album « ${title} »`, a && JSON.stringify(names(r.assets.items)) === JSON.stringify([...files].sort()), a && names(r.assets.items));
}
console.log(bad ? `\n${bad} BAD` : '\nall good'); process.exit(bad ? 1 : 0);
