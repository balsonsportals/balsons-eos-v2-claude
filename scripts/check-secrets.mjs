// Fails the build if a secret or an old-style ID pattern is found in the source. Runs in CI and locally (npm run check).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));   // works with spaces in the folder name and on Windows
const skip = new Set(['node_modules', '.git']);
const rules = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/gh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/AIza[0-9A-Za-z_-]{30,}/, 'Google API key'],
  [/"refresh_token"\s*:/, 'OAuth refresh token'],
  [/BHLS-[A-Z]{2,4}(-[A-Z]{1,5})?-\d{2}-\d{2}\b/, 'financial year inside an ID (not allowed)'],
  [/BHLS-JUP-/, 'site code inside an ID (not allowed)'],
  [/PIN_PEPPER['"]?\s*[:=]\s*['"][^'"]{8,}/, 'hard-coded pepper'],
];
const problems = [];
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    if (skip.has(n)) continue;
    const p = join(dir, n), st = statSync(p);
    if (st.isDirectory()) { walk(p); continue; }
    if (!/\.(js|mjs|json|md|yml|yaml|html|txt)$/.test(n) || n === 'check-secrets.mjs') continue;
    if (/^tests[\\/]/.test(relative(root, p)) ) continue;       // tests use fake peppers and old-ID examples on purpose
    const text = readFileSync(p, 'utf8');
    for (const [re, what] of rules) if (re.test(text)) problems.push(relative(root, p) + ': ' + what);
  }
})(root);
if (problems.length) { console.error('Secret / policy check FAILED:\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('Secret / policy check passed.');
