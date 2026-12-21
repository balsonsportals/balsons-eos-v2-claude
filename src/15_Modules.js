/**
 * Portal modules (Phases 3-8). One definition per record type: its portal, ID series (R2), sheet name (document 05),
 * fields, and whether it waits on a management decision. Nothing here is a payroll, approval or site rule:
 *  - a module marked waiting cannot be saved until management answers the decision named;
 *  - a module whose approval authority is not yet set (P7) can be submitted for approval, but nobody can approve it;
 *  - lists of values come only from R2 (store categories, work areas, payroll categories) or from the screens' own wording.
 * Each portal has its own workbook (document 05: "8 Sheets workspaces with one sheet per record type").
 */
var AREAS = ['Wheel Forging Line', 'Axle Forging Line', 'Machine Shop - FFG Axle', 'Machine Shop - FFG/MAG', 'Machine Shop - Gantry Operations', 'Die Shop'];   // R2: never merged
// Codes from R2 (ELE never CB); names as on BALSONS' own master tools list (Dec 2026) and the v1.0 category master, owner's sheet of 21 Dec 2026
var STORE_CATEGORIES = ['LF Lifting & Rigging Equipment', 'PT Power Tools & Equipment', 'MT Measuring & Testing Instruments', 'HF Hardware & Fasteners', 'CC Consumables & Chemicals', 'ELE Electrical - Cables & Connectivity', 'SF Safety & Consumables', 'HT Hand Tools'];
var PAY_CATEGORIES = ['MONTHLY_EMPLOYEE', 'DAILY_WAGE_EMPLOYEE'];   // R2
var ROLE_PORTAL = { PAYROLL_APPROVER: 'PY', GATE_MGR: 'GT', HR_MGR: 'HR', PAYROLL_MGR: 'PY', STORE_MGR: 'ST', PURCHASE_MGR: 'PU', OPS_MGR: 'OP', SAFETY_MGR: 'SF' };
var PORTAL_TITLE = { AD: 'Admin / Master Control', GT: 'Gate Entry', HR: 'HR', PY: 'Payroll', ST: 'Store', PU: 'Purchase', OP: 'Operations', SF: 'Safety' };
var PORTAL_NO = { AD: '00', GT: '01', HR: '02', PY: '03', ST: '04', PU: '05', OP: '06', SF: '07' };

/** Common columns on every business sheet (document 05), then STATE_REASON and SOURCE_EVENT. */
var COMMON_COLUMNS = ['RECORD_UID', 'DOC_NO', 'FY', 'DOC_DATE', 'RECORD_STATE', 'REVISION_NO', 'ORIGINAL_REF', 'LEGACY_ID', 'SOURCE', 'IDEMPOTENCY_KEY', 'ROW_VERSION',
  'CREATED_AT', 'CREATED_BY', 'UPDATED_AT', 'UPDATED_BY', 'SCHEMA_VERSION', 'PROJECT_SITE', 'STATE_REASON', 'SOURCE_EVENT'];
var LINE_COMMON = ['LINE_UID', 'PARENT_UID', 'PARENT_DOC_NO', 'LINE_NO'];
var MODULE_SCHEMA_VERSION = 1;

var PICTURE_PATH = /^\/tools\/[A-Z0-9-]{3,40}\.jpg$/;   // pictures live with the web app (Content-Security-Policy: own site only)
function F(key, label, type, extra) { var f = { key: key, label: label, type: type || 'text' }; if (extra) Object.keys(extra).forEach(function (k) { f[k] = extra[k]; }); return f; }
var REQ = { required: true };
function req(x) { var o = { required: true }; Object.keys(x || {}).forEach(function (k) { o[k] = x[k]; }); return o; }

