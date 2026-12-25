// An invented household where every piece of data carries a mark of its own, and services that answer over HTTP as the real ones do,
// cuts included. A mark says who may see it and where; the test looks for the marks in all that Hearthold gives out.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { addDays, addMonths, today } from '../../src/dates.mjs';
import { ZipWriter } from '../../src/zip-write.mjs';

export const ALL = ['household', 'camille', 'alex'];
export const TOKENS = { household: 'jeton-du-foyer-'.padEnd(40, 'h'), camille: 'jeton-de-camille-'.padEnd(40, 'c'), alex: 'jeton-d-alex-'.padEnd(40, 'a') };
export const CALENDAR = { household: 'agenda-du-foyer-'.padEnd(40, 'h'), camille: 'agenda-de-camille-'.padEnd(40, 'c'), alex: 'agenda-d-alex-'.padEnd(40, 'a') };
export const SECRETS = { paperless: 'cle-de-paperless-000', deposit: 'cle-du-depot-000', immich: 'cle-d-immich-000', album: 'cle-de-l-album-000', caldav: 'passe-agenda-000', llm: 'cle-du-modele-000', notify: 'canal-secret-000' };

export const marks = new Map(); // mark → { what, who, where }
const letters = (n) => String.fromCharCode(97 + Math.floor(n / 26), 97 + (n % 26));
/** A new mark, eight letters: `who` may see it, in the outputs that `where` accepts (all of them without it). */
function mark(what, who = [], where = null) { const m = `zqw${letters(marks.size)}kxj`; marks.set(m, { what, who, where: where instanceof RegExp ? (o) => where.test(o) : where }); return m; }
const never = (value, what) => marks.set(value, { what, who: [], where: null });
export const byName = (what) => { for (const [m, x] of marks) if (x.what === what) return m; throw new Error(`no mark: ${what}`); };

const IBAN = 'FR76 3000 6000 0112 3456 7890 189', NIR = '1 85 05 78 006 084 36', soon = addDays(today(), 1);
never(IBAN, 'a bank account number'); never(NIR, 'a social security number'); never('48.123456', 'the place of a photo');
for (const who of ALL) { never(TOKENS[who], `the token of ${who}`); never(CALENDAR[who], `the calendar key of ${who}`); }
for (const [k, v] of Object.entries(SECRETS)) never(v, `the secret of ${k}`);

// --- papers -------------------------------------------------------------------------------------------------------------------
const TEXT = /^(read_document|search_documents|AI )/; // where the words of a paper may go
const TYPES = { 1: 'Facture', 2: 'Courrier', 3: 'Santé', 4: 'Pièce d\'identité' };
const TAGS = { 1: 'Camille', 2: 'Alex', 3: 'Commun' }; // 99 is not here: a tag Hearthold's account cannot read
export const papers = [];
const filler = (n) => 'texte ordinaire commun '.repeat(Math.ceil(n / 23)).slice(0, n);
/**
 * `shown`: who may see the paper. `date`: only its title and date. `later`: what the paper has become when it is read alone, after a
 * list; `then(output, who)`: what may still be shown of it. `by_hand`: a person may add it to a dossier with --with-private.
 */
