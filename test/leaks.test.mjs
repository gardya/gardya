// Nothing confidential comes out, whatever the way out. This test blocks a version.
// An invented household where every piece of data carries a mark of its own (leaks/family.mjs), and everything Hearthold can give out,
// called for the household and for each member (leaks/run.mjs). A mark found where the rules forbid it fails, with the name of the output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './leaks/run.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url)), read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const modules = fs.readdirSync(SRC, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.mjs')).sort();
const all = (text, re) => [...new Set([...text.matchAll(re)].map((m) => m[1]))];
let seen = null;

test('leaks: every output, for the household and for each member', { timeout: 120_000 }, async () => {
  const r = await run(SRC);
  assert.deepEqual(r.leaks, [], 'a private word came out');
  assert.deepEqual(r.empty, [], 'an output did not show what it must: it proves nothing any more');
  assert.deepEqual(r.unknown, [], 'the invented Paperless does not know this address: teach it, in leaks/family.mjs');
  seen = r.seen;
});

// The list of the outputs comes from the code. Something new and not covered fails here: call it in leaks/run.mjs, or say below why it can tell nothing.
const NOT_CALLED = {
  commands: { init: 'writes a configuration, from the names of the types only', 'box-wire': 'sets the applications of the box up, before any paper', 'box-qr': 'draws the text it is given' },
  options: { demo: 'the fictional household', pdf: 'the papers of the dossier already checked, stamped', for: 'chooses among them', year: 'chooses among them', recipient: 'the name stamped on them', 'paperless-url': 'init', 'accept-write-token': 'init', extra: 'init', force: 'init', 'no-env': 'init' },
};
// Every module that sends, prints, writes or logs, and what looks at it.
const WAYS_OUT = {
  'app.mjs': 'logs', 'ask.mjs': 'AI question, home ask', 'audit.mjs': 'audit log', 'box-wire.mjs': 'not a paper: it sets the applications up', 'cli.mjs': 'the commands', 'connectors/actual.mjs': 'logs', 'connectors/caldav.mjs': 'reads; the reminder',
  'connectors/immich-album.mjs': 'reads', 'connectors/immich.mjs': 'reads', 'connectors/paperless.mjs': 'reads; triage --apply', 'deposit.mjs': 'home deposit', 'dossier.mjs': 'dossier', 'home.mjs': 'home', 'home/app.mjs': 'the phone: home data', 'home/ask.mjs': 'the phone: home ask',
  'home/deposit.mjs': 'the phone: home deposit', 'home/push.mjs': 'the phone: home push', 'home/sw.mjs': 'the phone: push', 'http.mjs': 'the server', 'init.mjs': 'not a paper: a configuration', 'llm.mjs': 'AI question, AI sorting', 'mcp.mjs': 'the tools', 'members.mjs': 'logs',
  'notify.mjs': 'notify', 'pdf.mjs': 'the dossier in one PDF', 'push.mjs': 'push', 'stdio.mjs': 'upcoming_deadlines by serve --stdio', 'triage-apply.mjs': 'triage --apply, --undo', 'triage-schedule.mjs': 'logs: numbers only', 'triage.mjs': 'triage, AI sorting', 'zip-write.mjs': 'dossier: the file',
};

