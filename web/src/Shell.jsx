import React, { useEffect, useState } from 'react';
import { menuFor, portalTitle, pageTitle } from './lib/nav.js';
import { Dashboard, Exceptions, Roles, Audit } from './pages1.jsx';
import { Users, Handovers, Emergency } from './pages2.jsx';
import { Page } from './ui.jsx';
import { PortalWorkspace, Approvals, Dossier } from './pages3.jsx';
import { portalPages, dmy } from './lib/portal.js';
import { friendly } from './lib/api.js';

function Banners({ api, token }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    let live = true;
    const load = () => api.call('control.banners', {}, token).then(d => { if (live) setList(Array.isArray(d) ? d : []); }).catch(() => {});
    load(); const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, [api, token]);
  if (!list.length) return null;
  return <div className="banners">{list.map(b => <div key={b.id} className="banner" role="alert"><strong>{b.pauseType === 'PORTAL' ? 'Portal ' + b.target : b.pauseType === 'ACTION' ? 'Action ' + b.target : 'Paused'} is paused by Admin.</strong> {b.reason}</div>)}</div>;
}

function SystemCards({ user, health, api, token, admin, setHealth }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const t = health && health.lastSelfTest;
  async function rerun() {
    setBusy(true); setErr('');
    try { const r = await api.call('system.selftest', {}, token); setHealth(h => ({ ...h, lastSelfTest: r })); }
    catch (e) { setErr(e.message || 'The self-test could not run'); }
    setBusy(false);
  }
  return (
    <div className="page"><h3>System</h3><div className="cards">
      <div className="card"><div className="k">Signed in as</div><div className="v sm">{user.name}</div><div className="s">{user.uid} · {user.role}</div></div>
      <div className="card"><div className="k">System</div><div className="v sm">{health ? 'Connected' : 'Checking...'}</div><div className="s">{health ? health.env + ' · version ' + health.version : ''}</div></div>
      <div className="card"><div className="k">Last self-test</div><div className="v sm">{t ? (t.failed ? 'Failed ' + t.failed : 'Passed ' + t.passed) : '-'}</div><div className="s">{t ? 'version ' + t.version : ''}</div></div>
      <div className="card"><div className="k">PIN check time</div><div className="v sm">{t && t.pinTiming ? (t.pinTiming.projectedLoginMs / 1000).toFixed(1) + ' s' : '-'}</div><div className="s">{t && t.pinTiming ? t.pinTiming.configured + ' rounds' : ''}</div></div>
    </div>
    {t && t.failures && t.failures.length ? <div className="panel"><h3>Self-test checks that failed</h3>
      <ul className="plain">{t.failures.map((f, i) => <li key={i}><strong>{f.name}</strong>{f.detail ? <span className="muted"> — {f.detail}</span> : null}</li>)}</ul></div> : null}
    {admin ? <div className="form-actions"><span className="muted sm">{t && t.ts ? 'Last run ' + dmy(t.ts) + ' IST' : ''}</span>
      <button className="btn ghost dark" disabled={busy} onClick={rerun}>{busy ? 'Running self-test… (about a minute)' : 'Run self-test now'}</button></div> : null}
    {err ? <div className="msg error">{err}</div> : null}
    </div>
  );
}
const PORTALS = [['GT', '01', 'Gate Entry'], ['HR', '02', 'HR'], ['PY', '03', 'Payroll'], ['ST', '04', 'Store'], ['PU', '05', 'Purchase'], ['OP', '06', 'Operations'], ['SF', '07', 'Safety']];
const ROLE_PORTAL = { PAYROLL_APPROVER: 'PY', GATE_MGR: 'GT', HR_MGR: 'HR', PAYROLL_MGR: 'PY', STORE_MGR: 'ST', PURCHASE_MGR: 'PU', OPS_MGR: 'OP', SAFETY_MGR: 'SF' };

