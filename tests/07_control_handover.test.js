'use strict';
// Handover Trace (document 16) and Admin Emergency Control (documents 06 and 16), including acceptance tests 20 and 21.
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');
const j = (x) => JSON.parse(JSON.stringify(x));
function setup() {
  const e = makeEnv(), h = withAdmin(e);
  const mk = (role, name, pin) => { const u = e.ctx.Auth.createUser(null, { name, role, tempPin: pin }); const s = e.ctx.Auth.login(u.uid, pin); e.call('auth.changePin', { oldPin: pin, newPin: pin === '739152' ? '846213' : '951374' }, s.token); return { uid: u.uid, token: e.ctx.Auth.login(u.uid, pin === '739152' ? '846213' : '951374').token }; };
  return { e, h, mk, A: (action, data) => e.call(action, Object.assign({}, data), h.token) };
}
const ok = (r) => { assert.strictEqual(r.ok, true, JSON.stringify(r)); return r.data; };
const err = (r) => { assert.strictEqual(r.ok, false); return r.error.code; };
const C = { reason: 'Reason given in the test', confirm: true };

// ---------- Handover lifecycle and trace ----------
test('hand-over: created, delivered, acknowledged; trace follows source to result; same idempotency key makes one event', () => {
  const { e } = setup(), E = e.ctx.Events;
  const id = E.publish('gate.material.inward', 'GT-MIN', 'BHLS-GT-MIN-0125', { lines: 2 }, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-0125', idemKey: 'ho-key-000001' });
  assert.strictEqual(E.publish('gate.material.inward', 'GT-MIN', 'BHLS-GT-MIN-0125', { lines: 2 }, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-0125', idemKey: 'ho-key-000001' }), id);
  assert.strictEqual(E.list().filter(x => x.type === 'gate.material.inward').length, 1);
  E.deliver({ 'gate.material.inward': () => {} }); assert.strictEqual(E.list('DELIVERED').length, 1);
  assert.throws(() => E.returnEvent('ST-MGR', id, 'x'), (x) => x.code === 'REASON_REQUIRED');
  E.acknowledge('BHLS-USR-0002', id, 'BHLS-ST-GRN-0041');
  const t = j(e.ctx.Handover.trace('BHLS-GT-MIN-0125', null));
  assert.strictEqual(t.events.length, 1); assert.strictEqual(t.events[0].status, 'ACKNOWLEDGED');
  assert.deepStrictEqual(t.events[0].steps.map(s => s.step), ['EVENT_CREATED', 'DELIVERED', 'ACKNOWLEDGED']);
  assert.strictEqual(t.events[0].steps[2].resultRef, 'BHLS-ST-GRN-0041');
  assert.strictEqual(j(e.ctx.Handover.trace('BHLS-ST-GRN-0041', null)).events.length, 1);          // found from the resulting record too
  assert.strictEqual(j(e.ctx.Handover.trace(id, null)).events.length, 1);                            // and by event ID
  assert.throws(() => E.acknowledge('x', id, ''), (x) => x.code === 'BAD_STATE');                    // cannot be acknowledged twice
});

test('hand-over: the receiver can return it with a reason; the trace shows the return', () => {
  const { e } = setup(), E = e.ctx.Events;
  const id = E.publish('store.po.approved', 'PU-PO', 'BHLS-PU-PO-0007', {}, { fromPortal: 'PU', toPortal: 'ST', sourceRef: 'BHLS-PU-PO-0007' });
  E.deliver({ 'store.po.approved': () => {} }); E.returnEvent('BHLS-USR-0003', id, 'Quantity does not match the PO');
  const ev = j(e.ctx.Handover.trace('BHLS-PU-PO-0007', null)).events[0];
  assert.strictEqual(ev.status, 'RETURNED'); assert.strictEqual(ev.steps.at(-1).step, 'RETURNED'); assert.ok(ev.steps.at(-1).detail.includes('Quantity'));
});

test('trace chains across portals (gate -> store GRN -> purchase) and a portal manager sees only their portal\'s traces', () => {
  const { e } = setup(), E = e.ctx.Events;
  const a = E.publish('h.a', 'GT-MIN', 'BHLS-GT-MIN-0001', {}, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-0001' });
  E.deliver({ 'h.a': () => {} }); E.acknowledge('u', a, 'BHLS-ST-GRN-0001');
  const b = E.publish('h.b', 'ST-GRN', 'BHLS-ST-GRN-0001', {}, { fromPortal: 'ST', toPortal: 'PU', sourceRef: 'BHLS-ST-GRN-0001' });
  E.deliver({ 'h.b': () => {} }); E.acknowledge('u', b, 'BHLS-PU-DT-0001');
  const all = j(e.ctx.Handover.trace('BHLS-GT-MIN-0001', null)); assert.strictEqual(all.events.length, 2);              // the whole chain from the first number
  assert.strictEqual(j(e.ctx.Handover.trace('BHLS-PU-DT-0001', null)).events.length, 2);                                 // and back from the last one
  assert.strictEqual(j(e.ctx.Handover.trace('BHLS-GT-MIN-0001', 'GT')).events.length, 1);                                // gate manager: only the gate leg
  assert.strictEqual(j(e.ctx.Handover.trace('BHLS-GT-MIN-0001', 'HR')).events.length, 0);                                // HR manager: none
  assert.throws(() => e.ctx.Handover.trace('ab', null), (x) => x.code === 'BAD_QUERY');
  assert.throws(() => E.publish('x', 'X', '1', {}, { fromPortal: 'ZZ', toPortal: 'ST' }), (x) => x.code === 'BAD_PORTAL');
});

test('acceptance 21: a hand-over that never arrives appears in Admin\'s reconciliation exceptions', () => {
  const { e } = setup(), E = e.ctx.Events;
  E.publish('lost.one', 'GT-MIN', 'BHLS-GT-MIN-0900', {}, { fromPortal: 'GT', toPortal: 'ST' });       // nobody ever delivers it
  e.advance(25 * 3600000); const r = e.ctx.Recon.run(); assert.strictEqual(r.results.find(x => x.check === 'events').ok, false);
  assert.ok(e.ctx.Recon.openExceptions().some(x => x.source === 'events'));
});

test('Admin can block a held event and release it; a delivered one cannot be blocked', () => {
  const { e, A } = setup(), E = e.ctx.Events;
  const id = E.publish('h.x', 'GT-MIN', 'BHLS-GT-MIN-0050', {}, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-0050' });
  assert.strictEqual(err(A('control.event.block', { eventId: id, reason: 'x', confirm: true })), 'REASON_REQUIRED');
  assert.strictEqual(err(A('control.event.block', { eventId: id, reason: 'Hold for checking' })), 'CONFIRM_REQUIRED');
  ok(A('control.event.block', Object.assign({ eventId: id }, C)));
  E.deliver({ 'h.x': () => { throw new Error('should not be delivered while blocked'); } });
  assert.strictEqual(E.list('STOPPED').length, 1);
  ok(A('control.event.release', Object.assign({ eventId: id }, C))); E.deliver({ 'h.x': () => {} }); assert.strictEqual(E.list('DELIVERED').length, 1);
  assert.strictEqual(err(A('control.event.block', Object.assign({ eventId: id }, C))), 'BAD_STATE');
  const t = ok(A('control.trace', { query: 'BHLS-GT-MIN-0050' })); assert.deepStrictEqual(t.events[0].steps.map(s => s.step), ['EVENT_CREATED', 'BLOCKED', 'RELEASED', 'DELIVERED']);
  assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.action === 'control.event.block')); assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.action === 'control.event.release'));
});

// ---------- Emergency Control ----------
test('acceptance 20: a pause takes effect on the very next API call and is audited; reading continues for a portal pause', () => {
  const { e, h, mk, A } = setup(); const gate = mk('GATE_MGR', 'Gate Mgr', '739152');
  ok(e.call('control.banners', {}, gate.token));
  const p = ok(A('control.pause.set', Object.assign({ pauseType: 'PORTAL', target: 'AD' }, C)));
  assert.strictEqual(err(A('admin.user.create', { name: 'New Person', role: 'HR_MGR', tempPin: '528461' })), 'PAUSED');          // very next call
  ok(A('admin.user.list', {}));                                                                                               // reading continues
  assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.action === 'control.pause.set')); assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.outcome === 'PAUSED'));
  const b = ok(e.call('control.banners', {}, gate.token)); assert.strictEqual(b.length, 1); assert.strictEqual(b[0].target, 'AD'); assert.ok(b[0].reason.includes('Reason given'));
  ok(A('control.pause.lift', Object.assign({ id: p.id }, C)));
  ok(A('admin.user.create', { name: 'New Person', role: 'HR_MGR', tempPin: '528461' }));                                       // restored on the next call
  assert.strictEqual(ok(e.call('control.banners', {}, gate.token)).length, 0);
  assert.strictEqual(ok(A('control.pause.list', { all: true })).length, 1);                                                    // history kept, nothing deleted
});

