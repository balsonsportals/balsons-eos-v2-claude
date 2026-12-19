// After a deployment: wake the TEST system (idempotent bootstrap), then wait for its own in-Google self-test to pass.
// Env: WEBAPP_URL (the deployed TEST web app), EXPECT_VERSION (optional). Exit code 0 = healthy and all in-Google tests passed.
const url = process.env.WEBAPP_URL;
if (!url) { console.error('WEBAPP_URL is not set'); process.exit(2); }
const post = async (body) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), redirect: 'follow' })).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const version = process.env.EXPECT_VERSION || JSON.parse((await import('node:fs')).readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
console.log('Bootstrap:', JSON.stringify((await post({ action: 'system.bootstrap' })).data || 'no data'));
const deadline = Date.now() + 8 * 60000;
while (Date.now() < deadline) {
  const h = (await post({ action: 'system.health' })).data || {};
  if (h.env !== 'TEST') { console.error('Environment is not TEST:', h.env); process.exit(1); }
  const t = h.lastSelfTest;
  if (t && t.version === version) {
    console.log(`Self-test for ${t.version}: passed ${t.passed}, failed ${t.failed} at ${t.ts}`);
    process.exit(t.failed === 0 && t.passed > 0 ? 0 : 1);
  }
  console.log('Waiting for the in-Google self-test...'); await wait(15000);
}
console.error('Timed out waiting for the self-test'); process.exit(1);
