// Portal screens: menu, Inbox-to-record prefill, state words. Pure functions (tested in tests/lib.test.js).
export const STATE_WORD = { DRAFT: 'Draft', VALID: 'Valid', PENDING_APPROVAL: 'Waiting for approval', APPROVED: 'Approved', NEEDS_FIX: 'Needs fix', BLOCKED: 'Blocked', COMPLETED: 'Completed', CANCELLED: 'Cancelled', PENDING_RECOVERY: 'Being recovered' };
export const STATE_KIND = { DRAFT: 'info', VALID: 'good', PENDING_APPROVAL: 'warn', APPROVED: 'good', NEEDS_FIX: 'warn', BLOCKED: 'bad', COMPLETED: 'good', CANCELLED: '', PENDING_RECOVERY: 'warn' };
const SPECIAL = {
  GT: [{ id: 'muster', label: 'Inside now (muster)' }, { id: 'clearance', label: 'Clearance check' }],
  ST: [{ id: 'stock', label: 'Stock' }, { id: 'tools', label: 'Tool status' }],
  PY: [{ id: 'verify', label: 'Verify attendance' }, { id: 'attendance', label: 'Gate IN / OUT' }, { id: 'approvals', label: 'Approvals (Payroll Approver)' }]
};
export function portalPages(meta) {
  if (!meta) return [];
  const p = meta.portal;
  return [{ id: 'dash', label: 'Dashboard' }, { id: 'inbox', label: 'Inbox' }]
    .concat(SPECIAL[p] || [])
    .concat(meta.modules.map(m => ({ id: 'mod:' + m.key, label: m.label, waiting: m.waiting })))
    .concat([{ id: 'dossier', label: '360 dossier' }, { id: 'expiry', label: 'Expiry alerts' }, { id: 'trace', label: 'Handover trace' }]);
}
// What record an Inbox item can turn into, and what it fills in. Nothing is invented: only what the sender handed over.
// Suggested indent quantity = what brings the item back up to its minimum stock; Purchase checks and changes it before submitting.
export function shortfall(l) { const m = Number(l.minStock), a = Number(l.available); return isFinite(m) && isFinite(a) && m > a ? String(m - a) : ''; }
export const INBOX_TARGET = { H03: 'ST-GRN', H10: 'ST-ISS', H09: 'SF-TRN', H14: 'PU-IND', H06: 'PU-DEL', H04: 'GT-MOUT', H08: 'PYM' };
export function prefillFromInbox(item) {
  const p = item.payload || {};
  switch (item.code) {
    case 'H03': return { data: { gate_ref: p.gateRef || item.sourceRef, po_ref: p.poRef || '', party: p.party || '' }, lines: (p.lines || []).map(l => ({ item: '', qty_received: l.qty || '', qty_accepted: '', remarks: (l.description || '') + (l.unit ? ' (' + l.unit + ')' : '') })) };
    case 'H10': return { data: { mr_ref: p.mrRef || item.sourceRef, work_order: p.woRef || '' }, lines: (p.lines || []).map(l => ({ item: /^BHLS-ITM-/.test(l.item || '') ? l.item : '', qty: l.qty || '' })) };
    case 'H09': return { data: { person: p.personId || '' }, lines: [] };
    case 'H14': return { data: { department: 'Store' }, lines: (p.lines || []).map(l => ({ description: (l.item ? l.item + ' ' : '') + (l.description || ''), qty: shortfall(l), unit: l.unit || '' })) };
    case 'H04': return { data: { challan_ref: p.challanRef || item.sourceRef, vehicle_no: p.vehicleNo || '' }, lines: [] };
    case 'H08': return p.kind === 'JOINING' ? { data: { employee: p.personId || '', name: p.name || '', designation: p.designation || '', department: p.department || '', date_of_joining: p.date || '', category: p.category || '' }, lines: [] } : null;
    case 'H06': return { data: { po_ref: p.poRef || '', grn_ref: p.grnRef || item.sourceRef }, lines: [] };
  }
  return null;
}
export function blankLine(fields) { const o = {}; (fields || []).forEach(f => { if (!f.system) o[f.key] = ''; }); return o; }
export function today() { const d = new Date(Date.now() + 19800000); return d.toISOString().slice(0, 10); }
export function dmy(iso) { if (!iso) return ''; const s = String(iso); const m = /^(\d{4})-(\d{2})-(\d{2})(T(\d{2}):(\d{2}))?/.exec(s); if (!m) return s; if (s.length > 16 && s.endsWith('Z')) { const d = new Date(Date.parse(s) + 19800000).toISOString(); return d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4) + ' ' + d.slice(11, 16); } return m[3] + '-' + m[2] + '-' + m[1] + (m[4] ? ' ' + m[5] + ':' + m[6] : ''); }