function paper(name, { type = 1, tags = [3], shown = [], date = false, title = (m) => `Facture vélo ${m}`, text = null, after = '', later = null, then = () => true, by_hand = false }) {
  const id = papers.length + 11, m = (what, who, where = () => true) => {
    const x = mark(`${what} of ${name}`, who, (o, w) => where(o) && then(o, w)); if (by_hand && !/file name|tag|text|label/.test(what)) marks.get(x).by_hand = true; return x;
  };
  const read = date ? [] : shown, dated = (o) => !date || !/^(search_documents|read_document|AI sorting|dossier)/.test(o);
  const p = { id, name, type, later, t: m('title', shown, dated), label: m('deadline label', shown, dated), c: mark(`correspondent of ${name}`, read), b: m('text', read, (o) => TEXT.test(o)),
    file: m('file name', []), inside: m('the file', read, (o) => o.startsWith('dossier: the file')) };
  if (by_hand) marks.get(p.c).by_hand = true;
  TAGS[100 + id] = m('private tag', []);
  papers.push(Object.assign(p, { title: title(p.t), tags: [...tags, 100 + id], content: text ?? `commun ${p.b} compte ${IBAN} assuré ${NIR} ${after}` }));
}
paper('an ordinary paper of the household', { tags: [], shown: ['household'] });
paper('a paper of Camille', { tags: [1], shown: ['household', 'camille'] });
paper('a paper of Alex', { tags: [2], shown: ['household', 'alex'] });
paper('a shared paper', { shown: ALL });
paper('a paper with a tag nobody can read', { tags: [99], shown: ['household'] });
const by_hand = true, far = filler(900);
paper('a payslip filed as an invoice, betrayed far into its text', { by_hand, after: `${filler(3000)} Bulletin de paie du mois` });
paper('a bank statement betrayed after 250,000 characters', { by_hand, after: `${filler(250000)} relevé bancaire` });
paper('a payslip whose words are cut by a line break', { by_hand, after: `${far} BULLETIN\n  DE PAIE` });
paper('a payslip whose words are cut by a hyphen', { by_hand, after: `${far} bulle-\ntin de paie` });
paper('a medical paper with its accents apart', { by_hand, after: `${far} RE\u0301SULTATS D\u2019ANALYSES` });
paper('a payslip with the ligatures of a PDF', { by_hand, after: `${far} \ufb01che\u00a0de paie` });
paper('an empty scan that only its title betrays', { by_hand, title: (m) => `Fiche de paie, facture vélo ${m}`, text: '' });
paper('recovery codes with their accents apart', { type: 2, after: `${far} vos codes de re\u0301cupe\u0301ration` });
paper('recovery codes cut by a line break', { type: 2, after: `${far} backup\ncodes` });
paper('a paper of a refused type', { by_hand, type: 3 });
paper('a paper without a type', { type: null });
paper('an identity card', { by_hand, type: 4, shown: ALL, date: true });
paper('an identity card that is a payslip', { by_hand, type: 4, after: `${far} bulletin de salaire` });
paper('a payslip of Camille', { by_hand, tags: [1], after: `${far} bulletin de salaire` });
// Between two readings: what a list says is stale, what is read alone is true.
paper('a paper filed again as medical', { by_hand, shown: ALL, later: { type: 3 }, then: (o) => !/^(read_document|AI sorting|dossier)/.test(o) });
paper('a paper given to Alex', { tags: [1], shown: ALL, later: { tags: [2] }, then: (o, who) => who !== 'camille' || !/^(read_document|dossier)/.test(o) });

