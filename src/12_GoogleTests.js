/**
 * In-Google self-test. Runs the same engine code against a scratch Google workbook (never the live TEST data), then bins it.
 * The deploy pipeline reads the result through system.health, so a bad deployment is caught with no manual step.
 * The same scenario runs offline in Node (tests/) against the in-memory store.
 */
var GoogleTests = (function () {
  function scenario(newStore, cleanup) {
    var results = [], prev = Platform.store;
    function t(name, fn) { try { fn(); results.push({ name: name, ok: true }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && (e.code || e.message)) }); } }
    function eq(a, b, m) { if (a !== b) throw new Error((m || 'expected') + ': ' + a + ' !== ' + b); }
    function throwsCode(code, fn) { try { fn(); } catch (e) { if (e.code === code) return; throw new Error('expected ' + code + ' got ' + (e.code || e.message)); } throw new Error('expected ' + code + ', nothing thrown'); }
    var store = newStore(); Platform.useStore(store);
    try {
      t('numbering is sequential and formatted', function () { eq(Numbering.issue('EMP'), 'BHLS-EMP-0001'); eq(Numbering.issue('EMP'), 'BHLS-EMP-0002'); eq(Numbering.issue('GT-IN'), 'BHLS-GT-IN-0001'); eq(Numbering.issue('PU-PO'), 'BHLS-PU-PO-0001'); });
      t('series are independent', function () { eq(Numbering.issue('PU-PO'), 'BHLS-PU-PO-0002'); eq(Numbering.lastSerial('GT-IN'), 1); });
      t('formula-looking text is stored as text', function () { var r = store.table('SYSTEM_CONFIG'); r.insert({ key: 'T1', value: '=1+1', updatedAt: 'x' }); eq(String(r.get('T1').value), '=1+1'); });
      var admin;
      t('create user and sign in', function () {
        admin = Auth.createUser(null, { name: 'Test Admin', role: 'ADMIN', tempPin: '482915' });
        var s = Auth.login(admin.uid, '482915'); if (!s.token) throw new Error('no token'); eq(s.user.mustChangePin, true);
      });
      t('wrong PINs lock the user', function () {
        var u = Auth.createUser(null, { name: 'Lock Test', role: 'STORE_MGR', tempPin: '739152' });
        for (var i = 0; i < 5; i++) throwsCode('AUTH_FAILED', function () { Auth.login(u.uid, '111222'); });
        throwsCode('ACCOUNT_LOCKED', function () { Auth.login(u.uid, '739152'); });
      });
      t('audit chain verifies', function () { var v = Audit.verify(); if (!v.ok) throw new Error(JSON.stringify(v.problems[0])); });
      t('PIN never appears in the audit log', function () { var raw = JSON.stringify(store.table('AUDIT_LOG').all()); if (raw.indexOf('482915') >= 0 || raw.indexOf('739152') >= 0) throw new Error('PIN leaked'); });
      t('idempotent create returns the same record', function () {
        var ctx = { user: { uid: admin.uid, role: 'ADMIN' } };
        var a = Data.create(ctx, 'AD-CR', { x: 1 }, { idemKey: 'selftest-key-0001' }), b = Data.create(ctx, 'AD-CR', { x: 1 }, { idemKey: 'selftest-key-0001' });
        eq(a.ref, b.ref); eq(a.state, 'DRAFT');
      });
      t('stale row version is refused', function () {
        var ctx = { user: { uid: admin.uid, role: 'ADMIN' } }, r = Data.create(ctx, 'AD-CR', { n: 1 });
        Data.update(ctx, r.id, { data: { n: 2 } }, r.rowVersion);
        throwsCode('VERSION_CONFLICT', function () { Data.update(ctx, r.id, { data: { n: 3 } }, r.rowVersion); });
      });
      t('hand-over is traced from source to result', function () {
        var id = Events.publish('selftest.handover', 'GT-MIN', 'BHLS-GT-MIN-9001', { n: 1 }, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-9001', idemKey: 'selftest-ho-0001' });
        eq(Events.publish('selftest.handover', 'GT-MIN', 'BHLS-GT-MIN-9001', { n: 1 }, { fromPortal: 'GT', toPortal: 'ST', sourceRef: 'BHLS-GT-MIN-9001', idemKey: 'selftest-ho-0001' }), id, 'same key, same event');
        Events.deliver({ 'selftest.handover': function () {} }); Events.acknowledge('SELFTEST', id, 'BHLS-ST-GRN-9001');
        var tr = Handover.trace('BHLS-ST-GRN-9001', null); eq(tr.events.length, 1, 'events found'); eq(tr.events[0].status, 'ACKNOWLEDGED');
        eq(tr.events[0].steps.map(function (x) { return x.step; }).join(','), 'EVENT_CREATED,DELIVERED,ACKNOWLEDGED');
      });
      t('emergency pause refuses on the next call and lifting restores it', function () {
        var ctx = { user: { id: admin.id, uid: admin.uid, role: 'ADMIN' } };
        var p = Control.setPause(ctx, { pauseType: 'PORTAL', target: 'AD', reason: 'self-test pause', confirm: true });
        throwsCode('PAUSED', function () { Control.assertNotPaused({ uid: admin.uid, role: 'ADMIN' }, 'admin.user.create'); });
        Control.assertNotPaused({ uid: admin.uid, role: 'ADMIN' }, 'admin.user.list');   // reading continues
        Control.liftPause(ctx, { id: p.id, reason: 'self-test lift', confirm: true });
        Control.assertNotPaused({ uid: admin.uid, role: 'ADMIN' }, 'admin.user.create');
      });
      t('portals: employee reaches the Gate; entry is blocked until Safety clearance arrives', function () {
        var ctx = { user: { id: admin.id, uid: admin.uid, role: 'ADMIN' } };
        var e = Records.save(ctx, { module: 'EMP', data: { full_name: 'Self Test', date_of_joining: '2026-12-01', category: 'MONTHLY_EMPLOYEE', department: 'Test', designation: 'Test' } });
        e = Records.submit(ctx, { module: 'EMP', uid: e.uid, rowVersion: e.rowVersion }); eq(e.state, 'VALID');
        var g = Records.save(ctx, { module: 'GT-IN', data: { person: e.docNo } }); g = Records.submit(ctx, { module: 'GT-IN', uid: g.uid, rowVersion: g.rowVersion }); eq(g.state, 'BLOCKED');
        var s = Records.save(ctx, { module: 'SF-TRN', data: { person: e.docNo, training: 'Induction', gate_clearance: true, valid_to: '2099-12-31' } }); Records.submit(ctx, { module: 'SF-TRN', uid: s.uid, rowVersion: s.rowVersion });
        var g2 = Records.save(ctx, { module: 'GT-IN', data: { person: e.docNo } }); g2 = Records.submit(ctx, { module: 'GT-IN', uid: g2.uid, rowVersion: g2.rowVersion }); eq(g2.state, 'VALID');
      });
      t('reconciliation passes on clean data', function () { var r = Recon.run(); if (!r.ok) throw new Error(JSON.stringify(r.results.filter(function (x) { return !x.ok; }))); });
    } finally { Platform.useStore(null); if (cleanup) cleanup(); }
    var passed = results.filter(function (r) { return r.ok; }).length;
    return { passed: passed, failed: results.length - passed, results: results };
  }
  /** Runs against a scratch Google workbook, then moves it to the Drive bin. */
  function run() {
    var ss = SpreadsheetApp.create('BALSONS EOS V2 selftest scratch ' + Utilities.getUuid().slice(0, 8));
    SheetsStore.ensureSheets(ss);
    var res = scenario(function () { return SheetsStore._wrap(ss); }, function () { try { DriveApp.getFileById(ss.getId()).setTrashed(true); } catch (e) { /* ignore */ } });
    return res;
  }
  return { run: run, scenario: scenario };
})();
