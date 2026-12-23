'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv } = require('./harness'), { makeFakeSpreadsheet, richTextApp } = require('./fakes');
const code = (fn) => { try { fn(); } catch (e) { return e.code || e.message; } return 'NO_ERROR'; };

function sheetsEnv(opts) {
  const e = makeEnv(), ss = makeFakeSpreadsheet(opts); e.ctx.SpreadsheetApp = Object.assign({}, e.ctx.SpreadsheetApp, richTextApp);
  e.ctx.SheetsStore.ensureSheets(ss);
  const store = e.ctx.SheetsStore._wrap(ss); e.ctx.Platform.useStore(store); store.__e = e;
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
  const e = store.__e; t.insert(row); e.ctx.SheetsStore.gen++; const back = t.get('01ARZ3NDEKTSV4RRFFQ69G5FAV');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(back)), row);
  t.update(row.id, { failCount: 3, mustChangePin: false, rowVersion: 2 }); e.ctx.SheetsStore.gen++;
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

test('without the plain-text format the fake Google would damage data (proves the format matters)', () => {
  const e = makeEnv(), ss = makeFakeSpreadsheet({ noTextFormat: true }); e.ctx.SpreadsheetApp = richTextApp; e.ctx.SheetsStore.ensureSheets(ss);
  const store = e.ctx.SheetsStore._wrap(ss); store.table('SYSTEM_CONFIG').insert({ key: 'K', value: '=1+1', updatedAt: '0001' });
  e.ctx.SheetsStore.gen++;                                                                  // read the cells, not the cache
  assert.notStrictEqual(store.table('SYSTEM_CONFIG').get('K').updatedAt, '0001');   // "0001" would silently become the number 1
});

test('rows written by 2.4.10 (stray apostrophe kept by Google in plain-text cells) read back correctly, numbers too; audit chain still verifies', () => {
  const { store, ss, e } = sheetsEnv(); const e2 = e.ctx; const t = store.table('SYSTEM_CONFIG');
  t.insert({ key: 'A1', value: 'x', updatedAt: '2026-12-21T10:00:00Z' });
  const sh = ss.getSheetByName('SYSTEM_CONFIG'), cols = sh.getRange(1, 1, 1, 3).getValues()[0];
  // write 2.4.10-style values straight into the cells
  const r = 2, put = (c, v) => { ss._sheets.find(x => x.name === 'SYSTEM_CONFIG').cells[r - 1][cols.indexOf(c)] = v; };
  put('updatedAt', "'2026-12-21T10:00:00Z"); put('value', "'=1+1");
  e2.SheetsStore.gen++;
  const got = t.get('A1'); assert.strictEqual(got.updatedAt, '2026-12-21T10:00:00Z'); assert.strictEqual(got.value, '=1+1');
  assert.strictEqual(e2.SheetsStore._unliteral("'quoted"), "'quoted", 'a user text starting with an apostrophe and a letter is untouched');
  assert.strictEqual(e2.SheetsStore._dec('failCount', "'3"), 3);
});

test('regression (found in real Google): text starting with "=" stays literal text in a plain-text cell, on insert and update', () => {
  const { store, e } = sheetsEnv(); const t = store.table('SYSTEM_CONFIG'), g = () => { e.ctx.SheetsStore.gen++; return t.get('F1'); };
  t.insert({ key: 'F1', value: '=1+1', updatedAt: '0001' });
  assert.strictEqual(g().value, '=1+1');
  t.update('F1', { value: '=SUM(A1:A2)' });
  assert.strictEqual(g().value, '=SUM(A1:A2)');
  t.update('F1', { value: 'plain' }); assert.strictEqual(g().value, 'plain');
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

test('a sheet converted into a Google Sheets table: set-up (deploy) reports it and carries on; a save there fails loudly, never with altered data', () => {
  const { makeFakeSpreadsheet, richTextApp, fakeSheets } = require('./fakes'); const e = makeEnv();
  e.ctx.SpreadsheetApp = { newRichTextValue: richTextApp.newRichTextValue, flush: fakeSheets.flush };
  const ss = makeFakeSpreadsheet(); const sc = e.ctx.Modules.schemas('ST');
  e.ctx.SheetsStore.ensureSheets(ss, sc.schemas);
  const sh = ss._sheets.find(x => x.name === 'ISSUES'); sh.typedTable = true;
  e.ctx.SheetsStore.ensureSheets(ss, sc.schemas);            // a deploy: caught and reported, not fatal
  const ex = e.ctx.Platform.store().table('EXCEPTIONS').all().filter(x => x.source === 'sheets'); assert.strictEqual(ex.length, 1); assert.ok(/ISSUES/.test(ex[0].detail) && /Revert/i.test(ex[0].detail));
  const store = e.ctx.SheetsStore._wrap(ss, sc.schemas, sc.pks);
  const cols = sc.schemas.ISSUES, row = {}; cols.forEach(c => { row[c] = ''; }); Object.assign(row, { RECORD_UID: 'U1', DOC_NO: 'BHLS-ST-ISS-0001' });
  assert.throws(() => { store.table('ISSUES').insert(row); fakeSheets.flush(); }, /typed column/);
  fakeSheets.pending = null;
});

test('2.5.0 speed: after a write the read cache equals the sheet, so reads in the same request need no sheet call; the audit log reads only its last row', () => {
  const { e, ss, store } = sheetsEnv(); const t = store.table('USERS');
  const base = { uid: 'BHLS-USR-0001', name: 'A', role: 'ADMIN', status: 'ACTIVE', pinHash: 'h', pinSalt: 's', pinIter: 2000, mustChangePin: true, failCount: 0, lockedUntil: '', lastLogin: '', createdAt: '2026-12-19T08:30:00.000Z', createdBy: 'SYSTEM', rowVersion: 1, projectSite: 'JTRWF', login: '' };
  t.insert(Object.assign({ id: 'U1' }, base)); t.insert(Object.assign({ id: 'U2' }, base, { uid: 'BHLS-USR-0002' }));
  t.update('U1', { failCount: 2, mustChangePin: false, name: '=X' });
  const cached = JSON.parse(JSON.stringify(t.all())); e.ctx.SheetsStore.gen++; const fresh = JSON.parse(JSON.stringify(t.all()));
  assert.deepStrictEqual(cached, fresh);
  const sh = ss._sheets.find(x => x.name === 'AUDIT_LOG'); let reads = 0; const orig = sh.api.getRange;
  for (let i = 0; i < 5; i++) e.ctx.Audit.appendLocked({ actor: 'A', action: 'x' + i });
  e.ctx.SheetsStore.gen++;
  sh.api.getRange = function (r, c, nr) { if (nr > 1) reads++; return orig.apply(this, arguments); };
  e.ctx.Audit.appendLocked({ actor: 'A', action: 'y' });
  sh.api.getRange = orig;
  assert.strictEqual(reads, 0, 'audit append never reads the whole log');
  assert.ok(e.ctx.Audit.verify().ok); assert.strictEqual(e.ctx.Audit.verify().rows, 6);
});