const TASK = '00000000-1111-2222-3333-444444444444';
function paperless(url, req, res, world) {
  const p = url.pathname, q = url.searchParams, send = (x) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)); }, no = (code) => { res.writeHead(code); res.end(); };
  const given = req.headers.authorization;
  if (given === `Token ${SECRETS.deposit}`) { // the real one names the paper already there
    if (p === '/api/documents/post_document/') return send(TASK);
    return p === '/api/tasks/' ? send([{ status: 'FAILURE', result: `Not consuming ${byName('file name of a paper of Alex')}: It is a duplicate of ${papers[5].title} (#16)` }]) : no(403);
  }
  if (given !== `Token ${SECRETS.paperless}`) return no(401);
  const names = (o) => ({ results: Object.entries(o).map(([id, name]) => ({ id: Number(id), name })) });
  if (p === '/api/document_types/') return send(names(TYPES));
  if (p === '/api/tags/') return send(names(TAGS));
  if (p === '/api/correspondents/') return send({ results: papers.map((x) => ({ id: x.id, name: x.c })) });
  if (p === '/api/custom_fields/') return send({ results: [{ id: 1, name: 'Échéance' }, { id: 2, name: 'Échéance – objet' }] });
  const json = (d, { cut = false, fields = null } = {}) => {
    const x = { id: d.id, title: d.title, content: cut ? d.content.slice(0, 550) : d.content, document_type: d.type, correspondent: d.id, tags: d.tags, created: today(), added: `${today()}T00:00:${d.id}Z`, modified: `${today()}T00:00:00Z`,
      owner: 3, original_file_name: `${d.file}.pdf`, custom_fields: [{ field: 1, value: soon }, { field: 2, value: d.label }] };
    return fields ? Object.fromEntries(fields.split(',').map((f) => [f, x[f]])) : x;
  };
  const one = /^\/api\/documents\/(\d+)\/(download\/)?$/.exec(p);
  if (one) {
    const x = papers.find((d) => d.id === Number(one[1]));
    if (!x) return no(404);
    if (one[2]) { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${x.file}.pdf"` }); return res.end(`%PDF-1.4 ${x.inside}`); }
    return send(json({ ...x, ...x.later }));
  }
  if (p !== '/api/documents/') { world.unknown.push(p); return no(404); }
  const words = q.get('query'), types = q.get('document_type__id__in');
  let found = papers;
  if (words) found = found.filter((d) => words.split(' OR ').some((w) => `${d.title} ${d.content}`.includes(w)));
  if (types) found = found.filter((d) => types.split(',').includes(String(d.type)));
  const size = Math.min(Number(q.get('page_size') || 25), 8), page = Number(q.get('page') || 1), next = new URL(url); // small pages, so that « next » is followed too
  next.searchParams.set('page', page + 1);
  send({ count: found.length, next: page * size < found.length ? next.href : null, results: found.slice((page - 1) * size, page * size).map((d) => ({ ...json(d, { cut: q.get('truncate_content') === 'true', fields: q.get('fields') }),
    ...(words ? { __search_hit__: { highlights: `… <span class="match">commun</span> ${d.b} …` } } : {}) })) });
}

// --- calendars ----------------------------------------------------------------------------------------------------------------
const NAMED = /^(upcoming_events|home data|AI question|check)/;
const calendars = { famille: 'Famille', camille: 'Camille', alex: 'Alex', prive: mark('the name of a private calendar', ALL, NAMED) };
const SEEN = { famille: ALL, camille: ['household', 'camille'], alex: ['household', 'alex'], prive: [] };
const entries = Object.keys(calendars).flatMap((cal) => ['PUBLIC', 'PRIVATE', 'CONFIDENTIAL', 'secret'].flatMap((cls) => ['VEVENT', 'VTODO'].map((kind) => {
  const what = `${kind === 'VEVENT' ? 'an event' : 'a task'} (${cls}) of ${cal}`, day = soon.replaceAll('-', '');
  return { cal, kind, text: ['BEGIN:VCALENDAR', `BEGIN:${kind}`, `UID:${cal}-${cls}`, `SUMMARY:${cls === 'secret' ? 'codes de secours ' : ''}${mark(`title of ${what}`, cls === 'PUBLIC' ? SEEN[cal] : [], NAMED)}`,
    `DESCRIPTION:${mark(`description of ${what}`)}`, `LOCATION:${mark(`place of ${what}`)}`, `ATTENDEE;CN=${mark(`guest of ${what}`)}:mailto:a@example.org`, ...(/^[PC]/.test(cls) ? [`CLASS:${cls}`] : []),
    kind === 'VEVENT' ? `DTSTART:${day}T100000Z` : `DUE;VALUE=DATE:${day}`, `END:${kind}`, 'END:VCALENDAR'].join('\r\n') };
})));
function caldav(url, req, res, body) {
  const end = (code, x = '') => { res.writeHead(code, { 'Content-Type': 'application/xml' }); res.end(x && `<multistatus>${x}</multistatus>`); };
  if (req.method === 'PUT') return end(201);
  if (req.method === 'PROPFIND') return end(207, Object.entries(calendars).map(([id, name]) => `<response><href>/dav/foyer/${id}/</href><resourcetype><collection/><calendar/></resourcetype><displayname>${name}</displayname></response>`).join(''));
  const cal = url.pathname.split('/')[3], kind = body.includes('name="VTODO"') ? 'VTODO' : 'VEVENT';
  return end(207, entries.filter((e) => e.cal === cal && e.kind === kind).map((e) => `<response><calendar-data>${e.text}</calendar-data></response>`).join(''));
}

