// Configuration profile for iPhone, iPad and Mac: the calendar account of the household, filled in (`box pair --iphone`).
// It holds the password in clear, as the format requires: whoever serves it must do so briefly, to the home only.
import crypto from 'node:crypto';

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const value = (v) => (v === true ? '<true/>' : typeof v === 'number' ? `<integer>${v}</integer>`
  : Array.isArray(v) ? `<array>${v.map(value).join('')}</array>`
    : typeof v === 'object' ? `<dict>${Object.entries(v).map(([k, x]) => `<key>${esc(k)}</key>${value(x)}`).join('\n')}</dict>`
      : `<string>${esc(v)}</string>`);
// Same box, same identifiers: installing the profile again replaces the account instead of adding a second one.
const uuid = (text) => {
  const h = crypto.createHash('sha256').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
};

export function calendarProfile({ url, user, password }) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('calendar profile: an https address is expected');
  if (!user || !password) throw new Error('calendar profile: user and password are expected');
  const id = `org.hearthold.box.${u.hostname}.calendars`;
  const profile = {
    PayloadType: 'Configuration', PayloadVersion: 1, PayloadIdentifier: id, PayloadUUID: uuid(id),
    PayloadDisplayName: 'Hearthold', PayloadDescription: `Calendars of the household, on ${u.host}`,
    PayloadContent: [{
      PayloadType: 'com.apple.caldav.account', PayloadVersion: 1, PayloadIdentifier: `${id}.caldav`, PayloadUUID: uuid(`${id}.caldav`),
      PayloadDisplayName: 'Hearthold', CalDAVAccountDescription: 'Hearthold',
      CalDAVHostName: u.hostname, CalDAVPort: Number(u.port || 443), CalDAVUseSSL: true, CalDAVPrincipalURL: `/${encodeURIComponent(user)}/`,
      CalDAVUsername: user, CalDAVPassword: password,
    }],
  };
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + `<plist version="1.0">${value(profile)}</plist>\n`;
}
