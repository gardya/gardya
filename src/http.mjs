// Streamable HTTP transport (POST /mcp, JSON responses), health check and the ICS calendar feed.
// Bearer token on every route but /health; Origin checked against DNS rebinding; small bodies only.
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

export function createHttpServer({ server, token, calendarToken, sources, cfg, log = () => {} }) {
  if (!token || token.length < 32) throw new Error('an access token of 32 characters or more is required for HTTP');
  const origins = new Set(cfg.http.allowed_origins || []);

  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(400, { error: 'bad url' }); }

    if (url.pathname === '/health') return send(200, { ok: true });

    if (url.pathname === '/calendar.ics') {
      if (!calendarToken || !sameSecret(url.searchParams.get('key') || '', calendarToken)) return send(401, { error: 'unauthorized' });
      try {
        const c = cfg.calendar;
        const ev = await collectDeadlines(sources, addDays(today(), -c.past_days), addDays(today(), c.future_days));
        return send(200, toIcs(ev, { name: c.name }), 'text/calendar; charset=utf-8');
      } catch (e) { log(`calendar failed: ${e.message}`); return send(502, { error: 'source unavailable' }); }
    }

    if (url.pathname !== '/mcp') return send(404, { error: 'not found' });
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) return send(403, { error: 'origin not allowed' });
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ') || !sameSecret(auth.slice(7), token)) return send(401, { error: 'unauthorized' }, undefined, { 'WWW-Authenticate': 'Bearer' });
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
    const out = await server.handle(msg);
    if (out === null) { res.writeHead(202, { 'Cache-Control': 'no-store' }); return res.end(); }
    return send(200, out);
  });
}
