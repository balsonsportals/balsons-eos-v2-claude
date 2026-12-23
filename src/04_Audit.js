/**
 * Audit log: append-only, hash-chained. There is no update or delete function anywhere.
 * Each row carries prevHash and hash = SHA-256(prevHash + canonical row), so any edit made outside the API shows up in verify().
 * Secrets (PINs, hashes, tokens) are redacted before anything is written.
 */
var Audit = (function () {
  var SECRET_KEYS = /pin|hash|salt|token|secret|pepper|password/i;
  function redact(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(redact);
    var o = {}; Object.keys(v).forEach(function (k) { o[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v[k]); }); return o;
  }
  function rowHash(r) {
    return Util.sha256Hex(r.prevHash + '|' + Util.canonical({ seq: r.seq, ts: r.ts, actor: r.actor, role: r.role, action: r.action, entity: r.entity, entityId: r.entityId, outcome: r.outcome, detail: r.detail }));
  }
  function append(ev) {   // ev: {actor, role, action, entity, entityId, outcome, detail}
    return Platform.withLock(function () { return appendLocked(ev); });
  }
  function appendLocked(ev) {
    var t = Platform.store().table('AUDIT_LOG');
    var last = t.last();                 // one row, not the whole (ever-growing) log
    var row = {
      seq: last ? Number(last.seq) + 1 : 1, ts: Util.iso(Platform.now()), actor: ev.actor || 'SYSTEM', role: ev.role || '', action: ev.action,
      entity: ev.entity || '', entityId: ev.entityId || '', outcome: ev.outcome || 'OK', detail: JSON.stringify(redact(ev.detail || {})),
      prevHash: last ? last.hash : 'GENESIS'
    };
    row.hash = rowHash(row);
    t.append(row); return row;
  }
  function verify() {
    var rows = Platform.store().table('AUDIT_LOG').all(), prev = 'GENESIS', bad = [];
    rows.forEach(function (r, i) {
      if (Number(r.seq) !== i + 1) bad.push({ seq: r.seq, why: 'sequence gap or reorder' });
      if (r.prevHash !== prev) bad.push({ seq: r.seq, why: 'prevHash mismatch' });
      if (rowHash(r) !== r.hash) bad.push({ seq: r.seq, why: 'row altered' });
      prev = r.hash;
    });
    return { ok: bad.length === 0, rows: rows.length, problems: bad };
  }
  return { append: append, appendLocked: appendLocked, verify: verify, redact: redact };
})();
