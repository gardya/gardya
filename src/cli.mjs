#!/usr/bin/env node
// Command line: hearthold serve [--stdio|--http] [--config file] [--demo] · hearthold audit [n] · hearthold check · hearthold token
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { loadConfig, secret } from './config.mjs';
import { buildApp } from './app.mjs';
import { createHttpServer } from './http.mjs';
import { envSuffix, ambiguities, visibleTo } from './members.mjs';
import { memberReport, exitPlan, formatReport, formatPlan } from './exit.mjs';
import { serveStdio } from './stdio.mjs';
import { runTriage, formatTriage, FakeLlm } from './triage.mjs';
import { Llm } from './llm.mjs';
import { runNotify } from './notify.mjs';
import { createScheduler } from './triage-schedule.mjs';
import { runRecap } from './recap.mjs';
import { addPhotos } from './inventory.mjs';
import { ImmichAlbum } from './connectors/immich-album.mjs';
import { Gotenberg, checkRecipient } from './pdf.mjs';
import { planDossier, writeDossier, writeDossierPdf, formatDossier, reasonText, privatePapers, addPrivate } from './dossier.mjs';
import { applyRun, undoRun, formatApply } from './triage-apply.mjs';
import { Paperless } from './connectors/paperless.mjs';
import { Devices, createHome } from './home.mjs';
import { createPush } from './push.mjs';
import { runInit } from './init.mjs';
import { boxWire } from './box-wire.mjs';
import { qrTerminal } from './qr.mjs';
import { isDate, today } from './dates.mjs';
import { tr } from './lang.mjs';
import { NAME, VERSION, ENV_PREFIX, HOMEPAGE } from './meta.mjs';

const HELP = `${NAME} ${VERSION} — household data for your AI assistant, with privacy rules enforced in code.

Usage:
  ${NAME} serve --stdio [--config FILE | --demo] [--member ID]   MCP over stdin/stdout (Claude Desktop, local clients)
  ${NAME} serve --http  [--config FILE | --demo]   MCP over HTTP on /mcp, plus /calendar.ics and /health
  ${NAME} init [--paperless-url URL] [--out DIR] [--yes] [--force] [--demo]   first configuration, from what Paperless says (writes no secret)
  ${NAME} check --config FILE                      validate the configuration and the privacy rules
  ${NAME} audit [N] --config FILE                  show the last N audit entries (default 20)
  ${NAME} member report ID [--json] --config FILE  what is attributed to a household member (no contents)
  ${NAME} member remove ID [--json] --config FILE  exit plan for a member who leaves: writes nothing anywhere
  ${NAME} triage [--since DATE] [--json] --config FILE  AI triage of new Paperless documents: proposals only, nothing written
  ${NAME} triage --apply RUN | --undo RUN --config FILE  write the proposals of a run (empty fields only), or put back the originals
  ${NAME} notify [--dry-run] [--json] --config FILE  send the deadlines that reach their reminder date (each once), and last month's recap if notify.monthly_recap is on; --demo shows the messages
  ${NAME} dossier [NAME] [--for PERSON | --member ID] [--year YEAR] [--recipient NAME] [--out FILE] [--dry-run] [--with-private [--yes]] --config FILE  the papers of a rental, loan… file in one ZIP (or one PDF marked for NAME, with --recipient), and what is missing
  ${NAME} home pair [--member ID | --household] [--deposit] --config FILE   one-time code to show the week and the deadlines on a phone
  ${NAME} home devices | remove DEVICE --config FILE   phones connected, or disconnect one
  ${NAME} home alert --config FILE   tell the phones of the household what is on the standard input (home.notifications)
  ${NAME} token                                    print a new random access token

Secrets (environment, or NAME_FILE pointing to a file):
  ${ENV_PREFIX}TOKEN             bearer token for /mcp (32+ characters)
  ${ENV_PREFIX}CALENDAR_TOKEN    key for /calendar.ics?key=… (optional, enables the feed)
  ${ENV_PREFIX}PAPERLESS_TOKEN   Paperless API token of a read-only user
  ${ENV_PREFIX}TOKEN_<ID>        bearer token of a household member (see docs/membres.en.md)
  ${ENV_PREFIX}CALENDAR_TOKEN_<ID>  calendar key of a member (optional; their own deadlines only)
  ${ENV_PREFIX}PAPERLESS_WRITE_TOKEN  Paperless token with the « change » permission, for triage --apply/--undo only
  ${ENV_PREFIX}PAPERLESS_DEPOSIT_TOKEN  Paperless token of an account that can only ADD documents, for home.deposit
  ${ENV_PREFIX}NOTIFY_URL        ntfy topic, Discord webhook or webhook URL for notify (a secret: it grants posting)
  ${ENV_PREFIX}LLM_KEY           API key of the model provider used by the triage (optional for a local model)

Docs: ${HOMEPAGE}`;

