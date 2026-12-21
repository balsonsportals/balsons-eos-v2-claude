/**
 * Portal records (Phases 3-8): one engine for every module in 15_Modules.js.
 *  - save: create or change a DRAFT (or NEEDS_FIX); a master (employee, item, vendor...) can also be changed once VALID - every change is audited.
 *  - submit: full validation, then VALID (or PENDING_APPROVAL where an approval is required, or BLOCKED at the Gate without clearance),
 *    and the hand-overs of document 11 are written in the same locked step.
 *  - cancel: never deletes; the record stays with state CANCELLED and the reason.
 *  - nobody can approve yet: who approves what waits on the delegation of powers (P7). There is no approve action.
 * Every number comes from the central numbering service when the record is first saved.
 */
var SENSITIVE_FIELDS = { address: 1, emergency_contact: 1, date_of_birth: 1, mobile: 1, driver_mobile: 1, id_last4: 1, amount: 1 };
var COMPLETABLE = { 'ST-CHL': 'Material back / closed', 'GT-RGP': 'Returned', 'OP-WO': 'Work completed', 'OP-JC': 'Task completed', 'SF-CAPA': 'Closed with evidence' };

var Records = (function () {
  var U = function (k) { return String(k).toUpperCase(); };
  function today() { return Util.iso(Platform.now() + 19800000).slice(0, 10); }          // date in India
  function nowIso() { return Util.iso(Platform.now()); }
  function fyOf(d) { var y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); var s = m >= 4 ? y : y - 1; return s + '-' + String(s + 1).slice(2); }
  function st(p) { return Platform.portalStore(p); }
  function tbl(m) { return st(m.portal).table(m.sheet); }

  function view(m, r, withLines) {
    var o = { module: m.key, uid: r.RECORD_UID, docNo: r.DOC_NO, docDate: r.DOC_DATE, fy: r.FY, state: r.RECORD_STATE, revision: Number(r.REVISION_NO || 0), reason: r.STATE_REASON,
      sourceEvent: r.SOURCE_EVENT, createdAt: r.CREATED_AT, createdBy: r.CREATED_BY, updatedAt: r.UPDATED_AT, updatedBy: r.UPDATED_BY, rowVersion: Number(r.ROW_VERSION), data: {} };
    m.fields.forEach(function (f) { var v = r[U(f.key)]; o.data[f.key] = f.type === 'bool' ? (v === true || v === 'TRUE' || v === 'true') : (v === undefined ? '' : v); });
    if (withLines && m.lines) o.lines = linesOf(m, r.RECORD_UID);
    return o;
  }
  function linesOf(m, uid) {
    return st(m.portal).table(m.lines.sheet).find(function (l) { return l.PARENT_UID === uid; })
      .sort(function (a, b) { return Number(a.LINE_NO) - Number(b.LINE_NO); })
      .map(function (l) { var o = {}; m.lines.fields.forEach(function (f) { o[f.key] = l[U(f.key)]; }); return o; });
  }
  function find(m, uidOrNo) {
    var k = String(uidOrNo || '').trim(); if (!k) fail('NOT_FOUND', 'No such record', 404);
    var r = tbl(m).get(k) || tbl(m).find(function (x) { return x.DOC_NO === k; })[0];
    if (!r) fail('NOT_FOUND', 'No such record: ' + k, 404); return r;
  }
  function byDocNo(key, docNo) { var m = MODULES[key]; return tbl(m).find(function (x) { return x.DOC_NO === docNo; })[0] || null; }
  function live(r) { return ['VALID', 'APPROVED', 'COMPLETED'].indexOf(r.RECORD_STATE) >= 0; }

  // ---------- validation ----------
  function bad(field, msg) { fail('INVALID', field.label + ': ' + msg, 400, { field: field.key }); }
  function clean(f, v) {
    if (v === undefined || v === null) v = '';
    if (f.type === 'bool') return v === true || v === 'true' ? 'TRUE' : '';
    v = String(v).trim();
    if (v.length > 2000) bad(f, 'too long');
    if (v === '') return '';
    switch (f.type) {
      case 'date': if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) bad(f, 'use a date'); break;
      case 'datetime': if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) bad(f, 'use a date and time'); break;
      case 'number': if (!/^-?\d+(\.\d+)?$/.test(v)) bad(f, 'must be a number'); break;
      case 'money': if (!/^-?\d+(\.\d{1,2})?$/.test(v)) bad(f, 'must be rupees with up to 2 decimals'); break;
      case 'mobile': if (!/^\d{10}$/.test(v)) bad(f, 'must be 10 digits'); break;
      case 'last4': v = v.toUpperCase(); if (!/^[A-Z0-9]{4}$/.test(v)) bad(f, 'enter only the last 4 characters'); break;
      case 'select': if (f.options.indexOf(v) < 0) bad(f, 'choose from the list'); break;
      case 'person': v = v.toUpperCase(); if (!/^BHLS-(EMP|LAB)-\d{4,}$/.test(v)) bad(f, 'enter a BHLS-EMP or BHLS-LAB number'); break;
      case 'ref': case 'docref': case 'itemOrTool': v = v.toUpperCase(); break;
    }
    return v;
  }
  /** strict = submit: required fields and links are checked; a draft may be incomplete. */
  function validate(m, data, lines, strict, current) {
    var out = {};
    m.fields.forEach(function (f) {
      if (f.system) return;
      var v = clean(f, data[f.key]);
      if (f.fixedNew && !current && v === '') v = f.fixedNew;
      if (m.ownId === f.key && current) v = current[U(f.key)];                     // an existing ID never changes
      if (v !== '' && f.type === 'picture' && !PICTURE_PATH.test(v)) bad(f, 'must be a site picture path like /tools/BHLS-LF-0001.jpg');
      if (strict && v !== '' && f.type === 'itemOrTool') { var it = byDocNo('ITM', v) || byDocNo('TOOL', v); if (!it || !live(it)) bad(f, v + ' is not a valid item or tool'); }
      if (f.fixed && !current) v = f.fixed;                                     // e.g. a new employee is ACTIVE; EXITED only through a Separation
      else if (f.fixed && current) v = current[U(f.key)] || f.fixed;
      if (strict && f.required && v === '') bad(f, 'required');
      if (strict && v !== '' && f.type === 'ref') {
        var rm = MODULES[f.ref], hit = rm && rm.portal === m.portal ? byDocNo(f.ref, v) : null;
        if (rm && rm.portal === m.portal && (!hit || !live(hit))) bad(f, v + ' is not a valid ' + rm.label.toLowerCase() + ' record');
        if (!rm || rm.portal !== m.portal) { if (v.indexOf(CONFIG.COMPANY + '-' + ID_TYPES[f.ref].code + '-') !== 0) bad(f, 'enter a ' + CONFIG.COMPANY + '-' + ID_TYPES[f.ref].code + ' number'); }
      }
      if (strict && v !== '' && f.type === 'docref') {
        var ok = null; f.refs.forEach(function (k) { if (MODULES[k].portal === m.portal) { var h = byDocNo(k, v); if (h) ok = { key: k, row: h }; } });
        if (!ok || !live(ok.row)) bad(f, v + ' was not found or is not valid');
        if (f.openOnly && ok.row.RECORD_STATE !== 'VALID') bad(f, v + ' is already closed');
      }
      out[f.key] = v;
    });
    var ls = [];
    if (m.lines && !m.calcLines) {
      (Array.isArray(lines) ? lines : []).forEach(function (l, i) {
        if (!l || typeof l !== 'object') return;
        var o = {}, empty = true;
        m.lines.fields.forEach(function (f) { if (f.system) return; var v = clean(f, l[f.key]); if (v !== '') empty = false; o[f.key] = v; });
        if (empty) return;
        m.lines.fields.forEach(function (f) {
          if (f.system) return;
          if (strict && f.required && o[f.key] === '') bad({ key: f.key, label: 'Line ' + (i + 1) + ' ' + f.label }, 'required');
          if (strict && f.type === 'ref' && o[f.key] !== '') { var h = byDocNo(f.ref, o[f.key]); if (!h || !live(h)) bad({ key: f.key, label: 'Line ' + (i + 1) + ' ' + f.label }, o[f.key] + ' is not a valid record'); }
          if (strict && f.type === 'number' && o[f.key] !== '' && f.key !== 'qty_change' && Number(o[f.key]) < 0) bad({ key: f.key, label: 'Line ' + (i + 1) + ' ' + f.label }, 'cannot be negative');
        });
        ls.push(o);
      });
      if (strict && !ls.length) fail('INVALID', 'Add at least one line', 400);
      if (ls.length > 200) fail('INVALID', 'At most 200 lines', 400);
    }
    return { data: out, lines: ls };
  }

  function writeLines(m, rec, lines) {
    if (!m.lines) return;
    var t = st(m.portal).table(m.lines.sheet), old = t.find(function (l) { return l.PARENT_UID === rec.RECORD_UID; });
    // lines are replaced only while the record is a draft; old line rows are emptied (never deleted) so the sheet keeps its history
    old.forEach(function (l) { var p = { PARENT_UID: 'REPLACED:' + l.PARENT_UID }; t.update(l.LINE_UID, p); });
    lines.forEach(function (l, i) {
      var row = { LINE_UID: Ids.ulid(), PARENT_UID: rec.RECORD_UID, PARENT_DOC_NO: rec.DOC_NO, LINE_NO: String(i + 1) };
      m.lines.fields.forEach(function (f) { row[U(f.key)] = l[f.key] === undefined ? '' : l[f.key]; });
      t.insert(row);
    });
  }
  function auditDetail(m, before, after) {
    var changed = [];
    m.fields.forEach(function (f) {
      var a = before ? before[U(f.key)] : '', b = after[U(f.key)];
      if (String(a || '') !== String(b || '')) changed.push(SENSITIVE_FIELDS[f.key] ? { field: f.key } : { field: f.key, from: a || '', to: b || '' });
    });
    return changed.slice(0, 40);
  }
  function guardModule(ctx, m) {
    Modules.assertPortal(ctx.user, m.portal);
    if (ctx.user.role === 'PAYROLL_APPROVER') fail('FORBIDDEN', 'The Payroll Approver approves and releases only', 403);
    if (m.systemOnly) fail('SYSTEM_ONLY', m.label + ' is written by the system only', 409);
    if (m.waiting) fail('WAITING_DECISION', m.label + ' waits for management decision ' + m.waiting + ': ' + m.waitingNote, 409);
  }

  // ---------- actions ----------
  function save(ctx, d) {
    var m = Modules.get(d.module); guardModule(ctx, m);
    var v = validate(m, d.data || {}, d.lines, false, null);
    return Platform.withLock(function () {
      var t = tbl(m), now = nowIso(), row;
      if (!d.uid) {
        var date = d.docDate && /^\d{4}-\d{2}-\d{2}$/.test(d.docDate) ? d.docDate : today();
        var own = m.ownId ? String(v.data[m.ownId] || '').trim().toUpperCase() : '';
        if (m.ownId) {
          if (!own) fail('INVALID', 'The existing ID is required', 400, { field: m.ownId });
          if (t.find(function (x) { return x.DOC_NO === own; }).length) fail('DUPLICATE_ID', own + ' already exists', 409);
        }
        row = { RECORD_UID: Ids.ulid(), DOC_NO: m.ownId ? own : Numbering.issueLocked(m.idType), FY: fyOf(date), DOC_DATE: date, RECORD_STATE: 'PENDING_RECOVERY', REVISION_NO: '0', SOURCE: 'PORTAL',
          IDEMPOTENCY_KEY: d.idemKey || '', ROW_VERSION: '1', CREATED_AT: now, CREATED_BY: ctx.user.uid, UPDATED_AT: now, UPDATED_BY: ctx.user.uid, SCHEMA_VERSION: String(MODULE_SCHEMA_VERSION),
          PROJECT_SITE: CONFIG.PROJECT_SITE, SOURCE_EVENT: d.sourceEvent ? String(d.sourceEvent) : '' };
        m.fields.forEach(function (f) { if (!f.system) row[U(f.key)] = v.data[f.key]; });
        t.insert(row); writeLines(m, row, v.lines);
        Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.create', entity: m.key, entityId: row.DOC_NO, detail: { changed: auditDetail(m, null, row) } });
        row = t.update(row.RECORD_UID, { RECORD_STATE: 'DRAFT' });
        return view(m, row, true);
      }
      var cur = t.get(d.uid); if (!cur) fail('NOT_FOUND', 'No such record', 404);
      if (Number(cur.ROW_VERSION) !== Number(d.rowVersion)) fail('VERSION_CONFLICT', 'Someone changed this record. Reload it and try again.', 409);
      var editable = cur.RECORD_STATE === 'DRAFT' || cur.RECORD_STATE === 'NEEDS_FIX' || (m.master && cur.RECORD_STATE === 'VALID');
      if (!editable) fail('NOT_EDITABLE', 'A ' + cur.RECORD_STATE + ' record cannot be changed. Cancel it and make a new one.', 409);
      var strict = m.master && cur.RECORD_STATE === 'VALID';
      v = validate(m, d.data || {}, d.lines, strict, cur);
      var p = { UPDATED_AT: now, UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(cur.ROW_VERSION) + 1) };
      m.fields.forEach(function (f) { if (!f.system) p[U(f.key)] = v.data[f.key]; });
      if (strict) p.REVISION_NO = String(Number(cur.REVISION_NO || 0) + 1);
      var merged = Object.assign({}, cur, p), changes = auditDetail(m, cur, merged);
      var out = t.update(cur.RECORD_UID, p); if (!strict) writeLines(m, out, v.lines);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.update', entity: m.key, entityId: cur.DOC_NO, detail: { state: cur.RECORD_STATE, changed: changes } });
      if (strict) Portals.afterChange(ctx, m, out, 'edit');
      return view(m, out, true);
    });
  }

  function submit(ctx, d) {
    var m = Modules.get(d.module); guardModule(ctx, m);
    return Platform.withLock(function () {
      var t = tbl(m), cur = t.get(d.uid); if (!cur) fail('NOT_FOUND', 'No such record', 404);
      if (Number(cur.ROW_VERSION) !== Number(d.rowVersion)) fail('VERSION_CONFLICT', 'Someone changed this record. Reload it and try again.', 409);
      if (cur.RECORD_STATE !== 'DRAFT' && cur.RECORD_STATE !== 'NEEDS_FIX') fail('BAD_TRANSITION', 'Only a draft can be submitted', 409);
      var data = {}; m.fields.forEach(function (f) { data[f.key] = cur[U(f.key)]; });
      var v = validate(m, data, m.lines ? linesOf(m, cur.RECORD_UID) : null, true, cur);
      var decision = Portals.check(ctx, m, cur, v);                 // portal rules: may refuse, or return { state, reason, patch, lines }
      var state = decision.state || (m.approval ? 'PENDING_APPROVAL' : 'VALID');
      var p = { RECORD_STATE: state, STATE_REASON: decision.reason || (m.approval ? 'Waiting for the approver set by the delegation of powers (' + m.approval + ')' : ''),
        UPDATED_AT: nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(cur.ROW_VERSION) + 1) };
      Object.keys(decision.patch || {}).forEach(function (k) { p[k] = decision.patch[k]; });
      var out = t.update(cur.RECORD_UID, p);
      if (decision.lines) writeLines(m, out, decision.lines);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.submit', entity: m.key, entityId: cur.DOC_NO, outcome: state === 'BLOCKED' ? 'BLOCKED' : 'OK', detail: { from: cur.RECORD_STATE, to: state, reason: p.STATE_REASON } });
      if (state === 'VALID') Portals.afterChange(ctx, m, out, 'submit');
      return view(m, out, true);
    });
  }

  function cancel(ctx, d) {
    var m = Modules.get(d.module); Modules.assertPortal(ctx.user, m.portal);
    var reason = String(d.reason || '').trim(); if (reason.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'A reason is required (at least ' + CONFIG.MIN_REASON + ' characters)', 400);
    return Platform.withLock(function () {
      var t = tbl(m), cur = t.get(d.uid); if (!cur) fail('NOT_FOUND', 'No such record', 404);
      if (Number(cur.ROW_VERSION) !== Number(d.rowVersion)) fail('VERSION_CONFLICT', 'Someone changed this record. Reload it and try again.', 409);
      if (['COMPLETED', 'CANCELLED', 'PENDING_RECOVERY'].indexOf(cur.RECORD_STATE) >= 0) fail('BAD_TRANSITION', 'A ' + cur.RECORD_STATE + ' record cannot be cancelled', 409);
      if (m.master && cur.RECORD_STATE === 'VALID') fail('BAD_TRANSITION', 'A master record is never cancelled once valid. For a person, record a Separation.', 409);
      Portals.beforeCancel(m, cur);
      var out = t.update(cur.RECORD_UID, { RECORD_STATE: 'CANCELLED', STATE_REASON: reason.slice(0, 300), UPDATED_AT: nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(cur.ROW_VERSION) + 1) });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.cancel', entity: m.key, entityId: cur.DOC_NO, detail: { from: cur.RECORD_STATE, reason: reason.slice(0, 300) } });
      return view(m, out, true);
    });
  }

  function complete(ctx, d) {
    var m = Modules.get(d.module); Modules.assertPortal(ctx.user, m.portal);
    if (!COMPLETABLE[m.key]) fail('BAD_TRANSITION', m.label + ' is not closed this way', 409);
    var note = String(d.reason || '').trim(); if (note.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'Write what was done (at least ' + CONFIG.MIN_REASON + ' characters)', 400);
    return Platform.withLock(function () {
      var t = tbl(m), cur = t.get(d.uid); if (!cur) fail('NOT_FOUND', 'No such record', 404);
      if (Number(cur.ROW_VERSION) !== Number(d.rowVersion)) fail('VERSION_CONFLICT', 'Someone changed this record. Reload it and try again.', 409);
      if (cur.RECORD_STATE !== 'VALID') fail('BAD_TRANSITION', 'Only a valid record can be closed', 409);
      var out = t.update(cur.RECORD_UID, { RECORD_STATE: 'COMPLETED', STATE_REASON: (COMPLETABLE[m.key] + ': ' + note).slice(0, 300), UPDATED_AT: nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(cur.ROW_VERSION) + 1) });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.complete', entity: m.key, entityId: cur.DOC_NO, detail: { note: note.slice(0, 300) } });
      return view(m, out, true);
    });
  }

  /** Records the system writes itself (payslips, advance recoveries): VALID at once, audited, numbered like any other. */
  function systemCreate(ctx, key, data, reason) {
    var m = MODULES[key], now = nowIso(), date = today();
    var row = { RECORD_UID: Ids.ulid(), DOC_NO: Numbering.issueLocked(m.idType), FY: fyOf(date), DOC_DATE: date, RECORD_STATE: 'VALID', REVISION_NO: '0', SOURCE: 'SYSTEM', ROW_VERSION: '1',
      CREATED_AT: now, CREATED_BY: ctx.user.uid, UPDATED_AT: now, UPDATED_BY: ctx.user.uid, SCHEMA_VERSION: String(MODULE_SCHEMA_VERSION), PROJECT_SITE: CONFIG.PROJECT_SITE, STATE_REASON: reason || '' };
    m.fields.forEach(function (f) { row[U(f.key)] = data[f.key] === undefined ? '' : String(data[f.key]); });
    tbl(m).insert(row);
    Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.system', entity: m.key, entityId: row.DOC_NO, detail: { reason: reason || '' } });
    return row;
  }
  /** Approve or send back (P7: the MD; P2: the Payroll Approver). The maker or last editor can never approve their own record. */
  function decide(ctx, d, approve) {
    var m = Modules.get(d.module), auth = APPROVAL_AUTHORITY[m.key];
    if (!auth) fail('NO_APPROVAL', m.label + ' does not need approval', 409);
    if (auth.roles.indexOf(ctx.user.role) < 0) fail('FORBIDDEN', 'Only ' + auth.roles.join(' or ') + ' can decide ' + m.label.toLowerCase() + ' (' + auth.decision + ')', 403);
    var reason = String(d.reason || '').trim();
    if (!approve && reason.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'Say what must be fixed (at least ' + CONFIG.MIN_REASON + ' characters)', 400);
    return Platform.withLock(function () {
      var t = tbl(m), cur = t.get(d.uid); if (!cur) fail('NOT_FOUND', 'No such record', 404);
      if (Number(cur.ROW_VERSION) !== Number(d.rowVersion)) fail('VERSION_CONFLICT', 'Someone changed this record. Reload it and try again.', 409);
      if (cur.RECORD_STATE !== 'PENDING_APPROVAL') fail('BAD_TRANSITION', 'Only a record waiting for approval can be decided', 409);
      if (cur.CREATED_BY === ctx.user.uid || cur.UPDATED_BY === ctx.user.uid) fail('MAKER_CHECKER', 'You made or submitted this record, so you cannot approve it', 403);
      if (approve) Portals.beforeApprove(ctx, m, cur);
      var p = { RECORD_STATE: approve ? 'APPROVED' : 'NEEDS_FIX', STATE_REASON: approve ? ('Approved by ' + ctx.user.uid + ' (' + auth.decision + ')' + (reason ? ': ' + reason.slice(0, 200) : '')) : ('Sent back by ' + ctx.user.uid + ': ' + reason.slice(0, 250)),
        UPDATED_AT: nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(cur.ROW_VERSION) + 1) };
      var out = t.update(cur.RECORD_UID, p);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: approve ? 'rec.approve' : 'rec.sendBack', entity: m.key, entityId: cur.DOC_NO, detail: { authority: auth.decision, reason: reason.slice(0, 300) } });
      if (approve) Portals.afterChange(ctx, m, out, 'approve');
      return view(m, out, true);
    });
  }
  function approvalsWaiting(ctx) {
    var out = [];
    Object.keys(APPROVAL_AUTHORITY).forEach(function (k) {
      var a = APPROVAL_AUTHORITY[k], m = MODULES[k]; if (!m || a.roles.indexOf(ctx.user.role) < 0) return;
      tbl(m).find(function (r) { return r.RECORD_STATE === 'PENDING_APPROVAL'; }).forEach(function (r) { var v = view(m, r, false); v.label = m.label; v.portal = m.portal; v.mine = r.CREATED_BY === ctx.user.uid || r.UPDATED_BY === ctx.user.uid; out.push(v); });
    });
    return out.sort(function (a, b) { return a.updatedAt < b.updatedAt ? -1 : 1; });
  }
  function list(ctx, d) {
    var m = Modules.get(d.module); Modules.assertPortal(ctx.user, m.portal);
    if (m.waiting) return [];
    var q = String(d.q || '').trim().toLowerCase(), state = d.state || '', limit = Math.min(Number(d.limit) || 200, 1000);
    var rows = tbl(m).find(function (r) { return r.RECORD_STATE !== 'PENDING_RECOVERY' || ctx.user.role === 'ADMIN'; });
    if (state) rows = rows.filter(function (r) { return r.RECORD_STATE === state; });
    if (q) rows = rows.filter(function (r) { return JSON.stringify(r).toLowerCase().indexOf(q) >= 0; });
    return rows.slice(-limit).reverse().map(function (r) { return view(m, r, false); });
  }
  function get(ctx, d) {
    var m = Modules.get(d.module); Modules.assertPortal(ctx.user, m.portal);
    var r = find(m, d.uid || d.docNo), o = view(m, r, true);
    o.history = Platform.store().table('AUDIT_LOG').find(function (a) { return a.entityId === r.DOC_NO && a.entity === m.key; })
      .map(function (a) { return { seq: a.seq, ts: a.ts, actor: a.actor, action: a.action, outcome: a.outcome }; });
    o.extra = Portals.extra(m, r);
    return o;
  }
  return { systemCreate: systemCreate, save: save, submit: submit, cancel: cancel, complete: complete, decide: decide, approvalsWaiting: approvalsWaiting, list: list, get: get, view: view, linesOf: linesOf, byDocNo: byDocNo, live: live, today: today, nowIso: nowIso, tbl: tbl };
})();
