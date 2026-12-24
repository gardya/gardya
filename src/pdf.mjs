// The papers of a file in one PDF, each page stamped with the name of who it is for. Done by Gotenberg, which Paperless already
// uses: nothing leaves the local network (its address is checked), and Hearthold itself edits no PDF.
// Checked on Gotenberg 8.40: a text stamp drops the letters its font has not, without a word, and replaces %p and \n.
import { isLocalHost } from './llm.mjs';
import { tr } from './lang.mjs';

const TIMEOUT = 180e3, MAX_ANSWER = 200 << 20;
const IMAGES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/tiff': 'tif' };   // not WebP: Gotenberg refuses it

/** pdf: { url }. Private papers go there: this machine or the local network only. */
export function parsePdf(raw) {
  if (raw == null) return null;
  let u;
  try { u = new URL(raw.url); } catch { throw new Error('pdf.url: address of Gotenberg, such as http://gotenberg:3000'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('pdf.url: http or https, without a password');
  if (!isLocalHost(u.hostname)) throw new Error('pdf.url: on this machine or the local network only, private papers are sent there');
  return { url: u.origin + u.pathname.replace(/\/+$/, '') };
}

/** Who the papers are for, as it will be written on each page. */
export function checkRecipient(name) {
  const s = String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 60) throw new Error(tr('--recipient: who the papers are for (60 characters max)'));
  const bad = [...new Set(s.match(/[^ -~¡-ÿŒœŠšŽžŸ€‚„…‘’“”–—•™]|[%\\\u00ad]/gu) ?? [])];
  if (bad.length) throw new Error(tr('--recipient: %s cannot be written on the pages, write the name without', bad.map((c) => (/\p{C}/u.test(c) ? tr('a hidden character') : c)).join(' ')));
  return s;
}

/** Not one of the papers: Gotenberg itself. */
export class PdfUnavailable extends Error {}

export class Gotenberg {
  constructor({ url }, fetchImpl = fetch) { this.url = url; this.fetch = fetchImpl; }

  async call(path, body) {
    let r;
    try { r = await this.fetch(this.url + path, { method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) {
      throw new PdfUnavailable(tr('Gotenberg does not answer (%s): no file written. Without --recipient, the papers go in a ZIP file', e.cause?.code || e.name));
    }
    return r;
  }

  /** An older version ignores the stamp without a word: pages without a name would go out. The 9 has other routes. */
  async check() {
    const r = await this.call('/version'), v = r.ok ? (await r.text()).trim().slice(0, 40) : '', m = v.match(/^8\.(\d+)\./);
    if (!m || Number(m[1]) < 28) throw new PdfUnavailable(tr('one PDF needs Gotenberg 8, from 8.28 (here: %s). Without --recipient, the papers go in a ZIP file', v.replace(/[^\w.+-]/g, '') || '?'));
  }

  /** A PDF, or null when Gotenberg cannot use these files. */
  async pdf(path, files, fields = {}) {
    const form = new FormData();
    files.forEach(({ data, ext }, i) => form.append('files', new Blob([data]), `${String(i + 1).padStart(4, '0')}.${ext}`));   // merged in the order of the names
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const r = await this.call(path, form);
    if (r.status === 400 || r.status === 500) { await r.body?.cancel(); return null; }
    if (!r.ok) throw new PdfUnavailable(tr('Gotenberg HTTP %s: no file written', r.status));
    const parts = [];
    let size = 0;
    for await (const c of r.body) { if ((size += c.length) > MAX_ANSWER) throw new PdfUnavailable(tr('the PDF is too large: ask for fewer papers')); parts.push(c); }
    const data = Buffer.concat(parts);
    return data.subarray(0, 5).toString('latin1') === '%PDF-' ? data : null;
  }

  /** One paper, as a PDF with the name on each page; null: protected by a password, damaged, or of another kind. */
  async stamped({ data, mime }, recipient) {
    if (IMAGES[mime]) data = await this.pdf('/forms/libreoffice/convert', [{ data, ext: IMAGES[mime] }]);
    else if (mime !== 'application/pdf') return null;
    if (!data) return null;
    // In front of the page: behind, a scan would hide it.
    return this.pdf('/forms/pdfengines/merge', [{ data, ext: 'pdf' }], { stampSource: 'text', stampExpression: `Document exclusivement destiné à\\n${recipient}`,
      stampOptions: JSON.stringify({ rotation: '45', opacity: '0.35', scalefactor: '0.8 rel', fillcolor: '#404040', aligntext: 'c' }) });
  }

  async merge(pdfs) {
    const out = pdfs.length === 1 ? pdfs[0] : await this.pdf('/forms/pdfengines/merge', pdfs.map((data) => ({ data, ext: 'pdf' })));
    if (!out) throw new PdfUnavailable(tr('Gotenberg could not put the papers together: no file written. Without --recipient, they go in a ZIP file'));
    return out;
  }
}
