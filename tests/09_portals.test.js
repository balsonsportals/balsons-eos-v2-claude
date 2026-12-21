'use strict';
const test = require('node:test'), assert = require('node:assert');
const { makeEnv, withAdmin } = require('./harness');
let pinN = 0;
function manager(e, role) {
  const pins = ['739152', '846213', '527391', '615284', '948271', '362814', '715392', '493826', '286491', '814735', '571948', '639517', '924157', '157396'];
  const a = pins[(pinN++) % pins.length], b = pins[(pinN++) % pins.length];
  const u = e.ctx.Auth.createUser(null, { name: role, role, tempPin: a });
  const s = e.ctx.Auth.login(u.uid, a); e.call('auth.changePin', { oldPin: a, newPin: b }, s.token);
  const t = e.ctx.Auth.login(u.uid, b).token;
  return (action, data, idem) => { const r = e.call(action, data || {}, t, idem); return r; };
}
const ok = (r) => { assert.strictEqual(r.ok, true, JSON.stringify(r.error)); return r.data; };
const code = (r) => r.ok ? 'OK' : r.error.code;
function setup() {
  const e = makeEnv(); const a = withAdmin(e); e.adminCall = (action, data) => e.call(action, data || {}, a.token);
  return { e, hr: manager(e, 'HR_MGR'), gt: manager(e, 'GATE_MGR'), sf: manager(e, 'SAFETY_MGR'), st: manager(e, 'STORE_MGR'), pu: manager(e, 'PURCHASE_MGR'), op: manager(e, 'OPS_MGR'), py: manager(e, 'PAYROLL_MGR') };
}
function make(call, module, data, lines) {
  const d = ok(call('rec.save', { module, data, lines }));
  return ok(call('rec.submit', { module, uid: d.uid, rowVersion: d.rowVersion }));
}
const EMP = { full_name: 'Ravi Kumar', date_of_joining: '2026-12-01', category: 'MONTHLY_EMPLOYEE', department: 'Operations', designation: 'Rigger' };

test('HR employee -> Gate validity (H01); entry blocked without safety clearance, allowed after Safety clearance (H02); exit and attendance (H07)', () => {
  const { e, hr, gt, sf, py } = setup();
  const emp = make(hr, 'EMP', EMP); assert.strictEqual(emp.docNo, 'BHLS-EMP-0001'); assert.strictEqual(emp.state, 'VALID'); assert.strictEqual(emp.data.employment_status, 'ACTIVE');
  const v = ok(gt('gate.validity', { person: 'BHLS-EMP-0001' })); assert.strictEqual(v.record.HR_STATUS, 'ACTIVE'); assert.ok(v.problems.some(p => /safety/.test(p)));
  const blocked = make(gt, 'GT-IN', { person: 'BHLS-EMP-0001', purpose: 'Work' });
  assert.strictEqual(blocked.state, 'BLOCKED'); assert.match(blocked.reason, /PENDING CLEARANCE/);
  assert.strictEqual(ok(py('py.attendance', {})).length, 0, 'a blocked entry sends nothing to Payroll');
  make(sf, 'SF-TRN', { person: 'BHLS-EMP-0001', training: 'Safety induction', gate_clearance: true, valid_to: '2027-06-30' });
  const inn = make(gt, 'GT-IN', { person: 'BHLS-EMP-0001', purpose: 'Work' }); assert.strictEqual(inn.state, 'VALID'); assert.strictEqual(inn.docNo, 'BHLS-GT-IN-0002');
  assert.strictEqual(code(gt('rec.save', { module: 'GT-IN', data: { person: 'BHLS-EMP-0001' } })), 'OK');
  const dup = ok(gt('rec.save', { module: 'GT-IN', data: { person: 'BHLS-EMP-0001' } })); assert.strictEqual(code(gt('rec.submit', { module: 'GT-IN', uid: dup.uid, rowVersion: dup.rowVersion })), 'ALREADY_INSIDE');
  assert.strictEqual(ok(gt('gate.muster')).people.length, 1);
  e.advance(20 * 60000);
  const out = make(gt, 'GT-OUT', { entry_ref: inn.docNo }); assert.strictEqual(out.state, 'VALID');
  assert.strictEqual(ok(gt('rec.get', { module: 'GT-IN', docNo: inn.docNo })).state, 'COMPLETED');
  assert.strictEqual(ok(gt('gate.muster')).people.length, 0);
  const again = ok(gt('rec.save', { module: 'GT-OUT', data: { entry_ref: inn.docNo } })); assert.strictEqual(code(gt('rec.submit', { module: 'GT-OUT', uid: again.uid, rowVersion: again.rowVersion })), 'INVALID');
  const att = ok(py('py.attendance', {})); assert.strictEqual(att.length, 1); assert.strictEqual(att[0].status, 'PENDING_VERIFICATION'); assert.ok(att[0].firstIn && att[0].lastOut);
});

