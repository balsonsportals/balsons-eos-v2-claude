// Pushes the code to an Apps Script project and updates its web app deployment.
// Env: CLASP_CREDENTIALS (JSON of the clasp login, stored as a GitHub secret), SCRIPT_ID, DEPLOYMENT_ID (optional; created if absent),
//      TARGET_ENV (TEST by default). PROD is refused unless PROD_APPROVAL_REF carries the reference of the separate written approval.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const { CLASP_CREDENTIALS, SCRIPT_ID, DEPLOYMENT_ID } = process.env;
if (!CLASP_CREDENTIALS || !SCRIPT_ID) { console.error('CLASP_CREDENTIALS and SCRIPT_ID are required'); process.exit(2); }
const TARGET = process.env.TARGET_ENV || 'TEST';
if (TARGET !== 'TEST' && TARGET !== 'PROD') { console.error('TARGET_ENV must be TEST or PROD'); process.exit(3); }
if (TARGET === 'PROD' && String(process.env.PROD_APPROVAL_REF || '').trim().length < 5) { console.error('PROD deployment refused: PROD_APPROVAL_REF (written management approval) is not set.'); process.exit(3); }
mkdirSync(homedir(), { recursive: true });
writeFileSync(join(homedir(), '.clasprc.json'), CLASP_CREDENTIALS, { mode: 0o600 });
const order = readdirSync('src').filter((f) => f.endsWith('.js')).sort().map((f) => 'src/' + f);   // load order = file name order
writeFileSync('.clasp.json', JSON.stringify({ scriptId: SCRIPT_ID, rootDir: 'src', filePushOrder: order }));
const win = process.platform === 'win32';
const clasp = (...a) => execFileSync(...(win ? ['cmd.exe', ['/d', '/c', 'npx', '--yes', '@google/clasp@2', ...a]] : ['npx', ['--yes', '@google/clasp@2', ...a]]), { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
console.log(clasp('push', '--force'));
const out = DEPLOYMENT_ID ? clasp('deploy', '--deploymentId', DEPLOYMENT_ID, '--description', TARGET + ' ' + (process.env.GITHUB_SHA || 'local').slice(0, 7))
                          : clasp('deploy', '--description', TARGET + ' ' + (process.env.GITHUB_SHA || 'local').slice(0, 7));
console.log(out);
const id = (out.match(/- (AKfy[\w-]+)/) || [])[1];
if (id) console.log('WEBAPP_URL=https://script.google.com/macros/s/' + id + '/exec');
