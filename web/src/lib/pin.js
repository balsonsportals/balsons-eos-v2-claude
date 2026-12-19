// Client-side PIN checks are only a convenience; the server enforces the real rules.
export function digitsOnly(s) { return String(s || '').replace(/\D/g, '').slice(0, 6); }
export function pinComplete(s) { return /^\d{6}$/.test(String(s || '')); }
export function newPinProblem(oldPin, a, b) {
  if (!pinComplete(a)) return 'The new PIN must be exactly 6 digits.';
  if (a === oldPin) return 'The new PIN must be different from the old one.';
  if (/^(\d)\1{5}$/.test(a)) return 'Do not use the same digit six times.';
  if ('0123456789012345'.includes(a) || '9876543210987654'.includes(a)) return 'Do not use digits in a simple run like 123456.';
  if (a !== b) return 'The two new PINs are not the same.';
  return '';
}
export function normaliseUid(s) { return String(s || '').trim().toUpperCase(); }
