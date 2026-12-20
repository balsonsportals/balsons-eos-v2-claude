'use strict';
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const { makeEnv } = require('./harness');

test('SHA-256, HMAC and PBKDF2 match Node crypto (so the Apps Script copy is correct)', () => {
  const e = makeEnv(), U = e.ctx.Util;
  for (const m of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000), 'नमस्ते ଓଡ଼ିଆ 😀']) {
    assert.strictEqual(U.sha256Hex(m), crypto.createHash('sha256').update(m).digest('hex'));
    assert.strictEqual(U.hmacSha256Hex('key', m), crypto.createHmac('sha256', 'key').update(m).digest('hex'));
  }
  const longKey = 'k'.repeat(100);
  assert.strictEqual(U.hmacSha256Hex(longKey, 'msg'), crypto.createHmac('sha256', longKey).update('msg').digest('hex'));
  const salt = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.strictEqual(U.pbkdf2Hex('482915', salt, 1500), crypto.pbkdf2Sync('482915', Buffer.from(salt), 1500, 32, 'sha256').toString('hex'));
});

test('numbering: approved formats, no financial year, no site code', () => {
  const e = makeEnv(), N = e.ctx.Numbering;
  assert.strictEqual(N.issue('EMP'), 'BHLS-EMP-0001');
  assert.strictEqual(N.issue('CON'), 'BHLS-CON-0001');
  assert.strictEqual(N.issue('VEN'), 'BHLS-VEN-0001');
  assert.strictEqual(N.issue('ITM'), 'BHLS-ITM-0001');
  assert.strictEqual(N.issue('GT-IN'), 'BHLS-GT-IN-0001');
  assert.strictEqual(N.issue('PU-PO'), 'BHLS-PU-PO-0001');
  assert.strictEqual(N.issue('SF-PTW'), 'BHLS-SF-PTW-0001');
  for (const k of Object.keys(e.ctx.ID_TYPES)) assert.match(N.format(k, 7), /^BHLS-[A-Z]{2,4}(-[A-Z]{1,5})?-0007$/);
  assert.ok(!/JUP|2026|26-27/.test(N.format('EMP', 1)));
});

test('numbering: each series is independent (first PO and first GRN both end in 0001)', () => {
  const e = makeEnv(), N = e.ctx.Numbering;
  assert.strictEqual(N.issue('PU-PO'), 'BHLS-PU-PO-0001'); assert.strictEqual(N.issue('ST-GRN'), 'BHLS-ST-GRN-0001');
  assert.strictEqual(N.issue('PU-PO'), 'BHLS-PU-PO-0002'); assert.strictEqual(N.lastSerial('ST-GRN'), 1);
});

test('numbering never resets at the financial year change and continues past 9999', () => {
  const e = makeEnv(), N = e.ctx.Numbering;
  e.clock.t = Date.UTC(2027, 2, 31, 23, 59, 0);             // 31 Mar 2027
  N.issue('GT-IN');
  e.clock.t = Date.UTC(2027, 3, 1, 0, 1, 0);                // 1 Apr 2027: new financial year
  assert.strictEqual(N.issue('GT-IN'), 'BHLS-GT-IN-0002');
  e.store.table('NUMBER_SEQUENCES').update('GT-IN', { lastSerial: 9999 });
  assert.strictEqual(N.issue('GT-IN'), 'BHLS-GT-IN-10000');
  assert.strictEqual(N.issue('GT-IN'), 'BHLS-GT-IN-10001');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(N.parse('BHLS-GT-IN-10000'))), { typeKey: 'GT-IN', serial: 10000, id: 'BHLS-GT-IN-10000' });
});

test('numbering: 2000 numbers are all unique and gapless', () => {
  const e = makeEnv(), N = e.ctx.Numbering, seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(N.issue('ST-ISS'));
  assert.strictEqual(seen.size, 2000); assert.strictEqual(N.lastSerial('ST-ISS'), 2000);
});

test('numbering: unknown series refused; old-style IDs are not accepted', () => {
  const e = makeEnv(), N = e.ctx.Numbering;
  assert.throws(() => N.issue('XX-YY'), (x) => x.code === 'UNKNOWN_ID_TYPE');
  for (const bad of ['BHLS-EMP-26-27-0001', 'BHLS-EMP-000001-26', 'EMP-0001', 'BHLS-JUP-EMP-0001', 'BHLS-EMP-001']) assert.strictEqual(N.parse(bad), null, bad);
});

test('numbering: a gap needs a reason and the number is never reissued', () => {
  const e = makeEnv(), N = e.ctx.Numbering;
  const id = N.issue('PU-PO');
  assert.throws(() => N.recordGap(id, ''), (x) => x.code === 'REASON_REQUIRED');
  N.recordGap(id, 'Cancelled before approval', 'BHLS-USR-0001');
  assert.strictEqual(N.issue('PU-PO'), 'BHLS-PU-PO-0002');
  assert.strictEqual(e.store.table('NUMBER_GAPS').all().length, 1);
});

test('ID registry matches R2: 8 portal prefixes, every code present once', () => {
  const e = makeEnv(), T = e.ctx.ID_TYPES, portals = new Set(Object.values(T).map(t => t.portal));
  assert.deepStrictEqual([...portals].sort(), ['AD', 'GT', 'HR', 'OP', 'PU', 'PY', 'SF', 'ST']);
  for (const k of ['USR', 'ROL', 'DEP', 'CFG', 'EMP', 'CON', 'LAB', 'ITM', 'VEN', 'GT-IN', 'GT-OUT', 'GT-NRG', 'HR-IDC', 'PY-RUN', 'PY-EXC', 'ST-INS', 'PU-VE', 'OP-HO', 'SF-CAPA', 'SF-PPE', 'AD-BKP']) assert.ok(T[k], k);
  assert.strictEqual(Object.keys(T).length, 4 + 3 + 1 + 1 + 3 + 10 + 6 + 8 + 10 + 9 + 8 + 10);   // ST has CHL since P29 (20 Dec 2026)
  assert.ok(T['ST-CHL']);
});
