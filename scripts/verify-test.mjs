// After a deployment: wake the system (idempotent bootstrap), then wait for its own in-Google self-test to pass.
// Env: WEBAPP_URL (the deployed web app), EXPECT_ENV (TEST by default, or PROD), EXPECT_VERSION (optional). Exit code 0 = healthy and all in-Google tests passed.
const url = process.env.WEBAPP_URL;
if (!url) { console.error('WEBAPP_URL is not set'); process.exit(2); }
const post = async (body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), redirect: 'follow' });
  const text = await r.text();
  try { return JSON.parse(text); } catch {
    const title = (text.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
    console.error(`The web app did not answer with JSON. HTTP ${r.status}, final address host: ${new URL(r.url).host}${new URL(r.url).pathname.slice(0, 40)}, page title: "${title}".`);
    console.error('First text on the page: ' + text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300));
    process.exit(1);
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const version = process.env.EXPECT_VERSION || JSON.parse((await import('node:fs')).readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
console.log('Bootstrap:', JSON.stringify((await post({ action: 'system.bootstrap' })).data || 'no data'));
const deadline = Date.now() + 8 * 60000;
while (Date.now() < deadline) {
  const h = (await post({ action: 'system.health' })).data || {};
  const want = process.env.EXPECT_ENV || 'TEST';
  if (h.env !== want) { console.error('Environment is ' + h.env + ', expected ' + want); process.exit(1); }
  const t = h.lastSelfTest;
  if (t && t.version === version) {
    console.log(`Self-test for ${t.version}: passed ${t.passed}, failed ${t.failed} at ${t.ts}`);
    for (const f of t.failures || []) console.error(`FAILED: ${f.name} -> ${f.detail}`);
    process.exit(t.failed === 0 && t.passed > 0 ? 0 : 1);
  }
  console.log('Waiting for the in-Google self-test...'); await wait(15000);
}
console.error('Timed out waiting for the self-test'); process.exit(1);
