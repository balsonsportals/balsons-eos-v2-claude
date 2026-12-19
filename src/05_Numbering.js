/**
 * Central numbering service. Final decision (19 Dec 2026):
 *  - BHLS-EMP-0001 (masters) and BHLS-GT-IN-0001 (documents); no financial year, no site code in any ID.
 *  - Every series is independent and continuous: never reset, never recycled. Past 9999 it continues as 10000.
 *  - Every number is issued here, under the script lock, so two saves at the same moment never share a number.
 *  - A number lost to a failed or cancelled transaction is never given back: it is recorded in NUMBER_GAPS with a reason.
 */
var Numbering = (function () {
  var RE = /^BHLS-([A-Z]{2,4})(?:-([A-Z]{1,5}))?-(\d{4,})$/;
  function format(typeKey, serial) {
    var t = ID_TYPES[typeKey]; if (!t) fail('UNKNOWN_ID_TYPE', 'No ID series called ' + typeKey, 400);
    return CONFIG.COMPANY + '-' + t.code + '-' + Util.padSerial(serial, CONFIG.SERIAL_MIN_WIDTH);
  }
  function parse(id) {
    var m = RE.exec(String(id)); if (!m) return null;
    var code = m[2] ? m[1] + '-' + m[2] : m[1];
    var key = null; Object.keys(ID_TYPES).forEach(function (k) { if (ID_TYPES[k].code === code) key = k; });
    return key ? { typeKey: key, serial: Number(m[3]), id: String(id) } : null;
  }
  function issueLocked(typeKey) {
    if (!ID_TYPES[typeKey]) fail('UNKNOWN_ID_TYPE', 'No ID series called ' + typeKey, 400);
    var t = Platform.store().table('NUMBER_SEQUENCES'), row = t.get(typeKey), next;
    if (!row) { next = 1; t.insert({ seriesKey: typeKey, lastSerial: 1, updatedAt: Util.iso(Platform.now()), rowVersion: 1 }); }
    else { next = Number(row.lastSerial) + 1; t.update(typeKey, { lastSerial: next, updatedAt: Util.iso(Platform.now()), rowVersion: Number(row.rowVersion) + 1 }); }
    return format(typeKey, next);
  }
  function issue(typeKey) { return Platform.withLock(function () { return issueLocked(typeKey); }); }
  /** Record that an issued number was not used. The number stays used; the gap is explained. */
  function recordGap(id, reason, actor) {
    var p = parse(id); if (!p) fail('BAD_ID', 'Not a BALSONS ID: ' + id, 400);
    if (!reason) fail('REASON_REQUIRED', 'A gap needs a reason', 400);
    Platform.store().table('NUMBER_GAPS').insert({ ts: Util.iso(Platform.now()) + '#' + id, seriesKey: p.typeKey, issuedId: id, reason: reason, actor: actor || 'SYSTEM' });
  }
  function lastSerial(typeKey) { var r = Platform.store().table('NUMBER_SEQUENCES').get(typeKey); return r ? Number(r.lastSerial) : 0; }
  return { issue: issue, issueLocked: issueLocked, format: format, parse: parse, recordGap: recordGap, lastSerial: lastSerial };
})();
