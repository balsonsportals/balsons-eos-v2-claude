'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv } = require('./harness'), { makeFakeSpreadsheet, richTextApp } = require('./fakes');
const code = (fn) => { try { fn(); } catch (e) { return e.code || e.message; } return 'NO_ERROR'; };

function sheetsEnv(opts) {
  const e = makeEnv(), ss = makeFakeSpreadsheet(opts); e.ctx.SpreadsheetApp = Object.assign({}, e.ctx.SpreadsheetApp, richTextApp);
  e.ctx.SheetsStore.ensureSheets(ss);
  const store = e.ctx.SheetsStore._wrap(ss); e.ctx.Platform.useStore(store);
  return { e, ss, store };
}

test('SheetsStore: every approved sheet is created with its header; a changed header is refused', () => {
  const { e, ss } = sheetsEnv();
  assert.strictEqual(ss._sheets.length, Object.keys(e.ctx.SCHEMAS).length);
  assert.strictEqual(ss._sheets.find(s => s.name === 'USERS').cells[0][1], 'uid');
  ss._sheets.find(s => s.name === 'USERS').cells[0][1] = 'changed';
  assert.strictEqual(code(() => e.ctx.SheetsStore.ensureSheets(ss)), 'SCHEMA_DRIFT');
});

test('SheetsStore: IDs, dates, hashes, booleans, numbers and "=..." text survive a round trip', () => {
  const { store } = sheetsEnv(); const t = store.table('USERS');
  const row = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', uid: 'BHLS-USR-0001', name: '=HYPERLINK("x")', role: 'ADMIN', status: 'ACTIVE', pinHash: '0123456789012345678901234567890123456789012345678901234567890123', pinSalt: '00112233445566778899aabbccddeeff', pinIter: 60000, mustChangePin: true, failCount: 0, lockedUntil: '', lastLogin: '', createdAt: '2026-12-19T08:30:00.000Z', createdBy: 'SYSTEM', rowVersion: 1, projectSite: 'JTRWF', login: 'MGR.GATE' };
  t.insert(row); const back = t.get('01ARZ3NDEKTSV4RRFFQ69G5FAV');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(back)), row);
  t.update(row.id, { failCount: 3, mustChangePin: false, rowVersion: 2 });
  const b2 = t.get(row.id); assert.strictEqual(b2.failCount, 3); assert.strictEqual(b2.mustChangePin, false); assert.strictEqual(b2.name, '=HYPERLINK("x")');
});

test('SheetsStore: duplicate key refused, no delete, unknown column refused, key cannot change', () => {
  const { store } = sheetsEnv(); const t = store.table('SYSTEM_CONFIG');
  t.insert({ key: 'A', value: '1', updatedAt: 'x' });
  assert.strictEqual(code(() => t.insert({ key: 'A', value: '2' })), 'DUPLICATE_KEY');
  assert.strictEqual(code(() => t.update('A', { nope: 1 })), 'BAD_COLUMN'); assert.strictEqual(code(() => t.update('A', { key: 'B' })), 'KEY_IMMUTABLE');
  assert.strictEqual(code(() => t.update('Z', { value: 1 })), 'NOT_FOUND'); assert.strictEqual(typeof t.delete, 'undefined');
});

test('the whole in-Google scenario passes on the Sheets store (fake Google with strict conversion rules)', () => {
  const e = makeEnv(), ss = makeFakeSpreadsheet(); e.ctx.SpreadsheetApp = richTextApp; e.ctx.SheetsStore.ensureSheets(ss);
  const res = JSON.parse(JSON.stringify(e.ctx.GoogleTests.scenario(() => e.ctx.SheetsStore._wrap(ss), null)));
  assert.strictEqual(res.failed, 0, JSON.stringify(res.results.filter(r => !r.ok)));
});

