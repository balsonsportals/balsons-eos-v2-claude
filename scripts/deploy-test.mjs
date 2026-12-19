// Pushes the code to the TEST Apps Script project and updates the TEST web app deployment. TEST only.
// Env: CLASP_CREDENTIALS (JSON of the clasp login, stored as a GitHub secret), SCRIPT_ID, DEPLOYMENT_ID (optional; created if absent).
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const { CLASP_CREDENTIALS, SCRIPT_ID, DEPLOYMENT_ID } = process.env;
if (!CLASP_CREDENTIALS || !SCRIPT_ID) { console.error('CLASP_CREDENTIALS and SCRIPT_ID are required'); process.exit(2); }
if ((process.env.TARGET_ENV || 'TEST') !== 'TEST') { console.error('Only TEST deployment is authorised.'); process.exit(3); }
mkdirSync(homedir(), { recursive: true });
writeFileSync(join(homedir(), '.clasprc.json'), CLASP_CREDENTIALS, { mode: 0o600 });
const order = readdirSync('src').filter((f) => f.endsWith('.js')).sort().map((f) => 'src/' + f);   // load order = file name order
writeFileSync('.clasp.json', JSON.stringify({ scriptId: SCRIPT_ID, rootDir: 'src', filePushOrder: order }));
const win = process.platform === 'win32';
const clasp = (...a) => execFileSync(...(win ? ['cmd.exe', ['/d', '/c', 'npx', '--yes', '@google/clasp@2', ...a]] : ['npx', ['--yes', '@google/clasp@2', ...a]]), { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
console.log(clasp('push', '--force'));
const out = DEPLOYMENT_ID ? clasp('deploy', '--deploymentId', DEPLOYMENT_ID, '--description', 'TEST ' + (process.env.GITHUB_SHA || 'local').slice(0, 7))
                          : clasp('deploy', '--description', 'TEST ' + (process.env.GITHUB_SHA || 'local').slice(0, 7));
console.log(out);
const id = (out.match(/- (AKfy[\w-]+)/) || [])[1];
if (id) console.log('WEBAPP_URL=https://script.google.com/macros/s/' + id + '/exec');