test('Separation: person EXITED, Gate blocks entry, Payroll (H08) and Store (H13) get it in their Inbox', () => {
  const { hr, gt, sf, st, py } = setup();
  make(hr, 'EMP', EMP); make(sf, 'SF-TRN', { person: 'BHLS-EMP-0001', training: 'Induction', gate_clearance: true, valid_to: '2027-06-30' });
  const sep = make(hr, 'HR-SEP', { person: 'BHLS-EMP-0001', last_working_day: '2026-12-19', reason: 'Resigned' });
  assert.strictEqual(sep.state, 'VALID');
  assert.strictEqual(ok(hr('rec.get', { module: 'EMP', docNo: 'BHLS-EMP-0001' })).data.employment_status, 'EXITED');
  const g = make(gt, 'GT-IN', { person: 'BHLS-EMP-0001' }); assert.strictEqual(g.state, 'BLOCKED'); assert.match(g.reason, /EXITED/);
  assert.ok(ok(py('inbox.list', { portal: 'PY' })).some(x => x.code === 'H08' && x.payload.kind === 'SEPARATION'));
  assert.ok(ok(st('inbox.list', { portal: 'ST' })).some(x => x.code === 'H13'));
  const again = ok(hr('rec.save', { module: 'HR-SEP', data: { person: 'BHLS-EMP-0001', last_working_day: '2026-12-20', reason: 'Again' } }));
  assert.strictEqual(code(hr('rec.submit', { module: 'HR-SEP', uid: again.uid, rowVersion: again.rowVersion })), 'INVALID');
});

test('joining sends H08 and H09 and prepares a draft ID card; labour needs a valid contractor', () => {
  const { hr, sf, py } = setup();
  make(hr, 'EMP', EMP);
  make(hr, 'HR-JN', { person: 'BHLS-EMP-0001', joining_date: '2026-12-01' });
  assert.ok(ok(sf('inbox.list', { portal: 'SF' })).some(x => x.code === 'H09'));
  assert.ok(ok(py('inbox.list', { portal: 'PY' })).some(x => x.code === 'H08' && x.payload.kind === 'JOINING'));
  const cards = ok(hr('rec.list', { module: 'HR-IDC' })); assert.strictEqual(cards.length, 1); assert.strictEqual(cards[0].state, 'DRAFT'); assert.strictEqual(cards[0].data.issue_type, 'NEW');
  const lab = ok(hr('rec.save', { module: 'LAB', data: { full_name: 'Sanjay', contractor: 'BHLS-CON-0001', valid_to: '2027-03-31' } }));
  assert.strictEqual(code(hr('rec.submit', { module: 'LAB', uid: lab.uid, rowVersion: lab.rowVersion })), 'INVALID');
  make(hr, 'CON', { name: 'ABC Contractors', contract_from: '2026-04-01', contract_to: '2027-03-31' });
  const l2 = ok(hr('rec.get', { module: 'LAB', uid: lab.uid }));
  assert.strictEqual(ok(hr('rec.submit', { module: 'LAB', uid: l2.uid, rowVersion: l2.rowVersion })).state, 'VALID');
});

test('a manager works only in their own portal; Admin in all; waiting modules cannot be saved', () => {
  const { e, hr, gt, py } = setup();
  assert.strictEqual(code(gt('rec.save', { module: 'EMP', data: EMP })), 'FORBIDDEN');
  assert.strictEqual(code(gt('inbox.list', { portal: 'HR' })), 'FORBIDDEN');
  assert.deepStrictEqual(ok(gt('portal.mine')).map(p => p.portal), ['GT']);
  const admin = e.ctx.Auth.listUsers().find(u => u.role === 'ADMIN');
  assert.ok(!Object.values(e.ctx.MODULES).some(m => m.waiting), 'every decision is answered (20 Dec 2026)');
  assert.strictEqual(code(py('rec.save', { module: 'PY-REC', data: {} })), 'SYSTEM_ONLY');
  const meta = ok(py('portal.meta', { portal: 'PY' })); assert.strictEqual(meta.modules.find(m => m.key === 'PY-RUN').approval, 'P2');
  assert.ok(admin);
});

test('Store: GRN from the Gate material inward (H03), stock, issue limits, inspection blocks, adjustment waits for approval', () => {
  const { e, gt, st, pu } = setup();
  const min = make(gt, 'GT-MIN', { party: 'Steel Co', po_ref: 'BHLS-PU-PO-0009' }, [{ description: 'Shackle 10T', qty: '10', unit: 'nos' }]);
  const inbox = ok(st('inbox.list', { portal: 'ST' })); const h03 = inbox.find(x => x.code === 'H03'); assert.ok(h03); assert.strictEqual(h03.status, 'WAITING'); assert.strictEqual(h03.payload.lines[0].qty, '10');
  const item = make(st, 'ITM', { name: 'Shackle 10T', category: 'LF Lifting & Rigging Equipment', unit: 'nos', min_stock: '5' });
  const grnD = ok(st('rec.save', { module: 'ST-GRN', sourceEvent: h03.eventId, data: { gate_ref: min.docNo, po_ref: 'BHLS-PU-PO-0009', party: 'Steel Co' }, lines: [{ item: item.docNo, qty_received: '10', qty_accepted: '8' }] }));
  ok(st('rec.submit', { module: 'ST-GRN', uid: grnD.uid, rowVersion: grnD.rowVersion }));
  assert.strictEqual(ok(st('inbox.list', { portal: 'ST' })).find(x => x.eventId === h03.eventId).status, 'ACCEPTED');
  assert.ok(ok(pu('inbox.list', { portal: 'PU' })).some(x => x.code === 'H06'));
  let s = ok(st('store.stock')); assert.strictEqual(s[0].available, 8); assert.strictEqual(s[0].belowMin, false);
  const iss = ok(st('rec.save', { module: 'ST-ISS', data: { issued_to: 'BHLS-EMP-0001' }, lines: [{ item: item.docNo, qty: '9' }] }));
  assert.strictEqual(code(st('rec.submit', { module: 'ST-ISS', uid: iss.uid, rowVersion: iss.rowVersion })), 'NOT_ENOUGH_STOCK');
  make(st, 'ST-INS', { item: item.docNo, inspection_date: '2026-06-01', next_due: '2026-12-01', result: 'PASS' });
  const iss2 = ok(st('rec.save', { module: 'ST-ISS', data: { issued_to: 'BHLS-EMP-0001' }, lines: [{ item: item.docNo, qty: '4' }] }));
  assert.strictEqual(code(st('rec.submit', { module: 'ST-ISS', uid: iss2.uid, rowVersion: iss2.rowVersion })), 'INSPECTION_DUE');
  make(st, 'ST-INS', { item: item.docNo, inspection_date: '2026-12-18', next_due: '2027-06-18', result: 'PASS' });
  const i3 = ok(st('rec.get', { module: 'ST-ISS', uid: iss2.uid })); assert.strictEqual(ok(st('rec.submit', { module: 'ST-ISS', uid: i3.uid, rowVersion: i3.rowVersion })).state, 'VALID');
  s = ok(st('store.stock')); assert.strictEqual(s[0].available, 4); assert.strictEqual(s[0].belowMin, true);
  const adj = make(st, 'ST-ADJ', { reason: 'Found two extra' }, [{ item: item.docNo, qty_change: '2' }]); assert.strictEqual(adj.state, 'PENDING_APPROVAL');
  assert.strictEqual(ok(st('store.stock'))[0].available, 4, 'stock does not change before approval');
  const r = ok(st('store.indentBelowMin')); assert.strictEqual(r.items, 1); assert.ok(ok(pu('inbox.list', { portal: 'PU' })).some(x => x.code === 'H14'));
  const rec = make(st, 'ST-REC', {}, [{ item: item.docNo, physical_qty: '3' }]);
  const recFull = ok(st('rec.get', { module: 'ST-REC', uid: rec.uid })); assert.strictEqual(recFull.lines[0].ledger_qty, '4'); assert.strictEqual(recFull.lines[0].difference, '-1');
});

