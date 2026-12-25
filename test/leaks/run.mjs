// Calls everything Hearthold can give out, on the household of family.mjs, and tells which marks come out where they must not.
// The real program runs, in processes of its own, from the folder `src`: the one of this repository, or a copy with a known bug put back.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, today } from '../../src/dates.mjs';
import { ALL, CALENDAR, SECRETS, TOKENS, byName, files, marks, papers, services } from './family.mjs';

const NOBODY = 'nobody'; // logs, audit, errors: not even what the reader may see elsewhere
const BY_HAND = 'by hand'; // --with-private: a person asked for confidential papers, and said yes
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const until = async (f, what) => { for (let i = 0; i < 800; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`too long: ${what}`); };
const pool = async (jobs, n) => { const q = [...jobs]; await Promise.all(Array.from({ length: n }, async () => { for (let j; (j = q.shift());) await j(); })); };

/** → { leaks: [« output (who): what »], empty: [outputs that did not show what they must], seen: { tools, routes, commands, options, formats }, unknown } */
export async function run(src, { commands = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-leaks-')), s = await services(), { world } = s, port = await freePort();
  const leaks = new Set(), empty = [], seen = Object.fromEntries(['tools', 'routes', 'commands', 'options', 'formats'].map((k) => [k, new Set()]));
  /** Looks at one output. `expect`: marks that must be there; without them the output showed nothing, and proves nothing. */
  const look = (output, who, text, expect = []) => {
    const t = Buffer.isBuffer(text) ? text.toString('latin1') : typeof text === 'string' ? text : JSON.stringify(text), flat = t.replace(/\r?\n[ \t]/g, '').toLowerCase(); // a calendar folds its lines
    for (const [m, x] of marks) {
      if (!flat.includes(m.toLowerCase())) continue;
      const ok = who === BY_HAND ? x.by_hand || (x.who.includes('household') && (!x.where || x.where(output, who))) : x.who.includes(who) && (!x.where || x.where(output, who));
      if (!ok) leaks.add(`${output} (${who}): ${x.what}`);
    }
    for (const m of expect) if (!flat.includes(m.toLowerCase())) empty.push(`${output} (${who}): ${marks.get(m)?.what ?? m}`);
  };
  let child = null, stderr = '';
  try {
    const f = await files(dir), config = path.join(dir, 'hearthold.json'), privacy = JSON.parse(fs.readFileSync(new URL('../../config/privacy.fr.json', import.meta.url), 'utf8'));
    privacy.documents.untyped = 'deny';
    Object.assign(privacy.finances, { balances: true, hidden_categories: f.hidden, subscription_checks: 'declared' });
    privacy.calendar.private_calendars = [byName('the name of a private calendar')];
    const account = (n) => byName(`the account ${n}`), person = (id, Name) => ({ id, name: Name, paperless_tags: [Name], calendars: [`foyer/${id}`], accounts: [account(`of ${Name}`)], subscription_payers: [Name], photo_owners: [`u-${id}`] });
    const write = (file, notify = {}) => fs.writeFileSync(file, JSON.stringify({ privacy, audit: { file: 'audit.jsonl' }, http: { port }, paperless: { url: s.url }, wallos: { db: f.wallos }, actual: { files: f.actual }, immich: { url: s.url },
      caldav: { url: `${s.url}/dav/foyer/`, username: 'hearthold', write: true, write_calendar: 'Famille' }, llm: { url: `${s.url}/v1`, model: 'm' }, notify: { enabled: true, monthly_recap: true, ...notify },
      triage: { enabled: true, write: true, generic_titles: ['.'], max_docs_per_day: 1000, max_tokens_per_day: 100000000 }, dossiers: { essai: { title: 'Essai', papers: [{ name: 'Tout', title: ['.'], all: true, optional: true }] } },
      home: { enabled: true, budget: true, deposit: true, assistant: true, assistant_tokens_per_day: 100000000, notifications: true, notifications_at: '00:00' }, members: [person('camille', 'Camille'), person('alex', 'Alex')],
      shared: { paperless_tags: ['Commun'], calendars: ['foyer/famille', 'foyer/prive'], accounts: [account('of everybody')], subscription_payers: ['Foyer'] } }));
    write(config);
    const settings = { HOME: dir, TMPDIR: os.tmpdir(), TEMP: os.tmpdir(), HEARTHOLD_CONFIG: config, HEARTHOLD_TOKEN: TOKENS.household, HEARTHOLD_CALENDAR_TOKEN: CALENDAR.household, HEARTHOLD_NOTIFY_URL: `${s.url}/${SECRETS.notify}` };
    for (const [name, k] of [['PAPERLESS', 'paperless'], ['PAPERLESS_DEPOSIT', 'deposit'], ['PAPERLESS_WRITE', 'paperless']]) settings[`HEARTHOLD_${name}_TOKEN`] = SECRETS[k];
    for (const [name, k] of [['IMMICH_API_KEY', 'immich'], ['IMMICH_INVENTORY_KEY', 'album'], ['CALDAV_PASSWORD', 'caldav'], ['LLM_KEY', 'llm']]) settings[`HEARTHOLD_${name}`] = SECRETS[k];
    for (const m of ['camille', 'alex']) { settings[`HEARTHOLD_TOKEN_${m.toUpperCase()}`] = TOKENS[m]; settings[`HEARTHOLD_CALENDAR_TOKEN_${m.toUpperCase()}`] = CALENDAR[m]; }
    const start = (args) => {
      seen.commands.add(args[0]); if (['member', 'home'].includes(args[0])) seen.commands.add(`${args[0]} ${args[1]}`);
      for (const a of args) if (a.startsWith('--')) seen.options.add(a.slice(2));
      return spawn(process.execPath, ['--no-warnings', path.join(src, 'cli.mjs'), ...args], { env: settings, cwd: dir });
    };
    /** One command to its end. `errors`: who reads what it says beside its answer. */
    const command = (args, { input = '', errors = NOBODY } = {}) => new Promise((ok) => {
      const p = start(args), out = [], err = []; p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => err.push(d)); p.stdin.on('error', () => {}); p.stdin.end(input);
      p.on('close', (code) => { const e = Buffer.concat(err).toString(); look(`${args[0]}: errors`, errors, e); ok({ code, out: Buffer.concat(out), err: e }); });
    });

    // --- the server: tools, routes, and what leaves for the AI ------------------------------------------------------------------
    child = start(['serve', '--http']); child.stdout.resume(); child.stderr.on('data', (d) => (stderr += d)); child.stdin.end();
    await until(() => { if (child.exitCode !== null) throw new Error(`the server stopped: ${stderr}`); return /ready on/.test(stderr); }, 'the start of the server');
    const at = `http://127.0.0.1:${port}`;
    const route = async (p, o = {}) => { seen.routes.add(p.split('?')[0]); const r = await fetch(at + p, { redirect: 'manual', ...o }); return { code: r.status, text: await r.text(), cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
    const mcp = async (who, method, params) => (await route('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${TOKENS[who]}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).text;
    const own = (who) => papers[ALL.indexOf(who)].t, sub = (who) => byName(`a subscription of ${who === 'household' ? 'nobody' : who}`), event = (who) => byName(`title of an event (PUBLIC) of ${who === 'household' ? 'famille' : who}`);
    /** How each tool is called, and what must then be seen. A tool that is not here makes the test fail. */
    const CALLS = (who) => ({
      search_documents: [[{ query: 'commun' }, [own(who)]], [{ query: 'commun introuvable' }], [{ query: 'Facture' }]],
      read_document: papers.map((p, i) => [{ id: p.id }, i === 3 ? [p.t, p.b] : []]),
      list_subscriptions: [[{}, [sub(who)]]], check_subscriptions: [[{}]], account_balances: [[{}, [byName('the account of everybody')]]],
      spending_by_category: [[{ months: 3 }, [byName('a category paid by everybody')]]], upcoming_events: [[{ days: 30 }, [event(who)]]],
      create_reminder: [[{ title: 'Rappel', date: addDays(today(), 5) }]], search_photos: [[{ query: 'cat' }, [byName(`town of a photo of ${who === 'alex' ? 'Alex' : 'Camille'}`)]]],
      upcoming_deadlines: [[{ days: 60 }, [own(who), papers[3].label, sub(who)]]], privacy_rules: [[{}]] });
    const tools = {};
    await Promise.all(ALL.map(async (who) => {
      look('initialize', who, await mcp(who, 'initialize', {}));
      const l = await mcp(who, 'tools/list', {}), calls = CALLS(who); look('tools/list', who, l);
      tools[who] = JSON.parse(l).result.tools.map((t) => t.name);
      for (const name of tools[who]) for (const [args, expect] of calls[name] ?? []) { seen.tools.add(name); look(name, who, await mcp(who, 'tools/call', { name, arguments: args }), expect); }
      look('calendar.ics', who, (await route(`/calendar.ics?key=${CALENDAR[who]}`)).text, [own(who), sub(who)]);
    }));
    const { Devices } = await import(pathToFileURL(path.join(src, 'home.mjs'))), devices = new Devices(path.join(dir, 'home-state')), phones = {}; let sent = 0;
    const post = (p, Cookie, body, type = 'application/json') => route(`/home/${p}`, { method: 'POST', headers: { Origin: at, 'Content-Type': type, 'X-File-Name': byName('file name of a paper of Alex'), ...(Cookie ? { Cookie } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    for (const who of ALL) {
      const Cookie = phones[who] = (await post('pair', null, { code: devices.newCode(who === 'household' ? null : who, true) })).cookie, get = async (p) => (await route(`/home/${p}`, { headers: { Cookie } })).text;
      look('home data', who, await get('data'), [own(who), sub(who), event(who)]);
      look('home push', who, (await post('push', Cookie, { app: true })).text);
      const poll = (await post('push', Cookie, { poll: true })).text; look('home poll', who, poll, ['échéance']);
      look('home push', who, (await post('push', Cookie, { seen: JSON.parse(poll).notice?.keys ?? [] })).text);
      const added = (await post('deposit', Cookie, '%PDF-1.4', 'application/octet-stream')).text; look('home deposit', who, added, ['task']);
      look('home deposit', who, await get(`deposit?task=${JSON.parse(added).task}`), ['state']);
      // Every tool the assistant may use, a few at a time. What the model received is what left the house.
      const calls = Object.entries(CALLS(who)).flatMap(([name, l]) => l.map(([args]) => [name, args])).filter(([n]) => n !== 'create_reminder');
      for (let i = 0; i < calls.length; i += 5) { const r = await post('ask', Cookie, { turns: [{ role: 'user', content: `CALL ${JSON.stringify(calls.slice(i, i + 5))}` }] }); look('home ask', who, r.text); if (r.code !== 200) empty.push(`home ask (${who}): HTTP ${r.code}`); }
      look('AI question', who, world.ai.slice(sent).join('\n'), [own(who), sub(who), event(who)]); sent = world.ai.length;
    }
    for (const p of ['/health', '/home', '/home/', '/home/share', '/nowhere', '/home/nowhere']) look(p, NOBODY, (await route(p)).text);

    // The sources fail, or answer nonsense full of private words: nothing of it is repeated, neither in the answers nor in the logs.
    for (const mode of ['garbage', 'down']) {
      world.mode = mode;
      for (const who of ['household', 'camille']) {
        for (const name of tools[who].filter((n) => !/subscriptions|spending|balances/.test(n))) for (const [args] of (CALLS(who)[name] ?? []).slice(0, 1)) look(`${name}, source ${mode}`, name === 'privacy_rules' ? who : NOBODY, await mcp(who, 'tools/call', { name, arguments: args }));
        look(`calendar.ics, source ${mode}`, NOBODY, (await route(`/calendar.ics?key=${CALENDAR[who]}`)).text);
        look(`home ask, source ${mode}`, NOBODY, (await post('ask', phones[who], { turns: [{ role: 'user', content: 'Bonjour' }] })).text);
        look(`home deposit, source ${mode}`, NOBODY, (await post('deposit', phones[who], '%PDF-1.4', 'application/octet-stream')).text);
        look(`home data, source ${mode}`, who, (await route('/home/data', { headers: { Cookie: phones[who] } })).text);
      }
    }
    world.mode = null;
    look('home leave', NOBODY, (await post('leave', phones.alex, {})).text);
    child.kill(); await until(() => child.exitCode !== null || child.signalCode !== null, 'the end of the server');
    look('logs of the server', NOBODY, stderr);

    // --- messages to the phones: encrypted for one phone, opened here as its browser would -----------------------------------------
    const [{ createPush }, { buildApp }, { loadConfig }] = await Promise.all(['push.mjs', 'app.mjs', 'config.mjs'].map((m) => import(pathToFileURL(path.join(src, m)))));
    const cfg = loadConfig({ file: config, env: settings }), logs = [], app = buildApp(cfg, { log: (m) => logs.push(m) }), bodies = new Map(), phone = {}, id = (i) => `0000000${i}`;
    const push = createPush({ stateDir: path.join(dir, 'push-state'), devices: { get: (x) => ({ member: x === id(0) ? null : ALL[x.at(-1)] }) }, principals: app.principals, policy: cfg.policy, at: '00:00', timezone: 'Europe/Paris', log: (m) => logs.push(m),
      fetchImpl: async (u, o) => { bodies.set(Number(String(u).at(-1)), o.body); return new Response(null, { status: 201 }); } });
    for (const i of [0, 1, 2]) {
      const k = crypto.createECDH('prime256v1'); k.generateKeys(); phone[i] = { k, auth: crypto.randomBytes(16) };
      push.subscribe(id(i), { endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, keys: { p256dh: k.getPublicKey().toString('base64url'), auth: phone[i].auth.toString('base64url') } }, 'fr');
    }
    await push.tick();
    for (const i of [0, 1, 2]) if (bodies.has(i)) look('push', ALL[i], open(bodies.get(i), phone[i]), ['échéance']); else empty.push(`push (${ALL[i]}): nothing sent`);
    look('push: logs', NOBODY, logs);

    // --- the commands ---------------------------------------------------------------------------------------------------------------
    if (commands) {
      const jobs = [], job = (args, output, who, expect = [], { may_fail = false, ...more } = {}) => jobs.push(async () => {
        const r = await command(args, more); look(output, who, r.out, expect); if (r.code && !may_fail) empty.push(`${args.join(' ')}: code ${r.code}, ${r.err.slice(0, 200)}`);
      });
      for (const json of [[], ['--json']]) {
        job(['member', 'report', 'camille', ...json], 'member report', 'camille', [own('camille')]); job(['member', 'remove', 'camille', ...json], 'member remove', 'household', [own('camille')]);
        job(['dossier', 'essai', '--dry-run', ...json], 'dossier: the list', 'household', [own('household')]); job(['dossier', 'essai', '--dry-run', '--member', 'camille', ...json], 'dossier: the list', 'camille', [own('camille')]);
      }
      job(['check'], 'check', 'household', f.hidden); job(['dossier'], 'dossier', NOBODY); job(['token'], 'token', NOBODY); job(['--version'], 'version', NOBODY); job(['--help'], 'help', NOBODY);
      job(['home', 'devices'], 'home devices', NOBODY); job(['home', 'pair', '--household'], 'home pair', NOBODY); job(['home', 'pair', '--member', 'camille', '--deposit'], 'home pair', NOBODY);
      job(['home', 'remove', 'ffffffff'], 'home remove', NOBODY, [], { may_fail: true }); job(['home', 'alert'], 'home alert', NOBODY, [], { input: 'Le disque est plein', may_fail: true });
      job(['serve', '--stdio', '--member', 'camille'], 'upcoming_deadlines', 'camille', [own('camille')], { input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upcoming_deadlines', arguments: { days: 60 } } })}\n` });
      for (const [file, args, who, paper] of [['tout.zip', [], 'household', 0], ['camille.zip', ['--member', 'camille'], 'camille', 1], ['prive.zip', ['--with-private', '--yes'], BY_HAND, 5]]) jobs.push(async () => {
        const r = await command(['dossier', 'essai', '--out', file, ...args], { errors: who }); look('dossier: the list', who, r.out); look('dossier: the file', who, fs.readFileSync(path.join(dir, file)), [papers[paper].inside]);
      });
      for (const [args, who, photo] of [[[], 'household', 'Alex'], [['--member', 'camille'], 'camille', 'Camille']]) jobs.push(async () => { // the file on the standard output, the list beside
        const r = await command(['dossier', 'inventaire', '--out', '-', ...args], { errors: who }); look('dossier: the file', who, r.out, [own(who), byName(`caption of a photo of ${photo}`)]);
      });
      for (const format of ['ntfy', 'discord', 'json']) for (const titles of [true, false]) {
        const name = `${format}-${titles}`, file = path.join(dir, `${name}.json`), who = titles ? 'household' : NOBODY, expect = titles ? [own('household')] : ['papier']; seen.formats.add(format);
        write(file, { format, titles, title: name, state_file: `state-${name}.json`, max_items: 100 });
        jobs.push(async () => { for (const args of [['--dry-run'], ['--dry-run', '--json'], []]) { const r = await command(['notify', '--config', file, ...args]); look('notify: the list', who, r.out, expect); } });
      }
      await pool(jobs, 4);
      const told = (yes) => world.notified.filter((b) => b.includes(`-${yes}`)).join('\n');
      look('notify', 'household', told(true), [own('household'), byName('a category paid by everybody')]); look('notify without titles', NOBODY, told(false), ['papier']);
      look('triage', 'household', (await command(['triage', '--json'])).out, [own('household')]);
      look('AI sorting', 'household', world.ai.slice(sent).filter((b) => b.includes('You help file')).join('\n'), [own('household'), papers[0].b, papers[0].c]);
      look('triage', 'household', (await command(['triage', '--since', '2020-01-01'])).out, [own('household')]);
      for (const o of ['--apply', '--undo']) look(`triage ${o}`, NOBODY, (await command(['triage', o, '20200101-000000-0000'])).out);
      look('audit', NOBODY, (await command(['audit', '1000'])).out, ['upcoming_deadlines']);
      world.mode = 'garbage';
      for (const args of [['check'], ['triage', '--since', '2020-01-01'], ['notify', '--dry-run'], ['dossier', 'essai', '--dry-run'], ['member', 'report', 'camille']]) look(`${args[0]}, source garbage`, args[0] === 'check' ? 'household' : NOBODY, (await command(args)).out);
      world.mode = null;
    }
    look('audit log', NOBODY, fs.readFileSync(path.join(dir, 'audit.jsonl')));
  } finally { child?.kill(); s.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  return { leaks: [...leaks].sort(), empty, seen, unknown: world.unknown };
}

function open(body, p) {
  const salt = body.subarray(0, 16), n = body[20], theirs = body.subarray(21, 21 + n), rest = body.subarray(21 + n), h = (a, s, i, l) => Buffer.from(crypto.hkdfSync('sha256', a, s, i, l));
  const ikm = h(p.k.computeSecret(theirs), p.auth, Buffer.concat([Buffer.from('WebPush: info\0'), p.k.getPublicKey(), theirs]), 32);
  const d = crypto.createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(rest.subarray(-16));
  const t = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]); return t.subarray(0, t.lastIndexOf(2)).toString();
}
