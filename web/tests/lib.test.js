import test from 'node:test';
import assert from 'node:assert';
import { makeApi, ApiError, friendly } from '../src/lib/api.js';
import { digitsOnly, pinComplete, newPinProblem, normaliseUid } from '../src/lib/pin.js';
import { makeSessionStore, isExpired, isIdle } from '../src/lib/session.js';
import { menuFor, portalTitle } from '../src/lib/nav.js';

const res = (body, status = 200) => ({ status, json: async () => body });
test('api: posts text/plain JSON with the token and returns data', async () => {
  let seen; const api = makeApi('https://x/exec', async (u, o) => { seen = { u, o }; return res({ ok: true, data: { a: 1 } }); });
  assert.deepStrictEqual(await api.call('auth.me', { q: 1 }, 'tok'), { a: 1 });
  assert.strictEqual(seen.o.method, 'POST'); assert.ok(seen.o.headers['Content-Type'].startsWith('text/plain'));
  assert.deepStrictEqual(JSON.parse(seen.o.body), { action: 'auth.me', data: { q: 1 }, token: 'tok' });
});
test('api: server errors, network failures and unreadable answers become ApiError', async () => {
  const bad = makeApi('https://x', async () => res({ ok: false, error: { code: 'AUTH_FAILED', message: 'no' } }, 401));
  await assert.rejects(() => bad.call('auth.login', {}), (e) => e instanceof ApiError && e.code === 'AUTH_FAILED');
  const down = makeApi('https://x', async () => { throw new Error('offline'); });
  await assert.rejects(() => down.call('x'), (e) => e.code === 'NETWORK');
  const junk = makeApi('https://x', async () => ({ status: 200, json: async () => { throw new Error('html'); } }));
  await assert.rejects(() => junk.call('x'), (e) => e.code === 'BAD_RESPONSE');
  await assert.rejects(() => makeApi('', async () => res({})).call('x'), (e) => e.code === 'NO_API_URL');
});
test('friendly messages never reveal whether the user ID or the PIN was wrong', () => {
  assert.strictEqual(friendly({ code: 'AUTH_FAILED' }), 'User ID or PIN is not correct.');
  assert.ok(friendly({ code: 'ACCOUNT_LOCKED' }).includes('locked'));
  assert.strictEqual(friendly({ code: 'WHATEVER', message: 'Server words' }), 'Server words');
});
test('pin helpers mirror the server rules', () => {
  assert.strictEqual(digitsOnly('12a3-4 5678'), '123456'); assert.ok(pinComplete('123456')); assert.ok(!pinComplete('12345'));
  assert.ok(newPinProblem('482915', '111111', '111111')); assert.ok(newPinProblem('482915', '123456', '123456')); assert.ok(newPinProblem('482915', '654321', '654321'));
  assert.ok(newPinProblem('482915', '482915', '482915')); assert.ok(newPinProblem('482915', '615204', '615205'));
  assert.strictEqual(newPinProblem('482915', '615204', '615204'), ''); assert.strictEqual(normaliseUid('  bhls-usr-0001 '), 'BHLS-USR-0001');
});
test('session store keeps the token only in the given tab storage and clears it', () => {
  const m = new Map(); const st = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const s = makeSessionStore(st); assert.strictEqual(s.load(), null); s.save({ token: 't', expiresAt: '2030-01-01T00:00:00Z' }); assert.strictEqual(s.load().token, 't'); s.clear(); assert.strictEqual(s.load(), null);
  assert.ok(isExpired(null, 0)); assert.ok(isExpired({ expiresAt: '2020-01-01T00:00:00Z' }, Date.now())); assert.ok(!isExpired({ expiresAt: '2099-01-01T00:00:00Z' }, Date.now()));
  assert.ok(isIdle(0, 30, 30 * 60000)); assert.ok(!isIdle(0, 30, 29 * 60000));
});
test('Admin menu has only the approved Admin screens; other roles get the dashboard only until their portal is approved', () => {
  assert.deepStrictEqual(menuFor({ role: 'ADMIN' }).map(m => m.id), ['dashboard', 'exceptions', 'users', 'roles', 'approvals', 'dossier', 'handovers', 'emergency', 'audit']);
  assert.deepStrictEqual(menuFor({ role: 'GATE_MGR' }).map(m => m.id), ['dashboard']); assert.strictEqual(portalTitle({ role: 'ADMIN' }), 'Admin / Master Control');
});
test('dates are shown day-month-year in Indian time; money-free formatting helpers', async () => {
  const { when, route } = await import('../src/lib/format.js');
  assert.strictEqual(when('2026-12-20T06:25:00.000Z'), '20-12-2026 11:55'); assert.strictEqual(when(''), '');
  assert.strictEqual(route({ fromPortal: 'GT', toPortal: 'ST' }), 'Gate to Store');
});
test('portal menu: dashboard, inbox, special pages, every record type (waiting ones marked), expiry and trace', async () => {
  const { portalPages, prefillFromInbox, dmy } = await import('../src/lib/portal.js');
  const pages = portalPages({ portal: 'GT', modules: [{ key: 'GT-IN', label: 'Person entry', waiting: '' }, { key: 'GT-MOUT', label: 'Material outward', waiting: 'P29' }] });
  assert.deepStrictEqual(pages.map(p => p.id), ['dash', 'inbox', 'muster', 'clearance', 'mod:GT-IN', 'mod:GT-MOUT', 'dossier', 'expiry', 'trace']);
  assert.strictEqual(pages.find(p => p.id === 'mod:GT-MOUT').waiting, 'P29');
  const pf = prefillFromInbox({ code: 'H03', sourceRef: 'BHLS-GT-MIN-0001', payload: { gateRef: 'BHLS-GT-MIN-0001', party: 'Steel Co', lines: [{ description: 'Shackle', qty: '10', unit: 'nos' }] } });
  assert.strictEqual(pf.data.gate_ref, 'BHLS-GT-MIN-0001'); assert.strictEqual(pf.lines[0].qty_received, '10'); assert.strictEqual(pf.lines[0].item, '', 'the Store picks the item; nothing is guessed');
  assert.strictEqual(prefillFromInbox({ code: 'H01', payload: {} }), null);
  assert.strictEqual(dmy('2026-12-20'), '20-12-2026'); assert.strictEqual(dmy('2026-12-20T06:25:00.000Z'), '20-12-2026 11:55'); assert.strictEqual(dmy('2026-12-20T09:30'), '20-12-2026 09:30');
});

