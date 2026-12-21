import React, { useState } from 'react';
import { useLoad, Status, Badge, Page, Table, ReasonConfirm } from './ui.jsx';
import { friendly } from './lib/api.js';
import { when, route, EVENT_STATUS, ROLE_NAME, PORTAL_NAME } from './lib/format.js';
import { digitsOnly, newPinProblem } from './lib/pin.js';

const statusKind = (s) => ({ ACKNOWLEDGED: 'good', DELIVERED: 'good', CREATED: 'info', FAILED: 'warn', STOPPED: 'bad', RETURNED: 'warn' }[s] || '');
const idem = () => 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);

// ---------- Users and PINs ----------
export function Users({ api, token, me }) {
  const list = useLoad(api, token, 'admin.user.list');
  const roles = useLoad(api, token, 'admin.roles.view');
  const [form, setForm] = useState(null);       // null = closed, {} = new user
  const [reset, setReset] = useState(null);     // user being given a new temporary PIN
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const loginRoles = (roles.data ? roles.data.roles : []).filter(r => !r.waiting);
  const [made, setMade] = useState(null);
  const [mgrConfirm, setMgrConfirm] = useState(false);
  const [showOff, setShowOff] = useState(false); const [resetText, setResetText] = useState('');
  async function resetUsers() {
    setErr(''); setNote('');
    try { const r = await api.call('admin.user.resetToCore', { confirm: resetText }, token, idem()); setResetText(''); setMade(null); list.reload();
      setNote(r.disabled.length + ' user(s) disabled and signed out; sign-in names freed. Still active: ' + r.kept.map(k => k.name + ' (' + k.uid + ')').join(', ') + '. Now create the portal managers.'); }
    catch (e) { setErr(friendly(e)); }
  }
  const rows = (list.data || []).filter(u => showOff || u.status === 'ACTIVE'), off = (list.data || []).length - (list.data || []).filter(u => u.status === 'ACTIVE').length;
  async function createManagers() {
    setErr(''); setNote('');
    try { setMade(await api.call('admin.user.createManagers', { confirm: true }, token, idem())); setMgrConfirm(false); list.reload(); }
    catch (e) { setErr(friendly(e)); }
  }

  async function setStatus(u, status) {
    setErr(''); setNote('');
    try { await api.call('admin.user.setStatus', { uid: u.uid, status }, token, idem()); setNote(u.name + ' is now ' + (status === 'ACTIVE' ? 'active.' : 'disabled. Open sessions end at the next call.')); list.reload(); }
    catch (e) { setErr(friendly(e)); }
  }
  return (
    <Page title="Users and PINs" sub="Sign-in is by User ID and a 6-digit PIN only. There is no public sign-up. A PIN is never shown again after it is set."
      actions={<button className="btn primary" onClick={() => { setForm({ name: '', role: '', tempPin: '' }); setNote(''); setErr(''); }}>+ New user</button>}>
      {note ? <div className="msg info">{note}</div> : null}
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <div className="panel">
        <h3>Portal managers</h3>
        <p className="muted sm">Creates one manager for each portal with the sign-in names MGR.GATE, MGR.HR, MGR.PAYROLL, MGR.STORE, MGR.PURCHASE, MGR.OPERATIONS and MGR.SAFETY. Each gets its own random temporary PIN, shown once below; each must set their own PIN at first sign-in. Names already in use are skipped.</p>
        {made ? <div className="msg info"><strong>Write these down or print this screen now. The temporary PINs are not shown again.</strong>
          <Table rows={made.map(m => ({ id: m.login, ...m }))} cols={[{ k: 'login', h: 'Sign-in name' }, { k: 'uid', h: 'User ID' }, { k: 'name', h: 'Role' }, { k: 'tempPin', h: 'Temporary PIN', r: (m) => m.skipped ? 'already existed' : <strong className="pin">{m.tempPin}</strong> }]} />
          <div className="form-actions"><button className="btn ghost dark" onClick={() => window.print()}>Print</button><button className="btn ghost dark" onClick={() => setMade(null)}>I have noted them, hide</button></div></div>
          : <><label className="check"><input type="checkbox" checked={mgrConfirm} onChange={e => setMgrConfirm(e.target.checked)} /> Create the portal managers that do not exist yet</label>
            <div className="form-actions"><button className="btn primary" disabled={!mgrConfirm} onClick={createManagers}>Create portal managers</button></div></>}
      </div>
      <div className="panel">
        <h3>TEST only: back to two users</h3>
        <p className="muted sm">Keeps you and the Payroll approver. Every other user is disabled, signed out and their sign-in name (MGR.GATE…) freed so the portal managers can be created again. Nothing is deleted; User IDs are never reused, so new users get the next numbers. Type RESET USERS to confirm.</p>
        <div className="form-actions"><input className="text" value={resetText} onChange={e => setResetText(e.target.value)} placeholder="RESET USERS" aria-label="Type RESET USERS to confirm" />
          <button className="btn danger" disabled={resetText.trim().toUpperCase() !== 'RESET USERS'} onClick={resetUsers}>Reset users</button></div>
      </div>
      {form ? <UserForm api={api} token={token} form={form} setForm={setForm} roles={loginRoles} waiting={(roles.data ? roles.data.roles : []).filter(r => r.waiting)} onDone={(m) => { setForm(null); setNote(m); list.reload(); }} /> : null}
      {reset ? <ResetForm api={api} token={token} user={reset} onClose={() => setReset(null)} onDone={(m) => { setReset(null); setNote(m); list.reload(); }} /> : null}
      <Status loading={list.loading && !list.data} error={list.error} />
      {off ? <label className="check"><input type="checkbox" checked={showOff} onChange={e => setShowOff(e.target.checked)} /> Show {off} disabled user(s)</label> : null}
      <Table rows={list.data ? rows : null} cols={[
        { k: 'uid', h: 'User ID' }, { k: 'login', h: 'Sign-in name' }, { k: 'name', h: 'Name' }, { k: 'role', h: 'Role', r: (u) => ROLE_NAME[u.role] || u.role },
        { k: 'status', h: 'Status', r: (u) => <Badge kind={u.status === 'ACTIVE' ? 'good' : 'bad'}>{u.status === 'ACTIVE' ? 'Active' : 'Disabled'}</Badge> },
        { k: 'mustChangePin', h: 'PIN', r: (u) => u.mustChangePin ? <Badge kind="warn">Must change at next sign-in</Badge> : 'Set by the user' },
        { k: 'act', h: '', r: (u) => u.uid === me.uid ? <span className="muted sm">You</span> : <span className="row-actions">
          <button className="link-btn dark" onClick={() => { setReset(u); setForm(null); setNote(''); }}>New temporary PIN</button>
          <button className="link-btn dark" onClick={() => setStatus(u, u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')}>{u.status === 'ACTIVE' ? 'Disable' : 'Enable'}</button></span> }]} />
    </Page>
  );
}

function PinField({ value, setValue }) {
  return <input className="text" inputMode="numeric" autoComplete="off" maxLength={6} value={value} onChange={e => setValue(digitsOnly(e.target.value).slice(0, 6))} placeholder="6 digits" />;
}

function UserForm({ api, token, form, setForm, roles, waiting, onDone }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const problem = form.tempPin.length === 6 ? newPinProblem('', form.tempPin, form.tempPin) : '';
  const ready = form.name.trim().length >= 2 && form.role && form.tempPin.length === 6 && !problem;
  async function save(ev) {
    ev.preventDefault(); if (!ready || busy) return; setBusy(true); setErr('');
    try { const u = await api.call('admin.user.create', { name: form.name.trim(), role: form.role, tempPin: form.tempPin }, token, idem()); onDone('User ' + u.uid + ' (' + u.name + ') was created. Give them the temporary PIN in person; they must change it at first sign-in.'); }
    catch (e) { setErr(friendly(e)); setBusy(false); }
  }
  return (
    <form className="panel form" onSubmit={save}>
      <h3>New user</h3>
      <div className="grid2">
        <div className="field"><label>Full name</label><input className="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field"><label>Role</label><select className="text" value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}><option value="">Choose...</option>{roles.map(r => <option key={r.role} value={r.role}>{ROLE_NAME[r.role] || r.role}</option>)}</select></div>
        <div className="field"><label>Temporary PIN</label><PinField value={form.tempPin} setValue={v => setForm({ ...form, tempPin: v })} />{problem ? <div className="hint bad">{problem}</div> : <div className="hint">Not shown again. The user must change it at first sign-in.</div>}</div>
      </div>
      {waiting.length ? <p className="muted sm">{waiting.map(w => (ROLE_NAME[w.role] || w.role) + ' cannot be created until management answers ' + w.waiting).join('. ')}.</p> : null}
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <div className="form-actions"><button className="btn primary" disabled={!ready || busy}>{busy ? 'Saving...' : 'Create user'}</button><button type="button" className="btn ghost dark" onClick={() => setForm(null)}>Cancel</button></div>
    </form>
  );
}

function ResetForm({ api, token, user, onClose, onDone }) {
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const problem = pin.length === 6 ? newPinProblem('', pin, pin) : '';
  async function save(ev) {
    ev.preventDefault(); if (pin.length !== 6 || problem || busy) return; setBusy(true); setErr('');
    try { await api.call('admin.user.resetPin', { uid: user.uid, tempPin: pin }, token, idem()); onDone('A new temporary PIN was set for ' + user.name + '. Their open sessions ended; they must change the PIN at next sign-in.'); }
    catch (e) { setErr(friendly(e)); setBusy(false); }
  }
  return (
    <form className="panel form" onSubmit={save}>
      <h3>New temporary PIN for {user.name} ({user.uid})</h3>
      <div className="field"><label>Temporary PIN</label><PinField value={pin} setValue={setPin} />{problem ? <div className="hint bad">{problem}</div> : <div className="hint">Not shown again.</div>}</div>
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <div className="form-actions"><button className="btn primary" disabled={pin.length !== 6 || !!problem || busy}>{busy ? 'Saving...' : 'Set temporary PIN'}</button><button type="button" className="btn ghost dark" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

// ---------- Events and handovers ----------
export function Handovers({ api, token }) {
  const [status, setStatus] = useState('');
  const list = useLoad(api, token, 'admin.events.list', status ? { status } : {});
  const [q, setQ] = useState(''); const [trace, setTrace] = useState(null); const [terr, setTerr] = useState(''); const [busy, setBusy] = useState(false);
  async function find(ev) {
    ev.preventDefault(); setTerr(''); setTrace(null); setBusy(true);
    try { setTrace(await api.call('control.trace', { query: q.trim() }, token)); } catch (e) { setTerr(friendly(e)); } setBusy(false);
  }
  const rows = list.data ? list.data.filter(e => e.toPortal).slice(-200).reverse() : null;
  return (
    <Page title="Events and handovers" sub="What moved between portals and where it is now. Trace follows one record from start to finish."
      actions={<select className="text sm" value={status} onChange={e => setStatus(e.target.value)}><option value="">All</option>{Object.keys(EVENT_STATUS).map(k => <option key={k} value={k}>{EVENT_STATUS[k]}</option>)}</select>}>
      <form className="panel form inline" onSubmit={find}>
        <label>Handover Trace</label>
        <input className="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Record number or event ID, e.g. BHLS-GT-IN-0001" />
        <button className="btn primary" disabled={busy || q.trim().length < 3}>{busy ? 'Searching...' : 'Trace'}</button>
      </form>
      {terr ? <div className="msg error" role="alert">{terr}</div> : null}
      {trace ? (trace.events.length ? trace.events.map(e => (
        <div key={e.eventId} className="panel trace">
          <div className="panel-head"><h3>{route(e)} · {e.sourceRef || e.type}</h3><Badge kind={statusKind(e.status)}>{EVENT_STATUS[e.status] || e.status}</Badge></div>
          <ol className="steps">{e.steps.map((s, i) => <li key={i}><strong>{s.step}</strong> <span className="muted sm">{when(s.ts)} · {s.actor} · {s.result}</span></li>)}</ol>
          {e.lastError ? <div className="muted sm">Last problem: {e.lastError}</div> : null}
        </div>)) : <p className="muted">Nothing found for {trace.query}.</p>) : null}
      <h3>Hand-overs</h3>
      <Status loading={list.loading && !rows} error={list.error} />
      <Table rows={rows} empty="No hand-overs." cols={[{ k: 'createdAt', h: 'Created', r: (e) => when(e.createdAt) }, { k: 'route', h: 'From / to', r: route }, { k: 'sourceRef', h: 'Record' }, { k: 'attempts', h: 'Tries' },
        { k: 'status', h: 'Status', r: (e) => <Badge kind={statusKind(e.status)}>{EVENT_STATUS[e.status] || e.status}</Badge> }]} />
    </Page>
  );
}

// ---------- Emergency Control ----------
export function Emergency({ api, token }) {
  const pauses = useLoad(api, token, 'control.pause.list');
  const roles = useLoad(api, token, 'admin.roles.view');
  const recov = useLoad(api, token, 'control.recovery.list');
  const events = useLoad(api, token, 'admin.events.list', { status: 'FAILED' });
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const refresh = () => { pauses.reload(); events.reload(); recov.reload(); };
  async function run(action, data, done) {
    setErr(''); setMsg('');
    try { const r = await api.call(action, data, token, idem()); setMsg(done(r)); refresh(); return true; } catch (e) { setErr(friendly(e)); return false; }
  }
  return (
    <Page title="Emergency Control" sub="Stops saving where it is needed. Every action needs a reason, is written to the audit trail, and can be lifted. Reading and signing out always stay available.">
      {msg ? <div className="msg info">{msg}</div> : null}
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <PauseForm roles={roles.data} run={run} />
      <div className="panel"><h3>Pauses in force</h3>
        <Status loading={pauses.loading && !pauses.data} error={pauses.error} />
        <LiftList list={pauses.data} run={run} />
      </div>
      <SignOutAll run={run} />
      <div className="panel"><h3>Hand-overs that failed (retrying)</h3>
        <Status loading={events.loading && !events.data} error={events.error} />
        <BlockList list={events.data} run={run} />
      </div>
      <div className="panel"><h3>Records saved half-way</h3>
        <Status loading={recov.loading && !recov.data} error={recov.error} />
        <Table rows={recov.data} empty="None. Nothing is waiting for recovery." cols={[{ k: 'ref', h: 'Record' }, { k: 'type', h: 'Type' }, { k: 'createdAt', h: 'Saved', r: (r) => when(r.createdAt) }]} />
      </div>
    </Page>
  );
}

function PauseForm({ roles, run }) {
  const [type, setType] = useState('PORTAL'); const [target, setTarget] = useState(''); const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false);
  const [users, setUsers] = useState('');
  const targets = type === 'PORTAL' ? (roles ? roles.portals : []).map(p => ({ v: p, l: p + ' · ' + (PORTAL_NAME[p] || p) })) : type === 'ACTION' ? (roles ? roles.pausableActions : []).map(a => ({ v: a, l: a })) : [];
  const ready = reason.trim().length >= 5 && confirm && (type === 'USER' ? users.trim().length > 3 : !!target);
  async function go(ev) {
    ev.preventDefault(); if (!ready) return;
    const t = type === 'USER' ? users.trim().toUpperCase() : target;
    const ok = await run('control.pause.set', { pauseType: type, target: t, reason: reason.trim(), confirm: true }, () => 'Paused: ' + type.toLowerCase() + ' ' + t + '. Everyone sees a banner with your reason.');
    if (ok) { setReason(''); setConfirm(false); setTarget(''); setUsers(''); }
  }
  return (
    <form className="panel form" onSubmit={go}>
      <h3>Pause saving</h3>
      <div className="grid2">
        <div className="field"><label>What to pause</label><select className="text" value={type} onChange={e => { setType(e.target.value); setTarget(''); }}><option value="PORTAL">A whole portal</option><option value="ACTION">One saving action</option><option value="USER">One user</option></select></div>
        {type === 'USER'
          ? <div className="field"><label>User ID</label><input className="text" value={users} onChange={e => setUsers(e.target.value)} placeholder="BHLS-USR-0002" /></div>
          : <div className="field"><label>{type === 'PORTAL' ? 'Portal' : 'Action'}</label><select className="text" value={target} onChange={e => setTarget(e.target.value)}><option value="">Choose...</option>{targets.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></div>}
      </div>
      <ReasonConfirm reason={reason} setReason={setReason} confirm={confirm} setConfirm={setConfirm} label="I understand people will be unable to save until I lift this" />
      <div className="form-actions"><button className="btn danger" disabled={!ready}>Pause</button></div>
    </form>
  );
}

function LiftList({ list, run }) {
  const [open, setOpen] = useState(''); const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false);
  if (!list) return null;
  if (!list.length) return <p className="muted">No pause is in force.</p>;
  return <div>{list.map(p => (
    <div key={p.id} className="row-item">
      <div><strong>{p.pauseType === 'PORTAL' ? 'Portal ' + p.target : p.pauseType === 'ACTION' ? 'Action ' + p.target : 'User ' + p.target}</strong><div className="muted sm">{p.reason} · {p.setBy} · {when(p.setAt)}</div></div>
      {open === p.id ? <div className="inline-form"><ReasonConfirm reason={reason} setReason={setReason} confirm={confirm} setConfirm={setConfirm} label="Lift this pause" />
        <button className="btn primary" disabled={reason.trim().length < 5 || !confirm} onClick={async () => { if (await run('control.pause.lift', { id: p.id, reason: reason.trim(), confirm: true }, () => 'Pause lifted.')) { setOpen(''); setReason(''); setConfirm(false); } }}>Lift</button></div>
        : <button className="btn ghost dark" onClick={() => { setOpen(p.id); setReason(''); setConfirm(false); }}>Lift pause</button>}
    </div>))}</div>;
}

function SignOutAll({ run }) {
  const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false);
  return (
    <div className="panel"><h3>Sign everyone out</h3>
      <p className="muted sm">Ends every session now, including yours. Everyone must sign in again with their PIN.</p>
      <ReasonConfirm reason={reason} setReason={setReason} confirm={confirm} setConfirm={setConfirm} label="I want everyone signed out" />
      <div className="form-actions"><button className="btn danger" disabled={reason.trim().length < 5 || !confirm} onClick={() => run('control.sessions.revokeAll', { reason: reason.trim(), confirm: true }, (r) => r.ended + ' session(s) ended.').then(ok => { if (ok) { setReason(''); setConfirm(false); } })}>Sign everyone out</button></div>
    </div>
  );
}

function BlockList({ list, run }) {
  const [open, setOpen] = useState(''); const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false);
  const rows = (list || []).filter(e => e.toPortal);
  if (!list) return null;
  if (!rows.length) return <p className="muted">No hand-over is failing.</p>;
  return <div>{rows.map(e => (
    <div key={e.id} className="row-item">
      <div><strong>{route(e)} · {e.sourceRef || e.type}</strong><div className="muted sm">{e.attempts} tries · {e.lastError || ''}</div></div>
      {open === e.id ? <div className="inline-form"><ReasonConfirm reason={reason} setReason={setReason} confirm={confirm} setConfirm={setConfirm} label="Stop retrying this hand-over" />
        <button className="btn danger" disabled={reason.trim().length < 5 || !confirm} onClick={async () => { if (await run('control.event.block', { eventId: e.id, reason: reason.trim(), confirm: true }, () => 'Hand-over stopped. It can be released later.')) { setOpen(''); setReason(''); setConfirm(false); } }}>Stop it</button></div>
        : <button className="btn ghost dark" onClick={() => { setOpen(e.id); setReason(''); setConfirm(false); }}>Stop retrying</button>}
    </div>))}</div>;
}
