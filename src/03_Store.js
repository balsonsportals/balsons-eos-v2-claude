/**
 * Store: tables with a primary key. Two implementations with the same API:
 *  - MemoryStore (tests)
 *  - SheetsStore (Google Sheets, one workbook per portal; this is the Admin workbook)
 * API per table: all(), get(pk), find(fn), insert(row), update(pk, patch), pkName.
 * There is deliberately no delete(): rows are never removed (audit, numbering and history stay intact).
 * archive(name, newName) moves a whole table aside under a new name and starts it empty (TEST tool-list reset only); the old rows stay readable.
 */
var PRIMARY_KEYS = { USERS: 'id', SESSIONS: 'id', AUDIT_LOG: 'seq', NUMBER_SEQUENCES: 'seriesKey', NUMBER_GAPS: 'ts', IDEMPOTENCY: 'key', EVENTS: 'id', HANDOVER_TRACE: 'id', EMERGENCY_CONTROLS: 'id', RECON_LOG: 'ts', EXCEPTIONS: 'id', SYSTEM_CONFIG: 'key', RECORDS: 'id' };
var JSON_COLUMNS = { detail: 1, response: 1, payload: 1, data: 1 };
var NUMBER_COLUMNS = { failCount: 1, pinIter: 1, rowVersion: 1, seq: 1, lastSerial: 1, attempts: 1 };
var BOOL_COLUMNS = { mustChangePin: 1 };

var MemoryStore = {
  create: function (schemas, pks) {
    schemas = schemas || SCHEMAS; pks = pks || PRIMARY_KEYS;
    var tables = {};
    Object.keys(schemas).forEach(function (n) { tables[n] = []; });
    function api(name) {
      var pk = pks[name], cols = schemas[name];
      function clean(r) { var o = {}; cols.forEach(function (c) { o[c] = r[c] === undefined ? '' : r[c]; }); return o; }
      function copy(r) { return JSON.parse(JSON.stringify(r)); }
      return {
        name: name, pkName: pk,
        all: function () { return tables[name].map(copy); },
        get: function (k) { var r = tables[name].filter(function (x) { return String(x[pk]) === String(k); })[0]; return r ? copy(r) : null; },
        find: function (fn) { return tables[name].filter(fn).map(copy); },
        insert: function (row) {
          var r = clean(row);
          if (tables[name].some(function (x) { return String(x[pk]) === String(r[pk]); })) fail('DUPLICATE_KEY', name + ' already has ' + r[pk], 409);
          tables[name].push(r); return copy(r);
        },
        insertMany: function (rows) { var self = this; return rows.map(function (r) { return self.insert(r); }); },
        append: function (row) { var r = clean(row); tables[name].push(r); return copy(r); },
        last: function () { var a = tables[name]; return a.length ? copy(a[a.length - 1]) : null; },
        update: function (k, patch) {
          var idx = -1; tables[name].forEach(function (x, i) { if (String(x[pk]) === String(k)) idx = i; });
          if (idx < 0) fail('NOT_FOUND', name + ' ' + k + ' not found', 404);
          if (patch[pk] !== undefined && String(patch[pk]) !== String(k)) fail('KEY_IMMUTABLE', 'Primary key cannot change', 400);
          Object.keys(patch).forEach(function (c) { if (cols.indexOf(c) < 0) fail('BAD_COLUMN', name + '.' + c, 400); tables[name][idx][c] = patch[c]; });
          return copy(tables[name][idx]);
        }
      };
    }
    var cache = {};
    return { table: function (n) { if (!schemas[n]) fail('NO_TABLE', n, 500); return cache[n] || (cache[n] = api(n)); }, has: function (n) { return !!schemas[n]; }, _raw: tables, kind: 'memory',
      archive: function (n, newName) { if (!schemas[n]) fail('NO_TABLE', n, 500); if (tables[newName]) fail('DUPLICATE_KEY', newName + ' exists', 409); var k = tables[n].length; tables[newName] = tables[n]; tables[n] = []; return k; } };
  }
};

