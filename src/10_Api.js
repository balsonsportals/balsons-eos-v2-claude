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
  'admin.user.create': { perm: 'admin.user.create', idem: true, write: true, run: function (ctx, d) { return Auth.createUser(ctx.user, d); } },
  'admin.user.list':   { perm: 'admin.user.list', run: function () { return Auth.listUsers(); } },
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
  'system.selftest':      { perm: 'system.selftest', run: function () { assertTestEnvironment(); return GoogleTests.run(); } }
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
        Control.assertNotPaused(ctx.user, req.action);      // check chain step 3: Emergency Control pauses, read afresh on every call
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
    return { system: CONFIG.SYSTEM, version: CONFIG.VERSION, env: Platform.prop('ENV') || 'TEST', projectSite: CONFIG.PROJECT_SITE, ready: !!Platform.prop('ADMIN_SPREADSHEET_ID'), lastSelfTest: last };
  }
};

// ---- Apps Script entry points ----
function doPost(e) {
  var req; try { req = JSON.parse(e.postData.contents); } catch (x) { req = null; }
  return ContentService.createTextOutput(JSON.stringify(Api.handle(req))).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput(JSON.stringify(Api.handle({ action: 'system.health' }))).setMimeType(ContentService.MimeType.JSON); }
