#!/usr/bin/env node
// Command line: hearthold serve [--stdio|--http] [--config file] [--demo] · hearthold audit [n] · hearthold check · hearthold token
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { loadConfig, secret } from './config.mjs';
import { buildApp } from './app.mjs';
import { createHttpServer } from './http.mjs';
import { envSuffix, ambiguities } from './members.mjs';
import { memberReport, exitPlan, formatReport, formatPlan } from './exit.mjs';
import { serveStdio } from './stdio.mjs';
import { runTriage, formatTriage, FakeLlm } from './triage.mjs';
import { Llm } from './llm.mjs';
import { runNotify } from './notify.mjs';
import { applyRun, undoRun, formatApply } from './triage-apply.mjs';
import { Paperless } from './connectors/paperless.mjs';
import { Devices, createHome } from './home.mjs';
import { runInit } from './init.mjs';
import { boxWire } from './box-wire.mjs';
import { qrTerminal } from './qr.mjs';
import { isDate } from './dates.mjs';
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
  ${NAME} notify [--dry-run] [--json] --config FILE  send the deadlines that reach their reminder date (each once); --demo shows the message
  ${NAME} home pair [--member ID | --household] [--deposit] --config FILE   one-time code to show the week and the deadlines on a phone
  ${NAME} home devices | remove DEVICE --config FILE   phones connected, or disconnect one
  ${NAME} token                                    print a new random access token

