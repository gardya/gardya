// Add papers: photos of the pages made into one PDF on the phone, or files already there. Shown to the phones allowed to.
const T = document.documentElement.lang === 'fr' ? {
  title: 'Ajouter un papier', scan: 'Photographier un papier', pick: 'Choisir un fichier', frame: 'Cadrez la page', focus: 'Mise au point…', page: (n) => `${n} page${n > 1 ? 's' : ''}`, undo: 'Retirer', cancel: 'Annuler', shared: 'Envoyer ces fichiers à Paperless ?', send: 'Envoyer', shoot: 'Prendre la page',
  sending: 'envoi', pending: 'en cours', added: 'reçu, à classer', received: 'reçu', duplicate: 'déjà envoyé', failed: 'refusé', later: 'à vérifier', big: 'trop gros (30 Mo au plus)', type: 'type refusé', off: 'échec', many: 'trop d\'envois, attendez', denied: 'L\'appareil photo est refusé ou absent : autorisez-le pour cette page, ou choisissez un fichier.', scanned: 'Papier', kb: 'Ko', mb: 'Mo', member: 'Un papier envoyé n\'apparaît pas tout de suite ici : une personne du foyer doit d\'abord le classer. Inutile de le renvoyer.',
} : {
  title: 'Add a paper', scan: 'Photograph a paper', pick: 'Choose a file', frame: 'Frame the page', focus: 'Focusing…', page: (n) => `${n} page${n > 1 ? 's' : ''}`, undo: 'Remove', cancel: 'Cancel', shared: 'Send these files to Paperless?', send: 'Send', shoot: 'Take the page',
  sending: 'sending', pending: 'in progress', added: 'received, to be filed', received: 'received', duplicate: 'already sent', failed: 'refused', later: 'to check', big: 'too large (30 MB at most)', type: 'type refused', off: 'failed', many: 'too many files, wait', denied: 'The camera is refused or missing: allow it for this page, or choose a file.', scanned: 'Paper', kb: 'KB', mb: 'MB', member: 'A paper you send does not show here at once: someone of the household files it first. No need to send it again.',
};
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (text, onclick, className = '') => { const b = el('button', { type: 'button', textContent: text, className }); b.addEventListener('click', onclick); return b; };
const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} ${T.kb}` : `${(n / 1048576).toFixed(1)} ${T.mb}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const asked = el('div', { className: 'shared', hidden: true });
const list = el('ul', { className: 'sent', hidden: true }), problem = el('p', { className: 'soft', hidden: true, textContent: T.denied });
let queue = Promise.resolve();

/** Sent one after the other; each line then says what became of the file. */
export function send(files) {
  for (const f of files) {
    const state = el('span', { className: 'when', textContent: T.sending });
    list.hidden = false; list.prepend(el('li', {}, state, el('span', { textContent: f.name || T.scanned })));
    if (f.size > 30 * 1048576) { state.textContent = T.big; continue; }
    queue = queue.then(() => one(f, state)).catch(() => { state.textContent = T.off; });
  }
}
async function one(f, state) {
  const r = await fetch('deposit', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent((f.name || '').slice(0, 150)) }, body: f });
  if (!r.ok) { state.textContent = { 413: T.big, 415: T.type, 429: T.many }[r.status] || T.off; return; }
  state.textContent = T.pending;
  follow((await r.json()).task, state); // without holding the next file back
}
async function follow(task, state) {
  for (let i = 0; i < 60; i++) {
    await wait(i < 10 ? 2000 : 6000);
    const s = await fetch('deposit?task=' + task).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (s && s.state !== 'pending') { state.textContent = T[s.state]; return; }
  }
  state.textContent = T.later;
}

/** What « Share » of Android gave to the service worker: taken once and deleted at once. Another
 * site can post a form to the same place, without anyone knowing: nothing is sent before a tap on « Send ». Left from long ago: only deleted. */