export default function Shell({ api, token, user, idleMinutes, onSignOut, envLabel }) {
  const admin = user.role === 'ADMIN';
  const own = ROLE_PORTAL[user.role] || '';
  const [page, setPage] = useState(admin ? 'dashboard' : 'dash');
  const [portal, setPortal] = useState(own);          // the portal being worked in (Admin can open any)
  const [health, setHealth] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [meta, setMeta] = useState(null);
  useEffect(() => { api.call('system.health').then(setHealth).catch(() => setHealth(null)); }, [api]);
  useEffect(() => { if (!admin && own) api.call('portal.meta', { portal: own }, token).then(setMeta).catch(() => setMeta(null)); }, [api, token, admin, own]);
  const adminMenu = menuFor(user);
  const menu = admin ? adminMenu.concat(PORTALS.map(([p, no, t]) => ({ id: 'portal:' + p, label: no + ' ' + t, group: true }))) : portalPages(meta);
  const inPortal = admin ? page.startsWith('portal:') : true;
  const [ppage, setPpage] = useState('dash');
  // Every menu press opens that page afresh, also the page already open: an open record closes and the list is read again.
  const [navN, setNavN] = useState(0);
  const pick = (id) => { setNavOpen(false); setNavN(n => n + 1); if (admin && id.startsWith('portal:')) { setPortal(id.slice(7)); setPpage('dash'); } setPage(id); };
  const title = admin ? (inPortal ? 'Admin / ' + (PORTALS.find(x => x[0] === portal) || [])[2] : portalTitle(user)) : (meta ? meta.title : '');
  const crumb = admin ? (inPortal ? (portalPages(meta).find(x => x.id === ppage) || {}).label || '' : pageTitle(adminMenu, page)) : ((menu.find(x => x.id === page) || {}).label || '');
  const now = new Date();
  return (
    <div className="shell">
      <aside className={'side' + (navOpen ? ' open' : '')}>
        <div className="brand"><img src="/mark.png" alt="" /><div><div className="bt">{admin ? 'Admin / Master Control' : (meta ? meta.title : 'BALSONS EOS V2')}</div><div className="bs">{admin ? 'Portal 00' : (meta ? 'Portal ' + meta.no + ' · Jupiter JTRWF' : 'Jupiter JTRWF')}</div></div></div>
        <nav>{menu.map((m, i) => <React.Fragment key={m.id}>
          {m.group && !(menu[i - 1] || {}).group ? <div className="nav-group">Portals</div> : null}
          <button className={'nav' + (page === m.id ? ' on' : '') + (m.waiting ? ' wait' : '')} onClick={() => pick(m.id)}>{m.label}{m.waiting ? <span className="lock"> · waiting</span> : null}</button></React.Fragment>)}</nav>
        <div className="who"><strong>{user.name}</strong><div>{user.role} · <button className="link-btn" onClick={onSignOut}>Sign out</button></div></div>
      </aside>
      <div className="main">
        <header className="top">
          <button className="burger" aria-label="Menu" onClick={() => setNavOpen(!navOpen)}>☰</button>
          <div className="crumb">{title} / <strong>{crumb}</strong></div>
          {envLabel && envLabel !== 'PROD' ? <span className="env-chip">{envLabel}</span> : null}
          <span className="conn"><i className={health ? 'ok' : ''} />{health ? 'Connected' : 'Checking'}</span>
          <span className="clock">{now.toLocaleDateString('en-GB').replace(/\//g, '-')}</span>
        </header>
        <Banners api={api} token={token} />
        <main key={admin ? page + portal + ':' + navN : 'p'}>
          {admin && page === 'dashboard' ? <><Dashboard api={api} token={token} go={setPage} /><SystemCards user={user} health={health} api={api} token={token} admin={admin} setHealth={setHealth} /></> : null}
          {admin && page === 'exceptions' ? <Exceptions api={api} token={token} /> : null}
          {admin && page === 'users' ? <Users api={api} token={token} me={user} /> : null}
          {admin && page === 'roles' ? <Roles api={api} token={token} /> : null}
          {admin && page === 'handovers' ? <Handovers api={api} token={token} /> : null}
          {admin && page === 'emergency' ? <Emergency api={api} token={token} /> : null}
          {admin && page === 'audit' ? <Audit api={api} token={token} /> : null}
          {admin && page === 'approvals' ? <Approvals api={api} token={token} user={user} /> : null}
          {admin && page === 'dossier' ? <Dossier api={api} token={token} /> : null}
          {admin && inPortal ? <PortalWorkspace api={api} token={token} user={user} portal={portal} page={ppage} setPage={setPpage} inlineNav onMeta={setMeta} /> : null}
          {!admin && own ? <PortalWorkspace api={api} token={token} user={user} portal={own} page={page} setPage={setPage} reset={navN} /> : null}
          {!admin && !own ? <Page title="No portal" sub="This role has no portal login." /> : null}
        </main>
        <footer className="foot">Session ends after {idleMinutes} minutes without use.</footer>
      </div>
    </div>
  );
}
