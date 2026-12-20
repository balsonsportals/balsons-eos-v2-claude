const pad = (n) => String(n).padStart(2, '0');
// Dates are shown day-month-year, 24-hour, in Indian time (the site's time).
export function when(iso) {
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + 19800000); if (isNaN(d)) return String(iso);
  return pad(d.getUTCDate()) + '-' + pad(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}
export const PORTAL_NAME = { AD: 'Admin', GT: 'Gate', HR: 'HR', PY: 'Payroll', ST: 'Store', PU: 'Purchase', OP: 'Operations', SF: 'Safety' };
export const ROLE_NAME = { ADMIN: 'Admin', GATE_MGR: 'Gate Manager', HR_MGR: 'HR Manager', PAYROLL_MGR: 'Payroll Manager', STORE_MGR: 'Store Manager', PURCHASE_MGR: 'Purchase Manager', OPS_MGR: 'Operations Manager', SAFETY_MGR: 'Safety Manager', PAYROLL_APPROVER: 'Payroll Approver' };
export const EVENT_STATUS = { CREATED: 'Waiting', DELIVERED: 'Delivered', ACKNOWLEDGED: 'Acknowledged', RETURNED: 'Returned', FAILED: 'Retrying', STOPPED: 'Stopped' };
export function route(e) { return (PORTAL_NAME[e.fromPortal] || e.fromPortal) + ' to ' + (PORTAL_NAME[e.toPortal] || e.toPortal); }