test('even with no plain-text format at all (e.g. a sheet a person reformatted), saved values come back exactly as written', () => {
  const e = makeEnv(), ss = makeFakeSpreadsheet({ noTextFormat: true }); e.ctx.SpreadsheetApp = richTextApp; e.ctx.SheetsStore.ensureSheets(ss);
  const store = e.ctx.SheetsStore._wrap(ss); store.table('SYSTEM_CONFIG').insert({ key: 'K', value: '=1+1', updatedAt: '0001' });
  store.table('SYSTEM_CONFIG').insert({ key: 'K2', value: 'true', updatedAt: '2026-12-21' });
  assert.strictEqual(store.table('SYSTEM_CONFIG').get('K').updatedAt, '0001'); assert.strictEqual(store.table('SYSTEM_CONFIG').get('K').value, '=1+1');
  assert.strictEqual(store.table('SYSTEM_CONFIG').get('K2').value, 'true'); assert.strictEqual(store.table('SYSTEM_CONFIG').get('K2').updatedAt, '2026-12-21');
  // and the fake really would damage them without the apostrophe (proves the protection matters)
  const sh = ss.getSheetByName('SYSTEM_CONFIG'); sh.getRange(5, 1, 1, 1).setValues([['0001']]); assert.strictEqual(sh.getRange(5, 1, 1, 1).getValues()[0][0], 1);
});

test('regression (found in real Google): text starting with "=" stays literal text in a plain-text cell, on insert and update', () => {
  const { store } = sheetsEnv(); const t = store.table('SYSTEM_CONFIG');
  t.insert({ key: 'F1', value: '=1+1', updatedAt: '0001' });
  assert.strictEqual(t.get('F1').value, '=1+1');
  t.update('F1', { value: '=SUM(A1:A2)' });
  assert.strictEqual(t.get('F1').value, '=SUM(A1:A2)');
  t.update('F1', { value: 'plain' }); assert.strictEqual(t.get('F1').value, 'plain');
});

test('an existing sheet with the older, shorter header is extended on the right; a changed header is still refused', () => {
  const { e, ss, store } = sheetsEnv();
  const ev = ss._sheets.find(s => s.name === 'EVENTS');
  ev.cells[0] = ev.cells[0].slice(0, 11);                                                  // the header as it was before the new columns
  ev.cells[1] = ['01OLD', 'record.created', 'RECORDS', 'X', '{}', 'PENDING', '0', '2026-12-19T08:00:00.000Z', '', '', '2026-12-19T08:00:00.000Z'];
  e.ctx.SheetsStore.ensureSheets(ss);                                                       // adds fromPortal, toPortal, sourceRef, idemKey
  assert.strictEqual(ev.cells[0].length, e.ctx.SCHEMAS.EVENTS.length); assert.strictEqual(ev.cells[0][14], 'idemKey');
  const old = store.table('EVENTS').get('01OLD'); assert.strictEqual(old.status, 'PENDING'); assert.strictEqual(old.toPortal, '');
  ev.cells[0][2] = 'changed'; assert.strictEqual(code(() => e.ctx.SheetsStore.ensureSheets(ss)), 'SCHEMA_DRIFT');
});