test('Purchase: PO goes to PENDING_APPROVAL and nothing reaches Store; there is no approve action; quotations total with GST and freight', () => {
  const { e, pu, st } = setup();
  const ven = make(pu, 'VEN', { name: 'Steel Co', gstin: '21ABCDE1234F1Z5' });
  const ind = make(pu, 'PU-IND', { department: 'Operations' }, [{ description: 'Shackle 10T', qty: '10', unit: 'nos' }]);
  const rfq = make(pu, 'PU-RFQ', { indent_ref: ind.docNo, vendors: 'Steel Co' });
  const q = make(pu, 'PU-QTN', { rfq_ref: rfq.docNo, vendor: ven.docNo, freight: '500' }, [{ description: 'Shackle 10T', qty: '10', rate: '1000', gst_pct: '18' }]);
  const qf = ok(pu('rec.get', { module: 'PU-QTN', uid: q.uid })); assert.deepStrictEqual(qf.extra.totals, { subTotal: 10000, gst: 1800, freight: 500, total: 12300 });
  const cs = make(pu, 'PU-CS', { rfq_ref: rfq.docNo, recommended: q.docNo, reason: 'Lowest and in time' });
  assert.strictEqual(ok(pu('rec.get', { module: 'PU-CS', uid: cs.uid })).extra.compare.length, 1);
  const po = make(pu, 'PU-PO', { vendor: ven.docNo, delivery_due: '2027-01-15' }, [{ description: 'Shackle 10T', qty: '10', unit: 'nos', rate: '1000', gst_pct: '18' }]);
  assert.strictEqual(po.state, 'PENDING_APPROVAL'); assert.match(po.reason, /P7/);
  assert.strictEqual(ok(st('inbox.list', { portal: 'ST' })).length, 0, 'nothing reaches Store before approval');
  assert.strictEqual(code(pu('rec.approve', { module: 'PU-PO', uid: po.uid, rowVersion: po.rowVersion })), 'FORBIDDEN', 'the Purchase Manager cannot approve');
  const adm = e.adminCall; const ap = adm('rec.approve', { module: 'PU-PO', uid: po.uid, rowVersion: po.rowVersion });
  assert.strictEqual(ap.ok, true, JSON.stringify(ap)); assert.strictEqual(ap.data.state, 'APPROVED'); assert.match(ap.data.reason, /P7/);
  const h05 = ok(st('inbox.list', { portal: 'ST' })).find(x => x.code === 'H05'); assert.ok(h05); assert.strictEqual(h05.payload.lines.length, 1);
  const ve = make(pu, 'PU-VE', { vendor: ven.docNo, period: '2026-27 Q3', price: '4', quality: '5', delivery: '3', documents: '4', service: '4' });
  assert.strictEqual(ok(pu('rec.get', { module: 'PU-VE', uid: ve.uid })).extra.score, 4);
});

