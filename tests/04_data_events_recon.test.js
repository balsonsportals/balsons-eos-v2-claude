'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');
const code = (fn) => { try { fn(); } catch (e) { return e.code || e.message; } return 'NO_ERROR'; };
function setup() { const e = makeEnv(), h = withAdmin(e); return { e, ctx: { user: { uid: h.uid, role: 'ADMIN' } }, D: e.ctx.Data, h }; }

test('record create: ref from numbering, row version, DRAFT, audit and event written', () => {
  const { e, ctx, D } = setup(); const r = D.create(ctx, 'GT-IN', { vehicle: 'OD-02-0001' });
  assert.strictEqual(r.ref, 'BHLS-GT-IN-0001'); assert.strictEqual(r.state, 'DRAFT'); assert.strictEqual(r.projectSite, 'JTRWF'); assert.ok(/^[0-9A-Z]{26}$/.test(r.id));
  assert.ok(e.store.table('AUDIT_LOG').all().some(a => a.action === 'record.create' && a.entityId === r.ref));
  assert.ok(e.ctx.Events.list('PENDING').some(x => x.type === 'record.created'));
});

test('idempotency: same key = same record, no second number; key reuse for another action refused', () => {
  const { e, ctx, D } = setup();
  const a = D.create(ctx, 'ST-GRN', { n: 1 }, { idemKey: 'key-grn-000001' }), b = D.create(ctx, 'ST-GRN', { n: 1 }, { idemKey: 'key-grn-000001' });
  assert.strictEqual(a.id, b.id); assert.strictEqual(e.ctx.Numbering.lastSerial('ST-GRN'), 1);
  assert.strictEqual(code(() => D.create(ctx, 'ST-ISS', { n: 1 }, { idemKey: 'key-grn-000001' })), 'KEY_REUSE');
  assert.strictEqual(code(() => D.create(ctx, 'ST-GRN', {}, { idemKey: 'bad key!' })), 'BAD_IDEMPOTENCY_KEY');
});

test('row-version locking: two people editing the same record, the second is told to reload', () => {
  const { ctx, D } = setup(); const r = D.create(ctx, 'HR-LV', { days: 1 });
  const first = D.update(ctx, r.id, { data: { days: 2 } }, r.rowVersion);
  assert.strictEqual(first.rowVersion, r.rowVersion + 1);
  assert.strictEqual(code(() => D.update(ctx, r.id, { data: { days: 3 } }, r.rowVersion)), 'VERSION_CONFLICT');
  assert.strictEqual(code(() => D.update(ctx, r.id, { data: { days: 3 } }, undefined)), 'VERSION_REQUIRED');
  assert.strictEqual(D.get(r.id).data.days, 2);
});

test('states: only allowed transitions; COMPLETED and CANCELLED are final', () => {
  const { ctx, D } = setup(); let r = D.create(ctx, 'PU-IND', {});
  assert.strictEqual(code(() => D.update(ctx, r.id, { state: 'COMPLETED' }, r.rowVersion)), 'BAD_TRANSITION');
  r = D.update(ctx, r.id, { state: 'VALID' }, r.rowVersion); r = D.update(ctx, r.id, { state: 'PENDING_APPROVAL' }, r.rowVersion); r = D.update(ctx, r.id, { state: 'APPROVED' }, r.rowVersion); r = D.update(ctx, r.id, { state: 'COMPLETED' }, r.rowVersion);
  assert.strictEqual(code(() => D.update(ctx, r.id, { state: 'DRAFT' }, r.rowVersion)), 'BAD_TRANSITION'); assert.strictEqual(code(() => D.update(ctx, r.id, { state: 'NOPE' }, r.rowVersion)), 'BAD_STATE');
});

test('half-saved record: left as PENDING_RECOVERY, number stays used, reconciliation raises an exception', () => {
  const { e, ctx, D } = setup();
  assert.strictEqual(code(() => D.create(ctx, 'GT-IN', { x: 1 }, { faultAfterInsert: true })), 'simulated crash after insert');
  const rec = e.store.table('RECORDS').all()[0]; assert.strictEqual(rec.state, 'PENDING_RECOVERY');
  assert.strictEqual(e.ctx.Numbering.issue('GT-IN'), 'BHLS-GT-IN-0002');                // the lost number is never given back
  assert.ok(e.ctx.Recon.run().results.find(r => r.check === 'pending-recovery').ok);       // too fresh to report
  e.advance(3 * 60000); const r = e.ctx.Recon.run(); assert.strictEqual(r.ok, false);
  assert.ok(r.results.find(x => x.check === 'pending-recovery' && !x.ok)); assert.ok(e.ctx.Recon.openExceptions().length >= 1);
  e.ctx.Recon.run(); assert.strictEqual(e.ctx.Recon.openExceptions().filter(x => x.source === 'pending-recovery').length, 1);   // no duplicate exception
});

