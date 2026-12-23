/**
 * API router. One entry point (doPost) with a fixed envelope:
 *   request : { action, token?, idemKey?, data? }
 *   response: { ok, requestId, data? , error?: { code, message, ...extra } }
 * The frontend sends text/plain so the browser makes no CORS pre-flight. Stack traces are never returned.
 * Every action must be listed in ACTIONS; an action that is not listed does not exist.
 */
var ACTIONS = {
  'system.health':     { public: true,  run: function () { return Health.get(); } },
  'system.bootstrap':  { public: true,  run: function () { return Setup.bootstrap(); } },   // idempotent; never returns a secret
  'auth.login':        { public: true,  run: function (ctx, d) { return Auth.login(d.uid, d.pin); } },
  'auth.logout':       { perm: 'auth.logout', allowWhileMustChange: true, run: function (ctx) { return Auth.logout(ctx); } },
  'auth.me':           { perm: 'auth.me', allowWhileMustChange: true, run: function (ctx) { return Auth.publicUser(ctx.user); } },
  'auth.changePin':    { perm: 'auth.changePin', allowWhileMustChange: true, run: function (ctx, d) { return Auth.changePin(ctx, d.oldPin, d.newPin); } },
  'admin.user.createManagers': { perm: 'admin.user.create', write: true, run: function (ctx, d) { return Auth.createManagers(ctx.user, d); } },
  'admin.user.create': { perm: 'admin.user.create', idem: true, write: true, run: function (ctx, d) { return Auth.createUser(ctx.user, d); } },
  'admin.user.list':   { perm: 'admin.user.list', run: function () { return Auth.listUsers(); } },
  'admin.user.resetToCore': { perm: 'admin.user.setStatus', write: true, run: function (ctx, d) { return Auth.resetToCore(ctx, d); } },
  'admin.user.setStatus': { perm: 'admin.user.setStatus', write: true, run: function (ctx, d) { return Auth.setStatus(ctx, d.uid, d.status); } },
  'admin.user.resetPin':  { perm: 'admin.user.resetPin', write: true, run: function (ctx, d) { return Auth.resetPin(ctx, d.uid, d.tempPin); } },
  'admin.audit.verify':   { perm: 'admin.audit.verify', run: function () { return Audit.verify(); } },
  'admin.audit.list':     { perm: 'admin.audit.list', run: function (ctx, d) { var all = Platform.store().table('AUDIT_LOG').all(); var n = Math.min(Number((d || {}).limit) || 100, 500); return all.slice(-n); } },
  'admin.recon.run':      { perm: 'admin.recon.run', run: function () { return Recon.run(); } },
  'admin.events.list':    { perm: 'admin.events.list', run: function (ctx, d) { return Events.list((d || {}).status); } },
  'control.pause.set':    { perm: 'control.pause.set', run: function (ctx, d) { return Control.setPause(ctx, d); } },
  'control.pause.lift':   { perm: 'control.pause.lift', run: function (ctx, d) { return Control.liftPause(ctx, d); } },
  'control.pause.list':   { perm: 'control.pause.list', run: function (ctx, d) { return Control.listPauses(d); } },
  'control.sessions.revokeAll': { perm: 'control.sessions.revokeAll', run: function (ctx, d) { return Control.revokeAll(ctx, d); } },
  'control.event.block':  { perm: 'control.event.block', run: function (ctx, d) { return Control.blockEvent(ctx, d); } },
  'control.event.release': { perm: 'control.event.release', run: function (ctx, d) { return Control.releaseEvent(ctx, d); } },
  'control.recovery.list': { perm: 'control.recovery.list', run: function () { return Control.recoveryList(); } },
  'control.banners':      { perm: 'control.banners', allowWhileMustChange: true, run: function () { return Control.banners(); } },
  'control.trace':        { perm: 'control.trace', run: function (ctx, d) { return Handover.trace(d.query, null); } },
  'admin.summary':        { perm: 'admin.summary', run: function () { return AdminViews.summary(); } },
  'admin.exceptions.list': { perm: 'admin.exceptions.list', run: function (ctx, d) { return AdminViews.exceptions(d); } },
  'admin.roles.view':     { perm: 'admin.roles.view', run: function () { return AdminViews.roles(); } },
  'admin.handovers.recent': { perm: 'admin.handovers.recent', run: function (ctx, d) { return AdminViews.recentEvents(d); } },
  // ---- portals (Phases 3-8); every one checks that the portal is the user's own (Admin: all eight) ----
  'portal.meta':     { perm: 'portal.read', run: function (ctx, d) { Modules.assertPortal(ctx.user, d.portal); return { portal: d.portal, title: PORTAL_TITLE[d.portal], no: PORTAL_NO[d.portal], modules: Modules.describe(d.portal) }; } },
  'portal.mine':     { perm: 'portal.read', run: function (ctx) { return Modules.portalsFor(ctx.user).filter(function (p) { return p !== 'AD'; }).map(function (p) { return { portal: p, title: PORTAL_TITLE[p], no: PORTAL_NO[p] }; }); } },
  'portal.summary':  { perm: 'portal.read', run: function (ctx, d) { return Portals.summary(ctx, d); } },
  'portal.expiring': { perm: 'portal.read', run: function (ctx, d) { return Portals.expiring(ctx, d); } },
  'portal.trace':    { perm: 'portal.read', run: function (ctx, d) { return Portals.trace(ctx, d); } },
  'rec.list':        { perm: 'portal.read', run: function (ctx, d) { return Records.list(ctx, d); } },
  'rec.get':         { perm: 'portal.read', run: function (ctx, d) { return Records.get(ctx, d); } },
  'rec.save':        { perm: 'portal.write', idem: true, write: true, run: function (ctx, d) { return Records.save(ctx, d); } },
  'rec.submit':      { perm: 'portal.write', write: true, run: function (ctx, d) { return Records.submit(ctx, d); } },
  'rec.cancel':      { perm: 'portal.write', write: true, run: function (ctx, d) { return Records.cancel(ctx, d); } },
  'rec.complete':    { perm: 'portal.write', write: true, run: function (ctx, d) { return Records.complete(ctx, d); } },
  'rec.approve':     { perm: 'approval.decide', write: true, run: function (ctx, d) { return Records.decide(ctx, d, true); } },
  'rec.sendBack':    { perm: 'approval.decide', write: true, run: function (ctx, d) { return Records.decide(ctx, d, false); } },
  'approvals.waiting': { perm: 'approval.decide', run: function (ctx) { return Records.approvalsWaiting(ctx); } },
  'dossier.get':     { perm: 'portal.read', run: function (ctx, d) { return Dossier.get(ctx, d); } },
  'store.tools':     { perm: 'portal.read', run: function (ctx) { Modules.assertPortal(ctx.user, 'ST'); return Portals.Store.toolStatus(); } },
  'store.importTools': { perm: 'portal.write', write: true, run: function (ctx, d) { return Portals.importTools(ctx, d); } },
  'store.resetTools': { perm: 'portal.write', write: true, run: function (ctx, d) { return Portals.resetTools(ctx, d); } },
  'py.month':        { perm: 'portal.read', run: function (ctx, d) { return Payroll.month(ctx, d); } },
  'py.verify':       { perm: 'portal.write', write: true, run: function (ctx, d) { return Payroll.verify(ctx, d); } },
  'py.preview':      { perm: 'portal.read', run: function (ctx, d) { return Payroll.preview(ctx, d); } },
  'inbox.list':      { perm: 'portal.read', run: function (ctx, d) { return Portals.inboxList(ctx, d); } },
  'inbox.accept':    { perm: 'portal.write', write: true, run: function (ctx, d) { return Portals.inboxAccept(ctx, d); } },
  'inbox.return':    { perm: 'portal.write', write: true, run: function (ctx, d) { return Portals.inboxReturn(ctx, d); } },
  'gate.muster':     { perm: 'portal.read', run: function (ctx) { Modules.assertPortal(ctx.user, 'GT'); return Portals.Gate.muster(); } },
  'gate.validity':   { perm: 'portal.read', run: function (ctx, d) { Modules.assertPortal(ctx.user, 'GT'); var p = String(d.person || '').trim().toUpperCase(); return { person: p, record: Portals.Gate.validity(p), problems: Portals.Gate.clearanceProblems(p), inside: !!Portals.Gate.openEntry(p) }; } },
  'store.stock':     { perm: 'portal.read', run: function (ctx) { Modules.assertPortal(ctx.user, 'ST'); return Portals.Store.stock(); } },
  'store.indentBelowMin': { perm: 'portal.write', write: true, run: function (ctx) { return Portals.indentBelowMin(ctx); } },
  'py.attendance':   { perm: 'portal.read', run: function (ctx, d) { return Portals.attendance(ctx, d); } },
  'system.selftest':      { perm: 'system.selftest', run: function (ctx) {
    assertRunnableEnvironment(); var res;   // runs on a scratch workbook, never on live data, so it is allowed in PROD too
    try { res = GoogleTests.run(); } catch (e) { res = { passed: 0, failed: 1, results: [{ name: 'self-test could not run', ok: false, detail: String(e && e.message) }] }; }
    var out = recordSelfTest(res, null); Audit.append({ actor: ctx.user.uid, role: ctx.user.role, action: 'system.selftest', entity: 'SYSTEM', detail: { passed: out.passed, failed: out.failed } });
    return out; } }
};