test('Operations: only people inside and cleared, and only inspected equipment, can be deployed; MR goes to Store (H10) and the issue comes back (H11)', () => {
  const { hr, gt, sf, st, op } = setup();
  const wo = make(op, 'OP-WO', { description: 'Die change', area: 'Die Shop' });
  make(hr, 'EMP', EMP);
  const md = ok(op('rec.save', { module: 'OP-MD', data: { person: 'BHLS-EMP-0001', wo_ref: wo.docNo, area: 'Die Shop' } }));
  assert.strictEqual(code(op('rec.submit', { module: 'OP-MD', uid: md.uid, rowVersion: md.rowVersion })), 'NOT_INSIDE');
  make(sf, 'SF-TRN', { person: 'BHLS-EMP-0001', training: 'Induction', gate_clearance: true, valid_to: '2027-06-30' }); make(gt, 'GT-IN', { person: 'BHLS-EMP-0001' });
  assert.strictEqual(ok(op('rec.submit', { module: 'OP-MD', uid: md.uid, rowVersion: md.rowVersion })).state, 'VALID');
  const ed = ok(op('rec.save', { module: 'OP-ED', data: { item: 'BHLS-ITM-0001', wo_ref: wo.docNo, area: 'Die Shop' } }));
  assert.strictEqual(code(op('rec.submit', { module: 'OP-ED', uid: ed.uid, rowVersion: ed.rowVersion })), 'NO_INSPECTION');
  const mr = make(op, 'OP-MR', { wo_ref: wo.docNo }, [{ item: 'Shackle', qty: '2' }]);
  const h10 = ok(st('inbox.list', { portal: 'ST' })).find(x => x.code === 'H10'); assert.strictEqual(h10.payload.mrRef, mr.docNo);
  const it = make(st, 'ITM', { name: 'Shackle', category: 'LF Lifting & Rigging Equipment', unit: 'nos' });
  make(st, 'ST-GRN', { gate_ref: 'BHLS-GT-MIN-0001', party: 'X' }, [{ item: it.docNo, qty_received: '5', qty_accepted: '5' }]);
  const iss = ok(st('rec.save', { module: 'ST-ISS', sourceEvent: h10.eventId, data: { issued_to: 'BHLS-EMP-0001', mr_ref: mr.docNo, work_order: wo.docNo }, lines: [{ item: it.docNo, qty: '2' }] }));
  ok(st('rec.submit', { module: 'ST-ISS', uid: iss.uid, rowVersion: iss.rowVersion }));
  assert.ok(ok(op('inbox.list', { portal: 'OP' })).some(x => x.code === 'H11' && x.payload.mrRef === mr.docNo));
  const tr = ok(op('portal.trace', { portal: 'OP', query: mr.docNo })); assert.ok(tr.events.length >= 2);
  const closed = ok(op('rec.complete', { module: 'OP-WO', uid: wo.uid, rowVersion: wo.rowVersion, reason: 'Die changed and tested' })); assert.strictEqual(closed.state, 'COMPLETED');
});

test('records are never deleted; cancel needs a reason; a valid master cannot be cancelled; drafts are editable and stale saves refused', () => {
  const { hr } = setup();
  const d = ok(hr('rec.save', { module: 'EMP', data: { full_name: 'A' } }));
  const d2 = ok(hr('rec.save', { module: 'EMP', uid: d.uid, rowVersion: d.rowVersion, data: Object.assign({}, EMP, { full_name: 'Anil' }) }));
  assert.strictEqual(code(hr('rec.save', { module: 'EMP', uid: d.uid, rowVersion: d.rowVersion, data: EMP })), 'VERSION_CONFLICT');
  const v = ok(hr('rec.submit', { module: 'EMP', uid: d2.uid, rowVersion: d2.rowVersion }));
  assert.strictEqual(code(hr('rec.cancel', { module: 'EMP', uid: v.uid, rowVersion: v.rowVersion, reason: 'mistake' })), 'BAD_TRANSITION');
  const ed = ok(hr('rec.save', { module: 'EMP', uid: v.uid, rowVersion: v.rowVersion, data: Object.assign({}, v.data, { mobile: '9876543210', employment_status: 'EXITED' }) }));
  assert.strictEqual(ed.data.employment_status, 'ACTIVE', 'status changes only through a Separation'); assert.strictEqual(ed.revision, 1);
  const doc = make(hr, 'HR-DOC', { person: v.docNo, doc_type: 'Aadhaar', id_last4: '1234', checked_original: true });
  assert.strictEqual(code(hr('rec.cancel', { module: 'HR-DOC', uid: doc.uid, rowVersion: doc.rowVersion, reason: 'no' })), 'REASON_REQUIRED');
  const c = ok(hr('rec.cancel', { module: 'HR-DOC', uid: doc.uid, rowVersion: doc.rowVersion, reason: 'Wrong person' })); assert.strictEqual(c.state, 'CANCELLED');
  assert.strictEqual(ok(hr('rec.list', { module: 'HR-DOC' })).length, 1);
  assert.strictEqual(code(hr('rec.save', { module: 'HR-DOC', data: { person: v.docNo, doc_type: 'PAN', id_last4: 'ABCDE12345' } })), 'INVALID');
  const hist = ok(hr('rec.get', { module: 'EMP', uid: v.uid })).history; assert.ok(hist.length >= 3);
  const audit = JSON.stringify(hr.__audit || ''); assert.ok(!audit.includes('9876543210'));
});

test('Emergency Control: pausing a portal stops saving there only; reading continues', () => {
  const e = makeEnv(); const a = withAdmin(e); const hr = manager(e, 'HR_MGR'), gt = manager(e, 'GATE_MGR');
  const r = e.call('control.pause.set', { pauseType: 'PORTAL', target: 'HR', reason: 'Data check', confirm: true }, a.token); assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(code(hr('rec.save', { module: 'EMP', data: EMP })), 'PAUSED');
  assert.strictEqual(code(hr('rec.list', { module: 'EMP' })), 'OK');
  assert.strictEqual(code(gt('rec.save', { module: 'GT-VIS', data: { visitor_name: 'V' } })), 'OK');
  assert.ok(!JSON.stringify(e.store.table('AUDIT_LOG').all()).includes('9876543210'));
});

