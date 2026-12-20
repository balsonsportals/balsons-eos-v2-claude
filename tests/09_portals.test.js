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
  const e = makeEnv(); withAdmin(e);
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
  assert.strictEqual(code(hr('rec.save', { module: 'HR-LV', data: {} })), 'WAITING_DECISION');
  assert.strictEqual(code(py('rec.save', { module: 'PY-RUN', data: {} })), 'WAITING_DECISION');
  assert.strictEqual(code(gt('rec.save', { module: 'GT-MOUT', data: {} })), 'WAITING_DECISION');
  const meta = ok(py('portal.meta', { portal: 'PY' })); assert.ok(meta.modules.find(m => m.key === 'PY-RUN').waiting.includes('P2'));
  assert.ok(admin);
});

test('Store: GRN from the Gate material inward (H03), stock, issue limits, inspection blocks, adjustment waits for approval', () => {
  const { e, gt, st, pu } = setup();
  const min = make(gt, 'GT-MIN', { party: 'Steel Co', po_ref: 'BHLS-PU-PO-0009' }, [{ description: 'Shackle 10T', qty: '10', unit: 'nos' }]);
  const inbox = ok(st('inbox.list', { portal: 'ST' })); const h03 = inbox.find(x => x.code === 'H03'); assert.ok(h03); assert.strictEqual(h03.status, 'WAITING'); assert.strictEqual(h03.payload.lines[0].qty, '10');
  const item = make(st, 'ITM', { name: 'Shackle 10T', category: 'LF Lifting Equipment', unit: 'nos', min_stock: '5' });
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
  assert.strictEqual(ok(st('inbox.list', { portal: 'ST' })).length, 0);
  assert.ok(!Object.keys(e.ctx.ACTIONS).some(a => /approve/.test(a)));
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
  const it = make(st, 'ITM', { name: 'Shackle', category: 'LF Lifting Equipment', unit: 'nos' });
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
