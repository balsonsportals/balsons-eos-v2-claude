/**
 * Platform adapter. Everything that touches Google services goes through here, so the same engine code runs
 * in Apps Script (production/TEST) and in Node (offline tests, which inject __TEST_PLATFORM__).
 */
var Platform = (typeof __TEST_PLATFORM__ !== 'undefined') ? __TEST_PLATFORM__ : (function () {
  var cached = null, override = null, pcache = {}, scratch = {};
  return {
    name: 'apps-script',
    now: function () { return Date.now(); },
    randomBytes: function (n) {          // Utilities.getUuid() is a random v4 UUID from Google; 15 random bytes per call
      var out = [];
      while (out.length < n) {
        var h = Utilities.getUuid().replace(/-/g, '');
        for (var i = 0; i < h.length - 1 && out.length < n; i += 2) {
          if (i === 12 || i === 16) continue;  // skip version / variant bytes
          out.push(parseInt(h.substr(i, 2), 16));
        }
      }
      return out;
    },
    withLock: (function () {             // one writer at a time across all executions; re-entrant inside one execution
      var depth = 0, lock = null;
      return function (fn) {
        if (depth > 0) { depth++; try { return fn(); } finally { depth--; } }
        lock = LockService.getScriptLock(); lock.waitLock(25000); depth = 1; SheetsStore.gen++;   // fresh reads once the lock is held
        try { return fn(); } finally { depth = 0; lock.releaseLock(); }
      };
    })(),
    prop: function (k) { return PropertiesService.getScriptProperties().getProperty(k); },
    setProp: function (k, v) { PropertiesService.getScriptProperties().setProperty(k, v); },
    sendMail: function (to, subject, body) { MailApp.sendEmail(to, subject, body); },
    store: function () { if (override) return override; if (!cached) cached = SheetsStore.open(Platform.prop('ADMIN_SPREADSHEET_ID')); return cached; },
    useStore: function (s) { override = s; scratch = {}; },      // lets the in-Google self-test run against a scratch workbook
    resetStoreCache: function () { cached = null; pcache = {}; },
    /** One workbook per portal (document 05). While the self-test runs, portals use throw-away memory stores. */
    portalStore: function (p) {
      var sc = Modules.schemas(p);
      if (override) return scratch[p] || (scratch[p] = MemoryStore.create(sc.schemas, sc.pks));
      if (!pcache[p]) { var id = Platform.prop('WB_' + p); if (!id) fail('PORTAL_NOT_READY', 'The ' + PORTAL_TITLE[p] + ' workbook is not set up yet', 503); pcache[p] = SheetsStore.open(id, sc.schemas, sc.pks); }
      return pcache[p];
    }
  };
})();

/** Environment guard: Phase 1 runs in TEST only. No PROD setup is authorised. */
function assertTestEnvironment() {
  var env = Platform.prop('ENV') || 'TEST';
  if (env !== 'TEST') fail('ENV_NOT_TEST', 'This build runs in TEST only. PROD needs separate written management approval.', 403);
}
