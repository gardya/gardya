import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';
import { buildApp } from '../src/app.mjs';
import { createHttpServer } from '../src/http.mjs';

const TOKEN = 'x'.repeat(40);
const CAL = 'c'.repeat(40);
let srv, base;

before(async () => {
  const cfg = loadConfig({ demo: true });
  cfg.http.allowed_origins = ['https://chat.example.org'];
  const { server, sources } = buildApp(cfg, { log: () => {} });
  srv = createHttpServer({ server, token: TOKEN, calendarToken: CAL, sources, cfg });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const post = (body, headers = {}) => fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health is open', async () => { assert.equal((await fetch(base + '/health')).status, 200); });

test('a token is required', async () => {
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: '' })).status, 401);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer ' + 'y'.repeat(40) })).status, 401);
});

test('a short token is refused at start', () => {
  assert.throws(() => createHttpServer({ server: {}, token: 'short', sources: {}, cfg: { http: {} } }), /32 characters/);
});

test('foreign origins are refused, allowed ones accepted', async () => {
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://chat.example.org' })).status, 200);
});

test('JSON-RPC over POST', async () => {
  const r = await post({ jsonrpc: '2.0', id: 7, method: 'tools/list' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).id, 7);
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await fetch(base + '/mcp', { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 405);
});

test('large bodies are refused', async () => {
  assert.equal((await post('"' + 'a'.repeat(70000) + '"')).status, 413);
});

test('calendar feed needs its key and is valid iCalendar', async () => {
  assert.equal((await fetch(base + '/calendar.ics')).status, 401);
  assert.equal((await fetch(base + '/calendar.ics?key=' + TOKEN)).status, 401);
  const r = await fetch(base + '/calendar.ics?key=' + CAL);
  assert.equal(r.status, 200);
  const t = await r.text();
  assert.match(t, /^BEGIN:VCALENDAR\r\n/);
  assert.match(t, /BEGIN:VEVENT/);
  assert.match(t, /END:VCALENDAR\r\n$/);
  assert.doesNotMatch(t, /Bulletin de salaire/);
});
