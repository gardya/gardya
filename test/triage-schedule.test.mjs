import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Policy } from '../src/privacy.mjs';
import { parseTriage, runTriage } from '../src/triage.mjs';
import { parseSchedule, localTime, createScheduler, summary } from '../src/triage-schedule.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hh-sched-'));
const NOW = new Date('2026-12-24T03:00:00Z');
const policy = new Policy({ documents: { allowed_types: ['Facture'] } });
const T = (o = {}) => parseTriage({ enabled: true, ...o });
const docs = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, title: 'Scan 0001', type: 'Facture', correspondent: null, created: '2026-12-20', added: `2026-12-23T0${i}:00:00Z`, link: '' }));
const source = (list, text = async () => 'Facture secrète Dupond') => ({
  triageLists: async () => ({ types: ['Facture'], correspondents: [], hasDeadline: false, hasLabel: false }),
  triageCandidates: async (from) => list.filter((d) => Date.parse(d.added) > Date.parse(from)), triageText: text });
const model = (hook = () => {}) => { const m = { calls: 0, async complete() { m.calls++; await hook(m.calls); return { json: { title: `Titre ${m.calls}` }, usage: { input: 10, output: 5 } }; } }; return m; };
const state = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'triage', 'state.json'), 'utf8'));

test('schedule: off by default, validated', () => {
  assert.equal(parseTriage({}).schedule, null);
  assert.deepEqual(parseSchedule({ at: '03:00' }), { at: '03:00', timezone: 'Europe/Paris', max_docs: 10 });
  for (const bad of [{}, { at: '3:00' }, { at: '24:00' }, { at: '23:56' }, { at: 3 }, { at: '03:00', max_docs: 0 }, { at: '03:00', timezone: 'Mars/Base' }, { at: '03:00', write: true }, true, []]) {
    assert.throws(() => parseTriage({ schedule: bad }), /triage\.schedule/, JSON.stringify(bad));
  }
});

test('schedule: the clock is the one of the household, winter and summer', () => {
  assert.deepEqual(localTime(new Date('2026-12-24T23:30:00Z'), 'Europe/Paris'), { day: '2026-12-25', time: '00:30' });
  assert.deepEqual(localTime(new Date('2026-07-01T01:00:00Z'), 'Europe/Paris'), { day: '2026-07-01', time: '03:00' });
});

test('schedule: once a day, not before its time, not again after a restart or a failure', async () => {
  const dir = tmp(), logs = [];
  let runs = 0, fail = false;
  const make = () => createScheduler({ schedule: parseSchedule({ at: '03:00' }), stateDir: dir, log: (m) => logs.push(m),
    run: async () => { runs++; if (fail) throw new Error('Paperless is down'); return { run: 'r', proposals: [], calls: 0, not_sent: [], stopped: null, remaining: 0 }; } });
  const s = make();
  await s.tick(new Date('2026-12-24T01:59:00Z')); assert.equal(runs, 0);
  await s.tick(new Date('2026-12-24T02:00:00Z')); assert.equal(runs, 1);
  await s.tick(new Date('2026-12-24T02:01:00Z')); await make().tick(new Date('2026-12-24T20:00:00Z')); assert.equal(runs, 1);
  fail = true;
  await s.tick(new Date('2026-12-25T09:00:00Z')); assert.equal(runs, 2, 'late start: the same day');
  await s.tick(new Date('2026-12-25T09:01:00Z')); assert.equal(runs, 2);
  assert.match(logs.at(-1), /failed, next try tomorrow: Paperless is down/);
  fail = false;
  await s.tick(new Date('2026-12-26T02:00:00Z')); assert.equal(runs, 3);
});

test('schedule: no run overlaps another, none without a usable state folder', async () => {
  let go, runs = 0;
  const s = createScheduler({ schedule: parseSchedule({ at: '03:00' }), stateDir: tmp(), log() {}, run: () => { runs++; return new Promise((r) => { go = r; }); } });
  const first = s.tick(NOW);
  await s.tick(new Date('2026-12-25T03:00:00Z'));
  assert.equal(runs, 1);
  go({ run: 'r', proposals: [], calls: 0, not_sent: [], stopped: null, remaining: 0 }); await first;
  const file = path.join(tmp(), 'a-file'), logs = [];
  fs.writeFileSync(file, '');
  const b = createScheduler({ schedule: parseSchedule({ at: '03:00' }), stateDir: file, log: (m) => logs.push(m), run: () => { runs++; } });
  await b.tick(NOW); await b.tick(NOW);
  assert.equal(runs, 1); assert.equal(logs.length, 1); assert.match(logs[0], /triage\.state_dir/);
});

test('schedule: the cap of a run, the rest the next time, no title in the log', async () => {
  const dir = tmp(), llm = model(), opts = { documents: source(docs(5)), policy, triage: T(), llm, stateDir: dir, now: NOW, maxDocs: 2 };
  const r = await runTriage(opts);
  assert.equal(llm.calls, 2); assert.equal(r.remaining, 3); assert.match(r.stopped, /schedule\.max_docs/);
  assert.match(summary(r), new RegExp(`2 proposal.*--apply ${r.run}`)); assert.doesNotMatch(summary(r), /Titre|Scan|Dupond/);
  assert.deepEqual((await runTriage(opts)).proposals.map((p) => p.id), [3, 4]);
});

test('triage: one run at a time; a lock left by a cut expires', async () => {
  const dir = tmp(), opts = { documents: source(docs(1)), policy, triage: T(), stateDir: dir, now: NOW };
  let second;
  await runTriage({ ...opts, llm: model(async () => { second = await runTriage({ ...opts, llm: model() }).catch((e) => e); }) });
  assert.match(second.message, /another triage is running/);
  const lock = path.join(dir, 'triage', 'lock');
  assert.ok(!fs.existsSync(lock));
  fs.writeFileSync(lock, '');
  await assert.rejects(runTriage({ ...opts, llm: model() }), /another triage/);
  const old = new Date(Date.now() - 31 * 60000); fs.utimesSync(lock, old, old);
  await runTriage({ ...opts, llm: model() });
});

test('triage: a run cut in the middle counts in the daily caps, a document that cannot be read keeps the proposals made', async () => {
  const dir = tmp();
  await runTriage({ documents: source(docs(3)), policy, triage: T(), stateDir: dir, now: NOW, llm: model((n) => {
    if (n === 2) { const s = state(dir); assert.equal(s.docs, 1); assert.equal(s.tokens, 15); assert.equal(s.cursor, null, 'proposals not saved yet: the document will be taken again'); }
  }) });
  const d2 = tmp();
  const r = await runTriage({ documents: source(docs(3), async (id) => { if (id === 2) throw new Error('HTTP 500'); return 'texte'; }), policy, triage: T(), stateDir: d2, now: NOW, llm: model() });
  assert.equal(r.proposals.length, 1); assert.match(r.stopped, /HTTP 500/); assert.equal(r.remaining, 2); assert.equal(state(d2).docs, 1);
});
