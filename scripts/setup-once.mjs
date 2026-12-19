// ONE-TIME setup of the TEST pipeline, run on the PC by the owner (balsonsportals@gmail.com).
// It needs two browser sign-ins that no program can do for you (GitHub and Google). Everything else is automatic.
//   1. npx @google/clasp login            (Google: balsonsportals@gmail.com; also turn ON "Google Apps Script API" at https://script.google.com/home/usersettings)
//   2. gh auth login                       (GitHub: balsonsportals@gmail.com)
//   3. node scripts/setup-once.mjs         (this file)
// What it does: creates the private GitHub repository, creates the TEST Apps Script project, stores the pipeline secrets,
// pushes the `main` and `test` branches. GitHub then tests, deploys to TEST, bootstraps the system and runs the self-test by itself.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
// On Windows npx is a .cmd file and cannot be started directly; run it through cmd.exe.
const win = process.platform === 'win32';
const run = (cmd, args) => (win && cmd === 'npx') ? ['cmd.exe', ['/d', '/c', 'npx', ...args]] : [cmd, args];
const sh = (cmd, args, opts = {}) => execFileSync(...run(cmd, args), { stdio: ['ignore', 'pipe', 'inherit'], ...opts }).toString().trim();
const REPO = process.env.REPO_NAME || 'balsons-eos-v2';
const claspRc = join(homedir(), '.clasprc.json');
if (!existsSync(claspRc)) { console.error('Run "npx @google/clasp login" first.'); process.exit(1); }
if (spawnSync('gh', ['auth', 'status']).status !== 0) { console.error('Run "gh auth login" first.'); process.exit(1); }
const owner = sh('gh', ['api', 'user', '--jq', '.login']);
console.log('GitHub user:', owner);
if (!existsSync('.git')) { sh('git', ['init', '-b', 'main']); }
sh('git', ['config', 'core.autocrlf', 'false']);
sh('git', ['add', '-A']); try { sh('git', ['commit', '-m', 'EOS V2 Phase 1 foundation (TEST)']); } catch { /* nothing new */ }
if (spawnSync('gh', ['repo', 'view', `${owner}/${REPO}`]).status !== 0) sh('gh', ['repo', 'create', `${owner}/${REPO}`, '--private', '--source', '.', '--remote', 'origin']);
let scriptId;
if (existsSync('.clasp.json')) scriptId = JSON.parse(readFileSync('.clasp.json', 'utf8')).scriptId;
else {
  const out = sh('npx', ['--yes', '@google/clasp@2', 'create', '--type', 'standalone', '--title', 'BALSONS EOS V2 TEST API', '--rootDir', 'src']);
  console.log(out); scriptId = JSON.parse(readFileSync('.clasp.json', 'utf8')).scriptId;
}
sh('npx', ['--yes', '@google/clasp@2', 'push', '--force']);
const dep = sh('npx', ['--yes', '@google/clasp@2', 'deploy', '--description', 'TEST first deployment']);
console.log(dep);
const depId = (dep.match(/- (AKfy[\w-]+)/) || [])[1];
const setSecret = (k, v) => execFileSync('gh', ['secret', 'set', k, '--repo', `${owner}/${REPO}`], { input: v, stdio: ['pipe', 'inherit', 'inherit'] });
setSecret('CLASP_CREDENTIALS', readFileSync(claspRc, 'utf8')); setSecret('SCRIPT_ID', scriptId);
if (depId) { setSecret('DEPLOYMENT_ID', depId); setSecret('WEBAPP_URL', `https://script.google.com/macros/s/${depId}/exec`); }
sh('git', ['branch', '-f', 'test', 'main']);
sh('git', ['push', '-u', 'origin', 'main', 'test', '--force-with-lease']);
console.log('\nDone. GitHub Actions now tests and deploys to TEST by itself. The first Admin PIN arrives once by e-mail at balsonsportals@gmail.com after the first bootstrap.');
console.log('One-time Google approval: open the TEST web app URL once while signed in as balsonsportals@gmail.com and approve the script permissions.');