test('pause a user: every call refused except sign-out; pause an action: only that saving action; both lifted on request', () => {
  const { e, mk, A } = setup(); const u = mk('STORE_MGR', 'Store Mgr', '739152');
  const pu = ok(A('control.pause.set', Object.assign({ pauseType: 'USER', target: u.uid }, C)));
  assert.strictEqual(err(e.call('auth.me', {}, u.token)), 'PAUSED'); assert.strictEqual(err(e.call('control.banners', {}, u.token)), 'PAUSED');
  ok(e.call('auth.logout', {}, u.token));
  ok(A('control.pause.lift', Object.assign({ id: pu.id }, C)));
  const pa = ok(A('control.pause.set', Object.assign({ pauseType: 'ACTION', target: 'admin.user.setStatus' }, C)));
  assert.strictEqual(err(A('admin.user.setStatus', { uid: u.uid, status: 'DISABLED' })), 'PAUSED'); ok(A('admin.user.resetPin', { uid: u.uid, tempPin: '528461' }));
  ok(A('control.pause.lift', Object.assign({ id: pa.id }, C)));
});

test('Emergency Control cannot lock out its own Admin or be paused itself; unsafe requests refused', () => {
  const { e, h, A } = setup();
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'USER', target: h.uid }, C))), 'SELF_CHANGE');
  const second = e.ctx.Auth.createUser(null, { name: 'Second Admin', role: 'ADMIN', tempPin: '739152' });
  ok(A('control.pause.set', Object.assign({ pauseType: 'USER', target: second.uid }, C)));                                    // allowed: the first Admin stays free
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'ACTION', target: 'control.pause.lift' }, C))), 'BAD_TARGET');   // control cannot be paused
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'ACTION', target: 'admin.user.list' }, C))), 'BAD_TARGET');       // reading cannot be paused
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'PORTAL', target: 'XX' }, C))), 'BAD_TARGET');
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'NOPE', target: 'AD' }, C))), 'BAD_PAUSE_TYPE');
  ok(A('control.pause.set', Object.assign({ pauseType: 'PORTAL', target: 'AD' }, C)));
  assert.strictEqual(err(A('control.pause.set', Object.assign({ pauseType: 'PORTAL', target: 'AD' }, C))), 'ALREADY_PAUSED');
  ok(A('control.pause.list', {}));                                                                                             // control still works while the Admin portal is paused
});

