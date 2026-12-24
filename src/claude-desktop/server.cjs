// Runs inside Claude Desktop, on the computer: carries the MCP messages between it (standard input and output) and the
// Hearthold box (HTTPS). It talks to the address written in the extension, and to no other: the token goes nowhere else, and
// a redirection is refused. On a box without a domain it trusts the box's own authority, and only that one.
'use strict';
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const readline = require('node:readline');

const { url } = JSON.parse(fs.readFileSync(path.join(__dirname, 'box.json'), 'utf8'));
const token = (process.env.HEARTHOLD_TOKEN || '').trim().replace(/^Bearer\s+/i, '');
const root = path.join(__dirname, 'box-root.crt');
const agent = new https.Agent({ keepAlive: true, ...(fs.existsSync(root) ? { ca: fs.readFileSync(root) } : {}) });

const REASONS = {
  ECONNREFUSED: 'the box does not answer: is it on?',
  EHOSTUNREACH: 'the box cannot be reached: is this computer on the home network?',
  ENETUNREACH: 'the box cannot be reached: is this computer on the home network?',
  ETIMEDOUT: 'the box cannot be reached: is this computer on the home network?',
  ENOTFOUND: 'the address of the box is unknown: if it has changed, download the extension again from its home page',
};
const reason = (e) => REASONS[e.code] || (/CERT|SIGNATURE|ISSUER/.test(e.code || '') ? 'the certificate is not the one of this box: download the extension again from its home page' : e.message);

const post = (body) => new Promise((resolve, reject) => {
  const req = https.request(url, {
    method: 'POST', agent, timeout: 60000,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, 'Content-Length': Buffer.byteLength(body) },
  }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
    res.on('error', reject);
    res.on('end', () => {
      if (res.statusCode === 200) return resolve(text);
      if (res.statusCode === 202) return resolve('');
      if (res.statusCode >= 300 && res.statusCode < 400) return reject(new Error('redirection refused: this is not the box'));
      return reject(new Error(res.statusCode === 401 ? 'token refused: copy it again (sudo box secrets share hearthold)' : `HTTP ${res.statusCode}`));
    });
  });
  req.on('timeout', () => req.destroy(new Error('no answer from the box within a minute')));
  req.on('error', reject);
  req.end(body);
});

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  try {
    const answer = await post(line);
    if (answer) process.stdout.write(`${JSON.stringify(JSON.parse(answer))}\n`);
  } catch (e) {
    process.stderr.write(`[hearthold] ${reason(e)}\n`);
    let id;
    try { id = JSON.parse(line).id; } catch { return; }
    if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: `Hearthold: ${reason(e)}` } })}\n`);
  }
});