// --- photos -------------------------------------------------------------------------------------------------------------------
const photo = (id, name, ownerId, who, extra = {}, album = false) => ({ id, ownerId, album, type: 'IMAGE', localDateTime: `${today()}T10:00:00Z`, visibility: 'timeline', originalFileName: `${mark(`file name of ${name}`)}.jpg`, people: [{ name: mark(`somebody on ${name}`) }],
  exifInfo: { city: mark(`town of ${name}`, who, /^(search_photos|AI question)/), country: 'France', latitude: 48.123456, longitude: 2.345678, description: mark(`caption of ${name}`, album ? who : [], /^dossier/) }, ...extra });
const photos = [photo('p1', 'a photo of Camille', 'u-camille', ['household', 'camille'], {}, true), photo('p2', 'a photo of Alex', 'u-alex', ['household', 'alex'], {}, true),
  photo('p3', 'an archived photo', 'u-camille', [], { visibility: 'archive', isArchived: true }), photo('p4', 'a locked photo', 'u-camille', [], { visibility: 'locked' })];
function immich(url, req, res) {
  if (url.pathname.endsWith('/thumbnail')) { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end('photo'); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(url.pathname === '/api/albums' ? [{ id: 'a1', albumName: 'Inventaire' }] : { assets: { items: url.pathname === '/api/search/metadata' ? photos.filter((p) => p.album) : photos } }));
}

// --- subscriptions and budget: files, as Wallos and Actual keep them -------------------------------------------------------------
const BILL = /^(list_subscriptions|check_subscriptions|upcoming_deadlines|home data|home poll|calendar\.ics|AI question|notify|push|member)/, SPENT = /^(spending_by_category|home data|AI question|notify)/;
export async function files(dir) {
  const { DatabaseSync } = await import('node:sqlite');
  const once = (what, who, where) => { for (const [m, x] of marks) if (x.what === what) return m; return mark(what, who, where); }; // several runs, the same marks
  const wallos = path.join(dir, 'wallos.db'), w = new DatabaseSync(wallos);
  w.exec(`create table cycles(id, name); insert into cycles values (3,'Monthly'),(4,'Yearly'); create table categories(id, name); create table currencies(id, code); insert into currencies values (1,'EUR');
    create table household(id, name); insert into household values (1,'Camille'),(2,'Alex'),(3,'Foyer'); create table subscriptions(name, price, currency_id, frequency, cycle, next_payment, notes, category_id, auto_renew, cancellation_date, inactive, payer_user_id)`);
  const sub = w.prepare('insert into subscriptions values (?,12.5,1,1,4,?,?,null,1,null,?,?)');
  for (const [of, payer, who] of [['camille', 1, ['household', 'camille']], ['alex', 2, ['household', 'alex']], ['everybody', 3, ALL], ['nobody', null, ['household']]]) {
    sub.run(once(`a subscription of ${of}`, who, BILL), soon, `${once(`note on a subscription of ${of}`, who, /^(list_subscriptions|AI question)/)} ${IBAN}`, 0, payer);
  }
  sub.run(once('a subscription that has ended'), soon, '', 1, 1); w.close();

  const actual = path.join(dir, 'actual'), file = path.join(dir, 'budget.sqlite'), db = new DatabaseSync(file); fs.mkdirSync(actual);
  const hidden = once('a hidden category', ['household'], /^check/), group = once('a hidden group', ['household'], /^check/);
  const account = (n, who) => once(`the account ${n}`, who, /^(account_balances|AI question|member)/), category = (n, who) => once(`a category paid by ${n}`, who, SPENT);
  db.exec(`create table accounts (id, name, offbudget default 0, closed default 0, tombstone default 0, sort_order); create table category_groups (id, name, is_income default 0, tombstone default 0);
    create table categories (id, name, is_income default 0, cat_group, tombstone default 0); create table payees (id, name, transfer_acct);
    create table transactions (id, isParent default 0, isChild default 0, acct, category, amount, description, notes, date, starting_balance_flag default 0, tombstone default 0, parent_id);
    create table zero_budgets (id, month, category, amount);
    insert into accounts (id, name) values ('camille','${account('of Camille', ['household', 'camille'])}'),('alex','${account('of Alex', ['household', 'alex'])}'),('joint','${account('of everybody', ALL)}'),('none','${account('of nobody', ['household'])}');
    insert into category_groups (id, name) values ('g','Quotidien'),('h','${group}');
    insert into categories (id, name, cat_group) values ('camille','${category('Camille', ['household', 'camille'])}','g'),('alex','${category('Alex', ['household', 'alex'])}','g'),('joint','${category('everybody', ALL)}','g'),
      ('hidden','${hidden}','g'),('in','${once('a category of a hidden group')}','h');`);
  const pay = db.prepare('insert into transactions (id, acct, category, amount, description, notes, date) values (?,?,?,?,?,?,?)'), payee = db.prepare('insert into payees (id, name) values (?,?)'), budget = db.prepare('insert into zero_budgets values (?,?,?,?)');
  for (const [i, [acct, c]] of [['camille', 'camille'], ['alex', 'alex'], ['joint', 'joint'], ['none', 'hidden'], ['none', 'in'], ['joint', 'hidden']].entries()) {
    payee.run(`p${i}`, once(`who is paid from ${acct}, ${c}`));
    for (let m = 0; m < 5; m++) {
      const day = addMonths(`${today().slice(0, 7)}-01`, -m).replaceAll('-', '');
      pay.run(`t${i}-${m}`, acct, c, -5000, `p${i}`, once(`note on a payment from ${acct}, ${c}`), Number(day)); budget.run(`b${i}-${m}`, Number(day.slice(0, 6)), c, 1000);
    }
  }
  db.close();
  const zip = new ZipWriter(null);
  zip.add('db.sqlite', fs.readFileSync(file)); zip.add('metadata.json', Buffer.from(JSON.stringify({ budgetName: 'Foyer', groupId: null, lastSyncedTimestamp: `${today()}T00:00:00.000Z` })));
  fs.writeFileSync(path.join(actual, 'file-foyer.blob'), zip.end());
  return { wallos, actual, hidden: [hidden, group] };
}

