/**
 * Setup and scheduled jobs (TEST). Everything is idempotent and automatic: the deploy pipeline calls system.bootstrap
 * after each deployment; it creates the workbook, the pepper, the first Admin, the triggers and schedules the self-test.
 * No secret is ever returned: the first Admin PIN goes only to the owner's mailbox and must be changed at first login.
 */
var Setup = (function () {
  var OWNER_NOTE = 'balsonsportals@gmail.com';
  function ensureWorkbook() {
    var id = Platform.prop('ADMIN_SPREADSHEET_ID');
    if (id) {
      var existing; try { existing = SpreadsheetApp.openById(id); } catch (e) { fail('WORKBOOK_MISSING', 'The TEST workbook can no longer be opened', 500); }
      SheetsStore.ensureSheets(existing);            // after an upgrade: adds new sheets and appends new columns on the right; never rebuilds or clears data
      Platform.resetStoreCache(); return id;
    }
    var ss = SpreadsheetApp.create('BALSONS EOS V2 TEST - 00 Admin');
    SheetsStore.ensureSheets(ss); Platform.setProp('ADMIN_SPREADSHEET_ID', ss.getId()); Platform.resetStoreCache(); return ss.getId();
  }
  /** One workbook per department portal (document 05). Created once; after an upgrade new sheets and columns are added, data is never touched. */
  function ensurePortalWorkbooks() {
    var made = [];
    CONFIG.PORTALS.forEach(function (p) {
      if (p === 'AD') return;
      var sc = Modules.schemas(p), id = Platform.prop('WB_' + p), ss = null;
      // only touch the sheets when this portal's sheet design changed: keeps every deploy short, so the lock is not held for long
      var sig = Util.hashString(JSON.stringify(sc.schemas));
      if (id && Platform.prop('WB_SIG_' + p) === sig) return;
      if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { fail('WORKBOOK_MISSING', 'The ' + PORTAL_TITLE[p] + ' TEST workbook can no longer be opened', 500); } }
      else { ss = SpreadsheetApp.create('BALSONS EOS V2 TEST - ' + PORTAL_NO[p] + ' ' + PORTAL_TITLE[p]); Platform.setProp('WB_' + p, ss.getId()); made.push(p); }
      SheetsStore.ensureSheets(ss, sc.schemas);
      Platform.setProp('WB_SIG_' + p, sig);
    });
    Platform.resetStoreCache(); return made;
  }
  function ensurePepper() { if (!Platform.prop('PIN_PEPPER')) Platform.setProp('PIN_PEPPER', Util.hex(Platform.randomBytes(32))); }
  function ensureFirstAdmin() {
    var users = Platform.store().table('USERS');
    if (users.find(function (u) { return u.role === 'ADMIN'; }).length) return false;
    var pin = Auth.randomPin();
    var u = Auth.createUser(null, { name: 'System Admin', role: 'ADMIN', tempPin: pin });
    Platform.sendMail(Session.getEffectiveUser().getEmail() || OWNER_NOTE, 'BALSONS EOS V2 TEST - first Admin sign-in',
      'User ID: ' + u.uid + '\nTemporary PIN: ' + pin + '\n\nYou must change this PIN at first sign-in. This message is sent once. This is the TEST system.');
    return true;
  }
  function installTriggers() {
    var want = { eventWorkerJob: function (b) { return b.everyMinutes(5); }, reconciliationJob: function (b) { return b.everyHours(1); }, backupJob: function (b) { return b.everyDays(1).atHour(2); } };
    var have = {}; ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; });
    Object.keys(want).forEach(function (fn) { if (!have[fn]) want[fn](ScriptApp.newTrigger(fn).timeBased()).create(); });
  }
  function scheduleSelfTestIfNeeded() {
    var r = Platform.store().table('SYSTEM_CONFIG').get('LAST_SELFTEST'), last = r ? JSON.parse(r.value) : null;
    if (last && last.version === CONFIG.VERSION) return false;
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'selfTestJob') ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('selfTestJob').timeBased().after(5000).create(); return true;
  }
  function bootstrap() {
    assertTestEnvironment();
    // public endpoint: at most one real run a minute, so nobody can use it to burn the daily quota
    var last = Number(Platform.prop('LAST_BOOTSTRAP') || 0);
    if (Platform.now() - last < 60000) return { throttled: true, version: CONFIG.VERSION };
    Platform.setProp('LAST_BOOTSTRAP', String(Platform.now()));
    return Platform.withLock(function () {
      Platform.setProp('ENV', 'TEST');
      var fresh = !Platform.prop('ADMIN_SPREADSHEET_ID');
      ensureWorkbook(); var portals = ensurePortalWorkbooks(); ensurePepper();
      var admin = ensureFirstAdmin(); installTriggers(); var st = scheduleSelfTestIfNeeded();
      return { workbookCreated: fresh, portalWorkbooksCreated: portals, firstAdminCreated: admin, selfTestScheduled: st, version: CONFIG.VERSION };
    });
  }
  return { bootstrap: bootstrap };
})();