test('events: delivered and acknowledged; failures retry with growing delay; dead ones raise an exception', () => {
  const { e } = setup(), E = e.ctx.Events;
  E.publish('t.ok', 'X', '1', { pin: '123456', a: 1 }); E.publish('t.bad', 'X', '2', {});
  assert.ok(!JSON.stringify(e.store.table('EVENTS').all()).includes('123456'));             // secrets redacted in payloads
  let calls = 0; const handlers = { 't.ok': () => {}, 't.bad': () => { calls++; throw new Error('boom'); } };
  let r = E.deliver(handlers); assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), { delivered: 1, retrying: 1, dead: 0 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(E.deliver(handlers))), { delivered: 0, retrying: 0, dead: 0 });   // not due yet
  for (const wait of [1, 2, 4]) { e.advance(wait * 60000 + 1000); E.deliver(handlers); }
  e.advance(8 * 60000 + 1000); r = E.deliver(handlers); assert.strictEqual(r.dead, 1); assert.strictEqual(calls, 5);
  assert.ok(e.ctx.Recon.openExceptions().some(x => x.source === 'events')); assert.strictEqual(E.list('DELIVERED').length >= 1, true);
});

test('events: an event with no listener stays pending (nothing is lost)', () => {
  const { e } = setup(); e.ctx.Events.publish('nobody.listens', 'X', '1', {}); e.ctx.Events.deliver({});
  assert.ok(e.ctx.Events.list('PENDING').some(x => x.type === 'nobody.listens'));
});

test('reconciliation: clean system passes; tampering with a counter, a duplicate session or an audit row is caught', () => {
  const { e, ctx, D } = setup(); D.create(ctx, 'PY-RUN', {}); D.create(ctx, 'PY-RUN', {});
  assert.ok(e.ctx.Recon.run().ok);
  e.store._raw.NUMBER_SEQUENCES.find(x => x.seriesKey === 'PY-RUN').lastSerial = 1;       // counter put back: a number could be reused
  let r = e.ctx.Recon.run(); assert.ok(!r.results.find(x => x.check === 'numbering').ok);
  e.store._raw.NUMBER_SEQUENCES.find(x => x.seriesKey === 'PY-RUN').lastSerial = 2;
  const now = e.ctx.Util.iso(e.clock.t + 3600000);
  e.store._raw.SESSIONS.push({ id: 'S2', userId: e.store._raw.USERS[0].id, tokenHash: 'x', createdAt: now, lastSeen: now, expiresAt: now, revokedAt: '', revokeReason: '' }, { id: 'S3', userId: e.store._raw.USERS[0].id, tokenHash: 'y', createdAt: now, lastSeen: now, expiresAt: now, revokedAt: '', revokeReason: '' });
  r = e.ctx.Recon.run(); assert.ok(!r.results.find(x => x.check === 'one-session-per-user').ok);
  e.store._raw.AUDIT_LOG[0].action = 'edited'; r = e.ctx.Recon.run(); assert.ok(!r.results.find(x => x.check === 'audit-chain').ok);
  assert.ok(e.ctx.Recon.openExceptions().some(x => x.severity === 'CRITICAL'));
});

test('the in-Google self-test scenario passes against the memory store too (same code, same checks)', () => {
  const e = makeEnv(); const res = JSON.parse(JSON.stringify(e.ctx.GoogleTests.scenario(() => e.ctx.MemoryStore.create(), null)));
  assert.strictEqual(res.failed, 0, JSON.stringify(res.results.filter(r => !r.ok))); assert.ok(res.passed >= 9);
});

test('TEST only: a non-TEST environment is refused', () => {
  const e = makeEnv(); e.props.ENV = 'PROD';
  assert.strictEqual(code(() => e.ctx.assertTestEnvironment()), 'ENV_NOT_TEST');
});
