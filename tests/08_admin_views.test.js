'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');
const ok = (r) => { assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.data; };

test('admin summary counts exceptions, hand-overs, sessions and failed sign-ins; roles view lists the permission table', () => {
  const e = makeEnv(), h = withAdmin(e), A = (a, d) => e.call(a, d || {}, h.token);
  let s = ok(A('admin.summary')); assert.strictEqual(s.failedHandovers, 0); assert.strictEqual(s.usersTotal, 1); assert.ok(s.activeSessions >= 1); assert.strictEqual(s.failedLoginsToday, 0);
  e.call('auth.login', { uid: h.uid, pin: '000111' });                                                               // a wrong PIN
  e.ctx.Events.publish('x.y', 'X', '1', {}, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-0001' });
  e.ctx.Events.deliver({ 'x.y': () => { throw new Error('boom'); } }); e.ctx.Recon.raise('HIGH', 'test', 'Something to look at');
  s = ok(A('admin.summary')); assert.strictEqual(s.failedLoginsToday, 1); assert.strictEqual(s.failedHandovers, 1); assert.strictEqual(s.retryingHandovers, 1); assert.ok(s.criticalExceptions24h >= 1);
  const ex = ok(A('admin.exceptions.list', { status: 'OPEN' })); assert.ok(ex.length >= 1); assert.strictEqual(ok(A('admin.exceptions.list', { status: 'CLOSED' })).length, 0);
  const r = ok(A('admin.roles.view')); assert.ok(r.roles.some(x => x.role === 'PAYROLL_APPROVER' && x.waiting === 'P2'));
  assert.ok(r.matrix.find(m => m.action === 'control.pause.set').roles.includes('ADMIN')); assert.ok(!r.matrix.some(m => /^approve\./.test(m.action)));
  assert.strictEqual(ok(A('admin.handovers.recent')).length, 1);
  assert.ok(r.pausableActions.includes('admin.user.create') && !r.pausableActions.includes('control.pause.lift') && !r.pausableActions.includes('admin.user.list')); assert.strictEqual(r.portals.length, 8);
});

test('admin views are Admin only', () => {
  const e = makeEnv(), h = withAdmin(e);
  const u = e.ctx.Auth.createUser(null, { name: 'Gate Manager', role: 'GATE_MGR', tempPin: '739152' });
  const s = e.ctx.Auth.login(u.uid, '739152'); e.call('auth.changePin', { oldPin: '739152', newPin: '846213' }, s.token);
  const t = e.ctx.Auth.login(u.uid, '846213').token;
  for (const a of ['admin.summary', 'admin.exceptions.list', 'admin.roles.view', 'admin.handovers.recent', 'admin.audit.list', 'admin.user.list']) assert.strictEqual(e.call(a, {}, t).error.code, 'FORBIDDEN', a);
});
