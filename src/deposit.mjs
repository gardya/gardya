// Papers added from a phone (/home/deposit): the only thing Hearthold writes in Paperless while serving, and never for the AI.
// It uses its own Paperless account, which can add documents and nothing else; no MCP tool is given this module or its token.
import { createHash } from 'node:crypto';
import { today } from './dates.mjs';

export const MAX_FILE = 30 << 20;
const TASK = /^[0-9a-f-]{36}$/;
const AT_ONCE = 2, PER_HOUR = 60, MAX_TIME = 180e3;

/** The type of a file, from its first bytes: neither its name nor what the browser says is believed. */
export function fileType(b) {
  const at = (o, s) => b.length >= o + s.length && b.toString('latin1', o, o + s.length) === s;
  if (at(0, '%PDF-')) return { ext: 'pdf', mime: 'application/pdf' };
  if (at(0, '\xff\xd8\xff')) return { ext: 'jpg', mime: 'image/jpeg' };
  if (at(0, '\x89PNG\r\n\x1a\n')) return { ext: 'png', mime: 'image/png' };
  if (at(0, 'RIFF') && at(8, 'WEBP')) return { ext: 'webp', mime: 'image/webp' };
  if (at(0, 'II*\0') || at(0, 'MM\0*')) return { ext: 'tif', mime: 'image/tiff' };
  return null;
}

/** Name given to Paperless, which makes the title of it: letters, digits and simple signs, and the extension of the real type. */
export function fileName(given, ext) {
  let s = '';
  try { s = decodeURIComponent(String(given ?? '')); } catch { /* unreadable: the default name */ }
  s = s.slice(0, 500).normalize('NFC')   // cut first: the patterns below are slow on thousands of dots
    .replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^\p{L}\p{N} '_.,()+-]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  return `${[...s].slice(0, 100).join('').trim() || `document ${today()}`}.${ext}`;
}

export function createDeposit({ url, token, audit, log = () => {}, fetchImpl = fetch, now = Date.now, maxTime = MAX_TIME }) {
  const headers = { Authorization: 'Token ' + token, Accept: 'application/json' };
  const sent = new Map(), tasks = new Map(); // device → times; task → { device, again }: in memory, lost at a restart
  const hashes = new Set(); // « device hash » of what was sent
  let running = 0;
  const answer = (code, error) => ({ code, body: { error } });
  return {
    /** → { code, body }. One file per request, in memory only for the time of the transfer. `still`: is the phone still connected? */
    async add(req, device, still = () => true) {
      const recent = (sent.get(device) || []).filter((t) => now() - t < 3600e3);
      if (recent.length >= PER_HOUR) return answer(429, 'too many files');
      sent.set(device, [...recent, now()]);
      if (Number(req.headers['content-length']) > MAX_FILE) return answer(413, 'too large');
      for (let i = 0; running >= AT_ONCE; i++) { // the body is not read yet: nothing more in memory
        if (i >= 120) return answer(503, 'busy');
        await new Promise((r) => setTimeout(r, 500));
      }
      running++;
      const slow = setTimeout(() => req.destroy?.(new Error('too slow')), maxTime);
      try {
        let parts = [], size = 0;
        const hash = createHash('sha256');
        for await (const c of req) { if ((size += c.length) > MAX_FILE) return answer(413, 'too large'); hash.update(c); parts.push(c); }
        clearTimeout(slow);
        let head = Buffer.alloc(0);
        for (const p of parts) { if (head.length >= 16) break; head = Buffer.concat([head, p.subarray(0, 16)]); }
        const type = fileType(head);
        if (!type) return answer(415, 'type refused');
        if (!still()) return answer(401, 'not paired');
        const form = new FormData();
        form.append('document', new Blob(parts, { type: type.mime }), fileName(req.headers['x-file-name'], type.ext));
        parts = null; // the Blob is a copy
        const r = await fetchImpl(`${url}/api/documents/post_document/`, { method: 'POST', body: form, headers, redirect: 'error', signal: AbortSignal.timeout(120e3) });
        const task = (await r.text()).trim().replace(/"/g, '');
        audit.record({ tool: 'home_deposit', args: { device, type: type.ext, bytes: size }, ...(r.ok ? {} : { error: `Paperless HTTP ${r.status}` }) });
        if (!r.ok || !TASK.test(task)) { log(`deposit: Paperless answered HTTP ${r.status}`); return answer(502, 'Paperless refused'); }
        const key = `${device} ${hash.digest('hex')}`;
        tasks.set(task, { device, again: hashes.has(key) });
        hashes.add(key);
        for (const m of [tasks, hashes]) if (m.size > 2000) m.delete(m.keys().next().value);
        return { code: 200, body: { task } };
      } catch (e) { log(`deposit: ${e.name === 'TimeoutError' ? 'timeout' : e.cause?.code || e.message}`); return answer(502, 'Paperless unavailable'); } finally { clearTimeout(slow); running--; }
    },
    /**
     * What became of a file sent by this phone: no title, number nor message, which could tell about papers it may not see.
     * A member is not told that somebody else had already added the same paper: « received » in both cases.
     */
    async status(task, device, member = false) {
      const mine = tasks.get(task);
      if (mine?.device !== device) return answer(404, 'unknown');
      try {
        const r = await fetchImpl(`${url}/api/tasks/?task_id=${task}`, { headers, redirect: 'error', signal: AbortSignal.timeout(15e3) });
        if (!r.ok) return answer(502, 'Paperless unavailable');
        const j = await r.json(), t = Array.isArray(j) ? j[0] : j.results?.[0], status = String(t?.status || '').toUpperCase();
        const same = status === 'FAILURE' && /duplicate|already exists/i.test(JSON.stringify([t.result, t.result_message, t.result_data]));
        const state = same ? (mine.again || !member ? 'duplicate' : 'received') : status === 'SUCCESS' ? (member ? 'received' : 'added') : status === 'FAILURE' ? 'failed' : 'pending';
        return { code: 200, body: { state } };
      } catch { return answer(502, 'Paperless unavailable'); }
    },
  };
}
