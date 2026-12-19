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
  const row = { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', uid: 'BHLS-USR-0001', name: '=HYPERLINK("x")', role: 'ADMIN', status: 'ACTIVE', pinHash: '0123456789012345678901234567890123456789012345678901234567890123', pinSalt: '00112233445566778899aabbccddeeff', pinIter: 60000, mustChangePin: true, failCount: 0, lockedUntil: '', lastLogin: '', createdAt: '2026-12-19T08:30:00.000Z', createdBy: 'SYSTEM', rowVersion: 1, projectSite: 'JTRWF' };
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

test('without the plain-text format the fake Google would damage data (proves the format matters)', () => {
  const e = makeEnv(), ss = makeFakeSpreadsheet({ noTextFormat: true }); e.ctx.SpreadsheetApp = richTextApp; e.ctx.SheetsStore.ensureSheets(ss);
  const store = e.ctx.SheetsStore._wrap(ss); store.table('SYSTEM_CONFIG').insert({ key: 'K', value: '=1+1', updatedAt: '0001' });
  assert.notStrictEqual(store.table('SYSTEM_CONFIG').get('K').updatedAt, '0001');   // "0001" would silently become the number 1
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
