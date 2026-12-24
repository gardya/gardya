// The Claude Desktop extension of a box (MCPB, a ZIP file): its address and its public certificate, never the token,
// which Claude Desktop asks for when it installs the extension.
import fs from 'node:fs';
import { VERSION, HOMEPAGE } from './meta.mjs';
import { ZipWriter } from './zip-write.mjs';

const TEXTS = {
  en: ['Your papers, budget, subscriptions and appointments, from your Hearthold box.', 'Token', 'On the box, type: sudo box secrets share hearthold'],
  fr: ['Vos papiers, budget, abonnements et rendez-vous, depuis votre box Hearthold.', 'Jeton', 'Sur la box, tapez : sudo box secrets share hearthold'],
};

export function claudeDesktopExtension({ url, certificate = '', lang = 'en' }) {
  let u;
  try { u = new URL(url); } catch { u = null; }
  if (u?.protocol !== 'https:' || u.username || u.password) throw new Error('claude-desktop: the https address of the box is needed');
  if (certificate && !/^\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(certificate)) throw new Error('claude-desktop: one certificate is expected, and nothing else');
  const [description, tokenTitle, tokenHelp] = TEXTS[lang] || TEXTS.en;
  const manifest = {
    manifest_version: '0.3',
    name: 'hearthold-box',
    display_name: 'Hearthold',
    version: VERSION,
    description,
    author: { name: 'Hearthold', url: HOMEPAGE },
    license: 'AGPL-3.0-only',
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/server/index.js'],
        env: { HEARTHOLD_TOKEN: '${user_config.token}' },
      },
    },
    user_config: {
      token: { type: 'string', title: tokenTitle, description: tokenHelp, sensitive: true, required: true },
    },
    compatibility: { platforms: ['darwin', 'win32'] },
  };
  const zip = new ZipWriter(null);
  zip.add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  zip.add('server/index.js', fs.readFileSync(new URL('./claude-desktop/server.cjs', import.meta.url)));
  zip.add('server/box.json', Buffer.from(JSON.stringify({ url: u.href }) + '\n'));
  if (certificate) zip.add('server/box-root.crt', Buffer.from(certificate.trim() + '\n'));
  return zip.end();
}
