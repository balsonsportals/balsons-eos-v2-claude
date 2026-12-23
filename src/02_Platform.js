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
    withLock: function (fn) { return Platform._locked(fn, 30000, true); },   // one writer at a time across all executions
    /** Runs fn only if the lock is free within ms; otherwise returns undefined and does nothing (used for best-effort housekeeping). */
    tryLock: function (fn, ms) { return Platform._locked(fn, ms || 0, false); },
    _locked: (function () {              // re-entrant inside one execution
      var depth = 0, lock = null;
      return function (fn, ms, must) {
        if (depth > 0) { depth++; try { return fn(); } finally { depth--; } }
        lock = LockService.getScriptLock();
        if (!lock.tryLock(ms)) {
          if (!must) return undefined;
          fail('BUSY', 'The system is busy with another save. Please try again in a moment.', 503);   // nothing was done, so a retry is safe
        }
        depth = 1; SheetsStore.gen++;    // fresh reads once the lock is held
        // Every queued sheet write is pushed to Google BEFORE the lock is released; otherwise the next request can read the old
        // values (stale lists after a pause or an approval, and in the worst case a document number given out twice).
        try { return fn(); } finally { depth = 0; try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); } }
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

/** The environment this Apps Script project is: TEST (default) or PROD. Set by a person in the project's Script properties,
 *  never by the code: TEST and PROD are separate Apps Script projects with separate workbooks, users and PINs. */
function envName() { return Platform.prop('ENV') === 'PROD' ? 'PROD' : 'TEST'; }
/** Guard for set-up and the scheduled jobs. PROD runs only when the PROD project also carries PROD_APPROVAL_REF: the reference of
 *  management's separate written approval (governance rule 7). Without it nothing starts in PROD. */
function assertRunnableEnvironment() {
  var env = Platform.prop('ENV') || 'TEST';
  if (env !== 'TEST' && env !== 'PROD') fail('ENV_UNKNOWN', 'ENV must be TEST or PROD', 403);
  if (env === 'PROD' && String(Platform.prop('PROD_APPROVAL_REF') || '').trim().length < 5)
    fail('PROD_NOT_APPROVED', 'PROD needs the reference of the separate written management approval in Script property PROD_APPROVAL_REF.', 403);
}
/** Guard for TEST-only tools (tool-list reset, user reset): refused in PROD whatever else is set. */
function assertTestEnvironment() {
  var env = Platform.prop('ENV') || 'TEST';
  if (env !== 'TEST') fail('ENV_NOT_TEST', 'This is a TEST-only tool. It is never available in PROD.', 403);
}