test('leaks: nothing Hearthold can give out is left aside', () => {
  assert.ok(seen, 'the test above did not finish');
  const cli = read('cli.mjs'), home = read('home.mjs'), missing = [];
  const need = (kind, names, have, atLeast) => {
    assert.ok(names.length >= atLeast, `${kind}: only ${names.length} found in the code, is it written another way now?`);
    for (const n of names) if (!have.has(n) && !NOT_CALLED[kind]?.[n]) missing.push(`${kind}: ${n}`);
  };
  need('tools', modules.flatMap((f) => all(read(f), /name: '([a-z_]+)',\s+title: /g)), seen.tools, 11);
  need('routes', modules.filter((f) => !f.startsWith('home/')).flatMap((f) => all(read(f), /pathname === '([^']+)'/g)), seen.routes, 3);
  need('routes', all(home, /\bname === '([a-z-]+)'/g).map((n) => `/home/${n}`), seen.routes, 7);
  need('commands', all(cli, /\bcmd === '([a-z-]+)'/g), seen.commands, 11);
  need('commands', all(cli, /\baction === '([a-z-]+)'/g), new Set([...seen.commands].map((c) => c.split(' ').at(-1))), 4);
  need('options', all(cli.slice(cli.indexOf('parseArgs('), cli.indexOf('const cmd = ')), /'?([a-z][a-z-]*)'?: \{ type: /g), seen.options, 20);
  need('formats', all(/\[([^\]]+)\]\.includes\(n\.format\)/.exec(read('notify.mjs'))[1], /'(\w+)'/g), seen.formats, 3);
  for (const f of modules) if (/fetch\w*\(|console\.|process\.std(out|err)|writeFileSync|writeSync|appendFile|createWriteStream|res\.(end|write)|\blog\(/.test(read(f)) && !WAYS_OUT[f]) missing.push(`way out: ${f}`);
  assert.deepEqual(missing, [], 'new, and not covered by the leak test: see NOT_CALLED and WAYS_OUT');
  // The error of a damaged JSON quotes the answer: sources are read with readJson (privacy.mjs), or inside a try that tells nothing.
  const direct = modules.filter((f) => !f.startsWith('home/') && /\.json\(\)/.test(read(f)));
  assert.deepEqual(direct, ['box-wire.mjs', 'deposit.mjs', 'init.mjs', 'privacy.mjs'], 'read the answers of the sources with readJson');
});

/** A copy of the program with known bugs put back. A text that is no longer there fails: the proof must follow the code. */
function broken(changes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-broken-'));
  for (const d of ['src', 'config', 'demo', 'package.json']) fs.cpSync(path.join(SRC, '..', d), path.join(root, d), { recursive: true });
  for (const [file, from, to] of changes) {
    const p = path.join(root, 'src', file), s = fs.readFileSync(p, 'utf8');
    assert.equal(s.split(from).length, 2, `${file}: « ${from} » must be there once`);
    fs.writeFileSync(p, s.replace(from, () => to));
  }
  return root;
}
async function found(changes, opts) {
  const root = broken(changes);
  try { return (await run(path.join(root, 'src'), opts)).leaks; } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}

test('leaks: the bug of 0.13.0 put back is caught, in every output it reached', { timeout: 120_000 }, async () => {
  const cut = "truncate_content: 'true', page_size: "; // the lists judged the first 550 characters of a paper
  const leaks = await found([['connectors/paperless.mjs', "page_size: filter ? ", `${cut}filter ? `], ['connectors/paperless.mjs', "'isnull', false]), page_size: ", `'isnull', false]), ${cut}`]], { commands: false });
  for (const output of ['upcoming_deadlines', 'search_documents', 'calendar.ics', 'home data', 'AI question']) {
    for (const who of ['household', 'camille', 'alex']) assert.ok(leaks.includes(`${output} (${who}): title of a payslip filed as an invoice, betrayed far into its text`), `${output} (${who}) not caught`);
  }
});

test('leaks: the other bugs this test found are caught when put back', { timeout: 120_000 }, async () => {
  const leaks = await found([
    ['exit.mjs', 'policy.classify(d)', "policy.classify({ ...d, judged: undefined, content: '' })"], // judged on its title alone
    ['notify.mjs', 'title: named(e, titles, T[lang]), source', 'title: e.title, source'],
    ['tools.mjs', 'return policy.describe();', 'return policy.describe({ names: true });'],
    ['privacy.mjs', 'raw = text.slice(at, at + MAX_SCAN), read = raw.', 'raw = text.slice(at, at + MAX_SCAN), read = raw && "".'], // words cut by the end of a line
    ['privacy.mjs', 'at === 0 || at < text.length', 'at === 0'], // only the first 200,000 characters
    ['privacy.mjs', 'throw e instanceof SyntaxError ? new Error(`${app}: the answer is damaged or is not JSON`) : e', 'throw e'],
    ['connectors/paperless.mjs', 'd && d.type === type ? d.content : null', 'd ? d.content : null'], // filed again between two readings
    ['dossier.mjs', 'now && sees(now) ? now : null', 'now'],
  ]);
  for (const l of ['member report (camille): title of a payslip of Camille', 'notify without titles (nobody): title of an ordinary paper of the household', 'privacy_rules (camille): a hidden category', 'privacy_rules (alex): the name of a private calendar',
    'read_document (household): text of a payslip whose words are cut by a line break', 'AI sorting (household): text of recovery codes with their accents apart', 'dossier: the file (household): the file of a payslip whose words are cut by a hyphen',
    'upcoming_deadlines (alex): title of a bank statement betrayed after 250,000 characters', 'logs of the server (nobody): text of a payslip filed as an invoice, betrayed far into its text',
    'AI sorting (household): text of a paper filed again as medical', 'dossier: the file (camille): the file of a paper given to Alex']) assert.ok(leaks.includes(l), `not caught: ${l}`);
});