// ---- time-driven jobs (installed by Setup) ----
function eventWorkerJob() { assertTestEnvironment(); Platform.withLock(function () { Portals.flush(); }); }
function reconciliationJob() { assertTestEnvironment(); Recon.run(); }
// D2 timing check: how long PIN hashing really takes inside Google (pure script, so it is slow). Measured on 20000 rounds (about 0.25 s) and scaled.
function measurePinTiming() {
  var n = 20000, t0 = new Date().getTime();
  Util.pbkdf2Hex('timing', [1, 2, 3, 4], n);
  var ms = Math.max(1, new Date().getTime() - t0), per = ms / n;
  return { rounds: n, ms: ms, configured: CONFIG.PIN_ITERATIONS, projectedLoginMs: Math.round(per * CONFIG.PIN_ITERATIONS), projectedAt100k: Math.round(per * 100000), projectedAt210k: Math.round(per * 210000) };
}
/** Saves a self-test result for the dashboard: counts, and the name and reason of every failed check. */
function recordSelfTest(res, timing) {
  return Platform.withLock(function () {
    var t = Platform.store().table('SYSTEM_CONFIG'), old = t.get('LAST_SELFTEST'), prev = null;
    try { prev = old ? JSON.parse(old.value) : null; } catch (e) { prev = null; }
    var out = { version: CONFIG.VERSION, passed: res.passed, failed: res.failed, ts: Util.iso(Platform.now()), pinTiming: timing || (prev && prev.pinTiming) || null,
      failures: res.results.filter(function (r) { return !r.ok; }).map(function (r) { return { name: r.name, detail: String(r.detail || '').slice(0, 300) }; }) };
    var v = JSON.stringify(out);
    if (old) t.update('LAST_SELFTEST', { value: v, updatedAt: Util.iso(Platform.now()) }); else t.insert({ key: 'LAST_SELFTEST', value: v, updatedAt: Util.iso(Platform.now()) });
    return out;
  });
}
function selfTestJob() {
  assertTestEnvironment();
  var res, timing = null;
  try { res = GoogleTests.run(); } catch (e) { res = { passed: 0, failed: 1, results: [{ name: 'self-test could not run', ok: false, detail: String(e && e.message) }] }; }
  try { timing = measurePinTiming(); } catch (e) { /* timing is information only */ }
  var write = function () { recordSelfTest(res, timing); };
  // the result is always recorded: if the lock is busy, try again a few times before giving up
  for (var i = 0; i < 4; i++) { try { write(); return; } catch (e) { if (i === 3) throw e; Utilities.sleep(15000); } }
}
function backupJob() {     // nightly copy of the TEST workbook; copies older than the retention period are moved to the Drive bin
  assertTestEnvironment();
  var it = DriveApp.getFoldersByName('BALSONS EOS V2 TEST Backups');
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder('BALSONS EOS V2 TEST Backups');
  var stamp = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd'), name = 'backup ' + stamp;
  CONFIG.PORTALS.forEach(function (p) {             // every workspace: 00 Admin and the seven portal workbooks
    var id = Platform.prop(p === 'AD' ? 'ADMIN_SPREADSHEET_ID' : 'WB_' + p); if (!id) return;
    var n = PORTAL_NO[p] + ' ' + PORTAL_TITLE[p] + ' ' + name, exists = folder.getFilesByName(n);
    if (!exists.hasNext()) DriveApp.getFileById(id).makeCopy(n, folder);
  });
  var cutoff = Date.now() - CONFIG.BACKUP_KEEP_DAYS * 86400000, files = folder.getFiles();
  while (files.hasNext()) { var f = files.next(); if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true); }
  Audit.append({ actor: 'SYSTEM', action: 'backup.run', entity: 'SYSTEM', detail: { name: name } });
}
