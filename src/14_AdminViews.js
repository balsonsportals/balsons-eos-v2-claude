/**
 * Admin portal (Phase 2) read-only views. Only reads existing records; invents no rule, status or workflow.
 * Counts follow the approved dashboard design (document 07/16): critical exceptions, failed hand-overs, active sessions, failed sign-ins.
 */
var AdminViews = (function () {
  function startOfTodayIst(now) { var ist = new Date(now + 19800000); return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 19800000; }
  function summary() {
    var st = Platform.store(), now = Platform.now(), day = startOfTodayIst(now);
    var ex = st.table('EXCEPTIONS').find(function (x) { return x.status === 'OPEN'; });
    var crit24 = ex.filter(function (x) { return (x.severity === 'HIGH' || x.severity === 'CRITICAL') && now - Date.parse(x.ts) <= 86400000; }).length;
    var ev = st.table('EVENTS').all(), failed = ev.filter(function (e) { return e.status === 'FAILED'; }).length, stopped = ev.filter(function (e) { return e.status === 'STOPPED'; }).length;
    var users = st.table('USERS').all();
    var sessions = st.table('SESSIONS').find(function (s) { return !s.revokedAt && Date.parse(s.expiresAt) > now; }).length;
    var failedLogins = st.table('AUDIT_LOG').find(function (a) { return a.action === 'auth.login' && a.outcome !== 'OK' && a.outcome !== 'SUCCESS' && Date.parse(a.ts) >= day; });
    var locked = users.filter(function (u) { return u.lockedUntil && Date.parse(u.lockedUntil) > now; }).length;
    return {
      criticalExceptions24h: crit24, openExceptions: ex.length, failedHandovers: failed + stopped, retryingHandovers: failed, stoppedHandovers: stopped,
      activeSessions: sessions, usersTotal: users.length, usersActive: users.filter(function (u) { return u.status === 'ACTIVE'; }).length,
      failedLoginsToday: failedLogins.length, lockedUsers: locked, pausesInForce: Control.banners().length
    };
  }
  function exceptions(d) {
    var all = Platform.store().table('EXCEPTIONS').all(), status = d && d.status;
    return all.filter(function (x) { return !status || x.status === status; }).slice(-200).reverse();
  }
  /** The permission table as it stands in code: which role can do which action. Read only. */
  function roles() {
    var matrix = Object.keys(PERMISSIONS).sort().map(function (a) { return { action: a, roles: PERMISSIONS[a] }; });
    return { roles: ROLES.map(function (r) { return { role: r, waiting: ROLES_WAITING[r] || '' }; }), matrix: matrix, portals: CONFIG.PORTALS,
      pausableActions: Object.keys(ACTIONS).filter(function (a) { return Control.pausable(a); }).sort() };
  }
  function recentEvents(d) {
    var n = Math.min(Number((d || {}).limit) || 50, 200);
    return Platform.store().table('EVENTS').all().filter(function (e) { return e.toPortal; }).slice(-n).reverse();
  }
  return { summary: summary, exceptions: exceptions, roles: roles, recentEvents: recentEvents };
})();
