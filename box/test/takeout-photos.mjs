// An invented Google Photos export, for trials only: node box/test/takeout-photos.mjs OUT_DIR [HOW_MANY_MORE] [VIDEO.mp4]
// Two archives, as Google splits them; the pictures are drawn here, nobody is on them. Prints what an import should give.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ZipWriter } from '../../src/zip-write.mjs';

const [out, more = '0', video] = process.argv.slice(2);
if (!out) { console.error('takeout-photos.mjs OUT_DIR'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

/** A real PNG of one colour: another number, another file. */
function png(n, side = 64) {
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.alloc(1 + side * 3); for (let x = 0; x < side; x++) row.set([(n * 37) & 255, (n * 91 + x) & 255, (n * 153) & 255], 1 + x * 3);
  const rows = side > 64 ? Array.from({ length: side }, () => Buffer.concat([Buffer.alloc(1), crypto.randomBytes(side * 3)])) : Array(side).fill(row); // noise: heavier
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const about = (title, day, more = {}) => Buffer.from(JSON.stringify({ title, description: '', photoTakenTime: { timestamp: String(Date.parse(`${day}T12:00:00Z`) / 1000) }, geoData: { latitude: 0, longitude: 0, altitude: 0 }, ...more }));
const album = (title) => Buffer.from(JSON.stringify({ title, description: '', access: 'protected', date: { timestamp: '1767268800' } }));

const root = 'Takeout/Google Photos', year = `${root}/Photos from 2025`, trip = `${root}/Été à la mer`, bare = `${root}/Untitled`;
const photo = (dir, name, n, day, more) => [[`${dir}/${name}`, png(n)], [`${dir}/${name}.supplemental-metadata.json`, about(name, day, more)]];
const archives = [
  [...photo(year, 'plage.png', 1, '2025-07-14', { geoData: { latitude: 48.65, longitude: -2.02, altitude: 0 } }), ...photo(year, 'goûter d’été.png', 2, '2025-07-15', { favorited: true }),
    ...photo(year, 'corbeille.png', 3, '2025-01-02', { trashed: true }), ...photo(year, 'archive.png', 4, '2025-01-03', { archived: true }), [`${year}/sans-fiche.png`, png(5)]],
  [[`${trip}/metadata.json`, album('Été à la mer')], ...photo(trip, 'plage.png', 1, '2025-07-14'), ...photo(trip, 'seulement-album.png', 6, '2025-07-16'), // the first one is also in the other archive
    [`${bare}/metadata.json`, album('')], ...photo(bare, 'sans-album.png', 7, '2025-08-01'), ['Takeout/archive_browser.html', Buffer.from('<html></html>')]],
];
for (let i = 0; i < +more; i++) archives[0].push([`${year}/IMG_${1000 + i}.png`, png(100 + i, 256)], [`${year}/IMG_${1000 + i}.png.supplemental-metadata.json`, about(`IMG_${1000 + i}.png`, '2025-05-01')]);
if (video) archives[1].push([`${trip}/vagues.mp4`, fs.readFileSync(video)], [`${trip}/vagues.mp4.supplemental-metadata.json`, about('vagues.mp4', '2025-07-17')]);
archives.forEach((files, i) => { const z = new ZipWriter(path.join(out, `takeout-20261225T120000Z-00${i + 1}.zip`)); for (const [name, data] of files) z.add(name, data); z.end(); });
console.log(JSON.stringify({ files: 7 + +more + (video ? 1 : 0), trashed: ['corbeille.png'], archived: ['archive.png'], favourite: ['goûter d’été.png'], withoutSidecar: ['sans-fiche.png'], albums: { 'Été à la mer': ['plage.png', 'seulement-album.png', ...(video ? ['vagues.mp4'] : [])] }, twice: ['plage.png'] }));
