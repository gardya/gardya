// Notifications: deadlines that reach their reminder date, each sent once, to ntfy, Discord or any webhook.
// Same source and same privacy rules as upcoming_deadlines and the ICS feed; the household view (not a member's).
import fs from 'node:fs';
import path from 'node:path';
import { collectDeadlines } from './tools.mjs';
import { addDays, today as todayIso } from './dates.mjs';
import { isLocalHost } from './llm.mjs';

export const NOTIFY_DEFAULTS = {
  enabled: false,
  format: 'ntfy', //        ntfy | discord | json (any webhook)
  titles: true, //          false: « a paper », « a subscription » instead of the titles
  lang: 'fr', //            fr | en
  title: 'Hearthold', //    title of the message (ASCII: it travels in an HTTP header for ntfy)
  horizon_days: 120, //     how far ahead to look (the longest reminder is usually 90 days)
  max_items: 20,
  monthly_recap: false, //  once a month, last month's figures (src/recap.mjs): amounts leave the house
  state_file: 'state/notify.json',
  timeout_s: 15,
};

export function parseNotify(raw = {}) {
  const n = { ...NOTIFY_DEFAULTS, ...raw };
  if (typeof n.enabled !== 'boolean') throw new Error('notify.enabled: true or false');
  if (!['ntfy', 'discord', 'json'].includes(n.format)) throw new Error('notify.format: "ntfy", "discord" or "json"');
  if (typeof n.titles !== 'boolean') throw new Error('notify.titles: true or false');
  if (typeof n.monthly_recap !== 'boolean') throw new Error('notify.monthly_recap: true or false');
  if (!['fr', 'en'].includes(n.lang)) throw new Error('notify.lang: "fr" or "en"');
  if (typeof n.title !== 'string' || !/^[\x20-\x7e]{1,60}$/.test(n.title)) throw new Error('notify.title: 1 to 60 ASCII characters');
  const int = (k, lo, hi) => { if (!(Number.isInteger(n[k]) && n[k] >= lo && n[k] <= hi)) throw new Error(`notify.${k}: integer in ${lo}..${hi}`); };
  int('horizon_days', 1, 400); int('max_items', 1, 100); int('timeout_s', 2, 120);
  if (typeof n.state_file !== 'string' || !n.state_file) throw new Error('notify.state_file: a path');
  return n;
}

/** The webhook URL is a secret (a Discord webhook or an ntfy topic gives write access): https, or http on the local network only. */
export function checkNotifyUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('notify URL: invalid'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('notify URL: http or https only');
  if (u.protocol === 'http:' && !isLocalHost(u.hostname)) throw new Error('notify URL: plain http is only allowed on the local network; use https');
  return u.href;
}

/**
 * Which deadlines to announce today, and under which key. A deadline is announced at most twice:
 * once when its reminder date is reached (« soon »), once on the day or just after (« due »).
 * Deadlines without a reminder (monthly payments by default) are never announced: they would be noise.
 */
export function dueNotices(events, today, sent = {}) {
  const out = [];
  for (const e of events) {
    if (e.reminder === null || e.reminder === undefined) continue;
    let stage;
    if (e.date <= today) stage = 'due';
    else if (addDays(e.date, -e.reminder) <= today) stage = 'soon';
    else continue;
    const key = `${e.uid}:${stage}`;
    if (Object.hasOwn(sent, key)) continue;
    out.push({ key, stage, overdue: e.date < today, e });
  }
  return out;
}

const T = {
  fr: { head: (n) => (n > 1 ? `${n} échéances à surveiller` : '1 échéance à surveiller'), today: "aujourd'hui", late: (d) => `en retard de ${d} j`,
    in: (d) => (d === 1 ? 'demain' : `dans ${d} j`), doc: 'un papier', secret: 'un papier confidentiel', sub: 'un abonnement', more: (n) => `… et ${n} de plus` },
  en: { head: (n) => (n > 1 ? `${n} deadlines to watch` : '1 deadline to watch'), today: 'today', late: (d) => `${d} d overdue`,
    in: (d) => (d === 1 ? 'tomorrow' : `in ${d} d`), doc: 'a paper', secret: 'a confidential paper', sub: 'a subscription', more: (n) => `… and ${n} more` },
};
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);

