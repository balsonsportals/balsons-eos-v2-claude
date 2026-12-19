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