var Api = (function () {
  function respond(body) { return body; }
  function handle(req) {
    var requestId = Ids.ulid();
    try {
      if (!req || typeof req !== 'object' || typeof req.action !== 'string') fail('BAD_REQUEST', 'action is required', 400);
      var def = ACTIONS[req.action]; if (!def) fail('UNKNOWN_ACTION', 'Unknown action', 404);
      var data = req.data === undefined ? {} : req.data;
      if (data === null || typeof data !== 'object') fail('BAD_REQUEST', 'data must be an object', 400);
      var ctx = { requestId: requestId };
      if (!def.public) {
        var r = Auth.resolve(req.token); ctx.user = r.user; ctx.session = r.session;
        if (ctx.user.mustChangePin && !def.allowWhileMustChange) fail('PIN_CHANGE_REQUIRED', 'Change your PIN first', 403);
        Control.assertNotPaused(ctx.user, req.action, data);      // check chain step 3: Emergency Control pauses, read afresh on every call
        if (!Rbac.allowed(ctx.user.role, def.perm)) {
          Audit.append({ actor: ctx.user.uid, role: ctx.user.role, action: req.action, outcome: 'FORBIDDEN', detail: {} });
          fail('FORBIDDEN', 'Your role cannot do this', 403);
        }
      }
      var out = def.idem && req.idemKey ? Idem.run(ctx.user ? ctx.user.uid : 'PUBLIC', req.action, req.idemKey, function () { return def.run(ctx, data); }) : def.run(ctx, data);
      return respond({ ok: true, requestId: requestId, data: out === undefined ? null : out });
    } catch (e) {
      if (e instanceof ApiError) { var err = { code: e.code, message: e.message }; if (e.extra) Object.keys(e.extra).forEach(function (k) { err[k] = e.extra[k]; }); return respond({ ok: false, requestId: requestId, error: err }); }
      try { Recon.raise('HIGH', 'api', 'Unexpected error in ' + (req && req.action) + ': ' + String(e && e.message).slice(0, 200)); } catch (x) { /* never mask the original problem */ }
      return respond({ ok: false, requestId: requestId, error: { code: 'INTERNAL', message: 'Something went wrong. It has been recorded.' } });
    }
  }
  return { handle: handle };
})();

var Health = {
  get: function () {
    var last = null; try { var r = Platform.store().table('SYSTEM_CONFIG').get('LAST_SELFTEST'); if (r) last = JSON.parse(r.value); } catch (e) { /* not set up yet */ }
    return { system: CONFIG.SYSTEM, version: CONFIG.VERSION, env: envName(), projectSite: CONFIG.PROJECT_SITE, ready: !!Platform.prop('ADMIN_SPREADSHEET_ID'), lastSelfTest: last };
  }
};

// ---- Apps Script entry points ----
function doPost(e) {
  var req; try { req = JSON.parse(e.postData.contents); } catch (x) { req = null; }
  return ContentService.createTextOutput(JSON.stringify(Api.handle(req))).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput(JSON.stringify(Api.handle({ action: 'system.health' }))).setMimeType(ContentService.MimeType.JSON); }