const log = (m) => process.stderr.write(`[${NAME}] ${m}\n`);
// Output piped into « head » or a pager that quits: stop quietly instead of crashing.
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    stdio: { type: 'boolean' }, http: { type: 'boolean' }, demo: { type: 'boolean' }, config: { type: 'string', short: 'c' }, member: { type: 'string' }, json: { type: 'boolean' }, household: { type: 'boolean' }, deposit: { type: 'boolean' }, since: { type: 'string' }, apply: { type: 'string' }, out: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, force: { type: 'boolean' }, 'paperless-url': { type: 'string' }, 'accept-write-token': { type: 'boolean' }, extra: { type: 'string' }, 'no-env': { type: 'boolean' }, undo: { type: 'string' }, 'dry-run': { type: 'boolean' }, 'with-private': { type: 'boolean' }, for: { type: 'string' }, recipient: { type: 'string' }, year: { type: 'string' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  const cmd = positionals[0];
  if (values.version) return console.log(VERSION);
  if (values.help || !cmd) return console.log(HELP);
  const file = values.config || process.env[ENV_PREFIX + 'CONFIG'];
  const demo = values.demo || process.env[ENV_PREFIX + 'DEMO'] === '1';

  if (cmd === 'token') return console.log(crypto.randomBytes(32).toString('base64url'));

  if (cmd === 'box-wire') { // internal: used by box/install.sh, not documented for people
    await boxWire(positionals[1]);
    return;
  }
  if (cmd === 'box-qr') { // internal: used by « box pair »; the text comes on standard input, it may hold a password
    process.stdout.write(qrTerminal(fs.readFileSync(0, 'utf8').trim()));
    return;
  }
  if (cmd === 'init') {
    const demoTypes = demo ? [...new Set(JSON.parse(fs.readFileSync(new URL('../demo/household.json', import.meta.url), 'utf8')).documents.map((d) => d.type).filter(Boolean)), 'Divers'] : null; // + a name init does not know, to show how it is flagged
    const r = await runInit({ opts: { out: values.out, yes: values.yes, force: values.force, paperlessUrl: values['paperless-url'], acceptWriteToken: values['accept-write-token'], extra: values.extra, noEnv: values['no-env'], demo }, demoTypes });
    if (r.needToken) process.exit(2);
    return;
  }
  const cfg = loadConfig({ file, demo });
  for (const w of cfg.warnings) log(tr('WARNING: ') + w);

  if (cmd === 'check') {
    const { tools, sources } = buildApp(cfg, { log });
    console.log(tr('configuration OK — tools: %s', tools.map((t) => t.name).join(', ')));
    for (const m of cfg.household.members) {
      const t = secret('TOKEN' + envSuffix(m.id));
      console.log(`member ${m.id} (${m.name}): token ${!t ? `missing (${ENV_PREFIX}TOKEN${envSuffix(m.id)}): not served over HTTP` : t.length < 32 ? 'TOO SHORT (32 characters minimum)' : 'set'}`
        + `, calendar ${secret('CALENDAR_TOKEN' + envSuffix(m.id)) ? 'set' : 'off'}; data assigned to nobody: ${cfg.household.unassigned}`);
    }
    if (cfg.household.members.length) for (const w of await ambiguities(sources)) console.log(tr('WARNING: ') + w);
    console.log(tr('privacy: %s sensitive-content patterns active (misfiled payslips, bank statements, medical papers…)', cfg.policy.sensitive.length));
    if (cfg.policy.trusted.size) console.log(tr('WARNING: trusted_types %s: sensitive content shared with the model on purpose; a local model is recommended', [...cfg.policy.trusted].join(', ')));
    for (const t of cfg.policy.rules.documents.trusted_types.filter((x) => !cfg.policy.allowed.has(x))) console.log(tr('WARNING: trusted type "%s" is not in allowed_types: it stays withheld', t));
    console.log(cfg.notify.enabled ? `notify: on, ${cfg.notify.format}, titles ${cfg.notify.titles ? 'sent' : 'hidden'}, URL set` : 'notify: off');
    console.log(cfg.triage.enabled ? `triage: on, model "${cfg.llm?.model ?? 'demo'}", documents without a type ${cfg.triage.untyped === 'send' ? 'SENT' : 'not sent'}, ${cfg.triage.max_docs_per_day} documents / ${cfg.triage.max_tokens_per_day} tokens a day` : 'triage: off');
    if (cfg.triage.enabled && cfg.triage.schedule) console.log(`triage schedule: every day at ${cfg.triage.schedule.at} (${cfg.triage.schedule.timezone}), ${cfg.triage.schedule.max_docs} documents at most, proposals only (serve --http)`);
    if (sources.finances) { // open the budget now, so that a wrong folder or budget name shows up before serving
      let s = null;
      try { s = await sources.finances.snapshot(); } catch (e) {
        if (!/^actual: no budget file/.test(e.message)) throw e;
        console.log(tr('Budget: none in Actual yet. Open Actual and create one: Hearthold will find it by itself.'));
      }
      if (s) console.log(`budget OK — "${s.budget}", data as of ${s.updated || 'unknown'}, ${new Set(s.rows.map((r) => r.month)).size} months`);
    }
    console.log(JSON.stringify(cfg.policy.describe({ names: true }), null, 2));
    return;
  }
  if (cmd === 'member') {
    const [, action, id] = positionals;
    if (!['report', 'remove'].includes(action) || !id) { console.error(HELP); process.exit(2); }
    const { sources, audit } = buildApp(cfg, { log });
    const report = await memberReport(sources, cfg.household, id, cfg.audit.file ? audit : null);
    const out = action === 'report' ? report : exitPlan(report, { configFile: file });
    console.log(values.json ? JSON.stringify(out, null, 2) : action === 'report' ? formatReport(out) : formatPlan(out));
    return;
  }
  if (cmd === 'triage') {
    if (!cfg.triage.enabled) throw new Error('triage is disabled: set triage.enabled to true (see docs/triage.en.md)');
    if (values.apply || values.undo) {
      if (demo) throw new Error('--apply and --undo need a real Paperless: the demo saves no run');
      if (values.apply && values.undo) throw new Error('--apply or --undo, not both');
      if (!cfg.triage.write) throw new Error('triage.write is false: set it to true to write proposals (see docs/triage.en.md)');
      const writeToken = secret('PAPERLESS_WRITE_TOKEN');
      if (!writeToken) throw new Error(`${ENV_PREFIX}PAPERLESS_WRITE_TOKEN is empty: --apply and --undo use a separate token with the « change » permission`);
      const { audit } = buildApp(cfg, { log });
      const paperless = new Paperless({ ...cfg.paperless, token: writeToken }, cfg.policy);
      const opts = { paperless, stateDir: cfg.triage.state_dir, write: true, audit };
      const r = values.apply ? await applyRun({ ...opts, run: values.apply, recap: (m) => console.log(m) }) : await undoRun({ ...opts, run: values.undo });
      console.log(values.json ? JSON.stringify(r, null, 2) : formatApply(r, values.apply ? 'written' : 'put back'));
      return;
    }
    if (values.since && !isDate(values.since)) throw new Error('--since: a date such as 2026-12-01');
    const { audit, sources: { documents } } = buildApp(cfg, { log });
    const llm = demo ? new FakeLlm() : new Llm(cfg.llm);
    const r = await runTriage({ documents, policy: cfg.policy, triage: cfg.triage, llm, stateDir: demo ? null : cfg.triage.state_dir, audit, since: values.since || null });
    console.log(values.json ? JSON.stringify(r, null, 2) : formatTriage(r, cfg.triage));
    if (r.refused) process.exit(3);
    return;
  }
  if (cmd === 'dossier') {
    const id = positionals[1];
    if (!id) { for (const d of cfg.dossiers.values()) console.log(`${d.id}: ${d.title} (${d.papers.map((p) => p.name).join(', ')})`); return; }
    const dossier = cfg.dossiers.get(id);
    if (!dossier) throw new Error(tr('unknown dossier « %s »: %s', id, [...cfg.dossiers.keys()].join(', ')));
    if (values.member && !cfg.household.members.some((m) => m.id === values.member)) throw new Error(tr('unknown member: %s', values.member));
    const recipient = values.recipient === undefined ? null : checkRecipient(values.recipient);
    if (recipient && dossier.inventory) throw new Error(tr('the dossier « %s » comes with a table: ZIP file only, without --recipient', id));
    if (recipient && !cfg.pdf && !demo) throw new Error(tr('--recipient needs Gotenberg (pdf.url, see docs/dossier.en.md). Without it, the papers go in a ZIP file'));
    const { audit, sources: { documents } } = buildApp(cfg, { log });
    let plan = await planDossier({ documents, policy: cfg.policy, dossier, person: values.for ?? null, year: values.year ?? null, ...(values.member ? { sees: (d) => visibleTo(cfg.household, values.member, 'document', d) } : {}) });
    // Photos of the objects: only with a key made for that, and only those the household put in the album.
    const album = dossier.inventory && !demo && cfg.immich?.inventory_key ? new ImmichAlbum(cfg.immich) : null;
    if (album) plan = await addPhotos(plan, album, (p) => !values.member || visibleTo(cfg.household, values.member, 'photo', p));
    const listOnly = demo || values['dry-run'], extra = values['with-private'] ? privatePapers(plan) : [];
    if (extra.length) {
      log(tr('--with-private adds these papers, kept out by the privacy rules:'));
      for (const x of extra) log(`  ${x.paper.name}: ${x.doc.created || tr('no date')}  ${x.doc.title} (${reasonText(x.reason)})`);
      if (!listOnly && !values.yes) {
        if (!process.stdin.isTTY) throw new Error('--with-private asks for a confirmation: run it in a terminal, or add --yes');
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        const answer = await rl.question('Put them in the file? [y/N] ').finally(() => rl.close());
        if (!/^(y|yes|o|oui)$/i.test(answer.trim())) throw new Error('stopped: no file written');
      }
      plan = addPrivate(plan);
    }
    const target = values.out === '-' ? '-' : path.resolve(values.out || `dossier-${id}-${today()}.${recipient ? 'pdf' : 'zip'}`);
    const result = listOnly ? null : recipient ? await writeDossierPdf({ documents, plan, file: target, pdf: new Gotenberg(cfg.pdf), recipient, audit }) : await writeDossier({ documents, album, plan, file: target, audit });
    const lines = plan.lines.map(({ paper, found, withheld, ...l }) => ({ paper: paper.name, asked: paper.count, found: found.map((d) => ({ id: d.id, title: d.title, created: d.created, link: d.link, private: !!d.private, ...d.item })),
      withheld: withheld.map(({ doc, ...w }) => w), ...l }));
    if (target === '-' && result) {   // the file itself on the standard output: the list goes beside
      process.stderr.write(formatDossier(plan, result) + '\n');
      if (result.data) await new Promise((ok) => process.stdout.write(result.data, ok));
      return;
    }
    console.log(values.json ? JSON.stringify({ ...plan, lines, file: result?.file ?? null, ...(result?.skipped ? { recipient, skipped: result.skipped } : {}) }, null, 2) : formatDossier(plan, result));
    return;
  }
  if (cmd === 'notify') {
    if (!cfg.notify.enabled && !demo) throw new Error('notify is disabled: set notify.enabled to true (see docs/notifications.en.md)');
    const dryRun = demo || !!values['dry-run'];
    const { audit, sources: { documents, subscriptions, finances } } = buildApp(cfg, { log });
    const opts = { documents, subscriptions, policy: cfg.policy, notify: cfg.notify, url: cfg.notify.url, stateFile: demo ? null : cfg.notify.state_file, dryRun, audit };
    const r = await runNotify(opts);
    // The deadlines first: a budget that cannot be read must not keep them from being sent.
    const recap = cfg.notify.monthly_recap || demo ? await runRecap({ ...opts, finances }).catch((e) => { process.exitCode = 1; log(`recap: ${e.message}`); return { sent: 0, text: null, error: e.message }; }) : null;
    if (values.json) { console.log(JSON.stringify(recap ? { ...r, recap } : r, null, 2)); return; }
    if (!r.text) console.log('nothing to announce today');
    else console.log(`${r.text}\n\n${dryRun ? '(dry run: nothing sent, nothing remembered)' : `sent: ${r.sent}${r.pending ? `, ${r.pending} left for the next run` : ''}`}`);
    if (recap?.text) console.log(`\n--- monthly recap\n${recap.text}\n\n${dryRun ? '(dry run: nothing sent, nothing remembered)' : 'sent'}`);
    else if (recap?.waiting) console.log(`monthly recap: waiting, ${recap.waiting}`);
    return;
  }
  if (cmd === 'home') {
    if (!cfg.home.enabled) throw new Error('the home screen is disabled: set home.enabled to true (see docs/accueil.en.md)');
    const [, action, id] = positionals, devices = new Devices(cfg.home.state_dir), { members } = cfg.household;
    if (action === 'devices') {
      const say = values.json ? (x) => x : tr;    // --json is read by programs: always in English
      const list = devices.list().map((d) => ({ ...d, sees: d.member === null ? say('THE WHOLE HOUSEHOLD') : members.find((m) => m.id === d.member)?.name ?? say('nothing (no longer a member)') }));
      if (values.json) console.log(JSON.stringify(list, null, 2));
      else console.log(list.length ? list.map((d) => `${d.id}  ${d.name.padEnd(8)} ${tr('sees: %s  %spaired %s, last used %s', d.sees, d.deposit ? tr('MAY ADD PAPERS  ') : '', d.paired, d.last_used)}`).join('\n') : tr('no device'));
      return;
    }
    if (action === 'remove') {
      if (!devices.remove(id ?? '')) throw new Error(tr('no such device: see « home devices »'));
      return console.log(tr('device disconnected'));
    }
    if (action === 'alert') { // the box, about itself; nothing of it goes to the log
      const push = cfg.home.notifications && createPush({ stateDir: cfg.home.state_dir, devices, principals: [{ id: null }], policy: null, at: cfg.home.notifications_at, timezone: cfg.home.timezone, log });
      if (!push) throw new Error('notifications are off: set home.notifications to true');
      const r = await push.alert(fs.readFileSync(0, 'utf8'));
      console.log(JSON.stringify(r));
      process.exitCode = r.sent + r.waiting ? 0 : 3; // 3: no phone could be told
      return;
    }
    if (action !== 'pair') { console.error(HELP); process.exit(2); }
    if (values.member && values.household) throw new Error(tr('--member or --household, not both'));
    if (values.member && !members.some((m) => m.id === values.member)) throw new Error(tr('unknown member: %s', values.member));
    if (members.length && !values.member && !values.household) throw new Error(tr('whose phone? --member %s, or --household to show everything', members.map((m) => m.id).join(' | --member ')));
    if (values.deposit && !cfg.home.deposit) throw new Error('--deposit: set home.deposit to true first (see docs/accueil.en.md)');
    const code = devices.newCode(values.member || null, !!values.deposit);
    const link = cfg.home.public_url ? `${cfg.home.public_url}/home/#${code}` : null;
    if (values.json) return console.log(JSON.stringify({ code, link }));
    console.log((values.member ? tr('This phone will see: what %s may see.', members.find((m) => m.id === values.member).name)
      : tr('This phone will see: the papers and calendars of the WHOLE household, within the privacy rules.')) + (values.deposit ? tr(' It may ADD papers to Paperless.') : ''));
    if (link && process.stdout.isTTY) process.stdout.write('\n' + qrTerminal(link));
    console.log('\n' + (link ? tr('Scan the code, or open %s and type: %s', `${cfg.home.public_url}/home/`, code) : tr('Open /home/ at the HTTPS address of Hearthold and type: %s', code)) + '\n' + tr('It works once, for 5 minutes.'));
    return;
  }
  if (cmd === 'audit') {
    const { audit } = buildApp(cfg, { log });
    if (!cfg.audit.file) return log('no audit file configured (audit.file)');
    for (const e of audit.tail(Number(positionals[1]) || 20)) console.log(JSON.stringify(e));
    return;
  }
  if (cmd !== 'serve') { console.error(HELP); process.exit(2); }

  const { server, sources, principals, audit } = buildApp(cfg, { log });
  if (values.stdio || !values.http) {
    const who = values.member ? principals.find((p) => p.id === values.member) : principals[0];
    if (!who) throw new Error(`unknown member: ${values.member}`);
    serveStdio(who.server);
    log(`${VERSION} ready on stdio${demo ? ' (demo household)' : ''}${who.id ? ` for member ${who.id}` : ''}`);
    return;
  }
  if (values.member) throw new Error('--member is for --stdio; over HTTP each member uses their own token');
  let token = secret('TOKEN');
  if (!token && demo) { token = crypto.randomBytes(32).toString('base64url'); log(`demo access token: ${token}`); }
  let calendarToken = secret('CALENDAR_TOKEN');
  if (!calendarToken && demo) { calendarToken = crypto.randomBytes(32).toString('base64url'); log(`demo calendar key: /calendar.ics?key=${calendarToken}`); }
  const members = [];
  for (const p of principals.slice(1)) {
    let t = secret('TOKEN' + envSuffix(p.id));
    if (!t && demo) { t = crypto.randomBytes(32).toString('base64url'); log(`demo token of member ${p.id}: ${t}`); }
    if (!t) { log(`member ${p.id}: no ${ENV_PREFIX}TOKEN${envSuffix(p.id)}, not served over HTTP`); continue; }
    members.push({ id: p.id, server: p.server, sources: p.sources, token: t, calendarToken: secret('CALENDAR_TOKEN' + envSuffix(p.id)) || null });
  }
  const home = cfg.home.enabled ? createHome({ home: cfg.home, principals, policy: cfg.policy, audit, log, demo, englishOnly: demo ? false : cfg.immich?.english_only ?? true, llm: cfg.home.assistant && !demo ? new Llm(cfg.llm) : null, llmUrl: cfg.llm?.url, llmAtHome: cfg.llm?.at_home === true, depositTo: cfg.home.deposit && !demo ? { url: cfg.paperless.url, token: secret('PAPERLESS_DEPOSIT_TOKEN') } : null }) : null;
  const srv = createHttpServer({ server, token, calendarToken, sources, members, home, cfg, log });
  if (home?.push) { home.push.start(); log(`notifications to the phones every day at ${cfg.home.notifications_at} (${cfg.home.timezone})`); }
  srv.listen(cfg.http.port, cfg.http.host, () => {
    log(`${VERSION} ready on http://${cfg.http.host}:${cfg.http.port}/mcp${demo ? ' (demo household)' : ''}`);
    if (demo && cfg.home.enabled) log(`open this in a browser: http://127.0.0.1:${cfg.http.port}/home/`);
  });
  const { schedule } = cfg.triage;
  if (cfg.triage.enabled && schedule && !demo) {
    const llm = new Llm(cfg.llm);
    createScheduler({ schedule, stateDir: cfg.triage.state_dir, log,
      run: (now) => runTriage({ documents: sources.documents, policy: cfg.policy, triage: cfg.triage, llm, stateDir: cfg.triage.state_dir, audit, now, maxDocs: schedule.max_docs, client: 'triage-schedule' }) }).start();
    log(`triage scheduled every day at ${schedule.at} (${schedule.timezone}), proposals only`);
  }
  const stop = () => srv.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main(process.argv.slice(2)).catch((e) => { log(tr('error: ') + e.message); process.exit(1); });
