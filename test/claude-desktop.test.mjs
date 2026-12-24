import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync, spawn } from 'node:child_process';
import { claudeDesktopExtension } from '../src/claude-desktop.mjs';
import { zipEntries, zipRead } from '../src/zip.mjs';
import { VERSION } from '../src/meta.mjs';

const CERT = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';

test('Claude Desktop extension: address and certificate of the box, the token asked for and masked', () => {
  const zip = claudeDesktopExtension({ url: 'https://192.168.1.10:8444/mcp', certificate: CERT, lang: 'fr' });
  const m = JSON.parse(zipRead(zip, 'manifest.json').toString());
  assert.equal(m.version, VERSION);
  assert.deepEqual(JSON.parse(zipRead(zip, 'server/box.json').toString()), { url: 'https://192.168.1.10:8444/mcp' });
  assert.deepEqual(Object.keys(m.user_config), ['token'], 'the address cannot be changed');
  assert.equal(m.user_config.token.sensitive, true); assert.equal(m.user_config.token.default, undefined);
  assert.match(zipRead(zip, m.server.entry_point).toString(), /Runs inside Claude Desktop/);
  assert.equal(zipRead(zip, 'server/box-root.crt').toString(), CERT + '\n');
});

test('Claude Desktop extension: with a domain, no certificate inside', () => {
  const names = JSON.stringify([...zipEntries(claudeDesktopExtension({ url: 'https://hearthold.example.org/mcp' }))]);
  assert.match(names, /manifest\.json/); assert.doesNotMatch(names, /box-root/);
});

test('Claude Desktop extension: refuses a plain address, credentials in it, and anything but a certificate', () => {
  assert.throws(() => claudeDesktopExtension({ url: 'http://192.168.1.10/mcp' }), /https/);
  assert.throws(() => claudeDesktopExtension({ url: 'https://a:b@192.168.1.10/mcp' }), /https/);
  assert.throws(() => claudeDesktopExtension({ url: 'https://h/mcp', certificate: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' }), /certificate/);
});

const has = (cmd) => { try { execFileSync(cmd, ['version'], { stdio: 'ignore' }); return true; } catch { return false; } };

test('Claude Desktop extension: the bridge answers, refuses a redirection, another certificate and a wrong token', { skip: !has('openssl') }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpb-'));
  const pair = (n) => {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=box', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', path.join(dir, `${n}.key`), '-out', path.join(dir, `${n}.crt`)], { stdio: 'ignore' });
    return { key: fs.readFileSync(path.join(dir, `${n}.key`)), cert: fs.readFileSync(path.join(dir, `${n}.crt`), 'utf8') };
  };
  const box = pair('box'), other = pair('other');
  const seen = [];
  const server = https.createServer({ key: box.key, cert: box.cert }, (req, res) => {
    seen.push(req.url);
    if (req.url === '/moved') { res.writeHead(307, { Location: '/mcp' }); return res.end(); }
    if (req.headers.authorization !== 'Bearer good') { res.writeHead(401); return res.end(); }
    let s = '';
    req.on('data', (c) => { s += c; });
    req.on('end', () => {
      const { id } = JSON.parse(s);
      if (id === undefined) { res.writeHead(202); return res.end(); }
      return res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { ok: true } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (n, urlPath, certificate, token) => new Promise((resolve, reject) => {
    const zip = claudeDesktopExtension({ url: `https://127.0.0.1:${server.address().port}${urlPath}`, certificate });
    const x = path.join(dir, n, 'server');
    fs.mkdirSync(x, { recursive: true });
    for (const f of ['index.js', 'box.json', 'box-root.crt']) fs.writeFileSync(path.join(x, f), zipRead(zip, `server/${f}`));
    const p = spawn(process.execPath, [path.join(x, 'index.js')], { env: { ...process.env, HEARTHOLD_TOKEN: token }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('error', reject);
    p.on('close', () => resolve(out.trim().split('\n').map((l) => JSON.parse(l))));
    p.stdin.end('{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  });
  try {
    assert.deepEqual(await ask('ok', '/mcp', box.cert, ' Bearer good '), [{ jsonrpc: '2.0', id: 1, result: { ok: true } }], 'one answer, none to the notification');
    assert.match((await ask('token', '/mcp', box.cert, 'bad'))[0].error.message, /token refused/);
    seen.length = 0;
    assert.match((await ask('moved', '/moved', box.cert, 'good'))[0].error.message, /redirection refused/);
    assert.ok(!seen.includes('/mcp'), 'the redirection is not followed');
    seen.length = 0;
    assert.match((await ask('other', '/mcp', other.cert, 'good'))[0].error.message, /certificate is not the one/);
    assert.deepEqual(seen, [], 'nothing sent to a server with another certificate');
  } finally { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); }
});