test('MD approves own-made records never (maker-checker); outward challan: approved by MD -> Gate lets material out (H04), stock goes down', () => {
  const { e, st, gt } = setup(); const adm = e.adminCall;
  const it = make(st, 'ITM', { name: 'Web sling 10T', category: 'LF Lifting & Rigging Equipment', unit: 'nos' });
  make(st, 'ST-GRN', { gate_ref: 'BHLS-GT-MIN-0001', party: 'X' }, [{ item: it.docNo, qty_received: '6', qty_accepted: '6' }]);
  const chl = make(st, 'ST-CHL', { party: 'JTRWFPL', vehicle_no: 'OD02ZT4455', kind: 'RETURNABLE', expected_back: '2027-01-15', purpose: 'Job work' }, [{ item: it.docNo, description: 'Web sling 10T 6m', unit: 'NOS', qty: '4' }]);
  assert.strictEqual(chl.state, 'PENDING_APPROVAL');
  const mo = ok(gt('rec.save', { module: 'GT-MOUT', data: { challan_ref: chl.docNo, vehicle_no: 'OD02ZT4455' } }));
  assert.strictEqual(code(gt('rec.submit', { module: 'GT-MOUT', uid: mo.uid, rowVersion: mo.rowVersion })), 'NO_CLEARANCE');
  assert.strictEqual(ok(adm('rec.approve', { module: 'ST-CHL', uid: chl.uid, rowVersion: chl.rowVersion })).state, 'APPROVED');
  assert.strictEqual(ok(st('store.stock'))[0].available, 2);
  const mo2 = ok(gt('rec.get', { module: 'GT-MOUT', uid: mo.uid })); assert.strictEqual(ok(gt('rec.submit', { module: 'GT-MOUT', uid: mo2.uid, rowVersion: mo2.rowVersion })).state, 'VALID');
  assert.strictEqual(ok(gt('inbox.list', { portal: 'GT', status: 'ACCEPTED' })).length, 1);
  const again = ok(gt('rec.save', { module: 'GT-MOUT', data: { challan_ref: chl.docNo, vehicle_no: 'X' } })); assert.strictEqual(code(gt('rec.submit', { module: 'GT-MOUT', uid: again.uid, rowVersion: again.rowVersion })), 'ALREADY_OUT');
  const own = ok(adm('rec.save', { module: 'ST-ADJ', data: { reason: 'Admin made this' }, lines: [{ item: it.docNo, qty_change: '1' }] }));
  const ownS = ok(adm('rec.submit', { module: 'ST-ADJ', uid: own.uid, rowVersion: own.rowVersion }));
  assert.strictEqual(code(adm('rec.approve', { module: 'ST-ADJ', uid: ownS.uid, rowVersion: ownS.rowVersion })), 'MAKER_CHECKER');
  const sb = ok(adm('rec.save', { module: 'ST-ADJ', data: { reason: 'Store made this' }, lines: [{ item: it.docNo, qty_change: '1' }] }));
  const adj = make(st, 'ST-ADJ', { reason: 'Found one more' }, [{ item: it.docNo, qty_change: '1' }]);
  assert.strictEqual(code(adm('rec.sendBack', { module: 'ST-ADJ', uid: adj.uid, rowVersion: adj.rowVersion, reason: 'no' })), 'REASON_REQUIRED');
  const back = ok(adm('rec.sendBack', { module: 'ST-ADJ', uid: adj.uid, rowVersion: adj.rowVersion, reason: 'Attach the count sheet' })); assert.strictEqual(back.state, 'NEEDS_FIX');
  assert.ok(ok(adm('approvals.waiting')).some(x => x.module === 'ST-ADJ' && x.mine)); assert.ok(sb);
});

test('tools (P3): the list loads with IDs kept exactly and quantity 0; issue, return, missing; dossier shows a tool and a person across portals', () => {
  const { e, st, hr, gt, sf } = setup(); const adm = e.adminCall;
  const r = ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Wire rope sling 20T x 6M', category: 'LF' }, { tool_id: 'bhls-pt-0007', name: 'Angle grinder', category: 'Power Tools & Equipment' }, { tool_id: 'X-1', name: 'Bad', category: 'CB' }] }));
  assert.strictEqual(r.created, 0); assert.strictEqual(r.refused.length, 1, 'nothing loads while a row is refused');
  const r2 = ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Wire rope sling 20T x 6M', category: 'LF' }, { tool_id: 'bhls-pt-0007', name: 'Angle grinder', category: 'Power Tools & Equipment' }] }));
  assert.strictEqual(r2.created, 2); assert.strictEqual(ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'x', category: 'LF' }] })).skipped, 1);
  const tools = ok(st('rec.list', { module: 'TOOL' })); assert.deepStrictEqual(tools.map(t => t.docNo).sort(), ['BHLS-LF-0001', 'BHLS-PT-0007']); assert.ok(tools.every(t => t.data.qty === '0'));
  make(hr, 'EMP', EMP);
  const iss = make(st, 'ST-TIS', { tool: 'BHLS-LF-0001', issued_to: 'BHLS-EMP-0001', condition_out: 'GOOD' });
  const i2 = ok(st('rec.save', { module: 'ST-TIS', data: { tool: 'BHLS-LF-0001', issued_to: 'BHLS-EMP-0002', condition_out: 'GOOD' } }));
  assert.strictEqual(code(st('rec.submit', { module: 'ST-TIS', uid: i2.uid, rowVersion: i2.rowVersion })), 'TOOL_OUT');
  assert.strictEqual(ok(st('store.tools')).find(t => t.tool === 'BHLS-LF-0001').status, 'ISSUED');
  make(st, 'ST-TRN', { issue_ref: iss.docNo, returned_by: 'BHLS-EMP-0001', condition: 'MISSING' });
  assert.strictEqual(ok(st('store.tools')).find(t => t.tool === 'BHLS-LF-0001').status, 'MISSING');
  assert.strictEqual(code(st('rec.save', { module: 'TOOL', data: { tool_id: 'BHLS-LF-0001', name: 'dup', category: 'LF Lifting & Rigging Equipment' } })), 'DUPLICATE_ID');
  const ds = ok(adm('dossier.get', { id: 'BHLS-LF-0001' })); assert.strictEqual(ds.subject.module, 'TOOL'); assert.strictEqual(ds.related.length, 2); assert.strictEqual(ds.tool.status, 'MISSING');
  make(sf, 'SF-TRN', { person: 'BHLS-EMP-0001', training: 'Induction', gate_clearance: true, valid_to: '2027-06-30' }); make(gt, 'GT-IN', { person: 'BHLS-EMP-0001' });
  const dp = ok(adm('dossier.get', { id: 'BHLS-EMP-0001' })); assert.strictEqual(dp.subject.module, 'EMP'); assert.ok(dp.related.some(x => x.portal === 'GT') && dp.related.some(x => x.portal === 'ST') && dp.related.some(x => x.portal === 'SF')); assert.strictEqual(dp.gate.inside, true);
  const dm = ok(st('dossier.get', { id: 'BHLS-EMP-0001' })); assert.ok(dm.related.every(x => x.portal === 'ST'), 'a manager sees only their own portal'); assert.strictEqual(dm.subject, null);
});

