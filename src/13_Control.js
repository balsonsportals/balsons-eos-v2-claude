/**
 * Admin Emergency Control (documents 06 and 16). Pauses and stops; it never deletes data and never skips the audit record.
 *  - Pause a USER: every call is refused (except sign-out).
 *  - Pause a PORTAL: that portal's saving actions are refused with PAUSED; reading continues.
 *  - Pause an ACTION: that one saving action is refused; reading continues.
 *  - Revoke all sessions, block / release an event, view the audit trail, list records waiting for recovery.
 * Every action needs a written reason and an explicit confirmation, is audited, is shown as a banner to everyone, and takes effect on the
 * next API call because every call reads the pauses again (acceptance test 20).
 * Not built yet because the thing they act on does not exist yet: lock a payroll period (Payroll portal), disable a configuration change (Settings).
 */
var Control = (function () {
  function table() { return Platform.store().table('EMERGENCY_CONTROLS'); }
  function active() { return table().find(function (x) { return !x.liftedAt; }); }
  function need(d) {
    var reason = d && typeof d.reason === 'string' ? d.reason.trim() : '';
    if (reason.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'A written reason is required (at least ' + CONFIG.MIN_REASON + ' characters)', 400);
    if (d.confirm !== true) fail('CONFIRM_REQUIRED', 'Confirm this action to continue', 400);
    return reason.slice(0, 300);
  }
  function portalOf(action) {
    var seg = String(action).split('.')[0];
    if (seg === 'admin') return 'AD';
    var up = seg.toUpperCase(); return CONFIG.PORTALS.indexOf(up) >= 0 ? up : '';
  }
  /** The portal a generic portal action works in: from data.module or data.portal (store.* and gate.* name it themselves). */
  function dataPortal(action, data) {
    var seg = String(action).split('.')[0];
    if (seg === 'store') return 'ST'; if (seg === 'gate') return 'GT'; if (seg === 'py') return 'PY';
    if (!data) return '';
    if (data.module && typeof MODULES !== 'undefined' && MODULES[data.module]) return MODULES[data.module].portal;
    return CONFIG.PORTALS.indexOf(data.portal) >= 0 ? data.portal : '';
  }
  function exempt(action) { return /^(auth|control|system)\./.test(action); }   // sign-in/out, Emergency Control itself and health can never be paused
  function pausable(action) { var d = ACTIONS[action]; return !!d && !!d.write && !exempt(action); }
  function activeAdminsNotPaused(exceptUid) {
    var paused = {}; active().forEach(function (x) { if (x.pauseType === 'USER') paused[x.target] = 1; });
    return Platform.store().table('USERS').find(function (u) { return u.role === 'ADMIN' && u.status === 'ACTIVE' && !paused[u.uid] && u.uid !== exceptUid; });
  }
  function setPause(ctx, d) {
    var reason = need(d), type = d.pauseType, target = String(d.target || '').trim();
    if (['USER', 'PORTAL', 'ACTION'].indexOf(type) < 0) fail('BAD_PAUSE_TYPE', 'pauseType must be USER, PORTAL or ACTION', 400);
    return Platform.withLock(function () {
      if (type === 'USER') {
        var u = Platform.store().table('USERS').find(function (x) { return x.uid === target; })[0]; if (!u) fail('NOT_FOUND', 'No such user', 404);
        if (u.id === ctx.user.id) fail('SELF_CHANGE', 'You cannot pause yourself', 409);
        if (u.role === 'ADMIN' && activeAdminsNotPaused(target).length < 1) fail('LAST_ADMIN', 'This would leave no active Admin who can lift pauses', 409);
      } else if (type === 'PORTAL') {
        if (CONFIG.PORTALS.indexOf(target) < 0) fail('BAD_TARGET', 'Unknown portal ' + target, 400);
      } else if (!pausable(target)) fail('BAD_TARGET', 'Only a saving action can be paused: ' + target, 400);
      if (active().some(function (x) { return x.pauseType === type && x.target === target; })) fail('ALREADY_PAUSED', 'Already paused', 409);
      var row = { id: Ids.ulid(), pauseType: type, target: target, reason: reason, setBy: ctx.user.uid, setAt: Util.iso(Platform.now()), liftedBy: '', liftedAt: '', liftReason: '' };
      table().insert(row);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'control.pause.set', entity: 'PAUSE', entityId: row.id, detail: { pauseType: type, target: target, reason: reason } });
      return { id: row.id, pauseType: type, target: target };
    });
  }
  function liftPause(ctx, d) {
    var reason = need(d);
    return Platform.withLock(function () {
      var row = table().get(String(d.id || '')); if (!row) fail('NOT_FOUND', 'No such pause', 404);
      if (row.liftedAt) fail('NOT_ACTIVE', 'This pause is already lifted', 409);
      table().update(row.id, { liftedBy: ctx.user.uid, liftedAt: Util.iso(Platform.now()), liftReason: reason });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'control.pause.lift', entity: 'PAUSE', entityId: row.id, detail: { pauseType: row.pauseType, target: row.target, reason: reason } });
      return { id: row.id, lifted: true };
    });
  }
  /** Called by the API for every authenticated call, before the role check (check chain step 3). Refusals are audited. */
  function assertNotPaused(user, action, data) {
    var pauses = active(); if (!pauses.length) return;
    var def = ACTIONS[action] || {}, hit = null, dp = dataPortal(action, data);
    pauses.forEach(function (x) {
      if (hit) return;
      if (x.pauseType === 'USER' && x.target === user.uid && action !== 'auth.logout') hit = x;
      else if (!exempt(action) && def.write) {
        if (x.pauseType === 'ACTION' && x.target === action) hit = x;
        if (x.pauseType === 'PORTAL' && (x.target === portalOf(action) || x.target === dp)) hit = x;
      }
    });
    if (!hit) return;
    Audit.append({ actor: user.uid, role: user.role, action: action, outcome: 'PAUSED', detail: { pauseType: hit.pauseType, target: hit.target } });
    fail('PAUSED', 'Stopped by Emergency Control: ' + hit.reason, 423);
  }
  function revokeAll(ctx, d) {
    var reason = need(d);
    return Platform.withLock(function () {
      var n = Auth.revokeAllSessionsLocked('EMERGENCY');
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'control.sessions.revokeAll', entity: 'SESSION', detail: { ended: n, reason: reason } });
      return { ended: n };
    });
  }
  function blockEvent(ctx, d) {
    var reason = need(d);
    return Platform.withLock(function () {
      var r = Events.block(ctx.user.uid, String(d.eventId || ''), reason);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'control.event.block', entity: 'EVENT', entityId: r.id, detail: { reason: reason } }); return r;
    });
  }
  function releaseEvent(ctx, d) {
    var reason = need(d);
    return Platform.withLock(function () {
      var r = Events.release(ctx.user.uid, String(d.eventId || ''), reason);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'control.event.release', entity: 'EVENT', entityId: r.id, detail: { reason: reason } }); return r;
    });
  }
  /** What every screen shows as a banner: the pauses in force, with their reasons. */
  function banners() { return active().map(function (x) { return { pauseType: x.pauseType, target: x.target, reason: x.reason, setAt: x.setAt }; }); }
  function listPauses(d) { var all = table().all(); return (d && d.all) ? all : all.filter(function (x) { return !x.liftedAt; }); }
  /** Records saved half-way (PENDING_RECOVERY), for the controlled recovery steps. Read only. */
  function recoveryList() { return Platform.store().table('RECORDS').find(function (r) { return r.state === 'PENDING_RECOVERY'; }).map(function (r) { return { ref: r.ref, type: r.type, createdAt: r.createdAt, createdBy: r.createdBy }; }); }
  return { setPause: setPause, liftPause: liftPause, assertNotPaused: assertNotPaused, revokeAll: revokeAll, blockEvent: blockEvent, releaseEvent: releaseEvent, banners: banners, listPauses: listPauses, recoveryList: recoveryList, portalOf: portalOf, pausable: pausable };
})();