test('portal records on the Sheets store (strict fake Google): employee, clearance, entry, stock and its read cache stay correct', () => {
  const e = makeEnv(); e.ctx.SpreadsheetApp = { newRichTextValue: richTextApp.newRichTextValue };
  const books = {};
  e.ctx.__TEST_PLATFORM__.portalStore = (p) => books[p] || (books[p] = (() => { const sc = e.ctx.Modules.schemas(p); const ss = makeFakeSpreadsheet(); e.ctx.SheetsStore.ensureSheets(ss, sc.schemas); return e.ctx.SheetsStore._wrap(ss, sc.schemas, sc.pks); })());
  const ctx = { user: { id: 'x', uid: 'BHLS-USR-0001', role: 'ADMIN' } };
  const R = e.ctx.Records, mk = (module, data, lines) => { const d = R.save(ctx, { module, data, lines }); return JSON.parse(JSON.stringify(R.submit(ctx, { module, uid: d.uid, rowVersion: d.rowVersion }))); };
  const emp = mk('EMP', { full_name: '=Ravi', date_of_joining: '2026-12-01', category: 'MONTHLY_EMPLOYEE', department: 'Ops', designation: 'Rigger', mobile: '0987654321' });
  assert.strictEqual(emp.data.full_name, '=Ravi'); assert.strictEqual(emp.data.mobile, '0987654321'); assert.strictEqual(emp.data.date_of_joining, '2026-12-01');
  assert.strictEqual(mk('GT-IN', { person: emp.docNo }).state, 'BLOCKED');
  mk('SF-TRN', { person: emp.docNo, training: 'Induction', gate_clearance: true, valid_to: '2099-12-31' });
  assert.strictEqual(mk('GT-IN', { person: emp.docNo }).state, 'VALID');
  const it = mk('ITM', { name: 'Shackle', category: 'LF Lifting & Rigging Equipment', unit: 'nos' });
  mk('ST-GRN', { gate_ref: 'BHLS-GT-MIN-0001', party: 'X' }, [{ item: it.docNo, qty_received: '5', qty_accepted: '5' }]);
  mk('ST-ISS', { issued_to: emp.docNo }, [{ item: it.docNo, qty: '3' }]);
  assert.strictEqual(e.ctx.Portals.Store.stock()[0].available, 2);
  const d = R.save(ctx, { module: 'ST-ISS', data: { issued_to: emp.docNo }, lines: [{ item: it.docNo, qty: '3' }] });
  assert.throws(() => R.submit(ctx, { module: 'ST-ISS', uid: d.uid, rowVersion: d.rowVersion }), /only 2 available/);
});

test('a sheet converted into a Google Sheets table (typed columns) still saves as literal text, and Admin is told once', () => {
  const { makeFakeSpreadsheet, richTextApp, fakeSheets } = require('./fakes'); const e = makeEnv();
  e.ctx.SpreadsheetApp = { newRichTextValue: richTextApp.newRichTextValue, flush: fakeSheets.flush };
  const ss = makeFakeSpreadsheet(); const sc = e.ctx.Modules.schemas('ST');
  e.ctx.SheetsStore.ensureSheets(ss, sc.schemas);
  const sh = ss._sheets.find(x => x.name === 'ISSUES'); sh.typedTable = true;
  e.ctx.SheetsStore.ensureSheets(ss, sc.schemas);            // set-up again (a deploy): the refusal is caught and reported, not fatal
  const store = e.ctx.SheetsStore._wrap(ss, sc.schemas, sc.pks);
  const cols = sc.schemas.ISSUES, row = {}; cols.forEach(c => { row[c] = ''; });
  Object.assign(row, { RECORD_UID: 'U1', DOC_NO: 'BHLS-ST-ISS-0001', DOC_DATE: '2026-12-21', REVISION_NO: '0', ROW_VERSION: '1', CREATED_AT: '2026-12-21T09:00:00Z', RECORD_STATE: 'VALID', STATE_REASON: '=SUM(1)', ISSUED_TO: 'BHLS-EMP-0001' });
  store.table('ISSUES').insert(row);
  store.table('ISSUES').update('U1', { STATE_REASON: '+91 98600', ROW_VERSION: '2' });
  store.table('ISSUES').insertMany([Object.assign({}, row, { RECORD_UID: 'U2', DOC_NO: 'BHLS-ST-ISS-0002', STATE_REASON: "'quoted" })]);
  const got = store.table('ISSUES').get('U1');
  assert.strictEqual(got.DOC_DATE, '2026-12-21', 'a date stays text'); assert.strictEqual(got.ROW_VERSION, '2'); assert.strictEqual(got.STATE_REASON, '+91 98600');
  assert.strictEqual(store.table('ISSUES').get('U2').STATE_REASON, "'quoted", 'a leading apostrophe typed by a user is kept');
  assert.strictEqual(fakeSheets.pending, null, 'no queued Google error left behind by a save');
  const ex = e.ctx.Platform.store().table('EXCEPTIONS').all().filter(x => x.source === 'sheets'); assert.strictEqual(ex.length, 1); assert.ok(/ISSUES/.test(ex[0].detail));
});
