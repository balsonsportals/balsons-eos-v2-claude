// API client. The only thing it knows is the public web-app address; it never holds a PIN, hash or secret.
// Requests are text/plain POSTs (no CORS pre-flight) and answers are { ok, data } or { ok:false, error:{code,message} }.
export class ApiError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status || 0; }
}
export function makeApi(baseUrl, fetchImpl, waitImpl) {
  const f = fetchImpl || ((...a) => fetch(...a));
  const wait = waitImpl || ((ms) => new Promise((r) => setTimeout(r, ms)));
  // BUSY means another save held the lock and nothing was done, so trying again is safe. Up to 3 more tries, 2, 4 and 6 s apart.
  async function call(action, data, token, idemKey) {
    for (let i = 0; ; i++) {
      try { return await once(action, data, token, idemKey); }
      catch (e) { if (e.code !== 'BUSY' || i >= 3) throw e; await wait(2000 * (i + 1)); }
    }
  }
  async function once(action, data, token, idemKey) {
    if (!baseUrl) throw new ApiError('NO_API_URL', 'The system address is not set up', 0);
    let res;
    try {
      res = await f(baseUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, data: data || {}, token: token || undefined, idemKey: idemKey || undefined }), redirect: 'follow' });
    } catch (e) { throw new ApiError('NETWORK', 'Cannot reach the system. Check the connection and try again.', 0); }
    let body;
    try { body = await res.json(); } catch (e) { throw new ApiError('BAD_RESPONSE', 'The system gave an unreadable answer', res.status); }
    if (!body || body.ok !== true) {
      const er = (body && body.error) || {};
      throw new ApiError(er.code || 'ERROR', er.message || 'Something went wrong', er.status || res.status);
    }
    return body.data;
  }
  return { call };
}
// Plain words for the codes a person can meet at the login screen.
export function friendly(err) {
  const c = err && err.code;
  const map = {
    AUTH_FAILED: 'User ID or PIN is not correct.',
    ACCOUNT_LOCKED: 'This user is locked for a while after too many wrong PINs. Try again later or ask Admin.',
    SESSION_EXPIRED: 'Your session has ended. Please sign in again.',
    SESSION_IDLE: 'Signed out after 30 minutes without use. Please sign in again.',
    NETWORK: 'Cannot reach the system. Check the connection and try again.',
    NO_SESSION: 'Your session has ended. Please sign in again.',
    PAUSED: 'This part of the system is paused by Admin.',
    FORBIDDEN: 'You do not have permission for this.',
    NO_API_URL: 'The system address is not set up.',
    BUSY: 'The system is busy with other saves. Please try again in a moment.'
  };
  return map[c] || (err && err.message) || 'Something went wrong.';
}
