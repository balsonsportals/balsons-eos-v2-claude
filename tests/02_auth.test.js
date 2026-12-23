'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');
const code = (fn) => { try { fn(); } catch (e) { return e.code || e.message; } return 'NO_ERROR'; };

test('sign in: user ID + 6-digit PIN; first PIN must be changed; PIN never stored in clear', () => {
  const e = makeEnv(), A = e.ctx.Auth;
  const u = A.createUser(null, { name: 'Gate Manager', role: 'GATE_MGR', tempPin: '739152' });
  assert.strictEqual(u.uid, 'BHLS-USR-0001'); assert.strictEqual(u.mustChangePin, true); assert.strictEqual(u.projectSite, 'JTRWF');
  const s = A.login(u.uid, '739152'); assert.ok(/^[0-9a-f]{64}$/.test(s.token));
  const dump = JSON.stringify(e.store._raw);
  assert.ok(!dump.includes('739152'), 'PIN found in a table'); assert.ok(!dump.includes(s.token), 'raw session token stored');
  assert.ok(!JSON.stringify(s).match(/pinHash|pinSalt/), 'secrets in login response');
});

test('wrong PIN and unknown user give the same message (no user enumeration)', () => {
  const e = makeEnv(), A = e.ctx.Auth; const u = A.createUser(null, { name: 'HR', role: 'HR_MGR', tempPin: '739152' });
  let m1, m2; try { A.login(u.uid, '111222'); } catch (x) { m1 = x.message; } try { A.login('BHLS-USR-9999', '111222'); } catch (x) { m2 = x.message; }
  assert.strictEqual(m1, m2);
});

test('5 wrong PINs lock for 15 minutes, then the right PIN works', () => {
  const e = makeEnv(), A = e.ctx.Auth; const u = A.createUser(null, { name: 'Store', role: 'STORE_MGR', tempPin: '739152' });
  for (let i = 0; i < 5; i++) assert.strictEqual(code(() => A.login(u.uid, '111222')), 'AUTH_FAILED');
  assert.strictEqual(code(() => A.login(u.uid, '739152')), 'ACCOUNT_LOCKED');
  e.advance(14 * 60000); assert.strictEqual(code(() => A.login(u.uid, '739152')), 'ACCOUNT_LOCKED');
  e.advance(2 * 60000); assert.ok(A.login(u.uid, '739152').token);
});

test('a successful sign-in resets the wrong-PIN counter', () => {
  const e = makeEnv(), A = e.ctx.Auth; const u = A.createUser(null, { name: 'Ops', role: 'OPS_MGR', tempPin: '739152' });
  for (let i = 0; i < 4; i++) code(() => A.login(u.uid, '111222'));
  A.login(u.uid, '739152'); for (let i = 0; i < 4; i++) code(() => A.login(u.uid, '111222'));
  assert.ok(A.login(u.uid, '739152').token);
});

test('one session per user; a new sign-in ends the old session', () => {
  const e = makeEnv(), A = e.ctx.Auth; const u = A.createUser(null, { name: 'Safety', role: 'SAFETY_MGR', tempPin: '739152' });
  const s1 = A.login(u.uid, '739152'), s2 = A.login(u.uid, '739152');
  assert.strictEqual(code(() => A.resolve(s1.token)), 'NO_SESSION'); assert.ok(A.resolve(s2.token).user);
});

test('30-minute inactivity time-out and 12-hour absolute limit', () => {
  const e = makeEnv(), A = e.ctx.Auth; const u = A.createUser(null, { name: 'Pur', role: 'PURCHASE_MGR', tempPin: '739152' });
  let s = A.login(u.uid, '739152'); e.advance(29 * 60000); A.resolve(s.token); e.advance(29 * 60000); A.resolve(s.token);
  e.advance(31 * 60000); assert.strictEqual(code(() => A.resolve(s.token)), 'SESSION_IDLE');
  s = A.login(u.uid, '739152'); for (let i = 0; i < 24; i++) { e.advance(29 * 60000); A.resolve(s.token); }   // 11h36m of activity
  e.advance(29 * 60000);                                                           // 12h05m in all, still active every 29 minutes
  assert.strictEqual(code(() => A.resolve(s.token)), 'SESSION_EXPIRED');
});

test('PIN rules and change-PIN flow', () => {
  const e = makeEnv(), A = e.ctx.Auth;
  for (const bad of ['12345', '1234567', '111111', '123456', '654321', 'abcdef', '12 456']) assert.ok(['PIN_FORMAT', 'PIN_WEAK'].includes(code(() => A.createUser(null, { name: 'X Y', role: 'HR_MGR', tempPin: bad }))), bad);
  const u = A.createUser(null, { name: 'HR Mgr', role: 'HR_MGR', tempPin: '739152' }), s = A.login(u.uid, '739152'), ctx = A.resolve(s.token);
  assert.strictEqual(code(() => A.changePin(ctx, '000000', '482916')), 'AUTH_FAILED');
  assert.strictEqual(code(() => A.changePin(ctx, '739152', '739152')), 'PIN_SAME');
  A.changePin(ctx, '739152', '482916');
  assert.strictEqual(code(() => A.login(u.uid, '739152')), 'AUTH_FAILED'); const s2 = A.login(u.uid, '482916'); assert.strictEqual(s2.user.mustChangePin, false);
});