var SheetsStore = {
  gen: 0,
  /** Open (or prepare) the workbook: every schema sheet gets its header row; headers of existing sheets are verified. */
  open: function (spreadsheetId, schemas, pks) {
    var ss = SpreadsheetApp.openById(spreadsheetId);
    var store = SheetsStore._wrap(ss, schemas, pks);
    return store;
  },
  ensureSheets: function (ss, schemas) {
    schemas = schemas || SCHEMAS;
    Object.keys(schemas).forEach(function (n) {
      var sh = ss.getSheetByName(n) || ss.insertSheet(n);
      var cols = schemas[n];
      if (sh.getMaxColumns && sh.getMaxColumns() < cols.length) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
      var head = sh.getRange(1, 1, 1, cols.length).getValues()[0];
      if (head.join('|') !== cols.join('|')) {
        // k = how many leading header cells are filled in
        var k = 0; while (k < head.length && head[k] !== '') k++;
        var restBlank = head.slice(k).every(function (v) { return v === ''; });
        var isPrefix = k > 0 && restBlank && head.slice(0, k).join('|') === cols.slice(0, k).join('|');
        if (k === 0 && restBlank) { sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold'); sh.setFrozenRows(1); }
        else if (isPrefix) { sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold'); }     // approved columns appended on the right
        else fail('SCHEMA_DRIFT', 'Sheet ' + n + ' header differs from the approved schema', 500);
      }
      // plain-text format for every data cell: Google must never turn an ID, a hash, a date or "=..." into a number, date or formula
      SheetsStore._textFormat(sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), cols.length));
    });
    var blank = ss.getSheetByName('Sheet1'); if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
  },
  /** Writes one row as plain text. setValues() turns any text starting with "=" into a formula even in a '@' cell, so such cells
   *  are written as rich text (always literal text). */
  /** Plain-text format for a range. A sheet someone converted into a Google Sheets table refuses number formats on its typed
   *  columns (seen in TEST, 21 Dec 2026): set-up carries on and Admin is told which sheet to revert; saves into it fail until then. */
  _textFormat: function (rg) {
    // Google reports this error only when the queued change is written, so the write is forced here (sheet set-up only, not on every save)
    try { rg.setNumberFormat('@'); if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.flush) SpreadsheetApp.flush(); return true; }
    catch (e) {
      if (!/typed column/i.test(String(e && e.message))) throw e;
      try { Recon.raise('HIGH', 'sheets', 'Sheet ' + rg.getSheet().getName() + ' was converted to a Google Sheets table. Saves into this sheet fail until it is changed back: open the sheet, table menu, Revert to a normal range.'); } catch (x) { /* never block the save */ }
      return false;
    }
  },
  /** Text Google could turn into a number, date, boolean or formula is written with a leading apostrophe (shown and read back without it). */
  /** Repairs values written by 2.4.10: it put an apostrophe in front of text starting with a digit, sign, dot, "=", apostrophe or true/false. */
  _unliteral: function (v) { return (typeof v === 'string' && /^'(\s*[-+=.0-9']|true$|false$)/i.test(v)) ? v.slice(1) : v; },
  /** As in 2.4.8 (proven in Google): plain-text format, then the values; text starting with "=" is written as rich text (literal).
   *  2.4.10 wrote a leading apostrophe instead, which Google keeps as a real character in plain-text cells; _dec removes it again. */
  _writeRow: function (rg, vals) {
    rg.setNumberFormat('@');
    var plain = vals.map(function (v) { return (typeof v === 'string' && v.charAt(0) === '=') ? '' : v; });
    rg.setValues([plain]);
    var sh = rg.getSheet(), r = rg.getRow(), c0 = rg.getColumn();
    vals.forEach(function (v, j) {
      if (typeof v === 'string' && v.charAt(0) === '=') sh.getRange(r, c0 + j).setRichTextValue(SpreadsheetApp.newRichTextValue().setText(v).build());
    });
  },
  _enc: function (col, v) {
    if (v === undefined || v === null) return '';
    if (JSON_COLUMNS[col] && typeof v === 'object') v = JSON.stringify(v);
    return v;
  },
  _dec: function (col, v) {
    if (v instanceof Date) v = v.toISOString();
    if (typeof v === 'string') v = SheetsStore._unliteral(v);
    if (NUMBER_COLUMNS[col]) return v === '' ? '' : Number(v);
    if (BOOL_COLUMNS[col]) return v === true || String(v).toLowerCase() === 'true';
    return v === null || v === undefined ? '' : String(v);
  },
  _wrap: function (ss, schemas, pks) {
    schemas = schemas || SCHEMAS; pks = pks || PRIMARY_KEYS;
    var cache = {};
    function api(name) {
      var cols = schemas[name], pk = pks[name], pkIdx = cols.indexOf(pk);
      var sh = ss.getSheetByName(name); if (!sh) fail('NO_SHEET', name, 500);
      // Read cache: valid only inside one lock period and until this table is written (SheetsStore.gen changes on every lock and write).
      var memo = null, memoGen = -1;
      function rows() {
        if (memo && memoGen === SheetsStore.gen) return memo.map(function (o) { return Object.assign({}, o); });
        var n = sh.getLastRow(), out = n < 2 ? [] : sh.getRange(2, 1, n - 1, cols.length).getValues().map(function (vals, i) {
          var o = { _row: i + 2 }; cols.forEach(function (c, j) { o[c] = SheetsStore._dec(c, vals[j]); }); return o;
        });
        memo = out; memoGen = SheetsStore.gen;
        return out.map(function (o) { return Object.assign({}, o); });
      }
      // After a write the cache is kept up to date in place (only this table's), so the next read in the same request needs no sheet call.
      function keep(o) { var d = { _row: o._row }; cols.forEach(function (c) { d[c] = SheetsStore._dec(c, SheetsStore._enc(c, o[c])); }); return d; }
      function wroteRow(o) {
        if (!memo || memoGen !== SheetsStore.gen) { memo = null; return; }
        var d = keep(o), i = memo.findIndex(function (x) { return x._row === o._row; });
        if (i >= 0) memo[i] = d; else memo.push(d);
      }
      function wroteMany() { memo = null; }
      function strip(o) { var r = {}; cols.forEach(function (c) { r[c] = o[c]; }); return r; }
      function line(r) { return cols.map(function (c) { return SheetsStore._enc(c, r[c]); }); }
      return {
        name: name, pkName: pk,
        all: function () { return rows().map(strip); },
        get: function (k) { var r = rows().filter(function (x) { return String(x[pk]) === String(k); })[0]; return r ? strip(r) : null; },
        find: function (fn) { return rows().filter(fn).map(strip); },
        insert: function (row) {
          var r = {}; cols.forEach(function (c) { r[c] = row[c] === undefined ? '' : row[c]; });
          if (rows().some(function (x) { return String(x[pk]) === String(r[pk]); })) fail('DUPLICATE_KEY', name + ' already has ' + r[pk], 409);
          var at = sh.getLastRow() + 1, rg = sh.getRange(at, 1, 1, cols.length);
          SheetsStore._writeRow(rg, line(r)); r._row = at; wroteRow(r); return strip(r);
        },
        /** Append-only logs (audit): the caller makes the key from last(), under the lock, so no full read for a duplicate check. */
        append: function (row) {
          var r = {}; cols.forEach(function (c) { r[c] = row[c] === undefined ? '' : row[c]; });
          var at = sh.getLastRow() + 1, rg = sh.getRange(at, 1, 1, cols.length);
          SheetsStore._writeRow(rg, line(r)); r._row = at; wroteRow(r); return strip(r);
        },
        /** The last row only: one small read instead of the whole sheet. */
        last: function () {
          if (memo && memoGen === SheetsStore.gen) return memo.length ? strip(memo[memo.length - 1]) : null;
          var n = sh.getLastRow(); if (n < 2) return null;
          var vals = sh.getRange(n, 1, 1, cols.length).getValues()[0], o = {}; cols.forEach(function (c, j) { o[c] = SheetsStore._dec(c, vals[j]); }); return o;
        },
        /** Many new rows in one write (imports). Keys must be new. */
        insertMany: function (list) {
          if (!list.length) return [];
          var have = {}; rows().forEach(function (x) { have[String(x[pk])] = 1; });
          var out = list.map(function (row) { var r = {}; cols.forEach(function (c) { r[c] = row[c] === undefined ? '' : row[c]; }); if (have[String(r[pk])]) fail('DUPLICATE_KEY', name + ' already has ' + r[pk], 409); have[String(r[pk])] = 1; return r; });
          var at = sh.getLastRow() + 1, rg = sh.getRange(at, 1, out.length, cols.length);
          rg.setNumberFormat('@'); rg.setValues(out.map(function (r) { return line(r).map(function (v) { return (typeof v === 'string' && v.charAt(0) === '=') ? "'" + v : v; }); }));
          wroteMany(); return out;
        },
        update: function (k, patch) {
          var hit = rows().filter(function (x) { return String(x[pk]) === String(k); })[0];
          if (!hit) fail('NOT_FOUND', name + ' ' + k + ' not found', 404);
          if (patch[pk] !== undefined && String(patch[pk]) !== String(k)) fail('KEY_IMMUTABLE', 'Primary key cannot change', 400);
          Object.keys(patch).forEach(function (c) { if (cols.indexOf(c) < 0) fail('BAD_COLUMN', name + '.' + c, 400); hit[c] = patch[c]; });
          var ur = sh.getRange(hit._row, 1, 1, cols.length); SheetsStore._writeRow(ur, line(hit)); wroteRow(hit);
          return strip(hit);
        }
      };
    }
    return { table: function (n) { if (!schemas[n]) fail('NO_TABLE', n, 500); return cache[n] || (cache[n] = api(n)); }, has: function (n) { return !!schemas[n]; }, kind: 'sheets', spreadsheet: ss,
      archive: function (n, newName) {
        if (!schemas[n]) fail('NO_TABLE', n, 500); if (ss.getSheetByName(newName)) fail('DUPLICATE_KEY', newName + ' exists', 409);
        var sh = ss.getSheetByName(n); if (!sh) fail('NO_SHEET', n, 500);
        var k = Math.max(sh.getLastRow() - 1, 0); sh.setName(newName);
        var one = {}; one[n] = schemas[n]; SheetsStore.ensureSheets(ss, one);
        delete cache[n]; SheetsStore.gen++; return k;
      } };
  }
};
