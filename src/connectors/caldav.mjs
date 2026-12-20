// CalDAV connector (Radicale, Nextcloud, Baïkal, SOGo…): events and tasks in read-only mode; with `write: true`,
// it can also add a reminder event to one chosen calendar. Never modifies or deletes an existing item.
import crypto from 'node:crypto';
import { parseIcal, walk, prop, readDate, unescapeText, reminderIcs } from '../ical.mjs';
import { clean, safeChar } from '../privacy.mjs';

const MAX_RESPONSE = 20 * 1024 * 1024;
const DAV = 'xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"';

export class CalDav {
  constructor({ url, username, password, calendars = [], write = false, write_calendar = null, write_limit_per_day = 10, timezone = 'Europe/Paris', public_url }, fetchImpl = fetch) {
    this.base = new URL(url.endsWith('/') ? url : url + '/');
    this.auth = username ? 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64') : null;
    this.only = calendars.map(fold);
    this.write = !!write;
    this.writeCalendar = write_calendar;
    this.limit = write_limit_per_day;
    this.zone = timezone;
    this.link = public_url || null;
    this.fetch = fetchImpl;
    this.cache = { at: 0, list: null };
    this.writes = { day: '', count: 0 };
  }

  /** Resolve a server href on the configured origin only (no request can be sent elsewhere). */
  resolve(href) {
    const u = new URL(href, this.base);
    return new URL(u.pathname, this.base.origin);
  }

  async request(method, url, { body, depth, headers = {} } = {}) {
    const r = await this.fetch(url, { method, redirect: 'error', body,
      headers: { ...(this.auth ? { Authorization: this.auth } : {}), ...(depth !== undefined ? { Depth: String(depth) } : {}),
        ...(body && !headers['Content-Type'] ? { 'Content-Type': 'application/xml; charset=utf-8' } : {}), ...headers } });
    if (r.status === 401 || r.status === 403) throw new Error(`CalDAV: access refused (HTTP ${r.status}), check the user name and password`);
    const text = method === 'PUT' ? '' : await r.text();
    if (text.length > MAX_RESPONSE) throw new Error('CalDAV: response too large');
    return { status: r.status, ok: r.ok, text };
  }