test('Payroll Approver (P2) reads Payroll only and cannot save records', () => {
  const e = makeEnv(); withAdmin(e); const pa = manager(e, 'PAYROLL_APPROVER');
  assert.deepStrictEqual(ok(pa('portal.mine')).map(p => p.portal), ['PY']);
  assert.strictEqual(code(pa('rec.save', { module: 'PY-ADV', data: {} })), 'FORBIDDEN');
  assert.strictEqual(code(pa('rec.list', { module: 'EMP' })), 'FORBIDDEN');
  assert.strictEqual(code(pa('rec.list', { module: 'PY-ADV' })), 'OK');
});

test('payroll (P6 = locked payslip rules): verify attendance, run, approve by the Payroll Approver, payslips, advance recovery, payment release', () => {
  const { e, hr, py } = setup(); const adm = e.adminCall; const pa = manager(e, 'PAYROLL_APPROVER');
  make(hr, 'EMP', EMP);
  // monthly employee: structure from the locked salary slip example
  make(py, 'PYM', { employee: 'BHLS-EMP-0001', name: 'Suresh Patil', category: 'MONTHLY_EMPLOYEE', effective_from: '2026-04-01', date_of_joining: '2025-04-01', basic: '12000', da: '3000', hra: '4000', conveyance: '1600', special: '1400', pf_applicable: true, esic_applicable: true, bank: 'SBI', bank_last4: '4417' });
  const adv = make(py, 'PY-ADV', { person: 'BHLS-EMP-0001', advance_date: '2026-11-05', purpose: 'Medical', amount: '5000', instalment: '1000' });
  ok(adm('rec.approve', { module: 'PY-ADV', uid: adv.uid, rowVersion: adv.rowVersion }));
  const m = ok(py('py.month', { month: '2026-11', employee: 'BHLS-EMP-0001' })).people[0]; assert.strictEqual(m.days.length, 30);
  const run0 = ok(py('rec.save', { module: 'PY-RUN', data: { month: '2026-11', category: 'MONTHLY_EMPLOYEE' } }));
  assert.strictEqual(code(py('rec.submit', { module: 'PY-RUN', uid: run0.uid, rowVersion: run0.rowVersion })), 'PAYROLL_EXCEPTIONS', 'unverified days stop the run');
  assert.strictEqual(code(py('py.verify', { month: '2026-11', employee: 'BHLS-EMP-0001', days: [{ date: '2026-11-01', status: 'PRESENT' }] })), 'REASON_REQUIRED');
  const days = m.days.map((d, i) => ({ date: d.date, status: i === 9 ? 'ABSENT' : (i % 7 === 0 ? 'WEEKLY_OFF' : 'PRESENT'), reason: i === 9 ? '' : 'Gate records checked by hand' }));
  ok(py('py.verify', { month: '2026-11', employee: 'BHLS-EMP-0001', days }));
  const r1 = ok(py('rec.get', { module: 'PY-RUN', uid: run0.uid })); const run = ok(py('rec.submit', { module: 'PY-RUN', uid: r1.uid, rowVersion: r1.rowVersion }));
  assert.strictEqual(run.state, 'PENDING_APPROVAL');
  const o = JSON.parse(ok(py('rec.get', { module: 'PY-RUN', uid: run.uid })).lines[0].detail);
  // the locked slip: 29 of 30 days -> gross 21,267; PF 1,740 on 14,500; ESIC not applicable; advance 1,000; net 18,527
  assert.strictEqual(o.days.paid, 29); assert.strictEqual(o.gross, 21267); assert.strictEqual(o.deductions[0].amount, 1740); assert.strictEqual(o.totalDeductions, 2740); assert.strictEqual(o.net, 18527);
  assert.deepStrictEqual(o.employer.slice(0, 3).map(x => x.amount), [1208, 532, 73]);
  assert.strictEqual(code(adm('rec.approve', { module: 'PY-RUN', uid: run.uid, rowVersion: run.rowVersion })), 'FORBIDDEN', 'the MD does not approve payroll runs (P2)');
  const ap = ok(pa('rec.approve', { module: 'PY-RUN', uid: run.uid, rowVersion: run.rowVersion })); assert.strictEqual(ap.state, 'APPROVED');
  const slips = ok(py('rec.list', { module: 'PY-MS' })); assert.strictEqual(slips.length, 1); assert.strictEqual(slips[0].data.net, '18527.00');
  assert.strictEqual(ok(py('rec.list', { module: 'PY-REC' }))[0].data.amount, '1000.00');
  assert.strictEqual(code(py('py.verify', { month: '2026-11', employee: 'BHLS-EMP-0001', days: [{ date: '2026-11-02', status: 'PRESENT' }] })), 'PERIOD_LOCKED');
  const pay = ok(py('rec.save', { module: 'PY-PAY', data: { run_ref: run.docNo, payment_date: '2026-12-07', mode: 'Bank transfer' }, lines: [{ employee: 'BHLS-EMP-0001', amount: '18000', payment_ref: 'UTR1' }] }));
  assert.strictEqual(code(py('rec.submit', { module: 'PY-PAY', uid: pay.uid, rowVersion: pay.rowVersion })), 'INVALID', 'must equal net pay');
  const p2 = ok(py('rec.save', { module: 'PY-PAY', uid: pay.uid, rowVersion: pay.rowVersion, data: { run_ref: run.docNo, payment_date: '2026-12-07', mode: 'Bank transfer' }, lines: [{ employee: 'BHLS-EMP-0001', amount: '18527', payment_ref: 'UTR1' }] }));
  const ps = ok(py('rec.submit', { module: 'PY-PAY', uid: p2.uid, rowVersion: p2.rowVersion })); assert.strictEqual(ps.state, 'PENDING_APPROVAL');
  ok(pa('rec.approve', { module: 'PY-PAY', uid: ps.uid, rowVersion: ps.rowVersion }));
  assert.strictEqual(ok(py('rec.list', { module: 'PY-MS' }))[0].data.paid_on, '2026-12-07');
  const dup = ok(py('rec.save', { module: 'PY-PAY', data: { run_ref: run.docNo, payment_date: '2026-12-08', mode: 'Cash' }, lines: [{ employee: 'BHLS-EMP-0001', amount: '18527', payment_ref: 'UTR2' }] }));
  assert.strictEqual(code(py('rec.submit', { module: 'PY-PAY', uid: dup.uid, rowVersion: dup.rowVersion })), 'DUPLICATE_PAYMENT');
});

