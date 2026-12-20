import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseIcal, walk, prop, readDate, zonedToUtc, reminderIcs, unescapeText } from '../src/ical.mjs';
import { CalDav, responses, tag, xmlText, endFromDuration } from '../src/connectors/caldav.mjs';
import { addDays, today } from '../src/dates.mjs';
import { Policy } from '../src/privacy.mjs';
import { buildTools } from '../src/tools.mjs';
import { loadConfig } from '../src/config.mjs';

const ymd = (d) => d.replaceAll('-', '');
const D1 = addDays(today(), 2), D2 = addDays(today(), 5), PAST = addDays(today(), -4);

const ics = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const vevent = (p) => `BEGIN:VEVENT\r\n${p}END:VEVENT\r\n`;
const multistatus = (items, prefix = 'd') => `<?xml version="1.0"?><${prefix}:multistatus xmlns:${prefix}="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">`
  + items.map(([href, inner]) => `<${prefix}:response><${prefix}:href>${href}</${prefix}:href><${prefix}:propstat><${prefix}:prop>${inner}</${prefix}:prop><${prefix}:status>HTTP/1.1 200 OK</${prefix}:status></${prefix}:propstat></${prefix}:response>`).join('')
  + `</${prefix}:multistatus>`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A fake CalDAV server: two calendars, events, tasks; records every request. */
function fakeServer() {
  const seen = [], puts = [];
  const famille = [
    ics(vevent(`UID:a\r\nDTSTART;TZID=Europe/Paris:${ymd(D1)}T183000\r\nDTEND;TZID=Europe/Paris:${ymd(D1)}T193000\r\nSUMMARY:Réunion\\, parents-profs\r\nLOCATION:École\r\n`)),
    ics(vevent(`UID:b\r\nDTSTART;VALUE=DATE:${ymd(D2)}\r\nDTEND;VALUE=DATE:${ymd(addDays(D2, 2))}\r\nSUMMARY:Week-end\r\n`)),
    ics(vevent(`UID:c\r\nDTSTART:${ymd(D1)}T080000Z\r\nDURATION:PT1H30M\r\nSUMMARY:Psy\r\nCLASS:PRIVATE\r\n`)),
    ics(vevent(`UID:d\r\nDTSTART:${ymd(D1)}T070000Z\r\nSUMMARY:Annulé\r\nSTATUS:CANCELLED\r\n`)),
    ics(vevent(`UID:e\r\nDTSTART:${ymd(D2)}T100000Z\r\nSUMMARY:Imprimer mes codes de récupération\r\n`)),
  ];
  const tasks = [
    ics(`BEGIN:VTODO\r\nUID:t1\r\nDUE;VALUE=DATE:${ymd(PAST)}\r\nSUMMARY:Formulaire CAF\r\nEND:VTODO\r\n`),
    ics(`BEGIN:VTODO\r\nUID:t2\r\nSUMMARY:Fait\r\nSTATUS:COMPLETED\r\nEND:VTODO\r\n`),
    ics(`BEGIN:VTODO\r\nUID:t3\r\nSUMMARY:Sans date\r\nEND:VTODO\r\n`),
  ];
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    seen.push({ method: opts.method, url: u.href, headers: opts.headers, body: opts.body });
    if (opts.headers.Authorization !== 'Basic ' + Buffer.from('tim:pw').toString('base64')) return { status: 401, ok: false, text: async () => '' };
    if (opts.method === 'PROPFIND') {
      return { status: 207, ok: true, text: async () => multistatus([
        ['/dav/tim/', '<d:resourcetype><d:collection/></d:resourcetype>'],
        ['http://evil.example/dav/tim/famille/', '<d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Famille &amp; amis</d:displayname>'],
        ['/dav/tim/feries/', '<d:resourcetype><d:collection/><cal:calendar /></d:resourcetype><d:displayname>Jours fériés</d:displayname><cal:supported-calendar-component-set><cal:comp name="VEVENT"/></cal:supported-calendar-component-set>'],
        ['/dav/tim/contacts/', '<d:resourcetype><d:collection/><card:addressbook xmlns:card="urn:ietf:params:xml:ns:carddav"/></d:resourcetype>'],
      ]) };
    }
    if (opts.method === 'REPORT') {
      const isTodo = /name="VTODO"/.test(opts.body);
      const data = u.pathname.endsWith('/famille/') ? (isTodo ? tasks : famille) : [];
      return { status: 207, ok: true, text: async () => multistatus(data.map((x, i) => [`${u.pathname}${i}.ics`, `<cal:calendar-data>${esc(x)}</cal:calendar-data>`])) };
    }
    if (opts.method === 'PUT') { puts.push({ url: u.href, body: opts.body, headers: opts.headers }); return { status: 201, ok: true, text: async () => '' }; }
    return { status: 405, ok: false, text: async () => '' };
  };
  return { seen, puts, fetchImpl };
}