  /** Calendars under the configured URL (or the URL itself if it is a calendar), cached 10 minutes. */
  async calendars() {
    if (this.cache.list && Date.now() - this.cache.at < 600e3) return this.cache.list;
    const r = await this.request('PROPFIND', this.base, { depth: 1, body: `<?xml version="1.0" encoding="utf-8"?><D:propfind ${DAV}><D:prop><D:resourcetype/><D:displayname/><C:supported-calendar-component-set/></D:prop></D:propfind>` });
    if (r.status !== 207) throw new Error(`CalDAV: PROPFIND HTTP ${r.status}`);
    const list = [];
    for (const resp of responses(r.text)) {
      const type = tag(resp, 'resourcetype') ?? '';
      if (!/<(?:[\w-]+:)?calendar[\s/>]/.test(type)) continue;
      const url = this.resolve(tag(resp, 'href') ?? '');
      const comps = tag(resp, 'supported-calendar-component-set');
      const name = clean(xmlText(tag(resp, 'displayname') ?? '') || decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) || ''), 80);
      list.push({ name, url, events: !comps || /VEVENT/.test(comps), tasks: !comps || /VTODO/.test(comps) });
    }
    const picked = this.only.length ? list.filter((c) => this.only.includes(fold(c.name)) || this.only.includes(fold(c.url.pathname.split('/').filter(Boolean).at(-1)))) : list;
    this.cache = { at: Date.now(), list: picked };
    return picked;
  }

  async report(cal, body) {
    const r = await this.request('REPORT', cal.url, { depth: 1, body });
    if (r.status !== 207) throw new Error(`CalDAV: REPORT HTTP ${r.status} on ${cal.name}`);
    return responses(r.text).map((x) => xmlText(tag(x, 'calendar-data') ?? '')).filter(Boolean);
  }

  /** Events between two dates (YYYY-MM-DD, end excluded), recurring ones expanded by the server. */
  async events(from, to) {
    const s = from.replaceAll('-', '') + 'T000000Z', e = to.replaceAll('-', '') + 'T000000Z';
    const q = `<?xml version="1.0" encoding="utf-8"?><C:calendar-query ${DAV}><D:prop><C:calendar-data><C:expand start="${s}" end="${e}"/></C:calendar-data></D:prop>`
      + `<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="${s}" end="${e}"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>`;
    const out = [];
    for (const cal of (await this.calendars()).filter((c) => c.events)) {
      for (const data of await this.report(cal, q)) {
        for (const ev of walk(parseIcal(data), 'VEVENT')) {
          const start = readDate(prop(ev, 'DTSTART'), this.zone);
          if (!start) continue;
          let end = readDate(prop(ev, 'DTEND'), this.zone) ?? endFromDuration(start, prop(ev, 'DURATION')?.value);
          if (end && !end.time) end = { date: addDay(end.date, -1), time: null }; // DTEND of an all-day event is exclusive
          if ((end?.date ?? start.date) < from || start.date >= to) continue;
          out.push({ calendar: cal.name, calendar_path: calPath(cal), title: clean(unescapeText(prop(ev, 'SUMMARY')?.value), 200), date: start.date, time: start.time,
            end_date: end && end.date !== start.date ? end.date : null, end_time: end?.time ?? null,
            location: clean(unescapeText(prop(ev, 'LOCATION')?.value), 200) || null, class: (prop(ev, 'CLASS')?.value || 'PUBLIC').toUpperCase(),
            status: (prop(ev, 'STATUS')?.value || '').toUpperCase() || null });
        }
      }
    }
    return out.filter((e) => e.status !== 'CANCELLED').sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
  }

  /** Open tasks (not completed nor cancelled) with their due date, if any. */
  async tasks() {
    const q = `<?xml version="1.0" encoding="utf-8"?><C:calendar-query ${DAV}><D:prop><C:calendar-data/></D:prop>`
      + '<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VTODO"/></C:comp-filter></C:filter></C:calendar-query>';
    const out = [];
    for (const cal of (await this.calendars()).filter((c) => c.tasks)) {
      for (const data of await this.report(cal, q)) {
        for (const t of walk(parseIcal(data), 'VTODO')) {
          const status = (prop(t, 'STATUS')?.value || '').toUpperCase();
          if (status === 'COMPLETED' || status === 'CANCELLED' || prop(t, 'COMPLETED')) continue;
          const due = readDate(prop(t, 'DUE'), this.zone);
          out.push({ calendar: cal.name, calendar_path: calPath(cal), title: clean(unescapeText(prop(t, 'SUMMARY')?.value), 200), due: due?.date ?? null, time: due?.time ?? null,
            class: (prop(t, 'CLASS')?.value || 'PUBLIC').toUpperCase() });
        }
      }
    }
    return out.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  }

  /** Add one reminder event. Refused unless writing is enabled; limited per day; never overwrites (If-None-Match). */
  async createReminder({ title, date, time, minutes, remindDays, note }) {
    if (!this.write) throw new Error('CalDAV: writing is disabled (caldav.write)');
    const day = new Date().toISOString().slice(0, 10);
    if (this.writes.day !== day) this.writes = { day, count: 0 };
    if (this.writes.count >= this.limit) throw new Error(`CalDAV: at most ${this.limit} reminders per day`);
    const cals = await this.calendars();
    const named = this.writeCalendar ? cals.filter((c) => fold(c.name) === fold(this.writeCalendar) || calPath(c).endsWith(fold(this.writeCalendar).replace(/^\/+|\/+$/g, ''))) : cals;
    if (named.length > 1) throw new Error(`CalDAV: several calendars match caldav.write_calendar; give its path (e.g. ${calPath(named[0])})`);
    const cal = named.length === 1 && (this.writeCalendar || cals.length === 1) ? named[0] : null;
    if (!cal) throw new Error('CalDAV: set caldav.write_calendar to the name of the calendar to write to');
    const uid = `${crypto.randomUUID()}@hearthold`;
    const r = await this.request('PUT', new URL(encodeURIComponent(uid) + '.ics', cal.url.href.endsWith('/') ? cal.url : cal.url.href + '/'), {
      body: reminderIcs({ uid, title, date, time, minutes, remindDays, note, zone: this.zone }),
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' } });
    if (r.status !== 201 && r.status !== 204) throw new Error(`CalDAV: PUT HTTP ${r.status}`);
    this.writes.count++;
    return { uid, calendar: cal.name };
  }
}

/** Path of a calendar on its server, without the outer slashes: « camille/perso ». */
export const calPath = (c) => decodeURIComponent(c.url.pathname).replace(/^\/+|\/+$/g, '').toLowerCase();
export const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
/** End of an event given by DURATION (P1D, PT1H30M, P1W…): wall-clock addition, exclusive like DTEND. */
export function endFromDuration(start, dur) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(dur ?? '').trim());
  if (!m || !dur) return null;
  const [w, d, h, mi, s] = m.slice(1).map((x) => Number(x || 0));
  const minutes = ((w * 7 + d) * 24 + h) * 60 + mi + Math.floor(s / 60);
  const t = Date.parse(`${start.date}T${start.time ?? '00:00'}:00Z`) + minutes * 60e3;
  const iso = new Date(t).toISOString();
  return { date: iso.slice(0, 10), time: start.time ? iso.slice(11, 16) : null };
}

const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// --- WebDAV multistatus, read without an XML library: namespace prefixes vary between servers --------------

export function responses(xml) {
  return [...String(xml).matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/g)].map((m) => m[1]);
}

export function tag(xml, name) {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`).exec(xml);
  return m ? m[1] ?? '' : null;
}

export function xmlText(s) {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (cdata) return cdata[1];
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => safeChar(+d))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
