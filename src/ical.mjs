// iCalendar reading (RFC 5545) for the CalDAV connector: just what events and tasks need, no recurrence engine
// (the CalDAV server expands recurring events itself), plus the writing of one reminder event.
import { fold } from './ics.mjs';
import { NAME, VERSION } from './meta.mjs';

const MAX_TEXT = 2_000_000;

/** Parse an iCalendar text into a tree of components: { name, props: [{ name, params, value }], children }. */
export function parseIcal(text) {
  const lines = String(text).slice(0, MAX_TEXT).replace(/\r\n[ \t]|\n[ \t]/g, '').split(/\r?\n/);
  const root = { name: 'ROOT', props: [], children: [] };
  const stack = [root];
  for (const line of lines) {
    if (!line) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') { const c = { name: p.value.toUpperCase(), props: [], children: [] }; stack.at(-1).children.push(c); if (stack.length < 16) stack.push(c); }
    else if (p.name === 'END') { if (stack.length > 1 && stack.at(-1).name === p.value.toUpperCase()) stack.pop(); }
    else stack.at(-1).props.push(p);
  }
  return root;
}

function parseLine(line) {
  // NAME;PARAM=a;PARAM2="b:c":value — the first colon outside quotes ends the name and parameters
  let i = 0, q = false;
  for (; i < line.length; i++) { const c = line[i]; if (c === '"') q = !q; else if (c === ':' && !q) break; }
  if (i >= line.length) return null;
  const [name, ...params] = line.slice(0, i).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const out = {};
  for (const p of params) { const k = p.indexOf('='); if (k > 0) out[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ''); }
  return { name: name.toUpperCase(), params: out, value: line.slice(i + 1) };
}

export const unescapeText = (v) => String(v ?? '').replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
const esc = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function* walk(node, name) {
  for (const c of node.children) { if (c.name === name) yield c; yield* walk(c, name); }
}
export const prop = (c, name) => c.props.find((p) => p.name === name);

/**
 * A DATE or DATE-TIME property as a local date and time in `zone`: { date, time } (time null for all-day).
 * UTC (Z) and TZID times are converted; floating times are taken as already local.
 */
export function readDate(p, zone) {
  if (!p) return null;
  const v = p.value.trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null };
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  let utc;
  if (m[7]) utc = Date.UTC(y, mo - 1, d, h, mi, s);
  else if (p.params.TZID && validZone(p.params.TZID)) utc = zonedToUtc(y, mo, d, h, mi, s, p.params.TZID);
  else return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
  return local(utc, zone);
}

export function validZone(z) {
  try { new Intl.DateTimeFormat('en', { timeZone: z }); return true; } catch { return false; }
}

const fmt = new Map();
function parts(ms, zone) {
  if (!fmt.has(zone)) fmt.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const o = Object.fromEntries(fmt.get(zone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return o;
}

/** UTC milliseconds → { date, time } in a time zone. */
export function local(ms, zone) {
  const o = parts(ms, zone);
  return { date: `${o.year}-${o.month}-${o.day}`, time: `${o.hour}:${o.minute}` };
}

/** Wall-clock time in a time zone → UTC milliseconds (two passes settle daylight saving changes). */
export function zonedToUtc(y, mo, d, h, mi, s, zone) {
  const want = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const o = parts(t, zone);
    const seen = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second);
    t += want - seen;
  }
  return t;
}

const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

/** One event with an alarm, as written by create_reminder. Timed events are written in UTC (no VTIMEZONE needed). */
export function reminderIcs({ uid, title, date, time, minutes = 30, remindDays, zone, note, now = Date.now() }) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${NAME}//${VERSION}//FR`, 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(now)}`];
  if (time) {
    const [y, mo, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
    const start = zonedToUtc(y, mo, d, h, mi, 0, zone);
    L.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(start + minutes * 60e3)}`);
  } else {
    const next = new Date(Date.parse(date + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
    L.push(`DTSTART;VALUE=DATE:${date.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${next.replaceAll('-', '')}`, 'TRANSP:TRANSPARENT');
  }
  L.push(`SUMMARY:${esc(title)}`);
  if (note) L.push(`DESCRIPTION:${esc(note)}`);
  // Alarm: n days before at 09:00 for all-day events; n days (or 15 minutes) before the start for timed ones
  const trig = time ? (remindDays ? `-P${remindDays}D` : '-PT15M') : (remindDays ? `-P${remindDays - 1}DT15H` : 'PT9H');
  L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, `TRIGGER:${trig}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
