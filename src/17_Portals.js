/**
 * Portal rules and hand-overs (documents 04 and 11). Only approved rules are coded here:
 *  - Gate: a person is admitted only with an ACTIVE HR record and a valid safety clearance, both received from HR and Safety
 *    (H01, H02) into the Gate's own copy; otherwise the entry is BLOCKED with PENDING CLEARANCE. Exit closes the entry.
 *  - HR: a Separation sets the person EXITED and tells Gate (H01), Payroll (H08) and Store (H13). Joining starts an ID card issue.
 *  - Store: stock = accepted GRN - issues + good returns (+ approved adjustments); an issue may not exceed stock; an item whose
 *    inspection is overdue or failed cannot be issued.
 *  - Operations: only people inside the gate and cleared, and only equipment with a valid inspection, can be deployed.
 *  - No record that is BLOCKED or NEEDS_FIX sends a hand-over; hand-overs are written in the same locked step as the record.
 */
var AUTO_APPLY = { H01: 1, H02: 1, H07: 1 };       // the receiver's copy is updated on delivery (validity lists and attendance events)

var Portals = (function () {
  var U = function (k) { return String(k).toUpperCase(); };
  function val(row, k) { return row[U(k)]; }
  function pstore(p) { return Platform.portalStore(p); }

  // ---------- Gate ----------
  var Gate = {
    validity: function (person) { return pstore('GT').table('PERSON_VALIDITY').get(person); },
    clearanceProblems: function (person) {
      var v = Gate.validity(person), t = Records.today(), out = [];
      if (!v) return ['no HR record received for ' + person];
      if (v.HR_STATUS !== 'ACTIVE') out.push('HR status is ' + (v.HR_STATUS || 'unknown'));
      if (v.HR_VALID_TO && v.HR_VALID_TO < t) out.push('HR validity ended on ' + v.HR_VALID_TO);
      if (!v.SAFETY_VALID_TO) out.push('no safety clearance received');
      else if (v.SAFETY_VALID_TO < t) out.push('safety clearance ended on ' + v.SAFETY_VALID_TO);
      return out;
    },
    openEntry: function (person) { return Records.tbl(MODULES['GT-IN']).find(function (r) { return r.PERSON === person && r.RECORD_STATE === 'VALID'; })[0] || null; },
    muster: function () {
      var t = function (k) { return Records.tbl(MODULES[k]).find(function (r) { return r.RECORD_STATE === 'VALID'; }); };
      return {
        people: t('GT-IN').map(function (r) { var v = Gate.validity(r.PERSON) || {}; return { ref: r.DOC_NO, person: r.PERSON, name: v.NAME || '', since: r.CREATED_AT, area: r.AREA, problems: Gate.clearanceProblems(r.PERSON) }; }),
        visitors: t('GT-VIS').map(function (r) { return { ref: r.DOC_NO, name: r.VISITOR_NAME, host: r.HOST, since: r.CREATED_AT, expectedExit: r.EXPECTED_EXIT }; }),
        vehicles: t('GT-VEH').map(function (r) { return { ref: r.DOC_NO, vehicle: r.VEHICLE_NO, driver: r.DRIVER_NAME, since: r.CREATED_AT }; }),
        rgpOpen: t('GT-RGP').map(function (r) { return { ref: r.DOC_NO, party: r.PARTY, expectedReturn: r.EXPECTED_RETURN, overdue: r.EXPECTED_RETURN < Records.today() }; })
      };
    }
  };

  // ---------- Store ----------
  var Store = {
    items: function () { return Records.tbl(MODULES.ITM).find(function (r) { return Records.live(r); }); },
    movements: function () {
      var mv = {};
      function add(item, k, q) { var o = mv[item] || (mv[item] = { received: 0, issued: 0, challan: 0, returned: 0, adjusted: 0 }); o[k] += q; }
      [['ST-GRN', 'received', 'qty_accepted', null], ['ST-ISS', 'issued', 'qty', null], ['ST-RET', 'returned', 'qty', 'GOOD'], ['ST-ADJ', 'adjusted', 'qty_change', 'APPROVED'], ['ST-CHL', 'challan', 'qty', 'APPROVED']].forEach(function (s) {
        var m = MODULES[s[0]];
        Records.tbl(m).find(function (r) { return s[3] === 'APPROVED' ? (r.RECORD_STATE === 'APPROVED' || r.RECORD_STATE === 'COMPLETED') : Records.live(r); }).forEach(function (r) {
          Records.linesOf(m, r.RECORD_UID).forEach(function (l) { if (s[3] === 'GOOD' && l.condition !== 'GOOD') return; if (s[0] === 'ST-CHL' && !/^BHLS-ITM-/.test(l.item || '')) return; add(l.item, s[1], Number(l[s[2]]) || 0); });
        });
      });
      return mv;
    },
    available: function (mv, item) { var o = mv[item] || { received: 0, issued: 0, challan: 0, returned: 0, adjusted: 0 }; return o.received - o.issued - o.challan + o.returned + o.adjusted; },
    inspection: function (item) {
      var rows = Records.tbl(MODULES['ST-INS']).find(function (r) { return r.ITEM === item && Records.live(r); }).sort(function (a, b) { return a.INSPECTION_DATE < b.INSPECTION_DATE ? -1 : 1; });
      if (!rows.length) return null;
      var last = rows[rows.length - 1];
      return { ref: last.DOC_NO, result: last.RESULT, nextDue: last.NEXT_DUE, ok: last.RESULT === 'PASS' && last.NEXT_DUE >= Records.today() };
    },
    /** Tool status from issues and returns: AVAILABLE, ISSUED, DAMAGED or MISSING; plus allocation and inspection. */
    toolStatus: function () {
      var iss = Records.tbl(MODULES['ST-TIS']).find(function (r) { return Records.live(r); }), ret = Records.tbl(MODULES['ST-TRN']).find(function (r) { return Records.live(r); });
      var alloc = Records.tbl(MODULES['ST-TAL']).find(function (r) { return Records.live(r); });
      return Records.tbl(MODULES.TOOL).find(function (r) { return Records.live(r); }).map(function (t) {
        var open = iss.filter(function (x) { return x.TOOL === t.DOC_NO && x.RECORD_STATE === 'VALID'; })[0];
        var rets = ret.filter(function (x) { var i = Records.byDocNo('ST-TIS', x.ISSUE_REF); return i && i.TOOL === t.DOC_NO; }).sort(function (a, b) { return a.CREATED_AT < b.CREATED_AT ? -1 : 1; });
        var last = rets[rets.length - 1], al = alloc.filter(function (x) { return x.TOOL === t.DOC_NO; }).sort(function (a, b) { return a.FROM_DATE < b.FROM_DATE ? -1 : 1; }).pop();
        var status = open ? 'ISSUED' : (last && last.CONDITION !== 'GOOD' ? last.CONDITION : 'AVAILABLE');
        return { tool: t.DOC_NO, name: t.NAME, category: t.CATEGORY, qty: t.QTY, location: t.LOCATION, picture: t.PICTURE || '', status: status, issuedTo: open ? open.ISSUED_TO : '', issueRef: open ? open.DOC_NO : '', since: open ? open.CREATED_AT : '',
          allocatedTo: al ? (al.ALLOCATED_TO || al.AREA) : '', inspection: Store.inspection(t.DOC_NO) };
      });
    },
    stock: function () {
      var mv = Store.movements();
      return Store.items().map(function (r) {
        var o = mv[r.DOC_NO] || { received: 0, issued: 0, challan: 0, returned: 0, adjusted: 0 }, avail = Store.available(mv, r.DOC_NO), min = r.MIN_STOCK === '' ? null : Number(r.MIN_STOCK);
        return { item: r.DOC_NO, name: r.NAME, category: r.CATEGORY, unit: r.UNIT, received: o.received, issued: o.issued, challan: o.challan, returned: o.returned, adjusted: o.adjusted, available: avail,
          minStock: min, belowMin: min !== null && avail < min, inspection: Store.inspection(r.DOC_NO) };
      });
    }
  };

  // ---------- submit checks ----------
  function check(ctx, m, cur, v) {
    var d = v.data;
    switch (m.key) {
      case 'GT-IN': {
        if (Gate.openEntry(d.person)) fail('ALREADY_INSIDE', d.person + ' is already inside. Record the exit first.', 409);
        var probs = Gate.clearanceProblems(d.person);
        if (probs.length) return { state: 'BLOCKED', reason: 'PENDING CLEARANCE: ' + probs.join('; ') + '. Entry not allowed.' };
        return {};
      }
      case 'ST-ISS': {
        var mv = Store.movements(), need = {};
        v.lines.forEach(function (l) { need[l.item] = (need[l.item] || 0) + Number(l.qty); });
        Object.keys(need).forEach(function (item) {
          var avail = Store.available(mv, item); if (need[item] > avail) fail('NOT_ENOUGH_STOCK', item + ': only ' + avail + ' available, ' + need[item] + ' asked', 409);
          var ins = Store.inspection(item); if (ins && !ins.ok) fail('INSPECTION_DUE', item + ' cannot be issued: inspection ' + (ins.result === 'FAIL' ? 'failed' : 'overdue since ' + ins.nextDue) + ' (' + ins.ref + ')', 409);
        });
        return {};
      }
      case 'PY-RUN': return Payroll.checkRun(ctx, d);
      case 'PY-PAY': return Payroll.checkPay(ctx, d, v.lines);
      case 'ST-TIS': {
        var ts = Store.toolStatus().filter(function (x) { return x.tool === d.tool; })[0];
        if (ts && ts.status === 'ISSUED') fail('TOOL_OUT', d.tool + ' is already issued (' + ts.issueRef + ' to ' + ts.issuedTo + ')', 409);
        if (ts && ts.status === 'MISSING') fail('TOOL_MISSING', d.tool + ' is recorded as missing', 409);
        var ti = Store.inspection(d.tool); if (ti && !ti.ok) fail('INSPECTION_DUE', d.tool + ' cannot be issued: inspection ' + (ti.result === 'FAIL' ? 'failed' : 'overdue since ' + ti.nextDue) + ' (' + ti.ref + ')', 409);
        return {};
      }
      case 'GT-MOUT': {
        var ib = pstore('GT').table('INBOX').find(function (x) { return x.CODE === 'H04' && x.SOURCE_REF === String(d.challan_ref).toUpperCase(); })[0];
        if (!ib) fail('NO_CLEARANCE', d.challan_ref + ' has not been approved and handed over by Store. Material cannot leave.', 409);
        if (ib.STATUS === 'RETURNED') fail('NO_CLEARANCE', d.challan_ref + ' was returned: ' + ib.REASON, 409);
        if (Records.tbl(MODULES['GT-MOUT']).find(function (x) { return x.CHALLAN_REF === String(d.challan_ref).toUpperCase() && Records.live(x); }).length) fail('ALREADY_OUT', d.challan_ref + ' has already gone out', 409);
        return {};
      }
      case 'ST-GRN':
        v.lines.forEach(function (l, i) { if (Number(l.qty_accepted) > Number(l.qty_received)) fail('INVALID', 'Line ' + (i + 1) + ': accepted cannot be more than received', 400); });
        return {};
      case 'ST-RET': {
        var iss = Records.byDocNo('ST-ISS', d.issue_ref), issued = {};
        Records.linesOf(MODULES['ST-ISS'], iss.RECORD_UID).forEach(function (l) { issued[l.item] = (issued[l.item] || 0) + Number(l.qty); });
        v.lines.forEach(function (l, i) { if (!issued[l.item]) fail('INVALID', 'Line ' + (i + 1) + ': ' + l.item + ' was not on issue ' + d.issue_ref, 400); });
        return {};
      }
      case 'ST-REC': {
        var mv2 = Store.movements();
        return { lines: v.lines.map(function (l) { var led = Store.available(mv2, l.item); return Object.assign({}, l, { ledger_qty: String(led), difference: String(Number(l.physical_qty) - led) }); }) };
      }
      case 'OP-MD': {
        if (!Gate.openEntry(d.person)) fail('NOT_INSIDE', d.person + ' is not inside the gate. Only people inside and cleared can be deployed.', 409);
        var pr = Gate.clearanceProblems(d.person); if (pr.length) fail('NOT_CLEARED', d.person + ': ' + pr.join('; '), 409);
        return {};
      }
      case 'OP-ED': {
        var ins2 = Store.inspection(String(d.item).toUpperCase());
        if (!ins2) fail('NO_INSPECTION', d.item + ' has no inspection record in Store. Only equipment with a valid inspection can be deployed.', 409);
        if (!ins2.ok) fail('INSPECTION_DUE', d.item + ': inspection ' + (ins2.result === 'FAIL' ? 'failed' : 'overdue since ' + ins2.nextDue), 409);
        return {};
      }
      case 'PU-CS': {
        var q = Records.byDocNo('PU-QTN', d.recommended); if (!q || q.RFQ_REF !== d.rfq_ref) fail('INVALID', d.recommended + ' is not a quotation for ' + d.rfq_ref, 400);
        return {};
      }
      case 'HR-SEP': {
        var pm = personMaster(d.person); if (!pm || !Records.live(pm.row)) fail('INVALID', d.person + ' is not a valid employee or labour record', 400);
        if (pm.row.EMPLOYMENT_STATUS === 'EXITED') fail('INVALID', d.person + ' has already exited', 409);
        return {};
      }
      case 'HR-IDC': {
        var e = Records.byDocNo('EMP', d.person);
        if (['NEW', 'REPRINT', 'REPLACED'].indexOf(d.issue_type) >= 0 && e.EMPLOYMENT_STATUS !== 'ACTIVE') fail('INVALID', 'A card is issued only to an ACTIVE employee', 409);
        return {};
      }
      case 'HR-DOC': case 'HR-TRN': case 'SF-PPE': case 'SF-TRN':
        if (m.portal === 'HR') { var pm2 = personMaster(d.person); if (!pm2 || !Records.live(pm2.row)) fail('INVALID', d.person + ' is not a valid employee or labour record', 400); }
        return {};
    }
    return {};
  }
  function personMaster(id) { var k = /^BHLS-EMP-/.test(id) ? 'EMP' : /^BHLS-LAB-/.test(id) ? 'LAB' : null; if (!k) return null; var r = Records.byDocNo(k, id); return r ? { key: k, row: r } : null; }

  // ---------- after a record becomes VALID (or a valid master is changed) ----------
  function afterChange(ctx, m, row, kind) {
    if (m.key === 'HR-SEP') {
      var pm = personMaster(row.PERSON), t = Records.tbl(MODULES[pm.key]);
      t.update(pm.row.RECORD_UID, { EMPLOYMENT_STATUS: 'EXITED', UPDATED_AT: Records.nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(pm.row.ROW_VERSION) + 1), REVISION_NO: String(Number(pm.row.REVISION_NO || 0) + 1) });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'rec.update', entity: pm.key, entityId: row.PERSON, detail: { changed: [{ field: 'employment_status', from: 'ACTIVE', to: 'EXITED' }], by: row.DOC_NO } });
    }
    if (m.key === 'GT-OUT') {
      ['GT-IN', 'GT-VIS', 'GT-VEH'].forEach(function (k) {
        var e = Records.byDocNo(k, row.ENTRY_REF); if (!e) return;
        Records.tbl(MODULES[k]).update(e.RECORD_UID, { RECORD_STATE: 'COMPLETED', STATE_REASON: 'Exit ' + row.DOC_NO + ' at ' + row.CREATED_AT, UPDATED_AT: Records.nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(e.ROW_VERSION) + 1) });
      });
    }
    if (kind === 'approve' && m.key === 'PY-RUN') Payroll.issuePayslips(ctx, row);
    if (kind === 'approve' && m.key === 'PY-PAY') Payroll.markPaid(ctx, row);
    if (m.key === 'ST-TRN') {
      var ti = Records.byDocNo('ST-TIS', row.ISSUE_REF);
      if (ti) Records.tbl(MODULES['ST-TIS']).update(ti.RECORD_UID, { RECORD_STATE: 'COMPLETED', STATE_REASON: 'Returned ' + row.DOC_NO + ' (' + row.CONDITION + ')', UPDATED_AT: Records.nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(ti.ROW_VERSION) + 1) });
    }
    if (m.key === 'GT-MOUT') {
      var ib = pstore('GT').table('INBOX').find(function (x) { return x.CODE === 'H04' && x.SOURCE_REF === row.CHALLAN_REF; })[0];
      if (ib && ib.STATUS === 'WAITING') acceptFromRecord(ctx, 'GT', ib.EVENT_ID, row.DOC_NO);
    }
    if (m.key === 'HR-JN') {          // joining triggers the ID card issue (document 04): a draft is prepared for HR to check and submit
      Records.save(ctx, { module: 'HR-IDC', data: { person: row.PERSON, issue_type: 'NEW', remarks: 'From joining ' + row.DOC_NO } });
    }
    (m.handovers || []).forEach(function (h) {
      if (h.on.indexOf(kind) < 0) return;
      if (h.when === 'person') { if (!/^BHLS-GT-IN-/.test(row.ENTRY_REF)) return; }
      else if (h.when && !val(row, h.when)) return;
      var payload = payloadFor(h.code, m, row);
      Events.publish('handover.' + h.code, m.key, row.DOC_NO, payload, { fromPortal: m.portal, toPortal: h.to, sourceRef: row.DOC_NO, idemKey: row.DOC_NO + ':' + h.code + ':' + row.ROW_VERSION, actor: ctx.user.uid });
    });
    if (row.SOURCE_EVENT) acceptFromRecord(ctx, m.portal, row.SOURCE_EVENT, row.DOC_NO);
    flush();
  }
  function beforeApprove(ctx, m, cur) {
    if (m.key === 'PY-RUN') Payroll.recheckRun(cur);
    if (m.key === 'ST-CHL') {
      var mv = Store.movements(), need = {};
      Records.linesOf(m, cur.RECORD_UID).forEach(function (l) { if (/^BHLS-ITM-/.test(l.item || '')) need[l.item] = (need[l.item] || 0) + Number(l.qty); });
      Object.keys(need).forEach(function (it) { var a = Store.available(mv, it); if (need[it] > a) fail('NOT_ENOUGH_STOCK', it + ': only ' + a + ' available', 409); });
    }
  }
  function beforeCancel(m, cur) {
    if (m.key === 'ST-GRN' && cur.RECORD_STATE === 'VALID') {
      var mv = Store.movements(), lines = Records.linesOf(m, cur.RECORD_UID);
      lines.forEach(function (l) { if (Store.available(mv, l.item) - Number(l.qty_accepted) < 0) fail('STOCK_IN_USE', 'Cancelling would make ' + l.item + ' stock negative. Return or adjust first.', 409); });
    }
  }
  function linesPlain(m, row) { return m.lines ? Records.linesOf(m, row.RECORD_UID) : []; }
  function payloadFor(code, m, row) {
    switch (code) {
      case 'H01':
        if (m.key === 'HR-SEP') { var pm = personMaster(row.PERSON); return { personId: row.PERSON, name: pm.row.FULL_NAME, kind: pm.key, status: 'EXITED', validTo: '', ref: row.DOC_NO }; }
        return { personId: row.DOC_NO, name: row.FULL_NAME, kind: m.key, status: row.EMPLOYMENT_STATUS, validTo: m.key === 'LAB' ? row.VALID_TO : '', ref: row.DOC_NO };
      case 'H02': return { personId: row.PERSON, training: row.TRAINING, validTo: row.VALID_TO, ref: row.DOC_NO };
      case 'H03': return { gateRef: row.DOC_NO, party: row.PARTY, challanNo: row.CHALLAN_NO, poRef: row.PO_REF, vehicleNo: row.VEHICLE_NO, lines: linesPlain(m, row) };
      case 'H04': return { challanRef: row.DOC_NO, party: row.PARTY, vehicleNo: row.VEHICLE_NO, kind: row.KIND, expectedBack: row.EXPECTED_BACK, lines: linesPlain(m, row) };
      case 'H05': return { poRef: row.DOC_NO, vendor: row.VENDOR, deliveryDue: row.DELIVERY_DUE, lines: linesPlain(m, row) };
      case 'H06': return { grnRef: row.DOC_NO, poRef: row.PO_REF, lines: linesPlain(m, row) };
      case 'H07':
        if (m.key === 'GT-IN') return { personId: row.PERSON, direction: 'IN', ts: row.CREATED_AT, visitRef: row.DOC_NO };
        var e = Records.byDocNo('GT-IN', row.ENTRY_REF); return { personId: e ? e.PERSON : '', direction: 'OUT', ts: row.CREATED_AT, visitRef: row.ENTRY_REF };
      case 'H08': if (m.key === 'HR-LV') return { kind: 'LEAVE', personId: row.PERSON, leaveType: row.LEAVE_TYPE, from: row.FROM_DATE, to: row.TO_DATE, ref: row.DOC_NO };
        if (m.key === 'HR-JN') { var je = Records.byDocNo('EMP', row.PERSON) || {}; return { kind: 'JOINING', personId: row.PERSON, name: je.FULL_NAME || '', designation: je.DESIGNATION || '', department: je.DEPARTMENT || '', category: je.CATEGORY || '', date: row.JOINING_DATE, ref: row.DOC_NO }; }
        return m.key === 'HR-JN' ? {} : { kind: 'SEPARATION', personId: row.PERSON, date: row.LAST_WORKING_DAY, ref: row.DOC_NO };
      case 'H09': return { personId: row.PERSON, joiningDate: row.JOINING_DATE, ref: row.DOC_NO };
      case 'H10': return { mrRef: row.DOC_NO, woRef: row.WO_REF, requiredBy: row.REQUIRED_BY, lines: linesPlain(m, row) };
      case 'H11': return { issueRef: row.DOC_NO, mrRef: row.MR_REF, lines: linesPlain(m, row) };
      case 'H12': return m.key === 'SF-PTW' ? { kind: 'PERMIT', ref: row.DOC_NO, jtrwfPermitNo: row.JTRWF_PERMIT_NO, area: row.AREA, woRef: row.WO_REF, validFrom: row.VALID_FROM, validTo: row.VALID_TO }
        : { kind: 'INCIDENT', ref: row.DOC_NO, area: row.AREA, occurredAt: row.OCCURRED_AT, description: row.DESCRIPTION };
      case 'H13': return { personId: row.PERSON, date: row.LAST_WORKING_DAY, ref: row.DOC_NO };
      case 'H15': return { toolId: row.TOOL_ID, direction: row.DIRECTION, person: row.PERSON, ref: row.DOC_NO };
    }
    return { ref: row.DOC_NO };
  }

  // ---------- delivery into the receiver's Inbox ----------
  function inboxRow(e) {
    var code = String(e.type).replace('handover.', '');
    var t = pstore(e.toPortal).table('INBOX');
    if (!t.get(e.id)) t.insert({ EVENT_ID: e.id, CODE: code, TYPE: e.type, FROM_PORTAL: e.fromPortal, SOURCE_REF: e.sourceRef, PAYLOAD: JSON.stringify(e.payload), RECEIVED_AT: Records.nowIso(), STATUS: AUTO_APPLY[code] ? 'APPLIED' : 'WAITING' });
    return code;
  }
  function upsert(t, key, patch) { var r = t.get(key); if (r) t.update(key, patch); else { var o = {}; o[t.pkName] = key; Object.keys(patch).forEach(function (k) { o[k] = patch[k]; }); t.insert(o); } }
  var HANDLERS = {};
  ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10', 'H11', 'H12', 'H13', 'H14', 'H15'].forEach(function (c) {
    HANDLERS['handover.' + c] = function (e) {
      inboxRow(e);
      var p = e.payload;
      if (c === 'H01') upsert(pstore('GT').table('PERSON_VALIDITY'), p.personId, { NAME: p.name, KIND: p.kind, HR_STATUS: p.status, HR_VALID_TO: p.validTo || '', HR_REF: p.ref, UPDATED_AT: Records.nowIso() });
      if (c === 'H02') upsert(pstore('GT').table('PERSON_VALIDITY'), p.personId, { SAFETY_TRAINING: p.training, SAFETY_VALID_TO: p.validTo, SAFETY_REF: p.ref, UPDATED_AT: Records.nowIso() });
      if (c === 'H07') { var t = pstore('PY').table('ATTENDANCE_EVENTS'); if (!t.get(e.id)) t.insert({ EVENT_ID: e.id, PERSON_ID: p.personId, DIRECTION: p.direction, TS: p.ts, VISIT_REF: p.visitRef, RECEIVED_AT: Records.nowIso() }); }
    };
  });
  /** Deliver everything due, then mark the automatically applied hand-overs as acknowledged by the system. */
  function flush() {
    var r = Events.deliver(HANDLERS, 100);
    Platform.store().table('EVENTS').find(function (e) { return e.status === 'DELIVERED' && AUTO_APPLY[String(e.type).replace('handover.', '')]; })
      .forEach(function (e) { Events.acknowledge('SYSTEM', e.id, ''); });
    return r;
  }

  // ---------- Inbox ----------
  function inboxList(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p);
    var rows = pstore(p).table('INBOX').all();
    if (d.status) rows = rows.filter(function (r) { return r.STATUS === d.status; });
    return rows.reverse().slice(0, 300).map(function (r) {
      return { eventId: r.EVENT_ID, code: r.CODE, from: r.FROM_PORTAL, sourceRef: r.SOURCE_REF, payload: JSON.parse(r.PAYLOAD || '{}'), receivedAt: r.RECEIVED_AT, status: r.STATUS, resultRef: r.RESULT_REF, reason: r.REASON, doneBy: r.DONE_BY, doneAt: r.DONE_AT };
    });
  }
  function inboxUpdate(p, eventId, patch) { var t = pstore(p).table('INBOX'); if (!t.get(eventId)) fail('NOT_FOUND', 'Not in this Inbox', 404); t.update(eventId, patch); }
  function inboxAccept(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p);
    return Platform.withLock(function () {
      var row = pstore(p).table('INBOX').get(d.eventId); if (!row) fail('NOT_FOUND', 'Not in this Inbox', 404);
      if (row.STATUS !== 'WAITING') fail('BAD_STATE', 'Already ' + row.STATUS, 409);
      var ref = String(d.resultRef || '').trim().toUpperCase();
      Events.acknowledge(ctx.user.uid, d.eventId, ref);
      inboxUpdate(p, d.eventId, { STATUS: 'ACCEPTED', RESULT_REF: ref, DONE_BY: ctx.user.uid, DONE_AT: Records.nowIso() });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'inbox.accept', entity: 'EVENT', entityId: d.eventId, detail: { code: row.CODE, source: row.SOURCE_REF, result: ref } });
      return { eventId: d.eventId, status: 'ACCEPTED' };
    });
  }
  function inboxReturn(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p);
    var reason = String(d.reason || '').trim(); if (reason.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'A reason is required', 400);
    return Platform.withLock(function () {
      var row = pstore(p).table('INBOX').get(d.eventId); if (!row) fail('NOT_FOUND', 'Not in this Inbox', 404);
      if (row.STATUS !== 'WAITING') fail('BAD_STATE', 'Already ' + row.STATUS, 409);
      Events.returnEvent(ctx.user.uid, d.eventId, reason);
      inboxUpdate(p, d.eventId, { STATUS: 'RETURNED', REASON: reason.slice(0, 300), DONE_BY: ctx.user.uid, DONE_AT: Records.nowIso() });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'inbox.return', entity: 'EVENT', entityId: d.eventId, detail: { code: row.CODE, source: row.SOURCE_REF, reason: reason.slice(0, 300) } });
      return { eventId: d.eventId, status: 'RETURNED' };
    });
  }
  /** A record made from an Inbox item accepts that item when it becomes valid (the trace then follows on to the new record). */
  function acceptFromRecord(ctx, p, eventId, docNo) {
    var row = pstore(p).table('INBOX').get(eventId); if (!row || row.STATUS !== 'WAITING') return;
    Events.acknowledge(ctx.user.uid, eventId, docNo);
    inboxUpdate(p, eventId, { STATUS: 'ACCEPTED', RESULT_REF: docNo, DONE_BY: ctx.user.uid, DONE_AT: Records.nowIso() });
  }

  // ---------- views ----------
  function extra(m, r) {
    var out = { handovers: Platform.store().table('EVENTS').find(function (e) { return e.sourceRef === r.DOC_NO; }).map(function (e) { return { code: String(e.type).replace('handover.', ''), to: e.toPortal, status: e.status, error: e.lastError }; }) };
    if (m.totals) out.totals = totals(m, r);
    if (m.scored) { var sc = ['price', 'quality', 'delivery', 'documents', 'service'].map(function (k) { return Number(r[U(k)]) || 0; }); out.score = Math.round(sc.reduce(function (a, b) { return a + b; }, 0) / sc.length * 100) / 100; }
    if (m.key === 'GT-MOUT') { var ib = pstore('GT').table('INBOX').find(function (x) { return x.CODE === 'H04' && x.SOURCE_REF === r.CHALLAN_REF; })[0]; out.challan = ib ? JSON.parse(ib.PAYLOAD || '{}') : null; }
    if (m.key === 'PU-PO') { var v = Records.byDocNo('VEN', r.VENDOR); out.vendor = v ? { name: v.NAME, address: v.ADDRESS, gstin: v.GSTIN } : null; }
    if (m.key === 'TOOL') { var tsx = Store.toolStatus().filter(function (x) { return x.tool === r.DOC_NO; })[0]; out.tool = tsx || null; }
    if (m.key === 'GT-IN' || m.key === 'OP-MD') out.clearance = Gate.clearanceProblems(r.PERSON);
    if (m.key === 'HR-IDC') { var e = Records.byDocNo('EMP', r.PERSON); out.card = e ? { id: e.DOC_NO, name: e.FULL_NAME, designation: e.DESIGNATION, department: e.DEPARTMENT, status: e.EMPLOYMENT_STATUS } : null; }
    if (m.key === 'PU-CS') {
      out.compare = Records.tbl(MODULES['PU-QTN']).find(function (q) { return q.RFQ_REF === r.RFQ_REF && Records.live(q); })
        .map(function (q) { return { ref: q.DOC_NO, vendor: q.VENDOR, totals: totals(MODULES['PU-QTN'], q) }; });
    }
    return out;
  }
  function totals(m, r) {
    var sub = 0, gst = 0;
    Records.linesOf(m, r.RECORD_UID).forEach(function (l) { var v = (Number(l.qty) || 0) * (Number(l.rate) || 0); sub += v; gst += v * (Number(l.gst_pct) || 0) / 100; });
    var fr = Number(r.FREIGHT) || 0, round = function (x) { return Math.round(x * 100) / 100; };
    return { subTotal: round(sub), gst: round(gst), freight: round(fr), total: round(sub + gst + fr) };
  }
  function expiring(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p); var t = Records.today(), out = [];
    Modules.forPortal(p).forEach(function (m) {
      if (!m.expiry || m.waiting) return;
      Records.tbl(m).find(function (r) { return r.RECORD_STATE === 'VALID' && r[U(m.expiry)]; }).forEach(function (r) {
        var due = String(r[U(m.expiry)]).slice(0, 10), days = Math.round((Date.parse(due) - Date.parse(t)) / 86400000);
        out.push({ module: m.key, label: m.label, ref: r.DOC_NO, due: due, days: days, expired: days < 0, title: r[U(m.title)] || '' });
      });
    });
    return out.sort(function (a, b) { return a.days - b.days; });
  }
  function summary(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p);
    var mods = Modules.forPortal(p).map(function (m) {
      if (m.waiting) return { key: m.key, label: m.label, waiting: m.waiting, counts: {} };
      var c = {}; Records.tbl(m).all().forEach(function (r) { c[r.RECORD_STATE] = (c[r.RECORD_STATE] || 0) + 1; });
      return { key: m.key, label: m.label, waiting: '', counts: c };
    });
    var inbox = pstore(p).table('INBOX').find(function (r) { return r.STATUS === 'WAITING'; }).length;
    var out = { portal: p, title: PORTAL_TITLE[p], modules: mods, inboxWaiting: inbox, expiring: expiring(ctx, d).filter(function (x) { return x.days <= 30; }).length };
    if (p === 'GT') { var mu = Gate.muster(); out.insideNow = mu.people.length; out.visitorsInside = mu.visitors.length; out.rgpOverdue = mu.rgpOpen.filter(function (x) { return x.overdue; }).length; }
    if (p === 'ST') { var s = Store.stock(); out.items = s.length; out.belowMin = s.filter(function (x) { return x.belowMin; }).length; out.inspectionDue = s.filter(function (x) { return x.inspection && !x.inspection.ok; }).length; }
    return out;
  }
  function attendance(ctx, d) {
    Modules.assertPortal(ctx.user, 'PY');
    var from = String(d.from || '').slice(0, 10), to = String(d.to || '').slice(0, 10), days = {};
    pstore('PY').table('ATTENDANCE_EVENTS').all().forEach(function (e) {
      var day = Util.iso(Date.parse(e.TS) + 19800000).slice(0, 10); if ((from && day < from) || (to && day > to)) return;
      var k = e.PERSON_ID + '|' + day, o = days[k] || (days[k] = { person: e.PERSON_ID, date: day, firstIn: '', lastOut: '' });
      if (e.DIRECTION === 'IN' && (!o.firstIn || e.TS < o.firstIn)) o.firstIn = e.TS;
      if (e.DIRECTION === 'OUT' && (!o.lastOut || e.TS > o.lastOut)) o.lastOut = e.TS;
    });
    // proposed only (document 09): payroll treatment waits on P5 and P6
    return Object.keys(days).sort().map(function (k) { var o = days[k]; o.status = o.firstIn && o.lastOut ? 'PENDING_VERIFICATION' : 'MISSING_PUNCH'; return o; });
  }
  function indentBelowMin(ctx) {
    Modules.assertPortal(ctx.user, 'ST');
    return Platform.withLock(function () {
      var low = Store.stock().filter(function (x) { return x.belowMin; });
      if (!low.length) fail('NOTHING_BELOW_MINIMUM', 'No item is below its minimum stock', 409);
      var ref = 'BELOW-MIN-' + Records.today();
      var id = Events.publish('handover.H14', 'ITM', ref, { lines: low.map(function (x) { return { item: x.item, description: x.name, available: x.available, minStock: x.minStock, unit: x.unit }; }) },
        { fromPortal: 'ST', toPortal: 'PU', sourceRef: ref, idemKey: ref + ':H14', actor: ctx.user.uid });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'store.indentBelowMin', entity: 'EVENT', entityId: id, detail: { items: low.length } });
      flush(); return { eventId: id, items: low.length };
    });
  }
  /** P3: load the validated tool list exactly as given (IDs unchanged), quantity 0. Existing IDs are skipped, never overwritten. */
  /** TEST only, Admin only (owner 21 Dec 2026: "reset ID and rework"): the whole tool list is moved aside to an archive sheet
   *  (nothing deleted) and an empty tool list starts, so the final master list loads with its own IDs. Refused once any tool
   *  has been used anywhere (issue, allocation, return, inspection, challan, gate movement...). */
  function resetTools(ctx, d) {
    assertTestEnvironment();
    if (ctx.user.role !== 'ADMIN') fail('FORBIDDEN', 'Only Admin can reset the TEST tool list', 403);
    if (String(d.confirm || '').trim().toUpperCase() !== 'RESET TOOLS') fail('CONFIRM_REQUIRED', 'Type RESET TOOLS to confirm', 400);
    return Platform.withLock(function () {
      var ids = {}; Records.tbl(MODULES.TOOL).all().forEach(function (x) { ids[x.DOC_NO] = 1; });
      var used = [];
      function scan(p, sheet) { pstore(p).table(sheet).all().forEach(function (r) { Object.keys(r).forEach(function (c) { if (ids[String(r[c]).trim().toUpperCase()] && used.length < 20) used.push(String(r[c]) + ' in ' + sheet + (r.DOC_NO ? ' ' + r.DOC_NO : '')); }); }); }
      Modules.forPortal('ST').forEach(function (m) { if (m.key === 'TOOL') return; scan('ST', m.sheet); if (m.lines) scan('ST', m.lines.sheet); });
      scan('GT', MODULES['GT-TM'].sheet);
      if (used.length) fail('TOOLS_IN_USE', 'The tool list cannot be reset: tools are already used (' + used.slice(0, 5).join('; ') + (used.length > 5 ? '; …' : '') + ')', 409);
      var name = 'TOOLS_ARCHIVE_' + Records.nowIso().replace(/[^0-9]/g, '').slice(0, 12);
      var n = pstore('ST').archive(MODULES.TOOL.sheet, name);
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'store.resetTools', entity: 'TOOL', detail: { archived: n, archiveSheet: name, env: 'TEST' } });
      return { archived: n, archiveSheet: name };
    });
  }
  function importTools(ctx, d) {
    Modules.assertPortal(ctx.user, 'ST');
    var rows = Array.isArray(d.rows) ? d.rows : []; if (!rows.length || rows.length > 2000) fail('INVALID', 'Send 1 to 2000 tools', 400);
    function cat(v) { v = String(v || '').trim().toUpperCase(); var hit = STORE_CATEGORIES.filter(function (c) { var code = c.split(' ')[0]; return v === code || v === c.toUpperCase() || v === c.slice(code.length + 1).toUpperCase(); })[0]; return hit || ''; }
    return Platform.withLock(function () {
      var t = Records.tbl(MODULES.TOOL), have = {}, now = Records.nowIso(), add = [], refused = [], skipped = [], pics = [];
      t.all().forEach(function (x) { have[x.DOC_NO] = x; });
      rows.forEach(function (r, i) {
        var id = String(r.tool_id || '').trim().toUpperCase(), name = String(r.name || '').trim(), c = cat(r.category), pic = String(r.picture || '').trim();
        if (!id || !name) { refused.push({ row: i + 1, reason: 'tool ID and name are required' }); return; }
        if (!c) { refused.push({ row: i + 1, id: id, reason: 'category "' + r.category + '" is not one of the 8 Store categories' }); return; }
        if (pic && !PICTURE_PATH.test(pic)) { refused.push({ row: i + 1, id: id, reason: 'picture "' + pic + '" must be a site picture path like /tools/' + id + '.jpg' }); return; }
        if (have[id]) {                                   // existing tools are never changed, except an empty picture may be filled
          if (pic && have[id] !== 1 && !have[id].PICTURE && Records.live(have[id])) pics.push({ row: have[id], pic: pic });
          skipped.push(id); return;
        }
        have[id] = 1;
        add.push({ RECORD_UID: Ids.ulid(), DOC_NO: id, FY: '', DOC_DATE: Records.today(), RECORD_STATE: 'VALID', REVISION_NO: '0', LEGACY_ID: id, SOURCE: 'IMPORT', ROW_VERSION: '1', CREATED_AT: now, CREATED_BY: ctx.user.uid, UPDATED_AT: now, UPDATED_BY: ctx.user.uid,
          SCHEMA_VERSION: String(MODULE_SCHEMA_VERSION), PROJECT_SITE: CONFIG.PROJECT_SITE, TOOL_ID: id, NAME: name, CATEGORY: c, MAKE: String(r.make || ''), CAPACITY: String(r.capacity || ''), SERIAL_NO: String(r.serial_no || ''), LOCATION: String(r.location || ''), QTY: '0', REMARKS: String(r.remarks || ''), PICTURE: pic });
      });
      if (refused.length && !d.acceptPartial) return { created: 0, skipped: skipped.length, picturesAdded: 0, refused: refused, note: 'Nothing was loaded. Fix the refused rows, or load the rest with acceptPartial.' };
      t.insertMany(add);
      pics.forEach(function (p) { t.update(p.row.RECORD_UID, { PICTURE: p.pic, ROW_VERSION: String((Number(p.row.ROW_VERSION) || 0) + 1), UPDATED_AT: now, UPDATED_BY: ctx.user.uid }); });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'store.importTools', entity: 'TOOL', detail: { created: add.length, skipped: skipped.length, picturesAdded: pics.length, refused: refused.length, ids: add.map(function (x) { return x.DOC_NO; }).join(',').slice(0, 20000), pictures: pics.map(function (p) { return p.row.DOC_NO; }).join(',').slice(0, 20000) } });
      return { created: add.length, skipped: skipped.length, picturesAdded: pics.length, refused: refused };
    });
  }
  function trace(ctx, d) {
    var p = d.portal; Modules.assertPortal(ctx.user, p);
    return Handover.trace(d.query, ctx.user.role === 'ADMIN' ? null : p);
  }
  return { check: check, afterChange: afterChange, beforeCancel: beforeCancel, beforeApprove: beforeApprove, importTools: importTools, resetTools: resetTools, pstore: pstore, extra: extra, flush: flush, inboxList: inboxList, inboxAccept: inboxAccept, inboxReturn: inboxReturn,
    summary: summary, expiring: expiring, attendance: attendance, indentBelowMin: indentBelowMin, trace: trace, Gate: Gate, Store: Store, HANDLERS: HANDLERS };
})();
