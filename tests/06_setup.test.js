'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv } = require('./harness'), { makeFakeSpreadsheet } = require('./fakes');

function googleFakes(e) {
  const triggers = [], deleted = [];
  const books = {};
  e.ctx.SpreadsheetApp = { newRichTextValue: require('./fakes').richTextApp.newRichTextValue, create: (name) => { const b = makeFakeSpreadsheet(); b._name = name; books[b.getId()] = b; return b; }, openById: (id) => books[id] || makeFakeSpreadsheet() };
  e.books = books;
  e.ctx.Session = { getEffectiveUser: () => ({ getEmail: () => 'balsonsportals@gmail.com' }) };
  const builder = (fn) => { const b = { fn, timeBased: () => b, everyMinutes: () => b, everyHours: () => b, everyDays: () => b, atHour: () => b, after: () => b, create: () => { triggers.push({ getHandlerFunction: () => fn }); } }; return b; };
  e.ctx.ScriptApp = { getProjectTriggers: () => triggers, newTrigger: builder, deleteTrigger: (t) => deleted.push(t) };
  return { triggers };
}

test('bootstrap: workbook, pepper, first Admin, triggers, self-test; PIN mailed once and never logged', () => {
  const e = makeEnv(); delete e.props.PIN_PEPPER; const g = googleFakes(e);
  const r = e.call('system.bootstrap', {}); assert.ok(r.ok); assert.strictEqual(r.data.firstAdminCreated, true); assert.strictEqual(r.data.workbookCreated, true);
  assert.ok(e.props.PIN_PEPPER && e.props.PIN_PEPPER.length === 64); assert.strictEqual(e.props.ENV, 'TEST');
  assert.strictEqual(e.mail.length, 1); assert.strictEqual(e.mail[0].to, 'balsonsportals@gmail.com');
  const uid = /User ID: (\S+)/.exec(e.mail[0].b)[1], pin = /Temporary PIN: (\d{6})/.exec(e.mail[0].b)[1];
  assert.strictEqual(uid, 'BHLS-USR-0001');
  const names = g.triggers.map(t => t.getHandlerFunction()).sort(); assert.deepStrictEqual(names, ['backupJob', 'eventWorkerJob', 'reconciliationJob', 'selfTestJob']);
  assert.ok(!JSON.stringify(e.store._raw).includes(pin)); assert.ok(!JSON.stringify(r).includes(pin));
  const login = e.call('auth.login', { uid, pin }); assert.ok(login.ok); assert.strictEqual(login.data.user.mustChangePin, true); assert.strictEqual(login.data.user.role, 'ADMIN');
});

test('bootstrap: throttled to once a minute; later runs change nothing and send no second PIN', () => {
  const e = makeEnv(); googleFakes(e); e.call('system.bootstrap', {});
  assert.strictEqual(e.call('system.bootstrap', {}).data.throttled, true);
  e.advance(61000); const r = e.call('system.bootstrap', {}); assert.strictEqual(r.data.firstAdminCreated, false); assert.strictEqual(r.data.workbookCreated, false);
  assert.strictEqual(e.mail.length, 1); assert.strictEqual(e.store.table('USERS').all().length, 1);
});

test('PROD gate: nothing starts in PROD without the written-approval reference; with it, set-up runs and never switches the project back to TEST', () => {
  const e = makeEnv(); googleFakes(e); e.props.ENV = 'PROD';
  assert.strictEqual(e.call('system.bootstrap', {}).error.code, 'PROD_NOT_APPROVED');
  for (const job of ['eventWorkerJob', 'reconciliationJob', 'backupJob', 'selfTestJob']) assert.throws(() => e.run(job + '()'), /PROD_NOT_APPROVED|written management approval/, job);
  e.props.ENV = 'PRD'; e.advance(61000); assert.strictEqual(e.call('system.bootstrap', {}).error.code, 'ENV_UNKNOWN');
  e.props.ENV = 'PROD'; e.props.PROD_APPROVAL_REF = 'MD-APPROVAL-2027-01'; e.advance(61000);
  const r = e.call('system.bootstrap', {}); assert.strictEqual(r.ok, true, JSON.stringify(r.error));
  assert.strictEqual(e.props.ENV, 'PROD'); assert.strictEqual(e.call('system.health', {}).data.env, 'PROD');
  assert.ok(/PROD/.test(e.mail[0].s) && !/TEST/.test(e.mail[0].s), 'first-Admin mail names PROD');
});
test('a new project with no ENV set starts as TEST', () => {
  const e = makeEnv(); googleFakes(e); delete e.props.ENV; e.call('system.bootstrap', {}); assert.strictEqual(e.props.ENV, 'TEST');
});

test('health is public, read-only and carries no secret; shows the last self-test', () => {
  const e = makeEnv(); e.store.table('SYSTEM_CONFIG').insert({ key: 'LAST_SELFTEST', value: JSON.stringify({ version: '2.5.0', passed: 9, failed: 0, ts: 'x' }), updatedAt: 'x' });
  const h = e.call('system.health', {}); assert.strictEqual(h.data.env, 'TEST'); assert.strictEqual(h.data.projectSite, 'JTRWF'); assert.strictEqual(h.data.lastSelfTest.passed, 9);
  assert.ok(!JSON.stringify(h).match(/pepper|ADMIN_SPREADSHEET_ID|[0-9a-f]{32}/i));
});

