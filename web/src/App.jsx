import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { makeApi, friendly } from './lib/api.js';
import { makeSessionStore, isExpired, isIdle } from './lib/session.js';
import Login from './Login.jsx';
import ChangePin from './ChangePin.jsx';
import Shell from './Shell.jsx';

// Public TEST web-app address (not a secret). A build setting can override it; the PROD address is set only after written approval.
const TEST_API_URL = 'https://script.google.com/macros/s/AKfycbz8aCjcAR6ds6tOvG_VAAJCmrY9VE8RXcpHo0w7IF2vdOWYKfJZMEK14dYJuczIAmsIDg/exec';
const ENV_LABEL = import.meta.env.VITE_ENV_LABEL || 'TEST';
// A PROD build never falls back to the TEST address: without VITE_API_URL it shows "The system address is not set up".
const API_URL = import.meta.env.VITE_API_URL || (ENV_LABEL === 'TEST' ? TEST_API_URL : '');

const ENDED = { NO_SESSION: 1, SESSION_EXPIRED: 1, SESSION_IDLE: 1 };

export default function App() {
  const ended = useRef(null);
  // Every call goes through here: if the server says the session has ended, the page goes straight back to sign-in
  // instead of leaving the menu on screen with an error line (TEST, 21 Dec 2026).
  const api = useMemo(() => { const raw = makeApi(API_URL); return { call: (a, d, t, k) => raw.call(a, d, t, k).catch(e => { if (t && ENDED[e.code] && ended.current) ended.current(friendly(e)); throw e; }) }; }, []);
  const store = useMemo(() => makeSessionStore(), []);
  const [session, setSession] = useState(() => { const s = store.load(); return s && !isExpired(s, Date.now()) ? s : null; });
  const [notice, setNotice] = useState('');
  const last = useRef(Date.now());

  const signOut = useCallback(async (why) => {
    const s = store.load();
    store.clear(); setSession(null); setNotice(why || '');
    if (s) { try { await api.call('auth.logout', {}, s.token); } catch (e) { /* the server also ends it on idle */ } }
  }, [api, store]);
  ended.current = (why) => { store.clear(); setSession(null); setNotice(why || 'Your session has ended. Please sign in again.'); };

  // Any use of the page counts as activity; the server enforces the same limit independently.
  useEffect(() => {
    const bump = () => { last.current = Date.now(); };
    ['pointerdown', 'keydown', 'touchstart'].forEach(ev => window.addEventListener(ev, bump, { passive: true }));
    const t = setInterval(() => {
      if (!session) return;
      if (isExpired(session, Date.now())) signOut('Your session has ended. Please sign in again.');
      else if (isIdle(last.current, session.idleMinutes || 30, Date.now())) signOut('Signed out after ' + (session.idleMinutes || 30) + ' minutes without use.');
    }, 15000);
    return () => { ['pointerdown', 'keydown', 'touchstart'].forEach(ev => window.removeEventListener(ev, bump)); clearInterval(t); };
  }, [session, signOut]);

  // If the server says the session is gone (paused, revoked by Admin, expired), go back to sign-in.
  useEffect(() => {
    if (!session) return;
    api.call('auth.me', {}, session.token).then(u => { const s = { ...session, user: u }; store.save(s); setSession(s); })
      .catch(() => { /* an ended session is handled by the api wrapper above */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function signedIn(s) { last.current = Date.now(); setNotice(''); store.save(s); setSession(s); }
  function pinChanged() { const s = { ...session, user: { ...session.user, mustChangePin: false } }; store.save(s); setSession(s); setNotice(''); }

  if (!session) return <Login api={api} onSignedIn={signedIn} notice={notice} envLabel={ENV_LABEL} />;
  if (session.user.mustChangePin) return <ChangePin api={api} token={session.token} user={session.user} onDone={pinChanged} onSignOut={() => signOut('')} />;
  return <Shell api={api} token={session.token} user={session.user} idleMinutes={session.idleMinutes || 30} onSignOut={() => signOut('')} envLabel={ENV_LABEL} />;
}
