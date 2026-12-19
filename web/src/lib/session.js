// The session token lives only in this tab (sessionStorage) and is dropped on sign-out, idle time or tab close.
const KEY = 'eos2.session';
export function makeSessionStore(storage) {
  const st = storage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  return {
    save(s) { try { st && st.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage blocked: stay in memory only */ } },
    load() { try { const v = st && st.getItem(KEY); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    clear() { try { st && st.removeItem(KEY); } catch (e) { /* ignore */ } }
  };
}
export function isExpired(session, nowMs) {
  if (!session || !session.expiresAt) return true;
  return nowMs >= Date.parse(session.expiresAt);
}
export function isIdle(lastActivityMs, idleMinutes, nowMs) { return nowMs - lastActivityMs >= idleMinutes * 60000; }