test('bootstrap after an upgrade adds the new sheets and columns to the existing workbook without touching its data', () => {
  const e = makeEnv(); const g = googleFakes(e);
  e.call('system.bootstrap', {});
  const ss = e.books[e.props.ADMIN_SPREADSHEET_ID];
  const before = e.store.table('USERS').all().length;
  const i = ss._sheets.findIndex(x => x.name === 'EMERGENCY_CONTROLS'); assert.ok(i >= 0); ss._sheets.splice(i, 1);          // as if the workbook came from the older version
  const ev = ss._sheets.find(x => x.name === 'EVENTS'); ev.cells[0] = ev.cells[0].slice(0, 11);
  e.advance(61000); const r = e.call('system.bootstrap', {}); assert.ok(r.ok);
  assert.ok(ss._sheets.some(x => x.name === 'EMERGENCY_CONTROLS')); assert.strictEqual(ev.cells[0].length, e.ctx.SCHEMAS.EVENTS.length);
  assert.strictEqual(e.store.table('USERS').all().length, before); assert.ok(Array.isArray(e.store.table('EMERGENCY_CONTROLS').all()));
});

test('bootstrap creates one workbook per department portal with one sheet per record type, once', () => {
  const e = makeEnv(); googleFakes(e); const r = e.call('system.bootstrap', {});
  assert.deepStrictEqual(r.data.portalWorkbooksCreated, ['GT', 'HR', 'PY', 'ST', 'PU', 'OP', 'SF']);
  const hr = e.books[e.props.WB_HR]; assert.strictEqual(hr._name, 'BALSONS EOS V2 TEST - 02 HR');
  ['EMPLOYEES', 'CONTRACTORS', 'LABOUR', 'SEPARATIONS', 'ID_CARD_ISSUES', 'INBOX'].forEach(n => assert.ok(hr._sheets.some(x => x.name === n), n));
  const emp = hr._sheets.find(x => x.name === 'EMPLOYEES'); assert.strictEqual(emp.cells[0][0], 'RECORD_UID'); assert.ok(emp.cells[0].includes('PROJECT_SITE') && emp.cells[0].includes('FULL_NAME'));
  assert.ok(e.books[e.props.WB_GT]._sheets.some(x => x.name === 'PERSON_VALIDITY'));
  e.advance(61000); assert.deepStrictEqual(e.call('system.bootstrap', {}).data.portalWorkbooksCreated, []);
  assert.ok(e.props.WB_SIG_HR, 'the sheet design fingerprint is kept so later deploys skip unchanged workbooks');
});

test('PIN timing check returns usable numbers for the configured rounds', () => {
  const e = makeEnv(); const t = JSON.parse(JSON.stringify(e.ctx.measurePinTiming()));
  assert.strictEqual(t.rounds, 20000); assert.ok(t.ms >= 1); assert.strictEqual(t.configured, e.ctx.CONFIG.PIN_ITERATIONS);
  assert.ok(t.projectedLoginMs >= 1 && t.projectedAt210k >= t.projectedAt100k && t.projectedAt100k >= 1);
});

test('live sheets only grow at the end: every portal sheet still starts with the columns it had when it went live (schema-lock.json)', () => {
  const e = makeEnv(); const lock = require('./schema-lock.json');
  // the three sheets that were already live at 2.3.0 with these first columns
  const v230 = { HR: { LEAVE_APPLICATIONS: ['PERSON', 'FROM_DATE', 'TO_DATE'] }, PY: { CASH_ADVANCES: ['PERSON', 'ADVANCE_DATE', 'AMOUNT', 'REMARKS'] }, SF: { JTRWF_PERMITS: ['JTRWF_PERMIT_NO', 'SCAN_LINK', 'WO_REF', 'AREA', 'VALID_FROM', 'VALID_TO'] } };
  for (const p of Object.keys(lock)) {
    const now = e.ctx.Modules.schemas(p).schemas;
    for (const sheet of Object.keys(lock[p])) {
      assert.ok(now[sheet], p + ' ' + sheet + ' must never be removed');
      assert.strictEqual(JSON.stringify(now[sheet].slice(0, lock[p][sheet].length)), JSON.stringify(lock[p][sheet]), p + ' ' + sheet + ': columns may only be added at the end');
    }
  }
  for (const p of Object.keys(v230)) for (const sheet of Object.keys(v230[p])) {
    const cols = e.ctx.Modules.schemas(p).schemas[sheet], common = e.ctx.COMMON_COLUMNS.length;
    assert.strictEqual(JSON.stringify(cols.slice(common, common + v230[p][sheet].length)), JSON.stringify(v230[p][sheet]), sheet + ' keeps its 2.3.0 order');
  }
});

test('upgrading a 2.3.0 workbook adds the new sheets and end columns without drift', () => {
  const { makeFakeSpreadsheet } = require('./fakes');
  const e = makeEnv(); e.ctx.SpreadsheetApp = { newRichTextValue: require('./fakes').richTextApp.newRichTextValue };
  const ss = makeFakeSpreadsheet();
  const old = { LEAVE_APPLICATIONS: e.ctx.COMMON_COLUMNS.concat(['PERSON', 'FROM_DATE', 'TO_DATE']) };
  e.ctx.SheetsStore.ensureSheets(ss, old);
  const now = e.ctx.Modules.schemas('HR').schemas;
  e.ctx.SheetsStore.ensureSheets(ss, now);
  const lv = ss._sheets.find(x => x.name === 'LEAVE_APPLICATIONS'); assert.strictEqual(JSON.stringify(lv.cells[0].slice(-2)), JSON.stringify(['LEAVE_TYPE', 'REASON']));
});