test('amount in words, Indian system, as on the locked PO and payslips', async () => {
  const { inWords, inr } = await import('../src/lib/words.js');
  assert.strictEqual(inWords(61006), 'Rupees Sixty One Thousand Six Only');
  assert.strictEqual(inWords(18527), 'Rupees Eighteen Thousand Five Hundred Twenty Seven Only');
  assert.strictEqual(inWords(16375), 'Rupees Sixteen Thousand Three Hundred Seventy Five Only');
  assert.strictEqual(inWords(1234567.5), 'Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Fifty Paise Only');
  assert.strictEqual(inr(61006), '61,006.00');
});

test('BUSY (lock held, nothing done) is retried by itself; other errors are not', async () => {
  let n = 0; const waits = [];
  const api = makeApi('https://x', async () => { n++; return n < 3 ? res({ ok: false, error: { code: 'BUSY', message: 'busy' } }, 503) : res({ ok: true, data: 7 }); }, async (ms) => { waits.push(ms); });
  assert.strictEqual(await api.call('rec.save', {}), 7); assert.strictEqual(n, 3); assert.deepStrictEqual(waits, [2000, 4000]);
  let m = 0; const api2 = makeApi('https://x', async () => { m++; return res({ ok: false, error: { code: 'INVALID', message: 'no' } }, 400); }, async () => {});
  await assert.rejects(api2.call('rec.save', {}), /no/); assert.strictEqual(m, 1);
  let k = 0; const api3 = makeApi('https://x', async () => { k++; return res({ ok: false, error: { code: 'BUSY', message: 'busy' } }, 503); }, async () => {});
  await assert.rejects(api3.call('rec.save', {}), (e) => e.code === 'BUSY'); assert.strictEqual(k, 4);
});

test('H14 below-minimum list pre-fills the indent quantity with the shortfall (editable)', async () => {
  const { prefillFromInbox } = await import('../src/lib/portal.js');
  const p = prefillFromInbox({ code: 'H14', payload: { lines: [{ item: 'BHLS-ITM-0001', description: 'Shackle 10T', available: 3, minStock: 5, unit: 'nos' }] } });
  assert.strictEqual(p.lines[0].qty, '2'); assert.strictEqual(p.lines[0].unit, 'nos');
});