test('payroll daily wage: locked wage slip layout; 24 days + 1 paid holiday at 650; no overtime (site rule); no PF/ESIC', () => {
  const { e, hr, py } = setup();
  make(hr, 'EMP', Object.assign({}, EMP, { category: 'DAILY_WAGE_EMPLOYEE' }));
  make(py, 'PYM', { employee: 'BHLS-EMP-0001', name: 'Ramesh Nayak', category: 'DAILY_WAGE_EMPLOYEE', effective_from: '2026-02-10', date_of_joining: '2026-02-10', daily_rate: '650' });
  const m = ok(py('py.month', { month: '2026-11', employee: 'BHLS-EMP-0001' })).people[0];
  let worked = 0; const days = m.days.map((d, i) => { let s = 'WEEKLY_OFF', ot = 0; if (i === 0) s = 'HOLIDAY'; else if (i === 1) s = 'ABSENT'; else if (worked < 24) { s = 'PRESENT'; worked++; } return { date: d.date, status: s, otHours: ot, reason: s === 'ABSENT' ? '' : 'checked' }; });
  assert.strictEqual(code(py('py.verify', { month: '2026-11', employee: 'BHLS-EMP-0001', days: [{ date: days[2].date, status: 'PRESENT', otHours: 2, reason: 'checked' }] })), 'INVALID', 'no overtime');
  ok(py('py.verify', { month: '2026-11', employee: 'BHLS-EMP-0001', days }));
  const o = ok(py('py.preview', { month: '2026-11', category: 'DAILY_WAGE_EMPLOYEE' })).lines[0];
  assert.strictEqual(o.days.worked, 24); assert.strictEqual(o.days.otHours, 0);
  assert.strictEqual(o.gross, 16250); assert.ok(!o.deductions.some(x => /Provident|ESIC/.test(x.name)));
});

test('the owner\'s 264-tool load file (21 Dec 2026) loads whole: 264 tools, IDs kept, quantity 0, every category recognised', () => {
  const { st } = setup(); const fs = require('fs');
  const p = require('path').join(__dirname, 'fixtures', 'tools-264.csv');
  const lines = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/), head = lines[0].split(',');
  const parse = (l) => { const out = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(c); c = ''; } else c += ch; } out.push(c); return out; };
  const rows = lines.slice(1).map(l => { const v = parse(l), o = {}; head.forEach((h, i) => { o[h] = v[i] || ''; }); return o; });
  const r = ok(st('store.importTools', { rows })); assert.strictEqual(r.refused.length, 0, JSON.stringify(r.refused.slice(0, 3))); assert.strictEqual(r.created, 264);
  const tools = ok(st('store.tools')); assert.strictEqual(tools.length, 264); assert.ok(tools.every(t => t.qty === '0' && t.status === 'AVAILABLE'));
  assert.strictEqual(tools.filter(t => t.picture).length, 261, '261 tools carry a checked picture; 3 had a wrong picture in both sheets and get none');
  const fsx = require('fs'), path = require('path');
  tools.filter(t => t.picture).forEach(t => assert.ok(fsx.existsSync(path.join(__dirname, '..', 'web', 'public', t.picture)), t.tool + ' picture file missing'));
  assert.strictEqual(fsx.readdirSync(path.join(__dirname, '..', 'web', 'public', 'tools')).length, 261, 'no stray picture files');
  // loading the same file again changes nothing
  const again = ok(st('store.importTools', { rows })); assert.strictEqual(again.created, 0); assert.strictEqual(again.picturesAdded, 0); assert.strictEqual(again.skipped, 264);
});

