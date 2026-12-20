import React, { useEffect, useState } from 'react';
import { menuFor, portalTitle } from './lib/nav.js';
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

function Dashboard({ api, token, user, health }) {
  return (
    <div className="page">
      <h2>{portalTitle(user)}</h2>
      <p className="muted">Phase 1 foundation. The portal screens are added one portal at a time, each after management approves the one before.</p>
      <div className="cards">
        <div className="card"><div className="k">Signed in as</div><div className="v sm">{user.name}</div><div className="s">{user.uid} · {user.role}</div></div>
        <div className="card"><div className="k">System</div><div className="v sm">{health ? 'Connected' : 'Checking...'}</div><div className="s">{health ? health.env + ' · version ' + health.version : ''}</div></div>
        <div className="card"><div className="k">Project / site</div><div className="v sm">{user.projectSite || 'JTRWF'}</div><div className="s">Single site</div></div>
        <div className="card"><div className="k">Last self-test</div><div className="v sm">{health && health.lastSelfTest ? (health.lastSelfTest.failed ? 'Failed ' + health.lastSelfTest.failed : 'Passed ' + health.lastSelfTest.passed) : '-'}</div><div className="s">{health && health.lastSelfTest ? 'version ' + health.lastSelfTest.version : ''}</div></div>
        <div className="card"><div className="k">PIN check time (D2)</div><div className="v sm">{health && health.lastSelfTest && health.lastSelfTest.pinTiming ? (health.lastSelfTest.pinTiming.projectedLoginMs / 1000).toFixed(1) + ' s' : '-'}</div><div className="s">{health && health.lastSelfTest && health.lastSelfTest.pinTiming ? health.lastSelfTest.pinTiming.configured + ' rounds, measured in Google' : 'measured after the next self-test'}</div></div>
      </div>
    </div>
  );
}

export default function Shell({ api, token, user, idleMinutes, onSignOut, envLabel }) {
  const [page, setPage] = useState('dashboard');
  const [health, setHealth] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const menu = menuFor(user);
  useEffect(() => { api.call('system.health').then(setHealth).catch(() => setHealth(null)); }, [api]);
  const now = new Date();
  return (
    <div className="shell">
      <aside className={'side' + (navOpen ? ' open' : '')}>
        <div className="brand"><img src="/mark.png" alt="" /><div><div className="bt">{portalTitle(user)}</div><div className="bs">{user.role === 'ADMIN' ? 'Portal 00' : 'Jupiter JTRWF'}</div></div></div>
        <nav>{menu.map(m => <button key={m.id} className={'nav' + (page === m.id ? ' on' : '')} onClick={() => { setPage(m.id); setNavOpen(false); }}>{m.label}</button>)}</nav>
        <div className="who"><strong>{user.name}</strong><div>{user.role} · <button className="link-btn" onClick={onSignOut}>Sign out</button></div></div>
      </aside>
      <div className="main">
        <header className="top">
          <button className="burger" aria-label="Menu" onClick={() => setNavOpen(!navOpen)}>☰</button>
          <div className="crumb">{portalTitle(user)} / <strong>Dashboard</strong></div>
          {envLabel && envLabel !== 'PROD' ? <span className="env-chip">{envLabel}</span> : null}
          <span className="conn"><i className={health ? 'ok' : ''} />{health ? 'Connected' : 'Checking'}</span>
          <span className="clock">{now.toLocaleDateString('en-GB').replace(/\//g, '-')}</span>
        </header>
        <Banners api={api} token={token} />
        {page === 'dashboard' ? <Dashboard api={api} token={token} user={user} health={health} /> : null}
        <footer className="foot">Session ends after {idleMinutes} minutes without use.</footer>
      </div>
    </div>
  );
}
