/**
 * Roles and permissions: deny by default. Phase 1 defines only foundation actions. Each portal phase adds its own
 * actions together with the approved permission matrix (document 07); nothing is guessed here.
 * Technical Admin access never carries financial approval: no 'approve.*' permission can be granted to ADMIN.
 */
var PERMISSIONS = {
  'auth.logout': ['*'], 'auth.me': ['*'], 'auth.changePin': ['*'],
  'admin.user.create': ['ADMIN'], 'admin.user.list': ['ADMIN'], 'admin.user.setStatus': ['ADMIN'], 'admin.user.resetPin': ['ADMIN'],
  'admin.audit.verify': ['ADMIN'], 'admin.audit.list': ['ADMIN'],
  'admin.recon.run': ['ADMIN'], 'admin.events.list': ['ADMIN'],
  'control.pause.set': ['ADMIN'], 'control.pause.lift': ['ADMIN'], 'control.pause.list': ['ADMIN'], 'control.sessions.revokeAll': ['ADMIN'],
  'control.event.block': ['ADMIN'], 'control.event.release': ['ADMIN'], 'control.recovery.list': ['ADMIN'], 'control.trace': ['ADMIN'],
  'control.banners': ['*'],            // every signed-in user sees the banner for pauses in force
  'admin.summary': ['ADMIN'], 'admin.exceptions.list': ['ADMIN'], 'admin.roles.view': ['ADMIN'], 'admin.handovers.recent': ['ADMIN'],
  // portal actions: every role except the Payroll Approver (no login until P2); the action itself checks that the portal is the user's own
  'portal.read': ['ADMIN', 'GATE_MGR', 'HR_MGR', 'PAYROLL_MGR', 'STORE_MGR', 'PURCHASE_MGR', 'OPS_MGR', 'SAFETY_MGR'],
  'portal.write': ['ADMIN', 'GATE_MGR', 'HR_MGR', 'PAYROLL_MGR', 'STORE_MGR', 'PURCHASE_MGR', 'OPS_MGR', 'SAFETY_MGR'],
  'system.selftest': ['ADMIN']
};
var Rbac = (function () {
  function allowed(role, action) {
    var p = PERMISSIONS[action]; if (!p) return false;           // unknown action: denied
    return p.indexOf('*') >= 0 || p.indexOf(role) >= 0;
  }
  function require(user, action) {
    if (!allowed(user.role, action)) fail('FORBIDDEN', 'Your role cannot do this', 403);
  }
  /** Build-time guard used by the tests and by registration of permissions. */
  function adminHoldsApproval() {
    return Object.keys(PERMISSIONS).filter(function (a) { return /^approve\./.test(a) && PERMISSIONS[a].indexOf('ADMIN') >= 0; });
  }
  return { allowed: allowed, require: require, adminHoldsApproval: adminHoldsApproval };
})();