test('Payroll Approver cannot get a login until P2 is answered', () => {
  const e = makeEnv(); assert.strictEqual(code(() => e.ctx.Auth.createUser(null, { name: 'Pramod Muley', role: 'PAYROLL_APPROVER', tempPin: '739152' })), 'NO_ERROR');   // P2 answered
  e.run('ROLES_WAITING.PAYROLL_APPROVER = "P2"'); assert.strictEqual(code(() => e.ctx.Auth.createUser(null, { name: 'Someone', role: 'PAYROLL_APPROVER', tempPin: '739152' })), 'ROLE_WAITING');
});

test('Admin controls: cannot disable self or the last Admin; disabling kills the session; reset forces a change', () => {
  const e = makeEnv(), A = e.ctx.Auth, h = withAdmin(e), ctxA = A.resolve(h.token);
  assert.strictEqual(code(() => A.setStatus(ctxA, h.uid, 'DISABLED')), 'SELF_CHANGE');
  const m = A.createUser(ctxA.user, { name: 'Store Mgr', role: 'STORE_MGR', tempPin: '739152' }), ms = A.login(m.uid, '739152');
  A.setStatus(ctxA, m.uid, 'DISABLED'); assert.strictEqual(code(() => A.resolve(ms.token)), 'NO_SESSION'); assert.strictEqual(code(() => A.login(m.uid, '739152')), 'AUTH_FAILED');
  A.setStatus(ctxA, m.uid, 'ACTIVE'); A.resetPin(ctxA, m.uid, '584213'); assert.strictEqual(A.login(m.uid, '584213').user.mustChangePin, true);
  const a2 = A.createUser(ctxA.user, { name: 'Second Admin', role: 'ADMIN', tempPin: '739152' }), s2 = A.login(a2.uid, '739152'), ctx2 = A.resolve(s2.token);
  A.setStatus(ctx2, h.uid, 'DISABLED');                       // allowed: another active Admin exists
  assert.strictEqual(code(() => A.resolve(h.token)), 'NO_SESSION');                        // the disabled Admin's session ended
  assert.strictEqual(code(() => A.setStatus(ctx2, a2.uid, 'DISABLED')), 'SELF_CHANGE');
  const a3 = A.createUser(ctx2.user, { name: 'Third Admin', role: 'ADMIN', tempPin: '739152' }); A.setStatus(ctx2, a3.uid, 'DISABLED');
  A.setStatus(ctx2, a3.uid, 'ACTIVE'); A.setStatus(ctx2, h.uid, 'ACTIVE');
  const s3 = A.login(a3.uid, '739152'), ctx3 = A.resolve(s3.token); A.setStatus(ctx3, h.uid, 'DISABLED'); A.setStatus(ctx3, a2.uid, 'DISABLED');
  assert.strictEqual(code(() => A.setStatus(A.resolve(A.login(h.uid, '615204').token) , a3.uid, 'DISABLED')), 'AUTH_FAILED');   // disabled Admin cannot sign in
  assert.strictEqual(code(() => A.setStatus(ctx3, a3.uid, 'DISABLED')), 'SELF_CHANGE');
});

test('server refuses to hash PINs when the pepper is missing', () => {
  const e = makeEnv({ noPepper: true }); assert.strictEqual(code(() => e.ctx.Auth.createUser(null, { name: 'No Pepper', role: 'HR_MGR', tempPin: '739152' })), 'SERVER_NOT_READY');
});

test('PIN hashing timing (information)', () => {
  const e = makeEnv({ iterations: 60000 }), A = e.ctx.Auth, t0 = Date.now();
  A.createUser(null, { name: 'Timing', role: 'HR_MGR', tempPin: '739152' }); const ms = Date.now() - t0;
  console.log('    PBKDF2 60000 iterations in Node: ' + ms + ' ms'); assert.ok(ms < 2000);
});

