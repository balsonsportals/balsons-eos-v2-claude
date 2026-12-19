// What each role sees in the side menu. Portal screens are added one portal at a time, only after management approves the one before.
export const ROLE_LABEL = { ADMIN: 'Admin' };
export function menuFor(user) {
  const items = [{ id: 'dashboard', label: 'Dashboard' }];
  return items;
}
export function portalTitle(user) { return user && user.role === 'ADMIN' ? 'Admin / Master Control' : 'BALSONS EOS V2'; }
