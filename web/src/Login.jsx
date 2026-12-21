import React, { useState } from 'react';
import PinBoxes from './PinBoxes.jsx';
import { pinComplete, normaliseUid } from './lib/pin.js';
import { friendly } from './lib/api.js';

export default function Login({ api, onSignedIn, notice, envLabel }) {
  const [uid, setUid] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = uid.trim().length >= 5 && pinComplete(pin) && !busy;
  async function submit() {
    if (!ready) return;
    setBusy(true); setError('');
    try {
      const s = await api.call('auth.login', { uid: normaliseUid(uid), pin });
      setPin('');
      onSignedIn(s);
    } catch (e) { setPin(''); setError(friendly(e)); } finally { setBusy(false); }
  }
  return (
    <div className="login-page" style={{ backgroundImage: 'url(/login-bg.jpg)' }}>
      <form className="login-card" onSubmit={e => { e.preventDefault(); submit(); }} autoComplete="off">
        {envLabel && envLabel !== 'PROD' ? <div className="env-flag">{envLabel} system - not live data</div> : null}
        <h1>BALSONS EOS V2</h1>
        <p className="sub">Jupiter JTRWF · Enterprise Operating System</p>
        <div className="field">
          <label htmlFor="uid">User ID or sign-in name</label>
          <input id="uid" className="text" value={uid} onChange={e => setUid(e.target.value)} placeholder="BHLS-USR-0001 or MGR.GATE" autoCapitalize="characters" autoComplete="username" spellCheck={false} autoFocus />
        </div>
        <PinBoxes id="pin" label="6-digit PIN" value={pin} onChange={setPin} onEnter={submit} />
        {notice ? <div className="msg info" role="status">{notice}</div> : null}
        {error ? <div className="msg error" role="alert">{error}</div> : null}
        <button className="btn primary wide" type="submit" disabled={!ready}>{busy ? 'Signing in...' : 'Sign in'}</button>
        <p className="secure">Secure access for authorised BALSONS users only</p>
      </form>
    </div>
  );
}
