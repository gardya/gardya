// Minimal ZIP writer (stored entries, no ZIP64), one entry in memory at a time: PDFs and photos are already compressed.
import fs from 'node:fs';
import zlib from 'node:zlib';

export class ZipWriter {
  /** The file must not exist: nothing is ever overwritten. Readable by its owner only. `null`: in memory, end() returns it. */
  constructor(file, now = new Date()) {
    this.fd = file === null ? null : fs.openSync(file, 'wx', 0o600);
    this.parts = file === null ? [] : null;
    this.at = 0;
    this.central = [];
    this.time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    this.date = ((Math.max(now.getFullYear(), 1980) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  }

  write(buf) {
    if (this.parts) this.parts.push(buf);
    else for (let o = 0; o < buf.length;) o += fs.writeSync(this.fd, buf, o);
    this.at += buf.length;
  }

  add(name, data) {
    const n = Buffer.from(name, 'utf8'), offset = this.at;
    if (this.central.length >= 1000 || offset + data.length > 0xf0000000) throw new Error('zip: too large');
    const h = Buffer.alloc(26); // what the local and the central headers share
    h.writeUInt16LE(20, 0); // version
    h.writeUInt16LE(0x0800, 2); // UTF-8 names
    h.writeUInt16LE(0, 4); // stored
    h.writeUInt16LE(this.time, 6);
    h.writeUInt16LE(this.date, 8);
    h.writeUInt32LE(zlib.crc32(data), 10);
    h.writeUInt32LE(data.length, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt16LE(n.length, 22);
    this.write(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), h, n]));
    this.write(data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    this.central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, tail, n]));
  }

  end() {
    const start = this.at, c = Buffer.concat(this.central), e = Buffer.alloc(22);
    this.write(c);
    e.writeUInt32LE(0x06054b50, 0);
    e.writeUInt16LE(this.central.length, 8);
    e.writeUInt16LE(this.central.length, 10);
    e.writeUInt32LE(c.length, 12);
    e.writeUInt32LE(start, 16);
    this.write(e);
    this.close();
    return this.parts && Buffer.concat(this.parts);
  }

  close() {
    if (this.fd != null) { fs.closeSync(this.fd); this.fd = null; }
  }
}
