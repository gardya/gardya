// A box for the tests of the iOS application: the invented household behind the real codes and cookies of /home/, over HTTPS, with
// an authority made for the occasion (root → intermediate → leaf, the root left out, as Caddy does).
//   node ios/ci/box.mjs FOLDER [ADDRESS]     443: the certificate of the authority · 8444: the box · 8445: another box, at the same address
// FOLDER/link.txt always holds a code that works.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../src/app.mjs';
import { loadConfig } from '../../src/config.mjs';
import { createHome, Devices } from '../../src/home.mjs';

const dir = path.resolve(process.argv[2]), openssl = process.env.OPENSSL || 'openssl', file = (f) => path.join(dir, f);
const ip = process.argv[3] || Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address || '127.0.0.1';
fs.mkdirSync(dir, { recursive: true });

function make(name, by, ext, ...dates) {
  const run = (...a) => execFileSync(openssl, a, { stdio: ['ignore', 'ignore', 'pipe'] });
  fs.writeFileSync(file(`${name}.cnf`), `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${name}\n[ext]\n${ext}\n`);
  run('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-config', file(`${name}.cnf`), '-keyout', file(`${name}.key`), '-out', file(`${name}.csr`));
  run('x509', '-req', '-in', file(`${name}.csr`), ...(by ? ['-CA', file(`${by}.crt`), '-CAkey', file(`${by}.key`)] : ['-signkey', file(`${name}.key`)]),
    '-extfile', file(`${name}.cnf`), '-extensions', 'ext', ...(dates.length ? dates : ['-days', '30']), '-out', file(`${name}.crt`));
  run('x509', '-in', file(`${name}.crt`), '-outform', 'DER', '-out', file(`${name}.der`));
}
const CA = 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign', leaf = (san) => `subjectAltName=${san}\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature`;
const PAST = ['-not_before', '20260101000000Z', '-not_after', '20260201000000Z'];
for (const box of ['box', 'other']) { make(`${box}-root`, null, CA); make(`${box}-mid`, `${box}-root`, CA); }
make('good', 'box-mid', leaf(`IP:${ip},IP:127.0.0.1`));
make('stranger', 'other-mid', leaf(`IP:${ip},IP:127.0.0.1`));
make('name', 'box-mid', leaf('IP:203.0.113.9'));
make('expired', 'box-mid', leaf(`IP:${ip}`), ...PAST);
make('old-root', null, CA, ...PAST);

const chain = (name, mid) => ({ key: fs.readFileSync(file(`${name}.key`)), cert: fs.readFileSync(file(`${name}.crt`)) + fs.readFileSync(file(`${mid}.crt`)) });
const cfg = loadConfig({ demo: true }), state = file('state'), app = buildApp(cfg, { log: () => {} }), devices = new Devices(state);
const home = createHome({ home: { ...cfg.home, state_dir: state, notifications: true, notifications_at: '00:00' }, principals: app.principals, policy: cfg.policy, audit: app.audit, log: console.error });
const serve = (req, res) => { console.log(req.socket.localPort, req.method, req.url); home(req, res, new URL(req.url, 'http://localhost')).catch((e) => { console.error(e); res.destroy(); }); };
https.createServer(chain('good', 'box-mid'), serve).listen(8444);
https.createServer(chain('stranger', 'other-mid'), serve).listen(8445);
https.createServer(chain('good', 'box-mid'), (req, res) => { console.log(443, req.url); res.end(fs.readFileSync(file('box-root.crt'))); }).listen(443);

const print = crypto.createHash('sha256').update(fs.readFileSync(file('box-root.der'))).digest('base64url');
let made = 0;
setInterval(() => {
  if (fs.existsSync(path.join(state, 'pairing.json')) && Date.now() - made < 120e3) return;
  made = Date.now();
  fs.writeFileSync(file('link.tmp'), `https://${ip}:8444/home/#${devices.newCode(null)}.${print}`);
  fs.renameSync(file('link.tmp'), file('link.txt'));
}, 200);
http.createServer((req, res) => res.end('ok')).listen(8777, '127.0.0.1', () => console.log(`box at https://${ip}:8444`));
