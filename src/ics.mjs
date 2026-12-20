// iCalendar feed (RFC 5545) of the deadlines, for any phone calendar (ICSx⁵ on Android, Calendar subscription on iOS).
import crypto from 'node:crypto';
import { addDays } from './dates.mjs';
import { NAME, VERSION } from './meta.mjs';

const esc = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold lines at 75 octets without splitting a UTF-8 character. */
export function fold(line) {
  const out = [];
  let cur = '', n = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (n + b > 75) { out.push(cur); cur = ' '; n = 1; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function toIcs(events, { name = 'Deadlines', now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${NAME}//${VERSION}//FR`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const e of events) {
    const d = e.date.replace(/-/g, ''), d2 = addDays(e.date, 1).replace(/-/g, '');
    const desc = [e.correspondent ? `${e.correspondent}` : null, `Source : ${e.source}`, e.link || null].filter(Boolean).join('\n');
    L.push('BEGIN:VEVENT', `UID:${crypto.createHash('sha256').update(e.uid).digest('hex').slice(0, 32)}@${NAME}`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d2}`, `SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(desc)}`, 'TRANSP:TRANSPARENT');
    if (e.link) L.push(`URL:${e.link}`);
    if (e.reminder !== null && e.reminder !== undefined) {
      // all-day event starts at 00:00: day D → 09:00 (PT9H); D-n → 09:00 n days before (-P(n-1)DT15H)
      const trig = e.reminder > 0 ? `-P${e.reminder - 1}DT15H` : 'PT9H';
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:${trig}`, 'END:VALARM');
    }
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