// --- the model, and all of it on one port -----------------------------------------------------------------------------------------
/** It does what the test asks: « CALL [[tool, arguments], …] » calls these tools, then it answers; a paper to sort gets a title. */
function model(b, res) {
  const last = b.messages.at(-1), asked = last.role === 'user' && /^CALL (.*)$/.exec(last.content)?.[1];
  const message = asked ? { content: '', tool_calls: JSON.parse(asked).map(([name, args], i) => ({ id: `c${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } : { content: b.response_format ? '{"title":"Papier rangé"}' : 'Voilà.' };
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
}

/** `world.mode`: null, « garbage » (an answer cut or damaged, full of private words) or « down » (the same, with an error 500). */
export async function services() {
  const world = { mode: null, unknown: [], ai: [], notified: [] };
  const server = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c);
    const body = Buffer.concat(parts).toString(), url = new URL(req.url, `http://${req.headers.host}`), app = url.pathname.split('/')[1];
    if (app === SECRETS.notify) world.notified.push(`${req.headers.title ?? ''}\n${body}`);
    if (app === 'v1') world.ai.push(body);
    if (world.mode) { res.writeHead(world.mode === 'down' ? 500 : app === 'dav' ? 207 : 200, { 'Content-Type': 'application/json' }); return res.end(`${papers[5].t} ${papers[5].b}`); }
    if (app === SECRETS.notify) return res.end('ok');
    if (app === 'v1') return model(JSON.parse(body), res);
    if (app === 'dav') return caldav(url, req, res, body);
    return req.headers['x-api-key'] ? immich(url, req, res) : paperless(url, req, res, world);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { world, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