Secrets (environment, or NAME_FILE pointing to a file):
  ${ENV_PREFIX}TOKEN             bearer token for /mcp (32+ characters)
  ${ENV_PREFIX}CALENDAR_TOKEN    key for /calendar.ics?key=… (optional, enables the feed)
  ${ENV_PREFIX}PAPERLESS_TOKEN   Paperless API token of a read-only user
  ${ENV_PREFIX}TOKEN_<ID>        bearer token of a household member (see docs/membres.md)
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
    stdio: { type: 'boolean' }, http: { type: 'boolean' }, demo: { type: 'boolean' }, config: { type: 'string', short: 'c' }, member: { type: 'string' }, json: { type: 'boolean' }, household: { type: 'boolean' }, deposit: { type: 'boolean' }, since: { type: 'string' }, apply: { type: 'string' }, out: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, force: { type: 'boolean' }, 'paperless-url': { type: 'string' }, 'accept-write-token': { type: 'boolean' }, extra: { type: 'string' }, 'no-env': { type: 'boolean' }, undo: { type: 'string' }, 'dry-run': { type: 'boolean' },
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
  for (const w of cfg.warnings) log(`WARNING: ${w}`);

  if (cmd === 'check') {
    const { tools, sources } = buildApp(cfg, { log });
    console.log(`configuration OK — tools: ${tools.map((t) => t.name).join(', ')}`);
    for (const m of cfg.household.members) {
      const t = secret('TOKEN' + envSuffix(m.id));
      console.log(`member ${m.id} (${m.name}): token ${!t ? `missing (${ENV_PREFIX}TOKEN${envSuffix(m.id)}): not served over HTTP` : t.length < 32 ? 'TOO SHORT (32 characters minimum)' : 'set'}`
        + `, calendar ${secret('CALENDAR_TOKEN' + envSuffix(m.id)) ? 'set' : 'off'}; data assigned to nobody: ${cfg.household.unassigned}`);
    }
    if (cfg.household.members.length) for (const w of await ambiguities(sources)) console.log(`WARNING: ${w}`);
    console.log(`privacy: ${cfg.policy.sensitive.length} sensitive-content patterns active (misfiled payslips, bank statements, medical papers…)`);
    if (cfg.policy.trusted.size) console.log(`WARNING: trusted_types ${[...cfg.policy.trusted].join(', ')}: sensitive content shared with the model on purpose; a local model is recommended`);
    for (const t of cfg.policy.rules.documents.trusted_types.filter((x) => !cfg.policy.allowed.has(x))) console.log(`WARNING: trusted type "${t}" is not in allowed_types: it stays withheld`);
    console.log(cfg.notify.enabled ? `notify: on, ${cfg.notify.format}, titles ${cfg.notify.titles ? 'sent' : 'hidden'}, URL set` : 'notify: off');
    console.log(cfg.triage.enabled ? `triage: on, model "${cfg.llm?.model ?? 'demo'}", documents without a type ${cfg.triage.untyped === 'send' ? 'SENT' : 'not sent'}, ${cfg.triage.max_docs_per_day} documents / ${cfg.triage.max_tokens_per_day} tokens a day` : 'triage: off');
    if (sources.finances) { // open the budget now, so that a wrong folder or budget name shows up before serving
      let s = null;
      try { s = await sources.finances.snapshot(); } catch (e) {
        if (!/^actual: no budget file/.test(e.message)) throw e;
        console.log('WARNING: budget: no budget in Actual yet (fine on a new installation: create one in Actual, Hearthold will find it)');
      }
      if (s) console.log(`budget OK — "${s.budget}", data as of ${s.updated || 'unknown'}, ${new Set(s.rows.map((r) => r.month)).size} months`);
    }
    console.log(JSON.stringify(cfg.policy.describe(), null, 2));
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
    if (!cfg.triage.enabled) throw new Error('triage is disabled: set triage.enabled to true (see docs/triage.md)');
    if (values.apply || values.undo) {
      if (demo) throw new Error('--apply and --undo need a real Paperless: the demo saves no run');
      if (values.apply && values.undo) throw new Error('--apply or --undo, not both');
      if (!cfg.triage.write) throw new Error('triage.write is false: set it to true to write proposals (see docs/triage.md)');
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
  if (cmd === 'notify') {
    if (!cfg.notify.enabled && !demo) throw new Error('notify is disabled: set notify.enabled to true (see docs/notifications.md)');
    const dryRun = demo || !!values['dry-run'];
    const { audit, sources: { documents, subscriptions } } = buildApp(cfg, { log });
    const r = await runNotify({ documents, subscriptions, policy: cfg.policy, notify: cfg.notify, url: cfg.notify.url, stateFile: demo ? null : cfg.notify.state_file, dryRun, audit });
    if (values.json) console.log(JSON.stringify(r, null, 2));
    else if (!r.text) console.log('nothing to announce today');
    else console.log(`${r.text}\n\n${dryRun ? '(dry run: nothing sent, nothing remembered)' : `sent: ${r.sent}${r.pending ? `, ${r.pending} left for the next run` : ''}`}`);
    return;
  }
  if (cmd === 'home') {
    if (!cfg.home.enabled) throw new Error('the home screen is disabled: set home.enabled to true (see docs/accueil.md)');
    const [, action, id] = positionals, devices = new Devices(cfg.home.state_dir), { members } = cfg.household;
    if (action === 'devices') {
      const list = devices.list().map((d) => ({ ...d, sees: d.member === null ? 'the whole household' : members.find((m) => m.id === d.member)?.name ?? 'nothing (no longer a member)' }));
      if (values.json) console.log(JSON.stringify(list, null, 2));
      else console.log(list.length ? list.map((d) => `${d.id}  ${d.name.padEnd(8)} sees: ${d.sees}  ${d.deposit ? 'MAY ADD PAPERS  ' : ''}paired ${d.paired}, last used ${d.last_used}`).join('\n') : 'no device');
      return;
    }
    if (action === 'remove') {
      if (!devices.remove(id ?? '')) throw new Error('no such device: see « home devices »');
      return console.log('device disconnected');
    }
    if (action !== 'pair') { console.error(HELP); process.exit(2); }
    if (values.member && values.household) throw new Error('--member or --household, not both');
    if (values.member && !members.some((m) => m.id === values.member)) throw new Error(`unknown member: ${values.member}`);
    if (members.length && !values.member && !values.household) throw new Error(`whose phone? --member ${members.map((m) => m.id).join(' | --member ')}, or --household to show everything`);
    if (values.deposit && !cfg.home.deposit) throw new Error('--deposit: set home.deposit to true first (see docs/accueil.md)');
    const code = devices.newCode(values.member || null, !!values.deposit);
    const link = cfg.home.public_url ? `${cfg.home.public_url}/home/#${code}` : null;
    if (values.json) return console.log(JSON.stringify({ code, link }));
    console.log(`This phone will see: ${values.member ? `what ${members.find((m) => m.id === values.member).name} may see` : 'the papers and calendars of the WHOLE household, within the privacy rules'}.${values.deposit ? ' It may ADD papers to Paperless.' : ''}`);
    if (link && process.stdout.isTTY) process.stdout.write('\n' + qrTerminal(link));
    console.log(`\n${link ? `Scan the code, or open ${cfg.home.public_url}/home/` : 'Open /home/ at the HTTPS address of Hearthold'} and type: ${code}\nIt works once, for 5 minutes.`);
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
  const srv = createHttpServer({ server, token, calendarToken, sources, members, home: cfg.home.enabled ? createHome({ home: cfg.home, principals, policy: cfg.policy, audit, log, depositTo: cfg.home.deposit && !demo ? { url: cfg.paperless.url, token: secret('PAPERLESS_DEPOSIT_TOKEN') } : null }) : null, cfg, log });
  srv.listen(cfg.http.port, cfg.http.host, () => log(`${VERSION} ready on http://${cfg.http.host}:${cfg.http.port}/mcp${demo ? ' (demo household)' : ''}`));
  const stop = () => srv.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main(process.argv.slice(2)).catch((e) => { log(`error: ${e.message}`); process.exit(1); });
