/**
 * Authentication: user ID + 6-digit PIN only. No Google sign-in, no public registration, no self-service accounts.
 *  - PIN stored only as PBKDF2-HMAC-SHA256 (salt + a pepper kept in script properties, never in a sheet or in frontend code).
 *  - 5 wrong PINs lock the user for 15 minutes. One session per user. 12-hour session, 30-minute inactivity time-out.
 *  - The Admin sets an initial PIN once at creation; it is never shown again and the user must change it at first login.
 *  - Nothing secret is returned by any API or written to the audit log.
 */
var Ids = {
  /** ULID: 10 time characters + 16 random characters (Crockford base32), sortable and never reused. */
  ulid: function () {
    var ENC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', t = Platform.now(), s = '', i;
    for (i = 0; i < 10; i++) { s = ENC.charAt(t % 32) + s; t = Math.floor(t / 32); }
    var r = Platform.randomBytes(16); for (i = 0; i < 16; i++) s += ENC.charAt(r[i] & 31);
    return s;
  }
};

var Auth = (function () {
  var GENERIC = 'Invalid user ID or PIN';
  function pepper() { var p = Platform.prop('PIN_PEPPER'); if (!p) fail('SERVER_NOT_READY', 'PIN pepper is not configured', 500); return Util.toBytes(p); }
  function hashPin(pin, saltHex, iter) { return Util.pbkdf2Hex(String(pin), Util.fromHex(saltHex).concat(pepper()), iter); }
  function checkPinRules(pin, oldPin) {
    pin = String(pin);
    if (!/^\d{6}$/.test(pin)) fail('PIN_FORMAT', 'PIN must be exactly 6 digits', 400);
    if (/^(\d)\1{5}$/.test(pin)) fail('PIN_WEAK', 'PIN cannot repeat one digit', 400);
    if ('0123456789012345'.indexOf(pin) >= 0 || '9876543210987654'.indexOf(pin) >= 0) fail('PIN_WEAK', 'PIN cannot be a simple sequence', 400);
    if (oldPin !== undefined && String(oldPin) === pin) fail('PIN_SAME', 'New PIN must differ from the old PIN', 400);
  }
  function randomPin() {   // for bootstrap only; rejection sampling for an even spread; retried until it passes the PIN rules
    for (;;) {
      var d = '', b; while (d.length < 6) { b = Platform.randomBytes(1)[0]; if (b < 250) d += String(b % 10); }
      try { checkPinRules(d); return d; } catch (e) { /* try again */ }
    }
  }
  function publicUser(u) { return { uid: u.uid, login: u.login || '', name: u.name, role: u.role, status: u.status, mustChangePin: !!u.mustChangePin, projectSite: u.projectSite }; }
  function byUid(uid) { return Platform.store().table('USERS').find(function (u) { return u.uid === uid; })[0] || null; }
  /** A user signs in with the User ID (BHLS-USR-0001) or the short sign-in name given by Admin (e.g. MGR.GATE). */
  function byUidOrLogin(x) { return byUid(x) || Platform.store().table('USERS').find(function (u) { return u.login && String(u.login).toUpperCase() === x; })[0] || null; }
  function cleanLogin(x) {
    var l = String(x || '').trim().toUpperCase(); if (!l) return '';
    if (!/^[A-Z][A-Z0-9.]{2,19}$/.test(l) || /^BHLS-/.test(l)) fail('BAD_LOGIN', 'Sign-in name: 3 to 20 letters, digits or dots, starting with a letter', 400);
    if (byUidOrLogin(l)) fail('LOGIN_TAKEN', l + ' is already used', 409);
    return l;
  }
  function setPinFields(pin) { var salt = Util.hex(Platform.randomBytes(16)); return { pinSalt: salt, pinIter: CONFIG.PIN_ITERATIONS, pinHash: hashPin(pin, salt, CONFIG.PIN_ITERATIONS) }; }

  function createUserLocked(actor, a) {
    if (ROLES.indexOf(a.role) < 0) fail('BAD_ROLE', 'Unknown role', 400);
    if (ROLES_WAITING[a.role]) fail('ROLE_WAITING', 'This role has no login until ' + ROLES_WAITING[a.role] + ' is answered by management', 409);
    if (!a.name || String(a.name).trim().length < 2) fail('NAME_REQUIRED', 'Name is required', 400);
    checkPinRules(a.tempPin);
    var login = cleanLogin(a.login);
    var uid = Numbering.issueLocked('USR');
    var rec = {
      id: Ids.ulid(), uid: uid, name: String(a.name).trim(), role: a.role, status: 'ACTIVE', mustChangePin: true, failCount: 0, lockedUntil: '', lastLogin: '',
      createdAt: Util.iso(Platform.now()), createdBy: actor ? actor.uid : 'SYSTEM', rowVersion: 1, projectSite: CONFIG.PROJECT_SITE, login: login
    };
    var f = setPinFields(a.tempPin); rec.pinSalt = f.pinSalt; rec.pinIter = f.pinIter; rec.pinHash = f.pinHash;
    Platform.store().table('USERS').insert(rec);
    Audit.appendLocked({ actor: actor ? actor.uid : 'SYSTEM', role: actor ? actor.role : '', action: 'admin.user.create', entity: 'USER', entityId: uid, detail: { name: rec.name, role: rec.role, login: login, tempPin: a.tempPin } });
    return publicUser(rec);
  }
  function createUser(actor, a) { return Platform.withLock(function () { return createUserLocked(actor, a); }); }
  /** Owner's request (21 Dec 2026): one manager per portal, sign-in names MGR.<PORTAL>, each with its own random temporary PIN.
   *  The PINs are returned once, to the Admin who asked, and must be changed at first sign-in. Existing sign-in names are skipped. */
  var MANAGER_LOGINS = [['MGR.GATE', 'GATE_MGR', 'Gate Manager'], ['MGR.HR', 'HR_MGR', 'HR Manager'], ['MGR.PAYROLL', 'PAYROLL_MGR', 'Payroll Manager'], ['MGR.STORE', 'STORE_MGR', 'Store Manager'],
    ['MGR.PURCHASE', 'PURCHASE_MGR', 'Purchase Manager'], ['MGR.OPERATIONS', 'OPS_MGR', 'Operations Manager'], ['MGR.SAFETY', 'SAFETY_MGR', 'Safety Manager']];
  function createManagers(actor, d) {
    if (!d || d.confirm !== true) fail('CONFIRM_REQUIRED', 'Confirm this action to continue', 400);
    return Platform.withLock(function () {
      return MANAGER_LOGINS.map(function (m) {
        if (byUidOrLogin(m[0])) { var x = byUidOrLogin(m[0]); return { login: m[0], uid: x.uid, role: x.role, name: x.name, tempPin: '', skipped: true }; }
        var pin = randomPin(), u = createUserLocked(actor, { name: m[2], role: m[1], tempPin: pin, login: m[0] });
        return { login: m[0], uid: u.uid, role: m[1], name: m[2], tempPin: pin, skipped: false };
      });
    });
  }

  function revokeSessionsLocked(userId, reason, exceptId) {
    var t = Platform.store().table('SESSIONS'), now = Util.iso(Platform.now());
    t.find(function (s) { return s.userId === userId && !s.revokedAt && s.id !== exceptId; }).forEach(function (s) { t.update(s.id, { revokedAt: now, revokeReason: reason }); });
  }

  function login(uid, pin) {
    uid = String(uid || '').trim().toUpperCase(); pin = String(pin || '');
    return Platform.withLock(function () {
      var users = Platform.store().table('USERS'), u = byUidOrLogin(uid), now = Platform.now();
      if (u) uid = u.uid;                                                   // signed in with the short name: record the User ID
      if (!/^\d{6}$/.test(pin) || !u) {                                  // equal work for unknown users, same message
        Util.pbkdf2Hex('0', [0, 1, 2, 3].concat(pepper()), CONFIG.PIN_ITERATIONS);
        Audit.appendLocked({ actor: uid || 'UNKNOWN', action: 'auth.login', entity: 'USER', entityId: uid, outcome: 'FAIL', detail: { why: 'unknown user or bad format' } });
        fail('AUTH_FAILED', GENERIC, 401);
      }
      if (u.status !== 'ACTIVE') { Audit.appendLocked({ actor: uid, action: 'auth.login', entity: 'USER', entityId: uid, outcome: 'DENIED', detail: { why: 'status ' + u.status } }); fail('AUTH_FAILED', GENERIC, 401); }
      if (u.lockedUntil && Date.parse(u.lockedUntil) > now) {
        Audit.appendLocked({ actor: uid, action: 'auth.login', entity: 'USER', entityId: uid, outcome: 'LOCKED', detail: {} });
        fail('ACCOUNT_LOCKED', 'Too many wrong PINs. Try again later.', 423, { retryAfterSeconds: Math.ceil((Date.parse(u.lockedUntil) - now) / 1000) });
      }
      var ok = Util.safeEqual(hashPin(pin, u.pinSalt, Number(u.pinIter)), u.pinHash);
      if (!ok) {
        var fails = Number(u.failCount || 0) + 1, patch = { failCount: fails, rowVersion: Number(u.rowVersion) + 1 };
        if (fails >= CONFIG.LOCK_AFTER_FAILS) { patch.lockedUntil = Util.iso(now + CONFIG.LOCK_MINUTES * 60000); patch.failCount = 0; }
        users.update(u.id, patch);
        Audit.appendLocked({ actor: uid, action: 'auth.login', entity: 'USER', entityId: uid, outcome: patch.lockedUntil ? 'LOCKED_NOW' : 'FAIL', detail: { failCount: fails } });
        fail('AUTH_FAILED', GENERIC, 401);
      }
      users.update(u.id, { failCount: 0, lockedUntil: '', lastLogin: Util.iso(now), rowVersion: Number(u.rowVersion) + 1 });
      revokeSessionsLocked(u.id, 'NEW_LOGIN');                           // one session per user
      var token = Util.hex(Platform.randomBytes(32)), sid = Ids.ulid();
      Platform.store().table('SESSIONS').insert({ id: sid, userId: u.id, tokenHash: Util.sha256Hex(token), createdAt: Util.iso(now), lastSeen: Util.iso(now), expiresAt: Util.iso(now + CONFIG.SESSION_HOURS * 3600000), revokedAt: '', revokeReason: '' });
      Audit.appendLocked({ actor: uid, role: u.role, action: 'auth.login', entity: 'SESSION', entityId: sid, detail: {} });
      return { token: token, user: publicUser(u), idleMinutes: CONFIG.IDLE_MINUTES, expiresAt: Util.iso(now + CONFIG.SESSION_HOURS * 3600000) };
    });
  }

  function resolve(token) {
    if (!token || typeof token !== 'string') fail('NO_SESSION', 'Sign in required', 401);
    // Checked WITHOUT the write lock, so reading a screen never waits behind someone else's save (TEST, 21 Dec 2026: lock time-outs).
    // Writes here are housekeeping only and are skipped if the lock is busy: the checks themselves never depend on them.
    var sessions = Platform.store().table('SESSIONS'), h = Util.sha256Hex(token), now = Platform.now();
    var s = sessions.find(function (x) { return x.tokenHash === h; })[0];
    function mark(patch) { Platform.tryLock(function () { var cur = sessions.get(s.id); if (cur && !cur.revokedAt) sessions.update(s.id, patch); }, 2000); }
    if (!s || s.revokedAt) fail('NO_SESSION', 'Sign in required', 401);
    if (Date.parse(s.expiresAt) <= now) { mark({ revokedAt: Util.iso(now), revokeReason: 'EXPIRED' }); fail('SESSION_EXPIRED', 'Session expired. Sign in again.', 401); }
    if (now - Date.parse(s.lastSeen) > CONFIG.IDLE_MINUTES * 60000) { mark({ revokedAt: Util.iso(now), revokeReason: 'IDLE' }); fail('SESSION_IDLE', 'Signed out after inactivity', 401); }
    var u = Platform.store().table('USERS').get(s.userId);
    if (!u || u.status !== 'ACTIVE') { mark({ revokedAt: Util.iso(now), revokeReason: 'USER_INACTIVE' }); fail('NO_SESSION', 'Sign in required', 401); }
    if (now - Date.parse(s.lastSeen) >= CONFIG.TOUCH_SECONDS * 1000) mark({ lastSeen: Util.iso(now) });   // at most once a minute
    return { user: u, session: s };
  }
  function logout(ctx) {
    return Platform.withLock(function () {
      Platform.store().table('SESSIONS').update(ctx.session.id, { revokedAt: Util.iso(Platform.now()), revokeReason: 'LOGOUT' });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'auth.logout', entity: 'SESSION', entityId: ctx.session.id });
      return { loggedOut: true };
    });
  }
  function changePin(ctx, oldPin, newPin) {
    return Platform.withLock(function () {
      var u = Platform.store().table('USERS').get(ctx.user.id);
      if (!Util.safeEqual(hashPin(String(oldPin || ''), u.pinSalt, Number(u.pinIter)), u.pinHash)) {
        Audit.appendLocked({ actor: u.uid, role: u.role, action: 'auth.changePin', entity: 'USER', entityId: u.uid, outcome: 'FAIL', detail: {} });
        fail('AUTH_FAILED', GENERIC, 401);
      }
      checkPinRules(newPin, oldPin);
      var f = setPinFields(newPin);
      Platform.store().table('USERS').update(u.id, { pinSalt: f.pinSalt, pinIter: f.pinIter, pinHash: f.pinHash, mustChangePin: false, rowVersion: Number(u.rowVersion) + 1 });
      revokeSessionsLocked(u.id, 'PIN_CHANGED', ctx.session.id);
      Audit.appendLocked({ actor: u.uid, role: u.role, action: 'auth.changePin', entity: 'USER', entityId: u.uid, detail: {} });
      return { changed: true };
    });
  }
  function activeAdmins() { return Platform.store().table('USERS').find(function (u) { return u.role === 'ADMIN' && u.status === 'ACTIVE'; }); }
  function setStatus(ctx, uid, status) {
    if (['ACTIVE', 'DISABLED'].indexOf(status) < 0) fail('BAD_STATUS', 'Status must be ACTIVE or DISABLED', 400);
    return Platform.withLock(function () {
      var u = byUid(uid); if (!u) fail('NOT_FOUND', 'No such user', 404);
      if (u.id === ctx.user.id) fail('SELF_CHANGE', 'You cannot change your own status', 409);
      if (status === 'DISABLED' && u.role === 'ADMIN' && activeAdmins().length <= 1) fail('LAST_ADMIN', 'The last active Admin cannot be disabled', 409);
      Platform.store().table('USERS').update(u.id, { status: status, rowVersion: Number(u.rowVersion) + 1 });
      if (status === 'DISABLED') revokeSessionsLocked(u.id, 'DISABLED');
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'admin.user.setStatus', entity: 'USER', entityId: uid, detail: { status: status } });
      return { uid: uid, status: status };
    });
  }
  function resetPin(ctx, uid, tempPin) {
    return Platform.withLock(function () {
      var u = byUid(uid); if (!u) fail('NOT_FOUND', 'No such user', 404);
      if (u.id === ctx.user.id) fail('SELF_CHANGE', 'Use change PIN for your own PIN', 409);
      checkPinRules(tempPin); var f = setPinFields(tempPin);
      Platform.store().table('USERS').update(u.id, { pinSalt: f.pinSalt, pinIter: f.pinIter, pinHash: f.pinHash, mustChangePin: true, failCount: 0, lockedUntil: '', rowVersion: Number(u.rowVersion) + 1 });
      revokeSessionsLocked(u.id, 'PIN_RESET');
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'admin.user.resetPin', entity: 'USER', entityId: uid, detail: { tempPin: tempPin } });
      return { uid: uid, mustChangePin: true };
    });
  }
  /** TEST only (owner 21 Dec 2026): back to two users before the TEST script, the Admin doing this and the Payroll approver(s).
   *  Everyone else is disabled, signed out and their sign-in name freed so it can be given again. Nothing is deleted and User IDs
   *  are never reused; the audit history records who was disabled and which sign-in name they had. */
  function resetToCore(ctx, d) {
    assertTestEnvironment();
    if (ctx.user.role !== 'ADMIN') fail('FORBIDDEN', 'Only Admin can do this', 403);
    if (String((d && d.confirm) || '').trim().toUpperCase() !== 'RESET USERS') fail('CONFIRM_REQUIRED', 'Type RESET USERS to confirm', 400);
    return Platform.withLock(function () {
      var t = Platform.store().table('USERS'), kept = [], done = [];
      t.all().forEach(function (u) {
        if (u.id === ctx.user.id || (u.role === 'PAYROLL_APPROVER' && u.status === 'ACTIVE')) { kept.push(publicUser(u)); return; }
        if (u.status === 'DISABLED' && !u.login) return;
        t.update(u.id, { status: 'DISABLED', login: '', rowVersion: Number(u.rowVersion) + 1 });
        revokeSessionsLocked(u.id, 'DISABLED');
        done.push({ uid: u.uid, name: u.name, role: u.role, login: u.login || '' });
      });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'admin.user.resetToCore', entity: 'USER', detail: { kept: kept.map(function (k) { return k.uid; }), disabled: done } });
      return { kept: kept, disabled: done };
    });
  }
  function listUsers() { return Platform.store().table('USERS').all().map(publicUser); }
  /** Emergency Control: end every open session; everyone signs in again. Returns how many were ended. */
  function revokeAllSessionsLocked(reason) {
    var t = Platform.store().table('SESSIONS'), now = Util.iso(Platform.now()), open = t.find(function (s) { return !s.revokedAt; });
    open.forEach(function (s) { t.update(s.id, { revokedAt: now, revokeReason: reason }); });
    return open.length;
  }
  return { resetToCore: resetToCore, createManagers: createManagers, revokeAllSessionsLocked: revokeAllSessionsLocked, createUser: createUser, createUserLocked: createUserLocked, login: login, resolve: resolve, logout: logout, changePin: changePin, setStatus: setStatus, resetPin: resetPin, listUsers: listUsers, randomPin: randomPin, checkPinRules: checkPinRules, publicUser: publicUser };
})();
