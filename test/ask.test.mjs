import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askable, createAssistant, parseTurns } from '../src/ask.mjs';
import { buildApp } from '../src/app.mjs';
import { loadConfig } from '../src/config.mjs';
import { createHome, Devices, parseHome } from '../src/home.mjs';
import { createHttpServer } from '../src/http.mjs';
import { Llm } from '../src/llm.mjs';

const cfg = loadConfig({ demo: true }), app = buildApp(cfg, { log: () => {} });
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ask-'));
const call = (name, args = {}, id = 'c1') => ({ text: '', calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }], usage: { input: 10, output: 5 } });
const say = (text) => ({ text, calls: [], usage: { input: 10, output: 5 } });
/** A model that plays its part line by line, and keeps what it was given. */
const model = (...lines) => { const seen = []; return { seen, async chat(messages, tools) { seen.push(structuredClone({ messages, tools: tools.map((t) => t.function.name) })); const l = lines.shift() ?? say('fin'); if (l instanceof Error) throw l; return l; } }; };
const user = (content) => [{ role: 'user', content }];
const make = (llm, extra = {}) => { const stateDir = temp(), a = createAssistant({ llm, policy: cfg.policy, stateDir, tokensPerDay: 1000, ...extra }); return { stateDir, a, ask: (q, tools = askable(app.tools, false), device = 'd') => a.answer({ device, turns: user(q), tools, lang: 'fr' }) }; };

test('ask: tools that write are never given, money only where the screen shows it', () => {
  const t = (name, readOnlyHint) => ({ name, annotations: { readOnlyHint } }), all = [t('search_documents', true), t('create_reminder', false), t('unknown'), t('account_balances', true), t('spending_by_category', true)];
  assert.deepEqual(askable(all, false).map((x) => x.name), ['search_documents']);
  assert.deepEqual(askable(all, true).map((x) => x.name), ['search_documents', 'account_balances', 'spending_by_category']);
});

test('ask: the answer names the papers used; what is confidential never reaches the model', async () => {
  const m = model(call('search_documents', { query: 'assurance' }), say('**Elle finit bientôt.**')), r = await make(m).ask('Quand finit mon assurance ?');
  assert.equal(r.text, 'Elle finit bientôt.'); assert.ok(r.papers.length); assert.deepEqual(r.used, ['search_documents']);
  const pay = model(call('search_documents', { query: 'salaire' }), say('Un papier confidentiel existe.')), s = await make(pay).ask('Mon salaire ?');
  assert.deepEqual(s.papers, []); assert.match(pay.seen[1].messages.at(-1).content, /confidential/); assert.doesNotMatch(JSON.stringify(pay.seen), /Bulletin de salaire/);
});

test('ask: an identifier typed in a question is masked, a tool not offered is not run', async () => {
  const m = model(call('create_reminder', { title: 'x' }), say('non')); let ran = false;
  await make(m).ask('Mon IBAN est FR76 3000 6000 0112 3456 7890 189, à qui est-il ?', [{ name: 'privacy_rules', description: '', inputSchema: {}, async run() { ran = true; } }]);
  assert.doesNotMatch(JSON.stringify(m.seen), /3456/); assert.match(m.seen[1].messages.at(-1).content, /no such tool/); assert.equal(ran, false);
});

test('ask: rounds are counted, the last one has no tool left', async () => {
  const m = model(...Array.from({ length: 9 }, () => call('upcoming_deadlines', { days: 30 })));
  assert.deepEqual(await make(m, { tokensPerDay: 100000 }).ask('?'), { error: 'model' });
  assert.equal(m.seen.length, 5); assert.deepEqual(m.seen.at(-1).tools, []);
});

test('ask: the allowance of the day holds across a restart, and a failure is said plainly', async () => {
  const x = make(model(say('a')), { tokensPerDay: 15 });
  assert.equal((await x.ask('1')).text, 'a'); assert.deepEqual(await x.ask('2'), { error: 'limit' });
  const again = createAssistant({ llm: model(say('b')), policy: cfg.policy, stateDir: x.stateDir, tokensPerDay: 15 });
  assert.deepEqual(await again.answer({ device: 'e', turns: user('3'), tools: [], lang: 'fr' }), { error: 'limit' });
  assert.deepEqual(await make(model(new Error('down'))).ask('?'), { error: 'model' });
});

test('ask: one question at a time by phone, thirty an hour', async () => {
  let free; const slow = { chat: () => new Promise((r) => { free = () => r(say('ok')); }) }, x = make(slow), first = x.ask('1');
  assert.deepEqual(await x.ask('2'), { error: 'busy' }); free(); assert.equal((await first).text, 'ok');
  const y = make({ chat: async () => ({ ...say('ok'), usage: { input: 0, output: 0 } }) });
  for (let i = 0; i < 30; i++) assert.equal((await y.ask('q')).text, 'ok');
  assert.deepEqual(await y.ask('q'), { error: 'limit' }); assert.equal((await y.ask('q', [], 'other')).text, 'ok');
});