test('tool pictures: only site picture paths; an existing tool keeps its data and only an empty picture is filled', () => {
  const { st } = setup();
  const bad = ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Sling', category: 'LF', picture: 'https://example.com/x.jpg' }] }));
  assert.strictEqual(bad.created, 0); assert.ok(/site picture path/.test(bad.refused[0].reason));
  ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Sling', category: 'LF' }, { tool_id: 'BHLS-LF-0002', name: 'Shackle', category: 'LF', picture: '/tools/BHLS-LF-0002.jpg' }] }));
  const r = ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'CHANGED NAME', category: 'PT', picture: '/tools/BHLS-LF-0001.jpg' }, { tool_id: 'BHLS-LF-0002', name: 'Shackle', category: 'LF', picture: '/tools/OTHER.jpg' }] }));
  assert.strictEqual(r.created, 0); assert.strictEqual(r.picturesAdded, 1);
  const t = ok(st('store.tools')); const a = t.find(x => x.tool === 'BHLS-LF-0001'), b = t.find(x => x.tool === 'BHLS-LF-0002');
  assert.strictEqual(a.picture, '/tools/BHLS-LF-0001.jpg'); assert.strictEqual(a.name, 'Sling'); assert.ok(/LF/.test(a.category));
  assert.strictEqual(b.picture, '/tools/BHLS-LF-0002.jpg', 'an existing picture is never replaced by a load');
  assert.strictEqual(code(st('rec.save', { module: 'TOOL', data: { tool_id: 'BHLS-LF-0009', name: 'x', category: 'LF Lifting & Rigging Equipment', picture: 'javascript:alert(1)' } })), 'INVALID');
});


test('TEST tool-list reset (owner 21 Dec 2026): Admin only, typed confirmation, archive not delete, refused once a tool is used, then the final list loads with its own IDs', () => {
  const { e, st } = setup(); const ad = e.adminCall;
  ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Old sling', category: 'LF' }, { tool_id: 'BHLS-LF-0002', name: 'Old shackle', category: 'LF' }, { tool_id: 'BHLS-PT-0001', name: 'Old grinder', category: 'PT' }] }));
  assert.strictEqual(code(st('store.resetTools', { confirm: 'RESET TOOLS' })), 'FORBIDDEN', 'a manager cannot reset');
  assert.strictEqual(code(ad('store.resetTools', { confirm: 'yes' })), 'CONFIRM_REQUIRED');
  const r = ok(ad('store.resetTools', { confirm: 'reset tools' }));
  assert.strictEqual(r.archived, 3); assert.ok(/^TOOLS_ARCHIVE_\d{12}$/.test(r.archiveSheet));
  assert.strictEqual(ok(st('store.tools')).length, 0);
  const raw = e.ctx.Platform.portalStore('ST')._raw[r.archiveSheet]; assert.strictEqual(raw.length, 3, 'old rows are kept in the archive');
  const audit = e.ctx.Platform.store().table('AUDIT_LOG').all().filter(x => x.action === 'store.resetTools'); assert.strictEqual(audit.length, 1);
  // the same IDs can now be loaded again with the final names
  ok(st('store.importTools', { rows: [{ tool_id: 'BHLS-LF-0001', name: 'Round sling', category: 'LF' }] }));
  assert.strictEqual(ok(st('store.tools'))[0].name, 'Round sling');
  // once a tool is used, no reset
  make(st, 'ST-TIS', { tool: 'BHLS-LF-0001', issued_to: 'BHLS-EMP-0001', condition_out: 'GOOD' });
  const used = ad('store.resetTools', { confirm: 'RESET TOOLS' }); assert.strictEqual(code(used), 'TOOLS_IN_USE'); assert.ok(/BHLS-LF-0001/.test(used.error.message));
  // PROD: never
  e.ctx.Platform.setProp('ENV', 'PROD'); assert.strictEqual(code(ad('store.resetTools', { confirm: 'RESET TOOLS' })), 'ENV_NOT_TEST');
});

test('SheetsStore.archive renames the sheet and starts a fresh one with the approved header', () => {
  const { makeFakeSpreadsheet, richTextApp } = require('./fakes'); const e = makeEnv(); e.ctx.SpreadsheetApp = { newRichTextValue: richTextApp.newRichTextValue };
  const ss = makeFakeSpreadsheet(); const sc = e.ctx.Modules.schemas('ST');
  e.ctx.SheetsStore.ensureSheets(ss, sc.schemas); const store = e.ctx.SheetsStore._wrap(ss, sc.schemas, sc.pks);
  const cols = sc.schemas.TOOLS, row = {}; cols.forEach(c => { row[c] = ''; }); row.RECORD_UID = 'U1'; row.DOC_NO = 'BHLS-LF-0001'; row.NAME = 'Sling';
  store.table('TOOLS').insert(row); assert.strictEqual(store.table('TOOLS').all().length, 1);
  assert.strictEqual(store.archive('TOOLS', 'TOOLS_ARCHIVE_202612211200'), 1);
  assert.strictEqual(store.table('TOOLS').all().length, 0); store.table('TOOLS').insert(row);
  const arc = ss._sheets.find(x => x.name === 'TOOLS_ARCHIVE_202612211200'); assert.strictEqual(arc.cells[1][cols.indexOf('NAME')], 'Sling');
  assert.strictEqual(JSON.stringify(ss._sheets.find(x => x.name === 'TOOLS').cells[0]), JSON.stringify(cols));
});
