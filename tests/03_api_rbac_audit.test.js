'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');

test('API: unknown action, bad body and internal errors never leak details', () => {
  const e = makeEnv();
  assert.strictEqual(e.call('nope.nothing', {}).error.code, 'UNKNOWN_ACTION');
  assert.strictEqual(e.ctx.Api.handle(null).error.code, 'BAD_REQUEST');
  assert.strictEqual(e.call('auth.me', {}).error.code, 'NO_SESSION');
  e.run('ACTIONS["x.boom"] = { public: true, run: function () { throw new Error("secret stack detail"); } }');
  const r = e.call('x.boom', {}); assert.strictEqual(r.error.code, 'INTERNAL'); assert.ok(!JSON.stringify(r).includes('secret stack detail'));
  assert.ok(e.store.table('EXCEPTIONS').all().length >= 1);
});

test('API: full sign-in flow with forced PIN change', () => {
  const e = makeEnv(); const u = e.ctx.Auth.createUser(null, { name: 'Gate Mgr', role: 'GATE_MGR', tempPin: '739152' });
  const l = e.call('auth.login', { uid: u.uid, pin: '739152' }); assert.ok(l.ok); const tok = l.data.token;
  assert.strictEqual(e.call('admin.user.list', {}, tok).error.code, 'PIN_CHANGE_REQUIRED');
  assert.strictEqual(e.call('auth.me', {}, tok).data.mustChangePin, true);
  assert.ok(e.call('auth.changePin', { oldPin: '739152', newPin: '482916' }, tok).ok);
  const t2 = e.call('auth.login', { uid: u.uid, pin: '482916' }).data.token;
  assert.strictEqual(e.call('admin.user.list', {}, t2).error.code, 'FORBIDDEN');
  assert.ok(e.call('auth.logout', {}, t2).ok); assert.strictEqual(e.call('auth.me', {}, t2).error.code, 'NO_SESSION');
});

test('API: no secret ever appears in any response', () => {
  const e = makeEnv(), h = withAdmin(e); e.call('admin.user.create', { name: 'Store Mgr', role: 'STORE_MGR', tempPin: '739152' }, h.token);
  const all = [e.call('admin.user.list', {}, h.token), e.call('admin.audit.list', {}, h.token), e.call('auth.me', {}, h.token), e.call('system.health', {})].map(r => JSON.stringify(r)).join('');
  for (const bad of ['pinHash', 'pinSalt', 'PIN_PEPPER', 'test-pepper', '739152', '615204', '482915']) assert.ok(!all.includes(bad), bad);
});

test('RBAC: deny by default; every protected action has a permission; Admin never holds an approval', () => {
  const e = makeEnv(), R = e.ctx.Rbac;
  assert.strictEqual(R.allowed('ADMIN', 'unknown.action'), false);
  for (const [name, def] of Object.entries(e.ctx.ACTIONS)) if (!def.public) assert.ok(e.ctx.PERMISSIONS[def.perm], name + ' has no permission entry');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(R.adminHoldsApproval())), []);
  e.run('PERMISSIONS["approve.payroll"] = ["ADMIN"]'); assert.deepStrictEqual(JSON.parse(JSON.stringify(R.adminHoldsApproval())), ['approve.payroll']);   // the guard works
  assert.strictEqual(R.allowed('STORE_MGR', 'admin.user.create'), false);
});

test('RBAC: a forbidden call is refused and recorded', () => {
  const e = makeEnv(); const u = e.ctx.Auth.createUser(null, { name: 'Ops Mgr', role: 'OPS_MGR', tempPin: '739152' });
  const tok = e.ctx.Auth.login(u.uid, '739152').token; e.call('auth.changePin', { oldPin: '739152', newPin: '482916' }, tok);
  const t2 = e.ctx.Auth.login(u.uid, '482916').token;
  assert.strictEqual(e.call('admin.user.create', { name: 'Evil', role: 'ADMIN', tempPin: '739152' }, t2).error.code, 'FORBIDDEN');
  assert.ok(e.store.table('AUDIT_LOG').all().some(r => r.action === 'admin.user.create' && r.outcome === 'FORBIDDEN'));
  assert.strictEqual(e.store.table('USERS').all().length, 1);
});

test('audit: chained, append-only, redacted, and tampering is detected', () => {
  const e = makeEnv(), h = withAdmin(e);
  assert.ok(e.call('admin.audit.verify', {}, h.token).data.ok);
  assert.ok(!JSON.stringify(e.store.table('AUDIT_LOG').all()).match(/482915|615204/));
  assert.strictEqual(e.ctx.Audit.redact({ a: { tempPin: '1', pinHash: 'x', token: 't', ok: 1 } }).a.ok, 1);
  assert.strictEqual(e.ctx.Audit.redact({ tempPin: '123456' }).tempPin, '[redacted]');
  e.store._raw.AUDIT_LOG[1].outcome = 'FAKE';                                  // someone edits a row outside the API
  const v = e.call('admin.audit.verify', {}, h.token).data; assert.strictEqual(v.ok, false); assert.ok(v.problems.some(p => p.why === 'row altered'));
  assert.strictEqual(typeof e.ctx.Audit.remove, 'undefined'); assert.strictEqual(typeof e.store.table('AUDIT_LOG').delete, 'undefined');
});

test('audit: a deleted row is detected', () => {
  const e = makeEnv(); withAdmin(e); e.store._raw.AUDIT_LOG.splice(2, 1);
  assert.strictEqual(e.ctx.Audit.verify().ok, false);
});

test('store has no delete operation anywhere', () => {
  const e = makeEnv(); for (const n of Object.keys(e.ctx.SCHEMAS)) { const t = e.store.table(n); assert.strictEqual(typeof t.delete, 'undefined'); assert.strictEqual(typeof t.remove, 'undefined'); }
});
