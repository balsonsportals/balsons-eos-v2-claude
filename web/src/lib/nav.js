// What each role sees in the side menu. Portal screens are added one portal at a time, only after management approves the one before.
export function menuFor(user) {
  if (user && user.role === 'ADMIN') return [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'exceptions', label: 'Risk & Exception Centre' },
    { id: 'users', label: 'Users and PINs' },
    { id: 'roles', label: 'Roles and permissions' },
    { id: 'approvals', label: 'Approvals' },
    { id: 'dossier', label: '360 dossier' },
    { id: 'handovers', label: 'Events and handovers' },
    { id: 'emergency', label: 'Emergency Control' },
    { id: 'audit', label: 'Audit history' }
  ];
  return [{ id: 'dashboard', label: 'Dashboard' }];
}
export function portalTitle(user) { return user && user.role === 'ADMIN' ? 'Admin / Master Control' : 'BALSONS EOS V2'; }
export function pageTitle(menu, id) { const m = menu.find(x => x.id === id); return m ? m.label : 'Dashboard'; }