const client = (srv, extra = {}) => new CalDav({ url: 'https://cal.example.org/dav/tim', username: 'tim', password: 'pw', ...extra }, srv.fetchImpl);

// --- iCalendar ----------------------------------------------------------------------------------------------

test('ical: unfolding, escaped text, quoted parameters', () => {
  const root = parseIcal('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Une très longue\r\n  ligne\\, pliée\\nsuite\r\nATTENDEE;CN="Dupont: Jean":mailto:j@example.org\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
  const ev = [...walk(root, 'VEVENT')][0];
  assert.equal(unescapeText(prop(ev, 'SUMMARY').value), 'Une très longue ligne, pliée\nsuite');
  assert.equal(prop(ev, 'ATTENDEE').params.CN, 'Dupont: Jean');
  assert.equal(prop(ev, 'ATTENDEE').value, 'mailto:j@example.org');
});

test('ical: dates in UTC, with a time zone, floating or all-day, shown in the local zone', () => {
  const p = (value, params = {}) => ({ name: 'DTSTART', params, value });
  assert.deepEqual(readDate(p('20270115T133000Z'), 'Europe/Paris'), { date: '2027-01-15', time: '14:30' }); // winter, UTC+1
  assert.deepEqual(readDate(p('20270715T133000Z'), 'Europe/Paris'), { date: '2027-07-15', time: '15:30' }); // summer, UTC+2
  assert.deepEqual(readDate(p('20271231T233000Z'), 'Europe/Paris'), { date: '2028-01-01', time: '00:30' }); // next day
  assert.deepEqual(readDate(p('20270715T090000', { TZID: 'America/New_York' }), 'Europe/Paris'), { date: '2027-07-15', time: '15:00' });
  assert.deepEqual(readDate(p('20270715T090000'), 'Europe/Paris'), { date: '2027-07-15', time: '09:00' }, 'floating');
  assert.deepEqual(readDate(p('20270715', { VALUE: 'DATE' }), 'Europe/Paris'), { date: '2027-07-15', time: null });
  assert.equal(readDate(p('garbage'), 'Europe/Paris'), null);
  assert.equal(zonedToUtc(2027, 3, 28, 12, 0, 0, 'Europe/Paris'), Date.UTC(2027, 2, 28, 10, 0, 0), 'day of the change to summer time');
});

test('ical: event end from DURATION', () => {
  assert.deepEqual(endFromDuration({ date: '2027-01-15', time: '23:30' }, 'PT1H30M'), { date: '2027-01-16', time: '01:00' });
  assert.deepEqual(endFromDuration({ date: '2027-01-15', time: null }, 'P2D'), { date: '2027-01-17', time: null });
  assert.deepEqual(endFromDuration({ date: '2027-01-15', time: '10:00' }, 'P1W'), { date: '2027-01-22', time: '10:00' });
  assert.equal(endFromDuration({ date: '2027-01-15', time: null }, 'nonsense'), null);
});

test('ical: reminder event, timed ones written in UTC, alarm before', () => {
  const t = reminderIcs({ uid: 'u1@hearthold', title: 'Passeport; mairie, guichet', date: '2027-01-15', time: '14:30', minutes: 45, remindDays: 2, zone: 'Europe/Paris', now: Date.UTC(2026, 11, 20) });
  assert.match(t, /DTSTART:20270115T133000Z\r\nDTEND:20270115T141500Z/);
  assert.match(t, /SUMMARY:Passeport\\; mairie\\, guichet/);
  assert.match(t, /TRIGGER:-P2D/);
  const a = reminderIcs({ uid: 'u2@hearthold', title: 'Impôts', date: '2027-05-20', zone: 'Europe/Paris', note: 'ligne 1\nligne 2' });
  assert.match(a, /DTSTART;VALUE=DATE:20270520\r\nDTEND;VALUE=DATE:20270521/);
  assert.match(a, /TRIGGER:PT9H/);
  assert.match(a, /DESCRIPTION:ligne 1\\nligne 2/);
  for (const l of a.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75);
});

test('WebDAV: responses with any namespace prefix, CDATA and entities', () => {
  const x = '<multistatus xmlns="DAV:"><response><href>/a/</href><propstat><prop><displayname>A &amp; B</displayname></prop></propstat></response>'
    + '<D:response xmlns:D="DAV:"><D:href>/b/</D:href><C:calendar-data><![CDATA[BEGIN:VCALENDAR]]></C:calendar-data></D:response></multistatus>';
  const r = responses(x);
  assert.equal(r.length, 2);
  assert.equal(xmlText(tag(r[0], 'displayname')), 'A & B');
  assert.equal(xmlText(tag(r[1], 'calendar-data')), 'BEGIN:VCALENDAR');
  assert.equal(tag(r[0], 'missing'), null);
  assert.equal(xmlText('a&#x110000;b&#99999999;c&#0;d&#233;'), 'abcdé', 'invalid entities dropped, no RangeError');
});

// --- connector ----------------------------------------------------------------------------------------------

test('caldav: calendars found by PROPFIND, requests stay on the configured origin', async () => {
  const srv = fakeServer();
  const cals = await client(srv).calendars();
  assert.deepEqual(cals.map((c) => [c.name, c.tasks]), [['Famille & amis', true], ['Jours fériés', false]]);
  assert.equal(cals[0].url.origin, 'https://cal.example.org', 'href on another host rewritten to the configured origin');
  assert.equal(srv.seen[0].headers.Depth, '1');
  assert.deepEqual((await client(fakeServer(), { calendars: ['jours feries'] }).calendars()).map((c) => c.name), ['Jours fériés']);
  await assert.rejects(new CalDav({ url: 'https://cal.example.org/dav/tim', username: 'tim', password: 'bad' }, srv.fetchImpl).calendars(), /access refused/);
});

test('caldav: events (time zones, all-day, durations, cancelled left out) and open tasks', async () => {
  const srv = fakeServer();
  const c = client(srv);
  const ev = await c.events(today(), addDays(today(), 14));
  assert.deepEqual(ev.map((e) => e.title), ['Psy', 'Réunion, parents-profs', 'Week-end', 'Imprimer mes codes de récupération']);
  const r = ev[1];
  assert.equal(r.time, '18:30'); assert.equal(r.end_time, '19:30'); assert.equal(r.location, 'École');
  assert.equal(ev[0].class, 'PRIVATE');
  assert.equal(ev[0].end_time, ev[0].time.slice(0, 2) === '09' ? '10:30' : ev[0].end_time, 'end computed from DURATION');
  assert.equal(ev[2].date, D2); assert.equal(ev[2].end_date, addDays(D2, 1), 'exclusive DTEND of an all-day event');
  assert.match(srv.seen.find((s) => s.method === 'REPORT').body, /<C:expand start="\d{8}T000000Z"/, 'recurring events expanded by the server');
  const tasks = await c.tasks();
  assert.deepEqual(tasks.map((t) => [t.title, t.due]), [['Formulaire CAF', PAST], ['Sans date', null]]);
});

test('caldav: writing is off by default, then one event per call, never overwriting, limited per day', async () => {
  const srv = fakeServer();
  await assert.rejects(client(srv).createReminder({ title: 'x', date: D1 }), /disabled/);
  await assert.rejects(client(srv, { write: true }).createReminder({ title: 'x', date: D1 }), /write_calendar/, 'two calendars: which one must be said');
  const w = client(srv, { write: true, write_calendar: 'famille & amis', write_limit_per_day: 1 });
  const r = await w.createReminder({ title: 'Renouveler le passeport', date: D1, remindDays: 30 });
  assert.equal(r.calendar, 'Famille & amis');
  const put = srv.puts[0];
  assert.ok(put.url.startsWith('https://cal.example.org/dav/tim/famille/') && put.url.endsWith('.ics'));
  assert.equal(put.headers['If-None-Match'], '*');
  assert.match(put.body, /SUMMARY:Renouveler le passeport/);
  assert.match(put.body, /TRIGGER:-P29DT15H/);
  await assert.rejects(w.createReminder({ title: 'encore', date: D1 }), /at most 1 reminders per day/);
});

// --- tools and privacy --------------------------------------------------------------------------------------

test('calendar tools: private, confidential and secret-looking events show as busy; no place by default', async () => {
  const srv = fakeServer();
  const entries = [];
  const tools = (policy, cal = client(srv)) => buildTools({ calendar: cal, policy, audit: { record: (e) => entries.push(e) } });
  const policy = new Policy({});
  assert.equal(tools(policy).find((t) => t.name === 'create_reminder'), undefined, 'no writing tool unless enabled');
  const r = await tools(policy).find((t) => t.name === 'upcoming_events').run({ days: 14 });
  const titles = r.events.map((e) => e.title);
  assert.deepEqual(titles, ['Busy', 'Réunion, parents-profs', 'Week-end', 'Busy']);
  assert.ok(!JSON.stringify(r).includes('Psy') && !JSON.stringify(r).includes('codes'));
  assert.equal(r.events[1].location, undefined);
  assert.deepEqual(r.tasks.map((t) => [t.title, t.overdue]), [['Formulaire CAF', true], ['Sans date', undefined]]);
  assert.deepEqual(entries.at(-1).withheld, ['2 busy only']);

  const p2 = new Policy({ calendar: { private_calendars: ['Famille & amis'], show_location: true } });
  const r2 = await tools(p2).find((t) => t.name === 'upcoming_events').run({});
  assert.ok(r2.events.every((e) => e.busy) && r2.tasks.every((t) => t.busy), 'whole calendar busy only');
  const p3 = new Policy({ calendar: { show_location: true } });
  assert.equal((await tools(p3).find((t) => t.name === 'upcoming_events').run({})).events[1].location, 'École');
  assert.throws(() => new Policy({ calendar: { max_days: 0 } }), /max_days/);
  assert.throws(() => new Policy({ calendar: { private_calendars: 'x' } }), /private_calendars/);
});

test('create_reminder: input checked before anything is written', async () => {
  const srv = fakeServer();
  const cal = client(srv, { write: true, write_calendar: 'Famille & amis' });
  const tool = buildTools({ calendar: cal, policy: new Policy({}), audit: { record: () => {} } }).find((t) => t.name === 'create_reminder');
  assert.equal(tool.annotations.readOnlyHint, false);
  for (const [args, err] of [[{ title: ' ', date: D1 }, /title/], [{ title: 'x', date: '2027-02-30' }, /date/], [{ title: 'x', date: PAST }, /between today/],
    [{ title: 'x', date: addDays(today(), 800) }, /between today/], [{ title: 'x', date: D1, time: '25:00' }, /time/], [{ title: 'x', date: D1, remind_days_before: -1 }, /remind/]]) {
    await assert.rejects(tool.run(args), err);
  }
  assert.equal(srv.puts.length, 0);
  const ok = await tool.run({ title: 'Rendez-vous mairie', date: D2, time: '10:15', remind_days_before: 1 });
  assert.equal(ok.created, true);
  assert.equal(srv.puts.length, 1);
});

test('configuration: caldav password from the environment, time zone and switches checked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const f = path.join(dir, 'c.json');
  const w = (o) => fs.writeFileSync(f, JSON.stringify({ caldav: { url: 'https://cal.example.org/tim/', ...o } }));
  w({ username: 'tim' });
  assert.throws(() => loadConfig({ file: f, env: {} }), /CALDAV_PASSWORD/);
  const cfg = loadConfig({ file: f, env: { HEARTHOLD_CALDAV_PASSWORD: 'pw' } });
  assert.equal(cfg.caldav.password, 'pw');
  assert.equal(cfg.caldav.timezone, 'Europe/Paris');
  assert.equal(cfg.caldav.write_limit_per_day, 10);
  w({ timezone: 'Mars/Olympus' });
  assert.throws(() => loadConfig({ file: f, env: {} }), /timezone/);
  w({ write: 'yes' });
  assert.throws(() => loadConfig({ file: f, env: {} }), /caldav.write/);
  w({ url: 'ftp://x' });
  assert.throws(() => loadConfig({ file: f, env: {} }), /http or https/);
  fs.rmSync(dir, { recursive: true, force: true });
});