var MODULES = (function () {
  var M = {};
  function add(key, def) { def.key = key; if (!def.ownId) def.idType = def.idType || key; def.portal = def.portal || ID_TYPES[def.idType].portal; M[key] = def; }
  var person = function (label, x) { return F('person', label || 'Person (BHLS-EMP or BHLS-LAB)', 'person', req(x)); };
  var lines = function (sheet, fields) { return { sheet: sheet, fields: fields }; };

  // ---------- 02 HR ----------
  add('EMP', { label: 'Employees', sheet: 'EMPLOYEES', master: true, title: 'full_name', fields: [
    F('full_name', 'Full name', 'text', REQ), F('father_name', "Father's name"), F('mobile', 'Mobile', 'mobile'), F('address', 'Address', 'textarea'),
    F('emergency_contact', 'Emergency contact (HR record only, never on the ID card)'), F('date_of_birth', 'Date of birth', 'date'),
    F('date_of_joining', 'Date of joining', 'date', REQ), F('category', 'Employment category', 'select', req({ options: PAY_CATEGORIES })),
    F('department', 'Department', 'text', REQ), F('designation', 'Designation', 'text', REQ), F('work_area', 'Assigned JTRWF work area', 'select', { options: AREAS }),
    F('employment_status', 'Employment status', 'select', req({ options: ['ACTIVE', 'EXITED'], fixed: 'ACTIVE', note: 'Becomes EXITED only through a Separation' })),
    F('qualifications', 'Qualification and document references', 'textarea')],
    handovers: [{ code: 'H01', to: 'GT', on: ['submit', 'edit'] }] });
  add('CON', { label: 'Contractors', sheet: 'CONTRACTORS', master: true, title: 'name', fields: [
    F('name', 'Contractor name', 'text', REQ), F('contact_person', 'Contact person'), F('mobile', 'Mobile', 'mobile'), F('gst_no', 'GST number'),
    F('contract_from', 'Contract from', 'date', REQ), F('contract_to', 'Contract to', 'date', REQ), F('scope', 'Scope of work', 'textarea')] });
  add('LAB', { label: 'Labour / personnel', sheet: 'LABOUR', master: true, title: 'full_name', fields: [
    F('full_name', 'Full name', 'text', REQ), F('father_name', "Father's name"), F('contractor', 'Contractor', 'ref', req({ ref: 'CON' })), F('mobile', 'Mobile', 'mobile'),
    F('date_of_birth', 'Date of birth', 'date'), F('designation', 'Designation'), F('work_area', 'Work area', 'select', { options: AREAS }),
    F('valid_to', 'Valid to', 'date', REQ), F('employment_status', 'Status', 'select', req({ options: ['ACTIVE', 'EXITED'], fixed: 'ACTIVE', note: 'Becomes EXITED only through a Separation' }))],
    handovers: [{ code: 'H01', to: 'GT', on: ['submit', 'edit'] }] });
  add('HR-DOC', { label: 'HR documents', sheet: 'HR_DOCUMENTS', title: 'doc_type', fields: [
    person(), F('doc_type', 'Document type', 'text', REQ), F('id_last4', 'Last 4 characters of the ID number only', 'last4'), F('file_link', 'File link (Drive)'),
    F('valid_to', 'Valid to', 'date'), F('checked_original', 'Copy checked against the original', 'bool')] });
  // columns are only ever added at the end of a live sheet (document 05): leave_type and reason came after 2.3.0
  add('HR-LV', { label: 'Leave', sheet: 'LEAVE_APPLICATIONS', title: 'person', fields: [person(), F('from_date', 'From', 'date', REQ), F('to_date', 'To', 'date', REQ),
    F('leave_type', 'Leave', 'select', req({ options: ['Paid leave', 'Leave without pay'] })), F('reason', 'Reason')], handovers: [{ code: 'H08', to: 'PY', on: ['submit'] }],
    note: 'Approved leave recorded by HR; it reaches Payroll (H08) and is proposed in attendance. Monthly employees: paid leave is paid, leave without pay is loss of pay. Daily-wage: leave is unpaid (P6).' });
  add('HR-JN', { label: 'Joining', sheet: 'JOINING', title: 'person', fields: [
    F('person', 'Employee', 'ref', req({ ref: 'EMP' })), F('joining_date', 'Joining date', 'date', REQ), F('remarks', 'Remarks', 'textarea')],
    handovers: [{ code: 'H08', to: 'PY', on: ['submit'] }, { code: 'H09', to: 'SF', on: ['submit'] }] });
  add('HR-SEP', { label: 'Separation', sheet: 'SEPARATIONS', title: 'person', fields: [
    person(), F('last_working_day', 'Last working day', 'date', REQ), F('reason', 'Reason', 'textarea', REQ)],
    handovers: [{ code: 'H01', to: 'GT', on: ['submit'] }, { code: 'H08', to: 'PY', on: ['submit'] }, { code: 'H13', to: 'ST', on: ['submit'] }] });
  add('HR-IDC', { label: 'ID card issue', sheet: 'ID_CARD_ISSUES', title: 'person', print: 'idcard', fields: [
    F('person', 'Employee', 'ref', req({ ref: 'EMP' })), F('issue_type', 'Issue', 'select', req({ options: ['NEW', 'REPRINT', 'LOST', 'DAMAGED', 'REPLACED', 'DEACTIVATED'] })), F('remarks', 'Remarks')] });
  add('HR-TRN', { label: 'Qualifications and licences', sheet: 'TRAINING_RECORDS', title: 'qualification', expiry: 'valid_to', fields: [
    person(), F('qualification', 'Qualification or licence', 'text', REQ), F('issued_by', 'Issued by'), F('valid_from', 'Valid from', 'date'), F('valid_to', 'Valid to', 'date')] });

  // ---------- 01 Gate ----------
  add('GT-IN', { label: 'Person entry', sheet: 'GATE_IN', title: 'person', gateEntry: true, fields: [
    person(), F('purpose', 'Purpose'), F('area', 'Area', 'select', { options: AREAS })], handovers: [{ code: 'H07', to: 'PY', on: ['submit'] }] });
  add('GT-OUT', { label: 'Exit', sheet: 'GATE_OUT', title: 'entry_ref', fields: [
    F('entry_ref', 'Entry, visitor pass or vehicle entry number', 'docref', req({ refs: ['GT-IN', 'GT-VIS', 'GT-VEH'], openOnly: true }))], handovers: [{ code: 'H07', to: 'PY', on: ['submit'], when: 'person' }] });
  add('GT-VIS', { label: 'Visitor pass', sheet: 'VISITOR_PASSES', title: 'visitor_name', print: 'pass', fields: [
    F('visitor_name', 'Visitor name', 'text', REQ), F('mobile', 'Mobile', 'mobile'), F('company', 'Company'), F('host', 'Host (person visited)', 'text', REQ),
    F('purpose', 'Purpose', 'text', REQ), F('expected_exit', 'Expected exit', 'datetime'), F('id_last4', 'Last 4 characters of the ID shown', 'last4')] });
  add('GT-VEH', { label: 'Vehicle entry', sheet: 'VEHICLE_ENTRIES', title: 'vehicle_no', print: 'pass', fields: [
    F('vehicle_no', 'Vehicle number', 'text', REQ), F('driver_name', 'Driver name', 'text', REQ), F('driver_mobile', 'Driver mobile', 'mobile'), F('purpose', 'Purpose'), F('linked_ref', 'Material entry number')] });
  add('GT-MIN', { label: 'Material inward', sheet: 'MATERIAL_IN', title: 'party', print: 'slip', fields: [
    F('party', 'Supplier / party', 'text', REQ), F('challan_no', 'Challan / DC number'), F('po_ref', 'PO number'), F('vehicle_no', 'Vehicle number'), F('remarks', 'Remarks', 'textarea')],
    lines: lines('MATERIAL_LINES', [F('description', 'Material', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('unit', 'Unit', 'text', REQ)]),
    note: 'Recording an arrival does not authorise entry into the site.', handovers: [{ code: 'H03', to: 'ST', on: ['submit'] }] });
  add('GT-MOUT', { label: 'Material outward', sheet: 'MATERIAL_OUT', title: 'challan_ref', fields: [
    F('challan_ref', 'Approved Store challan (BHLS-ST-CHL)', 'text', REQ), F('vehicle_no', 'Vehicle number', 'text', REQ), F('remarks', 'Remarks')],
    note: 'Material leaves only against a Store challan approved by the MD and handed over to the Gate (H04).' });
  add('GT-RGP', { label: 'RGP (returnable)', sheet: 'RGP', title: 'party', print: 'slip', returnable: true, fields: [
    F('party', 'Party', 'text', REQ), F('expected_return', 'Expected return date', 'date', REQ), F('vehicle_no', 'Vehicle number'), F('remarks', 'Remarks', 'textarea')],
    lines: lines('RETURNABLE_LINES', [F('description', 'Material', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('unit', 'Unit', 'text', REQ)]) });
  add('GT-NRG', { label: 'NRGP (non-returnable)', sheet: 'NRGP', title: 'party', print: 'slip', fields: [
    F('party', 'Party', 'text', REQ), F('vehicle_no', 'Vehicle number'), F('remarks', 'Remarks', 'textarea')],
    lines: lines('NRGP_LINES', [F('description', 'Material', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('unit', 'Unit', 'text', REQ)]) });
  add('GT-TM', { label: 'Tool and equipment movement', sheet: 'TOOL_MOVEMENTS', title: 'tool_id', fields: [
    F('tool_id', 'Tool / equipment ID', 'text', REQ), F('direction', 'Direction', 'select', req({ options: ['OUT', 'IN'] })), F('person', 'Carried by'), F('remarks', 'Remarks')],
    handovers: [{ code: 'H15', to: 'ST', on: ['submit'] }] });

  // ---------- 03 Payroll ----------
  // P6, 20 Dec 2026: the rules printed on the locked v1.0 payslips (salary slip v2, wage slip v2) are adopted; see 19_Payroll.js
  add('PYM', { label: 'Payroll master', sheet: 'PAYROLL_MASTER', master: true, portal: 'PY', ownId: 'employee', title: 'name', fromHandover: 'H08', fields: [
    F('employee', 'Employee (BHLS-EMP)', 'person', REQ), F('name', 'Name', 'text', REQ), F('designation', 'Designation / trade'), F('department', 'Department'), F('date_of_joining', 'Date of joining', 'date'),
    F('category', 'Payroll category', 'select', req({ options: PAY_CATEGORIES })), F('effective_from', 'Structure effective from', 'date', REQ),
    F('basic', 'Basic (monthly)', 'money'), F('da', 'Dearness allowance (monthly)', 'money'), F('hra', 'House rent allowance (monthly)', 'money'), F('conveyance', 'Conveyance (monthly)', 'money'), F('special', 'Special allowance (monthly)', 'money'),
    F('daily_rate', 'Daily wage rate (daily-wage only)', 'money'), F('pf_applicable', 'PF applies (monthly employees)', 'bool'), F('esic_applicable', 'ESIC may apply (monthly employees)', 'bool'),
    F('professional_tax', 'Professional tax per month', 'money'), F('tds', 'Income tax (TDS) per month', 'money'),
    F('uan_last4', 'UAN (last 4 only)', 'last4'), F('esic_ip', 'ESIC IP number'), F('pan_last4', 'PAN (last 4 only)', 'last4'), F('bank', 'Bank name'), F('bank_last4', 'Bank account (last 4 only)', 'last4'),
    F('payment_mode', 'Payment mode', 'select', { options: ['Bank transfer', 'Cash', 'Cheque'] })],
    note: 'Salary and bank data are seen only by Payroll and Admin. Sensitive numbers keep only their last 4 characters.' });
  add('PY-RUN', { label: 'Payroll run', sheet: 'PAYROLL_RUNS', title: 'month', approval: 'P2', fields: [
    F('month', 'Month (YYYY-MM)', 'text', REQ), F('category', 'Category', 'select', req({ options: PAY_CATEGORIES })), F('remarks', 'Remarks')],
    lines: lines('RUN_LINES', [F('employee', 'Employee', 'text', { system: true }), F('name', 'Name', 'text', { system: true }), F('gross', 'Gross', 'money', { system: true }),
      F('deductions', 'Deductions', 'money', { system: true }), F('net', 'Net pay', 'money', { system: true }), F('detail', 'Calculation', 'text', { system: true })]),
    calcLines: true, note: 'Prepared by the Payroll Manager; approved by the Payroll Approver (P2). Uses only verified attendance. Approval locks the month and issues the payslips.' });
  add('PY-MS', { label: 'Monthly payslip', sheet: 'PAYSLIPS_MONTHLY', title: 'name', systemOnly: true, print: 'payslip', fields: [F('employee', 'Employee', 'text'), F('name', 'Name', 'text'), F('month', 'Month', 'text'), F('run_ref', 'Payroll run', 'text'), F('net', 'Net pay', 'money'), F('paid_on', 'Paid on', 'date'), F('detail', 'Calculation', 'text', { system: true })] });
  add('PY-DS', { label: 'Daily-wage payslip', sheet: 'PAYSLIPS_DAILY', title: 'name', systemOnly: true, print: 'payslip', fields: [F('employee', 'Employee', 'text'), F('name', 'Name', 'text'), F('month', 'Month', 'text'), F('run_ref', 'Payroll run', 'text'), F('net', 'Net pay', 'money'), F('paid_on', 'Paid on', 'date'), F('detail', 'Calculation', 'text', { system: true })] });
  add('PY-ADV', { label: 'Cash advance', sheet: 'CASH_ADVANCES', title: 'person', approval: 'P7', fields: [
    person('Employee', { ref: 'EMP' }), F('advance_date', 'Date given', 'date', REQ), F('amount', 'Amount (INR)', 'money', REQ), F('remarks', 'Remarks'),
    F('purpose', 'Purpose', 'text', REQ), F('instalment', 'Recovery per payroll (INR)', 'money', REQ)],
    note: 'Recorded as an advance, never as wages. Approved by the MD (P7); recovered in each payroll by the instalment set here, never more than the balance.' });
  add('PY-REC', { label: 'Advance recovery', sheet: 'ADVANCE_RECOVERIES', title: 'advance_ref', systemOnly: true, fields: [F('advance_ref', 'Advance', 'text'), F('employee', 'Employee', 'text'), F('run_ref', 'Payroll run', 'text'), F('amount', 'Recovered (INR)', 'money')],
    note: 'Written by an approved payroll run; never typed by hand.' });
  add('PY-ADJ', { label: 'Adjustment', sheet: 'ADJUSTMENTS', title: 'person', approval: 'P7', fields: [
    person('Employee', { ref: 'EMP' }), F('period', 'Period (YYYY-MM)', 'text', REQ), F('amount', 'Amount (INR, minus for a deduction)', 'money', REQ), F('reason', 'Reason', 'textarea', REQ)] });
  add('PY-PAY', { label: 'Payment batch', sheet: 'PAYMENT_BATCHES', title: 'run_ref', approval: 'P2', fields: [
    F('run_ref', 'Approved payroll run', 'docref', req({ refs: ['PY-RUN'] })), F('payment_date', 'Payment date', 'date', REQ), F('mode', 'Mode', 'select', req({ options: ['Bank transfer', 'Cash', 'Cheque'] }))],
    lines: lines('PAYMENT_LINES', [F('employee', 'Employee', 'text', REQ), F('amount', 'Amount paid (INR)', 'money', REQ), F('payment_ref', 'Payment reference (UTR / cheque / receipt)', 'text', REQ)]),
    note: 'Released by the Payroll Approver only (P2). A payslip is never a payment; duplicate payment references are refused.' });

  // ---------- 04 Store ----------
  add('ITM', { label: 'Items', sheet: 'ITEMS', master: true, title: 'name', fields: [
    F('name', 'Item name', 'text', REQ), F('category', 'Category', 'select', req({ options: STORE_CATEGORIES })), F('unit', 'Unit', 'text', REQ),
    F('min_stock', 'Minimum stock', 'number'), F('location', 'Location'), F('code', 'Item / tool code (as marked)')] });
  add('ST-GRN', { label: 'GRN', sheet: 'GRN', title: 'party', fields: [
    F('gate_ref', 'Gate material inward number (BHLS-GT-MIN)', 'text', REQ), F('po_ref', 'PO number'), F('party', 'Supplier / party', 'text', REQ), F('remarks', 'Remarks', 'textarea')],
    lines: lines('GRN_LINES', [F('item', 'Item', 'ref', req({ ref: 'ITM' })), F('qty_received', 'Received', 'number', REQ), F('qty_accepted', 'Accepted', 'number', REQ), F('remarks', 'Remarks')]),
    stock: { field: 'qty_accepted', sign: 1 }, handovers: [{ code: 'H06', to: 'PU', on: ['submit'], when: 'po_ref' }], fromHandover: 'H03' });
  add('ST-ISS', { label: 'Issue', sheet: 'ISSUES', title: 'issued_to', fields: [
    F('issued_to', 'Issued to (person ID)', 'text', REQ), F('work_order', 'Work order number'), F('area', 'Area', 'select', { options: AREAS }), F('mr_ref', 'Material request number (BHLS-OP-MR)')],
    lines: lines('ISSUE_LINES', [F('item', 'Item', 'ref', req({ ref: 'ITM' })), F('qty', 'Quantity', 'number', REQ)]),
    stock: { field: 'qty', sign: -1 }, handovers: [{ code: 'H11', to: 'OP', on: ['submit'], when: 'mr_ref' }], fromHandover: 'H10' });
  add('ST-RET', { label: 'Return', sheet: 'RETURNS', title: 'issue_ref', fields: [F('issue_ref', 'Issue number (BHLS-ST-ISS)', 'docref', req({ refs: ['ST-ISS'] })), F('returned_by', 'Returned by (person ID)', 'text', REQ)],
    lines: lines('RETURN_LINES', [F('item', 'Item', 'ref', req({ ref: 'ITM' })), F('qty', 'Quantity', 'number', REQ), F('condition', 'Condition', 'select', req({ options: ['GOOD', 'DAMAGED'] }))]),
    stock: { field: 'qty', sign: 1, onlyIf: { condition: 'GOOD' } } });
  // P3, 20 Dec 2026: keep all 264 tools with their existing IDs, quantity 0 until counted
  add('TOOL', { label: 'Tools', sheet: 'TOOLS', master: true, portal: 'ST', ownId: 'tool_id', title: 'name', fields: [
    F('tool_id', 'Tool ID (existing, kept exactly)', 'text', REQ), F('name', 'Tool name', 'text', REQ), F('category', 'Category', 'select', req({ options: STORE_CATEGORIES })),
    F('make', 'Make'), F('capacity', 'Size / capacity'), F('serial_no', 'Serial number'), F('location', 'Location'), F('qty', 'Quantity', 'number', { fixedNew: '0' }), F('remarks', 'Remarks'),
    // owner 21 Dec 2026: pictures column from the master tools list; pictures are stored with the web app under /tools/
    F('picture', 'Picture', 'picture', { note: 'Site picture path, e.g. /tools/BHLS-LF-0001.jpg' })] });
  add('ST-TAL', { label: 'Tool allocation', sheet: 'TOOL_ALLOCATIONS', title: 'tool', fields: [
    F('tool', 'Tool', 'ref', req({ ref: 'TOOL' })), F('allocated_to', 'Allocated to (person ID)'), F('area', 'Work area', 'select', { options: AREAS }), F('from_date', 'From', 'date', REQ), F('remarks', 'Remarks')] });
  add('ST-TIS', { label: 'Tool issue', sheet: 'TOOL_ISSUES', title: 'tool', fields: [
    F('tool', 'Tool', 'ref', req({ ref: 'TOOL' })), F('issued_to', 'Issued to (person ID)', 'text', REQ), F('work_order', 'Work order number'), F('area', 'Area', 'select', { options: AREAS }),
    F('expected_return', 'Expected return', 'date'), F('condition_out', 'Condition when issued', 'select', req({ options: ['GOOD', 'DAMAGED'] }))],
    note: 'A tool already out, or whose inspection is overdue or failed, cannot be issued.' });
  add('ST-TRN', { label: 'Tool return', sheet: 'TOOL_RETURNS', title: 'issue_ref', fields: [
    F('issue_ref', 'Tool issue number (BHLS-ST-TIS)', 'docref', req({ refs: ['ST-TIS'], openOnly: true })), F('returned_by', 'Returned by (person ID)', 'text', REQ),
    F('condition', 'Condition', 'select', req({ options: ['GOOD', 'DAMAGED', 'MISSING'] })), F('remarks', 'Remarks')] });
  add('ST-ADJ', { label: 'Stock adjustment', sheet: 'STOCK_ADJUSTMENTS', title: 'reason', approval: 'P7', fields: [F('reason', 'Reason', 'textarea', REQ)],
    lines: lines('ADJUSTMENT_LINES', [F('item', 'Item', 'ref', req({ ref: 'ITM' })), F('qty_change', 'Change (+ or -)', 'number', REQ)]),
    stock: { field: 'qty_change', sign: 1, onlyApproved: true }, note: 'Stock changes only after approval; the approver is set by the delegation of powers (P7).' });
  add('ST-REC', { label: 'Stock reconciliation', sheet: 'STOCK_RECONCILIATIONS', title: 'DOC_DATE', fields: [F('remarks', 'Remarks')],
    lines: lines('RECONCILIATION_LINES', [F('item', 'Item', 'ref', req({ ref: 'ITM' })), F('physical_qty', 'Physical count', 'number', REQ), F('ledger_qty', 'Ledger', 'number', { system: true }), F('difference', 'Difference', 'number', { system: true })]) });
  add('ST-INS', { label: 'Inspection and calibration', sheet: 'INSPECTIONS', title: 'item', expiry: 'next_due', fields: [
    F('item', 'Item number or tool ID', 'itemOrTool', REQ), F('inspection_date', 'Inspection date', 'date', REQ), F('next_due', 'Next due', 'date', REQ),
    F('result', 'Result', 'select', req({ options: ['PASS', 'FAIL'] })), F('certificate_no', 'Certificate number'), F('inspected_by', 'Inspected by')],
    note: 'An item or tool whose inspection is overdue or failed cannot be issued.' });
  add('ST-CHL', { label: 'Outward challan', sheet: 'CHALLANS', title: 'party', approval: 'P7', print: 'challan', fields: [
    F('party', 'To (party)', 'text', REQ), F('party_address', 'Party address and GSTIN', 'textarea'), F('vehicle_no', 'Vehicle number', 'text', REQ),
    F('kind', 'Material', 'select', req({ options: ['RETURNABLE', 'NON-RETURNABLE'] })), F('expected_back', 'Expected back by', 'date'), F('purpose', 'Purpose / note', 'textarea', REQ), F('signatory', 'Authorised signatory')],
    lines: lines('CHALLAN_LINES', [F('item', 'Item number or tool ID (if from stock)', 'text'), F('description', 'Description', 'text', REQ), F('unit', 'Unit', 'text', REQ), F('qty', 'Quantity', 'number', REQ)]),
    handovers: [{ code: 'H04', to: 'GT', on: ['approve'] }], note: 'Printed exactly as the locked challan v4. Approved by the MD (P7); then the Gate may let the material out (H04).' });

  // ---------- 05 Purchase ----------
  add('VEN', { label: 'Vendors', sheet: 'VENDORS', master: true, title: 'name', fields: [
    F('name', 'Vendor name', 'text', REQ), F('gstin', 'GSTIN'), F('address', 'Address', 'textarea'), F('contact_person', 'Contact person'), F('mobile', 'Mobile', 'mobile'), F('email', 'E-mail')] });
  add('PU-IND', { label: 'Indent', sheet: 'INDENTS', title: 'department', fields: [
    F('department', 'Department', 'text', REQ), F('work_order', 'Work order number'), F('required_by', 'Required by', 'date')],
    lines: lines('INDENT_LINES', [F('description', 'Item / description', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('unit', 'Unit', 'text', REQ)]), fromHandover: 'H14' });
  add('PU-REQ', { label: 'Requisition', sheet: 'REQUISITIONS', title: 'indent_ref', fields: [F('indent_ref', 'Indent number', 'docref', req({ refs: ['PU-IND'] })), F('remarks', 'Remarks', 'textarea')] });
  add('PU-RFQ', { label: 'RFQ', sheet: 'RFQS', title: 'indent_ref', fields: [F('indent_ref', 'Indent number', 'docref', req({ refs: ['PU-IND'] })), F('vendors', 'Vendors asked', 'textarea', REQ), F('reply_by', 'Reply by', 'date')] });
  add('PU-QTN', { label: 'Quotation', sheet: 'QUOTATIONS', title: 'vendor', fields: [
    F('rfq_ref', 'RFQ number', 'docref', req({ refs: ['PU-RFQ'] })), F('vendor', 'Vendor', 'ref', req({ ref: 'VEN' })), F('quote_no', 'Vendor quote number'), F('valid_until', 'Valid until', 'date'), F('freight', 'Freight (INR)', 'money')],
    lines: lines('QUOTATION_LINES', [F('description', 'Item / description', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('rate', 'Rate (INR)', 'money', REQ), F('gst_pct', 'GST %', 'number', REQ)]), totals: true });
  add('PU-CS', { label: 'Comparative statement', sheet: 'COMPARATIVE_STATEMENTS', title: 'rfq_ref', fields: [
    F('rfq_ref', 'RFQ number', 'docref', req({ refs: ['PU-RFQ'] })), F('recommended', 'Recommended quotation', 'docref', req({ refs: ['PU-QTN'] })), F('reason', 'Reason for the recommendation', 'textarea', REQ)], compare: true });
  add('PU-PO', { label: 'Purchase order', sheet: 'PURCHASE_ORDERS', title: 'vendor', approval: 'P7', fields: [
    F('vendor', 'Vendor', 'ref', req({ ref: 'VEN' })), F('cs_ref', 'Comparative statement'), F('delivery_due', 'Delivery due', 'date', REQ), F('freight', 'Freight (INR)', 'money'), F('terms', 'Terms', 'textarea')],
    lines: lines('PO_LINES', [F('description', 'Item / description', 'text', REQ), F('qty', 'Quantity', 'number', REQ), F('unit', 'Unit', 'text', REQ), F('rate', 'Rate (INR)', 'money', REQ), F('gst_pct', 'GST %', 'number', REQ)]),
    totals: true, print: 'po', handovers: [{ code: 'H05', to: 'ST', on: ['approve'] }], note: 'Printed exactly as the locked PO v1. Approved by the MD (P7); then it reaches Store (H05).' });
  add('PU-PAM', { label: 'PO amendment', sheet: 'PO_AMENDMENTS', title: 'po_ref', approval: 'P7', fields: [F('po_ref', 'Original PO', 'docref', req({ refs: ['PU-PO'] })), F('change', 'What changes', 'textarea', REQ), F('reason', 'Reason', 'textarea', REQ)] });
  add('PU-DEL', { label: 'Delivery tracking', sheet: 'DELIVERIES', title: 'po_ref', fields: [F('po_ref', 'PO number', 'docref', req({ refs: ['PU-PO'] })), F('grn_ref', 'GRN number'), F('status_note', 'Status')], fromHandover: 'H06' });
  var score = function (k, l) { return F(k, l + ' (1 poor - 5 excellent)', 'select', req({ options: ['1', '2', '3', '4', '5'] })); };
  add('PU-VE', { label: 'Vendor evaluation', sheet: 'VENDOR_EVALUATIONS', title: 'vendor', fields: [   // P24: recommendation approved 20 Dec 2026
    F('vendor', 'Vendor', 'ref', req({ ref: 'VEN' })), F('period', 'Period (e.g. 2026-27 Q3)', 'text', REQ), score('price', 'Price'), score('quality', 'Quality'), score('delivery', 'Delivery on time'),
    score('documents', 'Documents and compliance (GST invoice, test certificates)'), score('service', 'Service and response'), F('remarks', 'Remarks', 'textarea')], scored: true });

  // ---------- 06 Operations ----------
  add('OP-WO', { label: 'Work order', sheet: 'WORK_ORDERS', title: 'description', fields: [
    F('description', 'Work', 'textarea', REQ), F('area', 'Area and sub-area', 'select', req({ options: AREAS })), F('planned_start', 'Planned start', 'date'), F('planned_end', 'Planned end', 'date'), F('supervisor', 'Supervisor')] });
  add('OP-JC', { label: 'Job card', sheet: 'JOB_CARDS', title: 'task', fields: [F('wo_ref', 'Work order', 'docref', req({ refs: ['OP-WO'] })), F('task', 'Task', 'textarea', REQ), F('assigned_to', 'Assigned to')] });
  add('OP-MD', { label: 'Manpower deployment', sheet: 'MANPOWER_DEPLOYMENT', title: 'person', fields: [
    person(), F('wo_ref', 'Work order', 'docref', req({ refs: ['OP-WO'] })), F('area', 'Area', 'select', req({ options: AREAS }))], note: 'Only people inside the gate and cleared can be deployed.', needsInside: true });
  add('OP-ED', { label: 'Equipment deployment', sheet: 'EQUIPMENT_DEPLOYMENT', title: 'item', fields: [
    F('item', 'Equipment (Store item)', 'text', REQ), F('wo_ref', 'Work order', 'docref', req({ refs: ['OP-WO'] })), F('area', 'Area', 'select', req({ options: AREAS }))], note: 'Only equipment with a valid inspection can be deployed.', needsInspection: true });
  add('OP-PR', { label: 'Production report', sheet: 'PRODUCTION_REPORTS', title: 'wo_ref', fields: [
    F('wo_ref', 'Work order', 'docref', req({ refs: ['OP-WO'] })), F('planned', 'Planned', 'textarea'), F('actual', 'Actual progress', 'textarea', REQ), F('remarks', 'Supervisor remarks', 'textarea'), F('outstanding', 'Outstanding work', 'textarea')] });
  add('OP-DT', { label: 'Downtime', sheet: 'DOWNTIME', title: 'equipment', fields: [
    F('equipment', 'Equipment', 'text', REQ), F('area', 'Area', 'select', req({ options: AREAS })), F('from_time', 'From', 'datetime', REQ), F('to_time', 'To', 'datetime'), F('cause', 'Cause', 'textarea', REQ)] });
  add('OP-HO', { label: 'Shift handover', sheet: 'SHIFT_HANDOVERS', title: 'DOC_DATE', fields: [
    F('from_manager', 'Handed over by', 'text', REQ), F('to_manager', 'Taken over by', 'text', REQ), F('notes', 'Handover notes', 'textarea', REQ)], note: 'One 12-hour shift, 08:00 to 20:00 (P5).' });
  add('OP-MR', { label: 'Material request', sheet: 'MATERIAL_REQUESTS', title: 'wo_ref', fields: [F('wo_ref', 'Work order', 'docref', req({ refs: ['OP-WO'] })), F('required_by', 'Required by', 'date')],
    lines: lines('MR_LINES', [F('item', 'Item (Store item number or description)', 'text', REQ), F('qty', 'Quantity', 'number', REQ)]), handovers: [{ code: 'H10', to: 'ST', on: ['submit'] }] });

  // ---------- 07 Safety ----------
  add('SF-PTW', { label: 'JTRWF permit register', sheet: 'JTRWF_PERMITS', title: 'jtrwf_permit_no', fields: [
    F('jtrwf_permit_no', 'JTRWF permit number', 'text', REQ), F('scan_link', 'Scan of the permit (Drive link)'),
    F('wo_ref', 'Work order'), F('area', 'Area', 'select', req({ options: AREAS })),
    F('valid_from', 'Valid from (as on the permit)', 'datetime', REQ), F('valid_to', 'Valid to (as on the permit)', 'datetime', REQ),
    F('permit_type', 'Permit type, exactly as printed on the JTRWF permit', 'text', REQ), F('approvals', 'Approvals, exactly as signed on the permit (name and role, in order)', 'textarea', REQ)],
    note: 'Records permits issued by JTRWF, copied exactly from the permit. BALSONS issues no permits and adds no types or levels (P4, 20 Dec 2026).', handovers: [{ code: 'H12', to: 'OP', on: ['submit'] }] });
  add('SF-JSA', { label: 'Job safety analysis', sheet: 'JSA', title: 'job', fields: [F('job', 'Job', 'text', REQ), F('wo_ref', 'Work order'), F('hazards', 'Hazards', 'textarea', REQ), F('controls', 'Controls', 'textarea', REQ)] });
  add('SF-TBT', { label: 'Toolbox talk', sheet: 'TOOLBOX_TALKS', title: 'topic', fields: [F('topic', 'Topic', 'text', REQ), F('area', 'Area', 'select', { options: AREAS }), F('conducted_by', 'Conducted by', 'text', REQ)],
    lines: lines('TOOLBOX_ATTENDANCE', [F('person', 'Person ID', 'text', REQ), F('name', 'Name')]) });
  add('SF-RA', { label: 'Risk assessment', sheet: 'RISK_ASSESSMENTS', title: 'activity', fields: [
    F('activity', 'Activity', 'text', REQ), F('work_type', 'Work type', 'select', req({ options: ['Work at height', 'Hot work', 'Confined space', 'Electrical isolation', 'Heavy lifting', 'Other'] })),
    F('hazards', 'Hazards', 'textarea', REQ), F('controls', 'Controls', 'textarea', REQ)] });
  add('SF-INSP', { label: 'Safety inspection', sheet: 'INSPECTIONS', title: 'subject', fields: [F('subject', 'What was inspected', 'text', REQ), F('area', 'Area', 'select', { options: AREAS }), F('findings', 'Findings', 'textarea', REQ)] });
  add('SF-INC', { label: 'Incident', sheet: 'INCIDENTS', title: 'description', fields: [
    F('occurred_at', 'When', 'datetime', REQ), F('area', 'Area', 'select', req({ options: AREAS })), F('description', 'What happened', 'textarea', REQ), F('people', 'People involved'), F('investigation', 'Investigation', 'textarea')],
    handovers: [{ code: 'H12', to: 'OP', on: ['submit'] }] });
  add('SF-NM', { label: 'Near miss', sheet: 'NEAR_MISSES', title: 'description', fields: [F('occurred_at', 'When', 'datetime', REQ), F('area', 'Area', 'select', req({ options: AREAS })), F('description', 'What happened', 'textarea', REQ)] });
  add('SF-CAPA', { label: 'CAPA', sheet: 'CAPA', title: 'action', expiry: 'due_date', fields: [
    F('source_ref', 'Incident / inspection number'), F('action', 'Action', 'textarea', REQ), F('owner', 'Owner', 'text', REQ), F('due_date', 'Due date', 'date', REQ), F('closure_evidence', 'Closure evidence', 'textarea')] });
  add('SF-TRN', { label: 'Safety training and clearance', sheet: 'SAFETY_TRAINING', title: 'training', expiry: 'valid_to', fields: [
    person(), F('training', 'Induction or training', 'text', REQ), F('gate_clearance', 'Counts as safety clearance for the Gate', 'bool'), F('valid_to', 'Valid to', 'date', REQ)],
    handovers: [{ code: 'H02', to: 'GT', on: ['submit'], when: 'gate_clearance' }], fromHandover: 'H09' });
  add('SF-PPE', { label: 'PPE issue', sheet: 'PPE_ISSUES', title: 'person', fields: [person(), F('ppe', 'PPE issued', 'text', REQ), F('qty', 'Quantity', 'number', REQ)] });
  return M;
})();

/** Gate's own copy of HR and Safety validity (filled by hand-overs H01 and H02); Gate never reads another portal's sheet. */
var PORTAL_EXTRA = {
  GT: { PERSON_VALIDITY: ['PERSON_ID', 'NAME', 'KIND', 'HR_STATUS', 'HR_VALID_TO', 'SAFETY_TRAINING', 'SAFETY_VALID_TO', 'HR_REF', 'SAFETY_REF', 'UPDATED_AT'] },
  PY: { ATTENDANCE_EVENTS: ['EVENT_ID', 'PERSON_ID', 'DIRECTION', 'TS', 'VISIT_REF', 'RECEIVED_AT'],
        ATTENDANCE: ['KEY', 'PERSON_ID', 'DATE', 'FIRST_IN', 'LAST_OUT', 'STATUS', 'OT_HOURS', 'REASON', 'VERIFIED_BY', 'VERIFIED_AT'] }
};
var INBOX_COLUMNS = ['EVENT_ID', 'CODE', 'TYPE', 'FROM_PORTAL', 'SOURCE_REF', 'PAYLOAD', 'RECEIVED_AT', 'STATUS', 'RESULT_REF', 'REASON', 'DONE_BY', 'DONE_AT'];

var Modules = (function () {
  function upper(k) { return String(k).toUpperCase(); }
  function forPortal(p) { return Object.keys(MODULES).filter(function (k) { return MODULES[k].portal === p; }).map(function (k) { return MODULES[k]; }); }
  function columns(m) { return COMMON_COLUMNS.concat(m.fields.map(function (f) { return upper(f.key); })); }
  function lineColumns(m) { return LINE_COMMON.concat(m.lines.fields.map(function (f) { return upper(f.key); })); }
  /** Schemas (sheet -> columns) and primary keys for one portal's workbook. */
  function schemas(p) {
    var s = {}, pk = {};
    forPortal(p).forEach(function (m) {
      s[m.sheet] = columns(m); pk[m.sheet] = 'RECORD_UID';
      if (m.lines) { s[m.lines.sheet] = lineColumns(m); pk[m.lines.sheet] = 'LINE_UID'; }
    });
    s.INBOX = INBOX_COLUMNS; pk.INBOX = 'EVENT_ID';
    var extra = PORTAL_EXTRA[p] || {};
    Object.keys(extra).forEach(function (n) { s[n] = extra[n]; pk[n] = extra[n][0]; });
    return { schemas: s, pks: pk };
  }
  function get(key) { var m = MODULES[key]; if (!m) fail('UNKNOWN_MODULE', 'No such module ' + key, 404); return m; }
  /** Which portals a user may work in: Admin all eight (document 07), a manager their own only. */
  function portalsFor(user) { if (user.role === 'ADMIN') return CONFIG.PORTALS.slice(); var p = ROLE_PORTAL[user.role]; return p ? [p] : []; }
  function assertPortal(user, p) { if (portalsFor(user).indexOf(p) < 0) fail('FORBIDDEN', 'This portal is not yours', 403); }
  /** What the screens need: fields, labels, waiting decisions. */
  function describe(p) {
    return forPortal(p).map(function (m) {
      return { key: m.key, label: m.label, idPrefix: m.ownId ? 'Existing ID' : CONFIG.COMPANY + '-' + ID_TYPES[m.idType].code, ownId: m.ownId || '', master: !!m.master, title: m.title || '', fields: m.fields, lines: m.lines ? m.lines.fields : null,
        waiting: m.waiting || '', waitingNote: m.waitingNote || '', systemOnly: !!m.systemOnly, calcLines: !!m.calcLines, approval: m.approval || '', approvers: (APPROVAL_AUTHORITY[m.key] || {}).roles || [], scored: !!m.scored, note: m.note || '', print: m.print || '', totals: !!m.totals, fromHandover: m.fromHandover || '', expiry: m.expiry || '',
        handovers: (m.handovers || []).map(function (h) { return h.code + ' to ' + PORTAL_TITLE[h.to]; }) };
    });
  }
  return { forPortal: forPortal, schemas: schemas, get: get, portalsFor: portalsFor, assertPortal: assertPortal, describe: describe, columns: columns, upper: upper };
})();
