import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dueNotices, formatNotices, send, runNotify, parseNotify, checkNotifyUrl } from '../src/notify.mjs';
import { Policy } from '../src/privacy.mjs';

const ev = (uid, date, reminder, extra = {}) => ({ uid, date, title: `T ${uid}`, source: 'documents', reminder, ...extra });

test('notify: a deadline is announced when its reminder date is reached, then on the day, never twice', () => {
  const today = '2027-01-10';
  const events = [ev('a', '2027-02-09', 30), ev('b', '2027-02-10', 30), ev('c', '2027-01-10', 7), ev('d', '2027-01-08', 7), ev('m', '2027-01-10', null)];
  const n = dueNotices(events, today);
  assert.deepEqual(n.map((x) => x.key), ['a:soon', 'c:due', 'd:due']); // b: too early; m: no reminder (monthly payment)
  assert.equal(n.find((x) => x.key === 'd:due').overdue, true);
  const sent = Object.fromEntries(n.map((x) => [x.key, x.e.date]));
  assert.deepEqual(dueNotices(events, today, sent), []);
  assert.deepEqual(dueNotices(events, '2027-02-09', sent).map((x) => x.key), ['a:due', 'b:soon']);
});

test('notify: message in French and English, titles can be hidden', () => {
  const n = dueNotices([ev('a', '2027-01-11', 7, { title: 'Contrat :\nAssurance' }), ev('s', '2027-01-10', 3, { source: 'subscriptions', title: 'Netflix : 13,49 €' })], '2027-01-10');
  const fr = formatNotices(n, { today: '2027-01-10', extra: 2 });
  assert.match(fr, /^4 échéances à surveiller/);
  assert.match(fr, /• 11\/01 \(demain\) — Contrat : Assurance/); // control characters flattened
  assert.match(fr, /… et 2 de plus/);
  const hidden = formatNotices(n, { today: '2027-01-10', titles: false, lang: 'en' });
  assert.doesNotMatch(hidden, /Assurance|Netflix/);
  assert.match(hidden, /2027-01-10 \(today\) — a subscription/);
});

test('notify: Discord never pings anyone, long messages are cut, ntfy gets a plain body', async () => {
  const calls = [];
  const fake = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  const notices = dueNotices([ev('a', '2027-01-10', 1, { title: '@everyone urgent' })], '2027-01-10');
  await send({ format: 'discord', url: 'https://discord.example/api/webhooks/1/x', title: 'Hearthold', text: 'x'.repeat(5000), notices }, fake);
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.ok(body.content.length <= 1990);
  assert.equal(calls[0].init.redirect, 'error');
  await send({ format: 'ntfy', url: 'https://ntfy.example/topic', title: 'Hearthold', text: 'hello', notices }, fake);
  assert.equal(calls[1].init.body, 'hello');
  assert.equal(calls[1].init.headers.Title, 'Hearthold');
  await send({ format: 'json', url: 'http://n8n:5678/hook', title: 'Hearthold', text: 'hello', notices }, fake);
  assert.equal(JSON.parse(calls[2].init.body).items[0].stage, 'due');
  await assert.rejects(send({ format: 'ntfy', url: 'https://ntfy.example/secret-topic', title: 'H', text: 't', notices }, async () => ({ ok: false, status: 403 })),
    (e) => /HTTP 403/.test(e.message) && !/secret-topic/.test(e.message));
});

test('notify: settings and URL are checked', () => {
  assert.equal(parseNotify().enabled, false);
  assert.throws(() => parseNotify({ format: 'slack' }), /notify.format/);
  assert.throws(() => parseNotify({ title: 'Échéances' }), /ASCII/);
  assert.throws(() => checkNotifyUrl('http://ntfy.sh/topic'), /local network/);
  assert.equal(checkNotifyUrl('http://ntfy:8080/topic'), 'http://ntfy:8080/topic');
  assert.throws(() => checkNotifyUrl('ftp://x/y'), /http or https/);
});

test('notify: privacy rules apply, the state is written only after a successful send', async () => {
  const policy = new Policy({ documents: { allowed_types: ['Contrat'], date_only_types: ['Identité'] }, reminders: { default_days: 7, by_type: { Contrat: 30, 'Identité': 90 } } });
  const documents = { withDeadlines: async () => [
    { id: 1, title: 'Assurance habitation', type: 'Contrat', deadline: '2027-02-01', link: null },
    { id: 2, title: 'Carte Camille', type: 'Identité', deadline: '2027-03-01', link: null },
    { id: 3, title: 'Bulletin de salaire', type: 'Paie', deadline: '2027-01-15', link: null },
  ] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearthold-notify-'));
  const stateFile = path.join(dir, 'state', 'notify.json');
  const notify = parseNotify({ enabled: true });
  const base = { documents, subscriptions: null, policy, notify, url: 'https://ntfy.example/t', stateFile, today: '2027-01-10' };

  await assert.rejects(runNotify({ ...base, fetchImpl: async () => ({ ok: false, status: 500 }) }), /HTTP 500/);
  assert.equal(fs.existsSync(stateFile), false); // failed: retried next time

  const bodies = [];
  const ok = async (u, init) => { bodies.push(init.body); return { ok: true, status: 200 }; };
  const r = await runNotify({ ...base, fetchImpl: ok });
  assert.equal(r.sent, 2);
  assert.match(bodies[0], /Assurance habitation/);
  assert.match(bodies[0], /Carte Camille/); // date-only: title and date, never the content
  assert.doesNotMatch(bodies[0], /Bulletin/); // refused type: never announced
  assert.equal((fs.statSync(stateFile).mode & 0o777).toString(8), process.platform === 'win32' ? (fs.statSync(stateFile).mode & 0o777).toString(8) : '600');
  const again = await runNotify({ ...base, fetchImpl: ok });
  assert.equal(again.sent, 0);
  assert.equal(bodies.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
