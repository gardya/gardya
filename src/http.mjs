// Streamable HTTP transport (POST /mcp, JSON responses), health check and the ICS calendar feed.
// Bearer token on every route but /health and /home/ (src/home.mjs, off by default: a cookie per device); Origin checked against DNS rebinding; small bodies only.
import http from 'node:http';
import crypto from 'node:crypto';
import { addDays, today } from './dates.mjs';
import { collectDeadlines } from './tools.mjs';
import { toIcs } from './ics.mjs';

const MAX_BODY = 64 * 1024;

const sameSecret = (given, expected) => {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b) && String(given).length === String(expected).length;
};

/**
 * `server`/`sources`/`token`/`calendarToken` are the household's. `members` adds one entry per member
 * ({ id, server, sources, token, calendarToken? }): same routes, narrowed to what that member may see.
 */
export function createHttpServer({ server, token, calendarToken, sources, members = [], home = null, cfg, log = () => {} }) {
  if (!token || token.length < 32) throw new Error('an access token of 32 characters or more is required for HTTP');
  const origins = new Set(cfg.http.allowed_origins || []);
  for (const m of members) {
    if (!m.token || m.token.length < 32) throw new Error(`member ${m.id}: an access token of 32 characters or more is required`);
    if (m.calendarToken && m.calendarToken.length < 32) throw new Error(`member ${m.id}: the calendar key must have 32 characters or more`);
  }
  const all = [token, calendarToken, ...members.flatMap((m) => [m.token, m.calendarToken])].filter(Boolean);
  if (new Set(all).size !== all.length) throw new Error('every token and calendar key must be different (household and members)');
  const callers = [{ id: null, server, sources, token, calendarToken }, ...members];
  // Compare against every caller, without stopping at the first match, so that timing says nothing about which one it is.
  const find = (given, key) => {
    let hit = null;
    for (const c of callers) if (c[key] && sameSecret(given, c[key]) && !hit) hit = c;
    return hit;
  };

  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(400, { error: 'bad url' }); }

    if (url.pathname === '/health') return send(200, { ok: true });

    if (home && (url.pathname === '/home' || url.pathname.startsWith('/home/'))) {
      try { return await home(req, res, url); } catch (e) { log(`home failed: ${e.message}`); return res.headersSent ? res.destroy() : send(500, { error: 'internal error' }); }
    }

    if (url.pathname === '/calendar.ics') {
      const who = find(url.searchParams.get('key') || '', 'calendarToken');
      if (!who) return send(401, { error: 'unauthorized' });
      try {
        const c = cfg.calendar;
        const ev = await collectDeadlines(who.sources, addDays(today(), -c.past_days), addDays(today(), c.future_days));
        return send(200, toIcs(ev, { name: c.name }), 'text/calendar; charset=utf-8');
      } catch (e) { log(`calendar failed: ${e.message}`); return send(502, { error: 'source unavailable' }); }
    }

    if (url.pathname !== '/mcp') return send(404, { error: 'not found' });
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) return send(403, { error: 'origin not allowed' });
    const auth = String(req.headers.authorization || '');
    const caller = auth.startsWith('Bearer ') ? find(auth.slice(7), 'token') : null;
    if (!caller) return send(401, { error: 'unauthorized' }, undefined, { 'WWW-Authenticate': 'Bearer' });
    if (req.method !== 'POST') return send(405, { error: 'POST only (no server-sent events stream)' }, undefined, { Allow: 'POST' });
    if (!String(req.headers['content-type'] || '').includes('application/json')) return send(415, { error: 'application/json expected' });

    let size = 0;
    const chunks = [];
    try {
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(413, { error: 'body too large' }); chunks.push(c); }
    } catch { return; }
    let msg;
    try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
      return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
    }
    const out = await caller.server.handle(msg);
    if (out === null) { res.writeHead(202, { 'Cache-Control': 'no-store' }); return res.end(); }
    return send(200, out);
  });
}
