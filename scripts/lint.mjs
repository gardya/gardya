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
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length) { bad++; console.error('package.json: runtime dependencies are not allowed'); }
console.log(bad ? `${bad} problem(s)` : 'lint OK');
process.exit(bad ? 1 : 0);
