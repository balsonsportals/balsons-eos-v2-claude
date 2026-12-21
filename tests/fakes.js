'use strict';
// A fake Google Sheets that behaves like the worst case: it converts numbers, dates, booleans and formulas
// unless a column is formatted as plain text ('@'). Used to test SheetsStore without Google.
makeFakeSpreadsheet.n = 0;
const fakeSheets = { pending: null, throwPending() { const e = fakeSheets.pending; fakeSheets.pending = null; if (e) throw e; }, flush() { fakeSheets.throwPending(); } };
function makeFakeSpreadsheet(opts) {
  opts = opts || {};
  const sheets = [];
  function convert(v, text) {
    if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);      // real Google: a leading apostrophe keeps the rest as literal text
    // Real Google: setValues() turns text starting with '=' into a formula even in a plain-text cell.
    if (typeof v === 'string' && /^=/.test(v)) return 'FORMULA:' + v;
    if (text) return typeof v === 'string' ? v : String(v);
    if (typeof v !== 'string') return v;
    if (/^-?\d+(\.\d+)?([eE]-?\d+)?$/.test(v)) return Number(v);
    if (/^\d{4}-\d{2}-\d{2}/.test(v) && !isNaN(Date.parse(v))) return new Date(v);
    if (v === 'true' || v === 'false') return v === 'true';
    return v;
  }
  function makeSheet(name) {
    const sh = { name, cells: [], formats: {}, frozen: 0 };
    const api = {
      getName: () => sh.name,
      setName: (n) => { sh.name = n; return api; },
      getLastRow: () => { let n = 0; sh.cells.forEach((r, i) => { if (r && r.some(x => x !== '' && x !== undefined)) n = i + 1; }); return n; },
      getMaxRows: () => Math.max(sh.cells.length, 1000),
      setFrozenRows: (n) => { sh.frozen = n; },
      getRange: (row, col, nr, nc) => ({
        getSheet: () => api, getRow: () => row, getColumn: () => col,
        setRichTextValue: (rt) => { sh.cells[row - 1] = sh.cells[row - 1] || []; sh.cells[row - 1][col - 1] = rt._text; },
        getValues: () => { fakeSheets.throwPending(); const out = []; for (let r = 0; r < nr; r++) { const line = []; for (let c = 0; c < nc; c++) { const x = (sh.cells[row - 1 + r] || [])[col - 1 + c]; line.push(x === undefined ? '' : x); } out.push(line); } return out; },
        setValues: (vals) => { fakeSheets.throwPending(); for (let r = 0; r < nr; r++) { sh.cells[row - 1 + r] = sh.cells[row - 1 + r] || []; for (let c = 0; c < nc; c++) { const text = !opts.noTextFormat && !!sh.formats[(row + r) + ':' + (col + c)] || (row + r > 1 && !opts.noTextFormat && sh.formats['col:' + (col + c)]); sh.cells[row - 1 + r][col - 1 + c] = convert(vals[r][c], text); } } return { setFontWeight: () => {} }; },
        // real Google: the typed-column refusal is only raised when queued changes are written (next read/write or SpreadsheetApp.flush)
        setNumberFormat: (f) => { if (sh.typedTable) { fakeSheets.pending = new Error("Exception: You can't set the number format of cells in a typed column."); return; } if (f === '@') for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) { sh.formats[(row + r) + ':' + (col + c)] = true; if (nr > 100) sh.formats['col:' + (col + c)] = true; } },
        setFontWeight: () => ({})
      })
    };
    sh.api = api; return sh;
  }
  const ss = {
    getId: () => ss._id,
    getSheetByName: (n) => { const s = sheets.filter(x => x.name === n)[0]; return s ? s.api : null; },
    insertSheet: (n) => { const s = makeSheet(n); sheets.push(s); return s.api; },
    getSheets: () => sheets.map(s => s.api),
    deleteSheet: (a) => { const i = sheets.findIndex(s => s.api === a); if (i >= 0) sheets.splice(i, 1); },
    _sheets: sheets
  };
  ss._id = opts.id || ('fake-ss-' + (++makeFakeSpreadsheet.n));
  return ss;
}
const richTextApp = { newRichTextValue: () => { let t = ''; const b = { setText: (x) => { t = x; return b; }, build: () => ({ _text: t }) }; return b; } };
module.exports = { makeFakeSpreadsheet, richTextApp, fakeSheets };
