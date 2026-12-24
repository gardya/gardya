// Zero-dependency lint: syntax check of every module, JSON validity, and a few house rules.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
let bad = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (['node_modules', '.git'].includes(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

for (const f of walk(root)) {
  const rel = path.relative(root, f);
  if (/\.[mc]js$/.test(f)) {
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { bad++; console.error(`${rel}: ${e.stderr}`); }
    const src = fs.readFileSync(f, 'utf8');
    if (rel.startsWith('src') && /\beval\(|new Function\(|child_process/.test(src)) { bad++; console.error(`${rel}: eval, Function or child_process in src/`); }
    if (rel.startsWith('src') && /console\.log\(/.test(src) && !rel.endsWith('cli.mjs')) { bad++; console.error(`${rel}: console.log outside the CLI (stdout is the MCP channel)`); }
  }
  if (f.endsWith('.json')) {
    try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { bad++; console.error(`${rel}: ${e.message}`); }
  }
}
// Links between the pages: the file exists, and the heading too (as GitHub names it).
const text = (f) => fs.readFileSync(f, 'utf8').replace(/^```[^]*?^```/gm, '');
const anchors = (f) => {
  const seen = new Map();
  return new Set([...text(f).matchAll(/^#+ (.+)$/gm)].map(([, h]) => {
    const id = h.trim().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/ /g, '-');
    const n = seen.get(id) || 0;
    seen.set(id, n + 1);
    return n ? `${id}-${n}` : id;
  }));
};
for (const f of walk(root).filter((x) => x.endsWith('.md'))) {
  for (const [, href] of text(f).matchAll(/\]\((?![a-z]+:)([^)\s]+)\)/g)) {
    const [file, anchor] = decodeURI(href).split('#'), to = file ? path.resolve(path.dirname(f), file) : f;
    if (!fs.existsSync(to)) { bad++; console.error(`${path.relative(root, f)}: ${href} does not exist`); }
    else if (anchor && to.endsWith('.md') && !anchors(to).has(anchor)) { bad++; console.error(`${path.relative(root, f)}: no heading for ${href}`); }
  }
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length) { bad++; console.error('package.json: runtime dependencies are not allowed'); }
console.log(bad ? `${bad} problem(s)` : 'lint OK');
process.exit(bad ? 1 : 0);
