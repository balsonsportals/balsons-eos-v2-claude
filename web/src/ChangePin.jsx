import React, { useState } from 'react';
import PinBoxes from './PinBoxes.jsx';
import { newPinProblem, pinComplete } from './lib/pin.js';
import { friendly } from './lib/api.js';

// Shown right after the first sign-in, and whenever Admin has reset a PIN. Nothing else opens until it is done.
export default function ChangePin({ api, token, user, onDone, onSignOut }) {
  const [oldPin, setOld] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = pinComplete(a) && pinComplete(b) ? newPinProblem(oldPin, a, b) : '';
  const ready = pinComplete(oldPin) && pinComplete(a) && pinComplete(b) && !problem && !busy;
  async function submit() {
    if (!ready) return;
    setBusy(true); setError('');
    try { await api.call('auth.changePin', { oldPin, newPin: a }, token); setOld(''); setA(''); setB(''); onDone(); }
    catch (e) { setError(friendly(e)); } finally { setBusy(false); }
  }
  return (
    <div className="login-page" style={{ backgroundImage: 'url(/login-bg.jpg)' }}>
      <form className="login-card" onSubmit={e => { e.preventDefault(); submit(); }} autoComplete="off">
        <h1>Set your own PIN</h1>
        <p className="sub">Hello {user.name}. Choose a private 6-digit PIN. Do not share it with anyone, including Admin.</p>
        <PinBoxes id="old" label="Current PIN" value={oldPin} onChange={setOld} autoFocus />
        <PinBoxes label="New PIN" value={a} onChange={setA} />
        <PinBoxes label="New PIN again" value={b} onChange={setB} onEnter={submit} />
        {problem ? <div className="msg error" role="alert">{problem}</div> : null}
        {error ? <div className="msg error" role="alert">{error}</div> : null}
        <button className="btn primary wide" type="submit" disabled={!ready}>{busy ? 'Saving...' : 'Save new PIN'}</button>
        <button className="btn link" type="button" onClick={onSignOut}>Sign out</button>
      </form>
    </div>
  );
}