test('ask: the turns sent by the page are checked', () => {
  for (const bad of [null, [], 'x', [{ role: 'system', content: 'x' }], [{ role: 'user', content: 3 }], [{ role: 'user', content: ' ' }], [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]]) assert.equal(parseTurns(bad), null);
  assert.equal(parseTurns(user('x'.repeat(5000)))[0].content.length, 1000);
});

test('ask: over HTTP, off by default, for a paired phone and from the page only', async () => {
  const dir = temp(), devices = new Devices(dir), llm = model(say('Bonjour'));
  const start = async (home, more) => { const s = createHttpServer({ server: app.server, token: 'x'.repeat(40), sources: app.sources, cfg: { http: {} }, home: createHome({ home: { ...parseHome(home), state_dir: dir }, principals: app.principals, policy: cfg.policy, audit: app.audit, ...more }) }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s; };
  const on = await start({ assistant: true }, { llm, llmUrl: 'https://ia.example/v1' }), off = await start({}, { llm });
  const at = (s) => `http://127.0.0.1:${s.address().port}`, post = (s, name, body, h = {}) => fetch(`${at(s)}/home/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: at(s), ...h }, body: JSON.stringify(body) });
  try {
    assert.equal((await post(on, 'ask', { turns: user('?') })).status, 401);
    const Cookie = (await post(on, 'pair', { code: devices.newCode(null) })).headers.get('set-cookie').split(';')[0];
    assert.equal((await post(on, 'ask', { turns: user('?') }, { Cookie, Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(on, 'ask', { turns: [] }, { Cookie })).status, 400);
    assert.equal((await post(on, 'ask', { turns: user('x'.repeat(70000)) }, { Cookie })).status, 413);
    assert.equal((await post(off, 'ask', { turns: user('?') }, { Cookie })).status, 403);
    const r = await post(on, 'ask', { turns: user('Salut') }, { Cookie }); assert.equal(r.status, 200); assert.equal((await r.json()).text, 'Bonjour');
    assert.ok(!llm.seen[0].tools.some((n) => ['create_reminder', 'spending_by_category', 'account_balances', 'check_subscriptions'].includes(n)));
    const shown = (s) => fetch(at(s) + '/home/data', { headers: { Cookie } }).then((x) => x.json()).then((d) => d.assistant);
    assert.deepEqual(await shown(on), { host: 'ia.example', local: false }); assert.equal(await shown(off), undefined);
  } finally { on.close(); off.close(); }
});

test('llm: a turn with tools, and the key never in an error', async () => {
  let sent; const reply = (status, body) => new Llm({ url: 'http://ollama:11434/v1', model: 'm', key: 'SECRET' }, async (u, o) => { sent = JSON.parse(o.body); return new Response(JSON.stringify(body), { status }); });
  const r = await reply(200, { choices: [{ message: { content: null, tool_calls: [{ id: 'a', function: { name: 't', arguments: '{}' } }, { nope: 1 }] } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }).chat(user('q'), [{ type: 'function', function: { name: 't' } }]);
  assert.deepEqual([r.text, r.calls.length, r.usage], ['', 1, { input: 3, output: 2 }]); assert.equal(sent.tools.length, 1); assert.equal(sent.response_format, undefined);
  await assert.rejects(reply(400, {}).chat(user('q')), (e) => /HTTP 400/.test(e.message) && !/SECRET/.test(e.message));
});

test('config: the assistant needs a model, chosen by the household', () => {
  const f = path.join(temp(), 'c.json'), load = (c) => { fs.writeFileSync(f, JSON.stringify(c)); return loadConfig({ file: f, env: {} }); };
  assert.throws(() => load({ home: { enabled: true, assistant: true } }), /home\.assistant needs llm\.url/);
  assert.equal(load({ wallos: { db: 'wallos.db' }, home: { enabled: true, assistant: true }, llm: { url: 'http://ollama:11434/v1', model: 'm' } }).llm.timeout_s, 30);
  const llm = { url: 'http://ollama:11434/v1', model: 'm' }, home = { enabled: true, assistant: true }, wallos = { db: 'wallos.db' };
  assert.equal(load({ wallos, home, llm }).llm.at_home, undefined, 'a local address alone does not mean that nothing leaves');
  assert.equal(load({ wallos, home, llm: { ...llm, at_home: true } }).llm.at_home, true);
  assert.throws(() => load({ wallos, home, llm: { url: 'https://ia.example/v1', model: 'm', at_home: true } }), /not at home/);
  assert.deepEqual(createAssistant({ llm: {}, url: llm.url, policy: cfg.policy, stateDir: temp(), tokensPerDay: 1 }).where, { host: 'ollama', local: false });
  assert.throws(() => parseHome({ assistant_tokens_per_day: 5 }), /assistant_tokens_per_day/);
});