test('only Admin can use Emergency Control; revoke-all ends every session; nothing is deleted', () => {
  const { e, mk, A } = setup(); const m = mk('HR_MGR', 'HR Mgr', '739152');
  for (const a of ['control.pause.set', 'control.pause.lift', 'control.pause.list', 'control.sessions.revokeAll', 'control.event.block', 'control.recovery.list', 'control.trace'])
    assert.strictEqual(err(e.call(a, Object.assign({ pauseType: 'PORTAL', target: 'AD', query: 'abcdef' }, C), m.token)), 'FORBIDDEN', a);
  assert.strictEqual(err(A('control.sessions.revokeAll', { reason: 'Security incident drill' })), 'CONFIRM_REQUIRED');
  const r = ok(A('control.sessions.revokeAll', { reason: 'Security incident drill', confirm: true })); assert.ok(r.ended >= 2);
  assert.strictEqual(err(e.call('auth.me', {}, m.token)), 'NO_SESSION');
  assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.action === 'control.sessions.revokeAll'));
  assert.ok(e.ctx.Audit.verify().ok);                                                                                            // audit chain intact after all of this
});

test('recovery list shows half-saved records, read only', () => {
  const { e, h, A } = setup();
  const ctx = { user: { uid: h.uid, role: 'ADMIN' } };
  try { e.ctx.Data.create(ctx, 'GT-IN', { x: 1 }, { faultAfterInsert: true }); } catch (x) { /* simulated crash */ }
  const l = ok(A('control.recovery.list', {})); assert.strictEqual(l.length, 1); assert.strictEqual(l[0].ref, 'BHLS-GT-IN-0001');
});
