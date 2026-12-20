// Minimal ZIP reader (stored and deflate entries, no ZIP64): enough to open an Actual budget file without a dependency.
import zlib from 'node:zlib';

const MAX_ENTRY = 256 << 20; // 256 MiB uncompressed: refuse anything larger (zip bombs, small containers)

/** Names of the entries of a ZIP buffer. */
export function zipEntries(buf) {
  return centralDirectory(buf).map((e) => e.name);
}

/** Uncompressed content of one entry, or null if it is not in the archive. */
export function zipRead(buf, name, max = MAX_ENTRY) {
  const e = centralDirectory(buf).find((x) => x.name === name);
  if (!e) return null;
  if (buf.readUInt32LE(e.offset) !== 0x04034b50) throw new Error('zip: bad local header');
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const data = buf.subarray(start, start + e.compressed);
  if (data.length !== e.compressed) throw new Error('zip: truncated entry');
  if (e.size > max) throw new Error(`zip: ${name} is too large`);
  if (e.method === 0) return data;
  if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: Math.max(e.size, 1) });
  throw new Error(`zip: compression method ${e.method} not supported`);
}

function centralDirectory(buf) {
  // End of central directory record: in the last 22 + 65535 bytes (archive comment)
  if (buf.length < 22) throw new Error('zip: not a ZIP file');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: not a ZIP file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error('zip: ZIP64 not supported');
  const out = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: bad central directory');
    const n = buf.readUInt16LE(p + 28), x = buf.readUInt16LE(p + 30), c = buf.readUInt16LE(p + 32);
    out.push({ method: buf.readUInt16LE(p + 10), compressed: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42), name: buf.toString('utf8', p + 46, p + 46 + n) });
    p += 46 + n + x + c;
  }
  return out;
}
