// QR codes for the terminal, without a dependency: ISO/IEC 18004, byte mode, error correction M, versions 1 to 10
// (213 bytes at most, enough for an address with an account and a password). Used by `box pair`.

// Per version: error correction bytes per block, then the data bytes of each block.
const BLOCKS = [null, [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]],
  [18, [31, 31, 31, 31]], [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]], [26, [43, 43, 43, 43, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2,
  (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];

// Arithmetic in GF(256), polynomial 0x11d.
const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorCorrection(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) gen = [...gen, 0].map((v, j) => v ^ (j ? mul(gen[j - 1], EXP[i]) : 0));
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let j = 0; j <= n; j++) rest[i + j] ^= mul(gen[j], f); }
  return rest.slice(data.length);
}

/** Remainder of a binary polynomial division, for the format and version information. */
function bch(value, poly, bits) {
  let v = value << bits;
  for (let i = 31 - Math.clz32(v); i >= bits; i = 31 - Math.clz32(v)) v ^= poly << (i - bits);
  return (value << bits) | v;
}

function codewords(bytes) {
  const version = BLOCKS.findIndex((b, v) => b && bytes.length <= b[1].reduce((s, n) => s + n, 0) - (v < 10 ? 2 : 3));
  if (version < 0) throw new Error(`too long for a QR code: ${bytes.length} bytes, 213 at most`);
  const [ecLength, sizes] = BLOCKS[version];
  const total = sizes.reduce((s, n) => s + n, 0);
  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(4, 4); push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);
  let at = 0;
  const blocks = sizes.map((n) => data.slice(at, (at += n)));
  const ec = blocks.map((b) => errorCorrection(b, ecLength));
  const interleave = (list) => Array.from({ length: Math.max(...list.map((b) => b.length)) }, (_, i) => list.filter((b) => i < b.length).map((b) => b[i])).flat();
  return { version, stream: [...interleave(blocks), ...interleave(ec)] };
}

function penalty(m) {
  const size = m.length;
  let score = 0, dark = 0;
  const finder = /(?=10111010000|00001011101)/g;
  for (const lines of [m, m.map((_, c) => m.map((row) => row[c]))]) {
    for (const line of lines) {
      const s = line.join('');
      for (const run of s.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
      score += 40 * [...s.matchAll(finder)].length;
    }
  }
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    dark += m[r][c];
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
  }
  return score + 10 * Math.floor(Math.abs((dark * 20) / (size * size) - 10));
}

/** The QR code of a text: rows of 0 (light) and 1 (dark), without the quiet zone around it. */
export function qrMatrix(text) {
  const { version, stream } = codewords(new TextEncoder().encode(text));
  const size = 17 + 4 * version;
  const m = Array.from({ length: size }, () => new Array(size).fill(null)); // null: free for the data
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < size && c < size) m[r][c] = v ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, ring !== 2 && ring !== 4);
    }
  }
  for (const r0 of ALIGN[version]) for (const c0 of ALIGN[version]) {
    if (m[r0][c0] !== null) continue; // on a finder pattern
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  if (version >= 7) {
    const info = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const v = (info >> i) & 1, a = Math.floor(i / 3), b = size - 11 + (i % 3); set(a, b, v); set(b, a, v); }
  }
  const format = (target, mask) => { // error correction M is 00
    const info = bch(mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const v = (info >> i) & 1;
      target[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = v;
      target[8][i < 8 ? size - 1 - i : i < 9 ? 7 : 14 - i] = v;
    }
    target[size - 8][8] = 1;
  };
  format(m, 0); // reserves the place
  const free = m.map((row) => row.map((v) => v === null));
  let bit = 0, up = true;
  for (let right = size - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) for (const c of [right, right - 1]) {
      const r = up ? size - 1 - i : i;
      if (free[r][c]) { m[r][c] = ((stream[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1; bit++; }
    }
  }
  let best = null;
  MASKS.forEach((f, mask) => {
    const t = m.map((row, r) => row.map((v, c) => (free[r][c] && f(r, c) === 0 ? v ^ 1 : v)));
    format(t, mask);
    const score = penalty(t);
    if (!best || score < best.score) best = { score, t };
  });
  return best.t;
}

/** For a terminal: two rows per line, black on white whatever the colours of the terminal, quiet zone included. */
export function qrTerminal(text) {
  const m = qrMatrix(text), size = m.length, at = (r, c) => m[r]?.[c] ?? 0;
  let out = '';
  for (let r = -4; r < size + 4; r += 2) {
    out += '\x1b[38;5;16;48;5;231m';
    for (let c = -4; c < size + 4; c++) out += [' ', '▄', '▀', '█'][at(r, c) * 2 + at(r + 1, c)];
    out += '\x1b[0m\n';
  }
  return out;
}