/** What a deadline is called in a message: its title only when `notify.titles` allows it, whatever the format. */
const named = (e, titles, t) => (titles && e.source === 'documents (confidential)' ? t.secret : titles ? clean(e.title) : e.source.startsWith('subscriptions') ? t.sub : t.doc);

export function formatNotices(notices, { today, titles = true, lang = 'fr', extra = 0 }) {
  const t = T[lang];
  const lines = notices.map(({ e }) => {
    const d = days(today, e.date);
    const when = d === 0 ? t.today : d < 0 ? t.late(-d) : t.in(d);
    const [y, m, dd] = e.date.split('-');
    return `• ${lang === 'fr' ? `${dd}/${m}` : `${y}-${m}-${dd}`} (${when}) — ${named(e, titles, t)}`;
  });
  if (extra) lines.push(t.more(extra));
  return `${t.head(notices.length + extra)}\n${lines.join('\n')}`;
}

/** Send one message. Errors carry no URL (it is a secret). */
export async function send({ format, url, title, text, notices, titles = true, lang = 'fr', timeout_s = 15 }, fetchImpl = fetch) {
  let init;
  if (format === 'ntfy') {
    init = { method: 'POST', headers: { Title: title, Tags: 'calendar', 'Content-Type': 'text/plain; charset=utf-8' }, body: text };
  } else if (format === 'discord') {
    const content = `**${title}**\n${text}`;
    // allowed_mentions: a title written by someone else (a correspondent, a document) can never ping @everyone
    init = { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.length > 1990 ? content.slice(0, 1989) + '…' : content, allowed_mentions: { parse: [] } }) };
  } else {
    init = { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, text, items: notices.map(({ stage, overdue, e }) => ({ date: e.date, title: named(e, titles, T[lang]), source: e.source, stage, overdue, link: e.link || null })) }) };
  }
  let r;
  try { r = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout_s * 1000) }); }
  catch (err) { throw new Error(`notify: sending failed (${err.name === 'TimeoutError' ? 'timeout' : err.cause?.code || err.name})`); }
  if (!r.ok) throw new Error(`notify: the service answered HTTP ${r.status}`);
}

export function loadState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`notify: unreadable state file ${file}: ${e.message}`); }
}

export function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Look for the deadlines to announce today and send them in one message.
 * dryRun: nothing sent, nothing remembered. The state is written only after a successful send,
 * so a failed send is retried on the next run.
 */
export async function runNotify({ documents, subscriptions, policy, notify, url = null, stateFile = null, dryRun = false, today = todayIso(), audit = null, fetchImpl = fetch }) {
  const events = await collectDeadlines({ documents, subscriptions, policy }, addDays(today, -7), addDays(today, notify.horizon_days));
  const state = stateFile ? loadState(stateFile) : {};
  const all = dueNotices(events, today, state);
  const notices = all.slice(0, notify.max_items);
  if (!notices.length) return { sent: 0, pending: 0, text: null };
  const text = formatNotices(notices, { today, titles: notify.titles, lang: notify.lang, extra: all.length - notices.length });
  if (dryRun) return { sent: 0, pending: all.length, text, dryRun: true };
  await send({ format: notify.format, url, title: notify.title, text, notices, titles: notify.titles, lang: notify.lang, timeout_s: notify.timeout_s }, fetchImpl);
  for (const n of notices) state[n.key] = n.e.date;
  const keep = addDays(today, -60);
  for (const [k, d] of Object.entries(state)) if (d < keep) delete state[k];
  if (stateFile) saveState(stateFile, state);
  audit?.record({ tool: 'notify', args: { count: notices.length, format: notify.format, titles: notify.titles }, shown: notices.filter((n) => n.e.document_id).map((n) => n.e.document_id) });
  return { sent: notices.length, pending: all.length - notices.length, text };
}
