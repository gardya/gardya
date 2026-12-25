// Building blocks of the screen: elements, icons (drawn here, no font and no file to fetch), dates.
// Titles of papers and events come from outside: textContent only, never HTML.
export const fr = (navigator.language || 'fr').toLowerCase().startsWith('fr');
/** Shown by the Hearthold application, which catches a few addresses (app/…). */
export const inApp = / HeartholdApp\//.test(navigator.userAgent);
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.flat().filter((k) => k != null)); return e; };
export const text = (tag, className, textContent) => el(tag, { className, textContent });

const ICONS = {
  home: 'M4 11.2 12 4.5l8 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM9.5 20.5V15a2.5 2.5 0 0 1 5 0v5.5',
  calendar: 'M5.5 5.5h13A1.5 1.5 0 0 1 20 7v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5V7a1.5 1.5 0 0 1 1.5-1.5zM4 10h16M8.5 3.5v4M15.5 3.5v4',
  due: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 8v4.3l2.8 1.9',
  more: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z',
  add: 'M12 5.5v13M5.5 12h13',
  camera: 'M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.3-2h5.4L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM12 9.7a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6z',
  paper: 'M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM13.5 3.5V8H18M8.5 12.5h7M8.5 16h4.5',
  card: 'M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6zM3 10h18M6.5 14.5h3',
  wallet: 'M5.5 6.5H18A1.5 1.5 0 0 1 19.5 8v10a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5H16M15 13h1.5',
  photo: 'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5zM4 15.5l4.5-4 4 3.7 2.5-2.2 5 4M15.5 8.7v.1',
  key: 'M8.5 11.5a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM11.5 12.7 19 5.2M16 8.2l2.5 2.5',
  repeat: 'M5 11V9.5A2.5 2.5 0 0 1 7.5 7H19M16 4l3 3-3 3M19 13v1.5a2.5 2.5 0 0 1-2.5 2.5H5M8 20l-3-3 3-3',
  lock: 'M7 10.5h10a1.5 1.5 0 0 1 1.5 1.5v6.5A1.5 1.5 0 0 1 17 20H7a1.5 1.5 0 0 1-1.5-1.5V12A1.5 1.5 0 0 1 7 10.5zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5',
  link: 'M10 6.5H6.5A1.5 1.5 0 0 0 5 8v9.5A1.5 1.5 0 0 0 6.5 19H16a1.5 1.5 0 0 0 1.5-1.5V14M13.5 5H19v5.5M19 5l-8 8',
  spark: 'M12 4l1.7 4.8L18.5 10.5l-4.8 1.7L12 17l-1.7-4.8L5.5 10.5l4.8-1.7zM18.5 16v4M16.5 18h4', up: 'M12 19V6M6.5 11.5 12 6l5.5 5.5',
  check: 'M5 12.5l4.5 4.5L19 7.5', go: 'M9.5 6l6 6-6 6',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name] || ICONS.link); s.append(p);
  return s;
}

// Days are plain dates (YYYY-MM-DD), without a time zone: counted and written in UTC.
const at = (s) => Date.parse(s.slice(0, 10) + 'T00:00:00Z');
export const daysTo = (from, to) => Math.round((at(to) - at(from)) / 864e5);
export const plus = (s, n) => new Date(at(s) + n * 864e5).toISOString().slice(0, 10);
export const day = (s, opt) => new Intl.DateTimeFormat(fr ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', ...opt }).format(new Date(at(s)));
export const capital = (t) => t[0].toUpperCase() + t.slice(1);
export const money = (n, currency, digits = 0) => new Intl.NumberFormat(fr ? 'fr-FR' : 'en-GB', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