async function shared(found) {
  const names = globalThis.caches ? await caches.keys() : [];
  if (!names.includes('hearthold-shared')) return;
  const box = await caches.open('hearthold-shared'), files = [];
  for (const k of await box.keys()) { const r = await box.match(k); if (Date.now() - Number(r.headers.get('X-Shared-At')) < 600e3) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-File-Name') || ''))); }
  await caches.delete('hearthold-shared');
  if (!files.length) return;
  const done = (then) => () => { asked.hidden = true; asked.replaceChildren(); then?.(); };
  asked.replaceChildren(el('p', { textContent: T.shared }), el('ul', {}, ...files.map((f) => el('li', {}, el('span', { className: 'when', textContent: size(f.size) }), el('span', { textContent: f.name || T.scanned })))),
    button(T.send, done(() => send(files))), button(T.cancel, done(), 'quiet'));
  asked.hidden = false; found?.();
}

/** This phone may not add papers: what was shared to it does not stay. */
export function dropShared() { globalThis.caches?.delete('hearthold-shared').catch(() => {}); return []; }

/** A minimal PDF, one JPEG per page, A4 wide. */
export function toPdf(pages) {
  const enc = new TextEncoder(), parts = [], at = [], W = 595.28, total = 3 + pages.length * 3;
  let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, ...body) => { at[n] = len; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach(({ jpeg, w, h }, i) => {
    const n = 3 + i * 3, H = +(W * h / w).toFixed(2), draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
    obj(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n${at.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

async function camera() {
  problem.hidden = true;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 4096 } } }); } catch { problem.hidden = false; return; }
  const video = el('video', { playsInline: true, muted: true, autoplay: true, srcObject: stream }), label = el('p', { textContent: T.focus }), strip = el('div', { className: 'strip' }), pages = [], track = stream.getVideoTracks()[0];
  const view = el('div', { className: 'camera' });
  const close = () => { stream.getTracks().forEach((t) => t.stop()); view.remove(); removeEventListener('pagehide', close); };
  const refresh = () => { label.textContent = pages.length ? T.page(pages.length) : T.frame; undo.disabled = go.disabled = !pages.length; };
  const undo = button(T.undo, () => { pages.pop(); strip.lastElementChild?.remove(); refresh(); }, 'quiet');
  const shoot = button('', async () => {
    const c = el('canvas', { width: video.videoWidth, height: video.videoHeight });
    c.getContext('2d').drawImage(video, 0, 0);
    shoot.disabled = true;
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height });
    const small = el('canvas', { width: 60, height: Math.round(60 * c.height / c.width) });
    small.getContext('2d').drawImage(c, 0, 0, small.width, small.height);
    strip.append(small); shoot.disabled = false; refresh(); navigator.vibrate?.(30);
  }, 'shoot');
  shoot.setAttribute('aria-label', T.shoot);
  const go = button(T.send, () => {
    const now = new Date(), z = (n) => String(n).padStart(2, '0');
    const file = new File([toPdf(pages)], `${T.scanned} ${now.getFullYear()}-${z(now.getMonth() + 1)}-${z(now.getDate())} ${z(now.getHours())}h${z(now.getMinutes())}.pdf`);
    close(); send([file]);
  });
  refresh(); label.textContent = T.focus; shoot.disabled = true;
  view.append(button(T.cancel, close, 'quiet'), video, label, strip, el('div', { className: 'bar' }, undo, shoot, go));
  (document.querySelector('dialog[open]') || document.body).append(view); addEventListener('pagehide', close);
  // Some phones start with a small picture: ask for the largest one, and wait for it six seconds at most.
  const can = track.getCapabilities?.() || {};
  try { await track.applyConstraints({ width: can.width?.max, height: can.height?.max, advanced: [{ focusMode: 'continuous' }] }); } catch { /* as it is */ }
  for (const end = Date.now() + 6000; Date.now() < end && Math.max(video.videoWidth, video.videoHeight) < 1280;) await wait(200);
  shoot.disabled = !video.videoWidth; refresh();
}

/** The section of the page; made again at each refresh, with the same list of files. */
export function depositSection(who, { icon, shared: found } = {}) {
  const input = el('input', { type: 'file', multiple: true, hidden: true, accept: 'application/pdf,image/jpeg,image/png,image/webp,image/tiff' });
  input.addEventListener('change', () => { send([...input.files]); input.value = ''; });
  shared(found).catch(() => {});
  const big = (name, label, onclick) => { const b = button('', onclick, 'choice'); b.append(...(icon ? [icon(name)] : []), el('span', { textContent: label })); return b; };
  return [el('h2', { textContent: T.title }), asked, el('div', { className: 'choices' }, big('camera', T.scan, camera), big('paper', T.pick, () => input.click())), input, problem, list, ...(who === 'member' ? [el('p', { className: 'soft', textContent: T.member })] : [])];
}