test('portal managers (21 Dec 2026): MGR.<PORTAL> sign-in names, random temporary PINs shown once, sign-in by name works, run twice skips', () => {
  const { makeEnv, withAdmin } = require('./harness');
  const e = makeEnv(); const a = withAdmin(e);
  assert.strictEqual(e.call('admin.user.createManagers', {}, a.token).error.code, 'CONFIRM_REQUIRED');
  const r = e.call('admin.user.createManagers', { confirm: true }, a.token); assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(r.data.map(m => m.login), ['MGR.GATE', 'MGR.HR', 'MGR.PAYROLL', 'MGR.STORE', 'MGR.PURCHASE', 'MGR.OPERATIONS', 'MGR.SAFETY']);
  assert.ok(r.data.every(m => /^\d{6}$/.test(m.tempPin) && !m.skipped)); assert.strictEqual(new Set(r.data.map(m => m.tempPin)).size > 1, true);
  const gate = r.data[0]; const s = e.call('auth.login', { uid: 'mgr.gate', pin: gate.tempPin }); assert.ok(s.ok, JSON.stringify(s));
  assert.strictEqual(s.data.user.uid, gate.uid); assert.strictEqual(s.data.user.mustChangePin, true); assert.strictEqual(s.data.user.login, 'MGR.GATE');
  const again = e.call('admin.user.createManagers', { confirm: true }, a.token).data; assert.ok(again.every(m => m.skipped && m.tempPin === ''));
  assert.ok(!JSON.stringify(e.store.table('AUDIT_LOG').all()).includes(gate.tempPin), 'no PIN in the audit trail');
  assert.strictEqual(e.call('admin.user.create', { name: 'Another', role: 'GATE_MGR', tempPin: '739152', login: 'MGR.GATE' }, a.token).error.code, 'LOGIN_TAKEN');
});

test('TEST reset to two users: Admin + Payroll approver stay; others disabled, signed out, sign-in names freed; managers can be created again with new User IDs', () => {
  const e = makeEnv(); const a = withAdmin(e); const A = e.ctx.Auth;
  const pr = A.createUser(null, { name: 'Pramod Muley', role: 'PAYROLL_APPROVER', tempPin: '352718' });
  const first = e.call('admin.user.createManagers', { confirm: true }, a.token).data;
  const gate = first.find(m => m.login === 'MGR.GATE'); const s = A.login('MGR.GATE', gate.tempPin);
  assert.strictEqual(e.call('admin.user.resetToCore', { confirm: 'yes' }, a.token).error.code, 'CONFIRM_REQUIRED');
  const r = e.call('admin.user.resetToCore', { confirm: 'reset users' }, a.token); assert.ok(r.ok, JSON.stringify(r.error));
  assert.deepStrictEqual(r.data.kept.map(k => k.uid).sort(), [a.user ? a.user.uid : 'BHLS-USR-0001', pr.uid].sort());
  assert.strictEqual(r.data.disabled.length, 7); assert.ok(r.data.disabled.some(d => d.login === 'MGR.GATE'));
  const users = A.listUsers(); assert.strictEqual(users.filter(u => u.status === 'ACTIVE').length, 2); assert.strictEqual(users.length, 9, 'nothing deleted');
  assert.strictEqual(e.call('auth.me', {}, s.token).ok, false, 'the old manager session has ended');
  assert.strictEqual(code(() => A.login('MGR.GATE', gate.tempPin)), code(() => A.login('NOSUCH.USER', '111111')), 'the old sign-in name no longer works');
  const again = e.call('admin.user.createManagers', { confirm: true }, a.token).data;
  assert.ok(again.every(m => !m.skipped && m.tempPin.length === 6)); assert.ok(again.every(m => !first.some(f => f.uid === m.uid)), 'User IDs are never reused');
  assert.strictEqual(e.call('admin.user.resetToCore', { confirm: 'RESET USERS' }, A.login(pr.uid, '352718').token).ok, false, 'not for non-Admins');
  e.ctx.Platform.setProp('ENV', 'PROD'); assert.strictEqual(e.call('admin.user.resetToCore', { confirm: 'RESET USERS' }, a.token).error.code, 'ENV_NOT_TEST');
});

test('2.5.0: reading works while another save holds the lock; a write gets BUSY (nothing done, safe to retry); last-seen is written at most once a minute', () => {
  let busy = false; const env = makeEnv({ busy: () => busy }); const { token } = withAdmin(env);
  const seen = () => env.store.table('SESSIONS').all().filter(s => !s.revokedAt).map(s => s.lastSeen).sort().pop();
  const t0 = seen(); env.advance(20000); env.call('auth.me', {}, token); assert.strictEqual(seen(), t0, 'not re-written within a minute');
  env.advance(45000); env.call('auth.me', {}, token); assert.notStrictEqual(seen(), t0, 'written after a minute');
  busy = true;
  const me = env.call('auth.me', {}, token); assert.strictEqual(me.ok, true, 'a read does not wait for the lock');
  const before = env.store.table('USERS').all().length;
  const w = env.call('admin.user.create', { name: 'X Y', role: 'STORE_MGR', tempPin: '493817' }, token);
  assert.strictEqual(w.ok, false); assert.strictEqual(w.error.code, 'BUSY');
  assert.strictEqual(env.store.table('USERS').all().length, before, 'nothing was written');
  assert.strictEqual(env.store.table('EXCEPTIONS').all().filter(x => /BUSY|Lock/i.test(x.detail)).length, 0, 'not recorded as an unexpected error');
  busy = false; env.advance(31 * 60000);
  assert.strictEqual(env.call('auth.me', {}, token).error.code, 'SESSION_IDLE', 'idle time-out still works');
});
