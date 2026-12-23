import React, { useState } from 'react';
import { useLoad, Status, Badge, Page, Table } from './ui.jsx';
import { when, route, EVENT_STATUS, ROLE_NAME } from './lib/format.js';

const statusKind = (s) => ({ ACKNOWLEDGED: 'good', DELIVERED: 'good', CREATED: 'info', FAILED: 'warn', STOPPED: 'bad', RETURNED: 'warn' }[s] || '');

export function Dashboard({ api, token, go }) {
  const sum = useLoad(api, token, 'admin.summary');
  const hand = useLoad(api, token, 'admin.handovers.recent', { limit: 6 });
  const ex = useLoad(api, token, 'admin.exceptions.list', { status: 'OPEN' });
  const s = sum.data;
  const card = (k, v, sub, warn) => <div className={'card' + (warn ? ' warn' : '')}><div className="k">{k}</div><div className="v">{v}</div><div className="s">{sub}</div></div>;
  return (
    <Page title="Admin / Master Control dashboard" sub="Central control of users, hand-overs and system health"
      actions={<><button className="btn ghost dark" onClick={() => go('emergency')}>Emergency Control</button><button className="btn primary" onClick={() => go('users')}>+ New user</button></>}>
      <Status loading={sum.loading && !s} error={sum.error} />
      {s ? <div className="cards">
        {card('Critical exceptions', s.criticalExceptions24h, 'Last 24 h', s.criticalExceptions24h > 0)}
        {card('Failed hand-overs', s.failedHandovers, s.retryingHandovers + ' retrying, ' + s.stoppedHandovers + ' stopped', s.failedHandovers > 0)}
        {card('Active sessions', s.activeSessions, 'of ' + s.usersActive + ' active users')}
        {card('Failed sign-ins today', s.failedLoginsToday, s.lockedUsers ? s.lockedUsers + ' locked' : 'No lock-outs', s.lockedUsers > 0)}
        {card('Pauses in force', s.pausesInForce, s.pausesInForce ? 'See Emergency Control' : 'None', s.pausesInForce > 0)}
      </div> : null}
      <div className="two">
        <div className="panel"><div className="panel-head"><h3>Recent hand-overs</h3><button className="link-btn dark" onClick={() => go('handovers')}>View all</button></div>
          <Status loading={hand.loading && !hand.data} error={hand.error} />
          <Table rows={hand.data} empty="No hand-overs yet." cols={[
            { k: 'route', h: 'From / to', r: route }, { k: 'sourceRef', h: 'Record' },
            { k: 'status', h: 'Status', r: (e) => <Badge kind={statusKind(e.status)}>{EVENT_STATUS[e.status] || e.status}</Badge> }]} />
        </div>
        <div className="panel"><div className="panel-head"><h3>Waiting for Admin</h3><button className="link-btn dark" onClick={() => go('exceptions')}>View all</button></div>
          <Status loading={ex.loading && !ex.data} error={ex.error} />
          {ex.data && !ex.data.length ? <p className="muted">Nothing is waiting.</p> : null}
          <ul className="plain">{(ex.data || []).slice(0, 5).map(x => <li key={x.id}><strong>{x.detail}</strong><div className="muted sm">{x.source} · {when(x.ts)}</div></li>)}</ul>
        </div>
      </div>
    </Page>
  );
}

export function Exceptions({ api, token }) {
  const [filter, setFilter] = useState('OPEN');
  const r = useLoad(api, token, 'admin.exceptions.list', filter === 'ALL' ? {} : { status: filter });
  const [run, setRun] = useState({ busy: false, msg: '' });
  async function check() {
    setRun({ busy: true, msg: '' });
    try { const d = await api.call('admin.recon.run', {}, token); setRun({ busy: false, msg: d.ok ? 'Reconciliation passed. Nothing wrong found.' : 'Reconciliation found problems. They are listed below.' }); r.reload(); }
    catch (e) { setRun({ busy: false, msg: 'Could not run the check.' }); }
  }
  return (
    <Page title="Risk and Exception Centre" sub="Problems the nightly and on-demand checks have found. Read only: Admin cannot erase or hide them."
      actions={<><select className="text sm" value={filter} onChange={e => setFilter(e.target.value)}><option value="OPEN">Open</option><option value="ALL">All</option></select><button className="btn primary" disabled={run.busy} onClick={check}>{run.busy ? 'Checking...' : 'Run check now'}</button></>}>
      {run.msg ? <div className="msg info">{run.msg}</div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={r.data} empty="No exceptions." cols={[
        { k: 'ts', h: 'When', r: (x) => when(x.ts) }, { k: 'severity', h: 'Severity', r: (x) => <Badge kind={x.severity === 'HIGH' || x.severity === 'CRITICAL' ? 'bad' : 'warn'}>{x.severity}</Badge> },
        { k: 'source', h: 'Source' }, { k: 'detail', h: 'What was found' }, { k: 'status', h: 'Status' }]} />
    </Page>
  );
}

export function Roles({ api, token }) {
  const r = useLoad(api, token, 'admin.roles.view');
  const d = r.data;
  return (
    <Page title="Roles and permissions" sub="As built in the system. Financial approvals follow the delegation of powers: the MD (Admin) approves purchase orders, PO amendments, stock adjustments, outward challans, cash advances and payroll adjustments (P7); the Payroll Approver approves payroll runs and releases payments (P2). Nobody approves a record they made.">
      <Status loading={r.loading && !d} error={r.error} />
      {d ? <>
        <h3>Roles</h3>
        <Table rows={d.roles.map(x => ({ id: x.role, ...x }))} cols={[{ k: 'role', h: 'Role', r: (x) => ROLE_NAME[x.role] || x.role }, { k: 'waiting', h: 'Login', r: (x) => x.waiting ? 'No login until management answers ' + x.waiting : 'Allowed' }]} />
        <h3>What each role can do</h3>
        <Table rows={d.matrix.map(x => ({ id: x.action, ...x }))} cols={[{ k: 'action', h: 'Action' }, { k: 'roles', h: 'Allowed for', r: (x) => x.roles.includes('*') ? 'Every signed-in user' : x.roles.map(q => ROLE_NAME[q] || q).join(', ') }]} />
      </> : null}
    </Page>
  );
}

export function Audit({ api, token }) {
  const [limit, setLimit] = useState(100);
  const r = useLoad(api, token, 'admin.audit.list', { limit });
  const [chain, setChain] = useState({ busy: false, msg: '', ok: null });
  async function verify() {
    setChain({ busy: true, msg: '', ok: null });
    try { const d = await api.call('admin.audit.verify', {}, token); setChain({ busy: false, ok: !!d.ok, msg: d.ok ? 'The audit trail is intact (' + d.rows + ' entries checked).' : 'The audit trail does not match at ' + d.problems.length + ' place(s). This must be investigated.' }); }
    catch (e) { setChain({ busy: false, ok: false, msg: 'Could not check the audit trail.' }); }
  }
  const rows = r.data ? [...r.data].reverse() : null;
  return (
    <Page title="Audit history" sub="Every sign-in, change and Emergency Control action. Read only; entries are chained so any change to the past is detected."
      actions={<><select className="text sm" value={limit} onChange={e => setLimit(Number(e.target.value))}><option value={100}>Last 100</option><option value={250}>Last 250</option><option value={500}>Last 500</option></select><button className="btn primary" disabled={chain.busy} onClick={verify}>{chain.busy ? 'Checking...' : 'Check the chain'}</button></>}>
      {chain.msg ? <div className={'msg ' + (chain.ok ? 'info' : 'error')}>{chain.msg}</div> : null}
      <Status loading={r.loading && !rows} error={r.error} />
      <Table rows={rows} cols={[{ k: 'seq', h: 'No.' }, { k: 'ts', h: 'When', r: (x) => when(x.ts) }, { k: 'actor', h: 'Who' }, { k: 'action', h: 'What' }, { k: 'entityId', h: 'On' },
        { k: 'outcome', h: 'Result', r: (x) => <Badge kind={x.outcome === 'OK' ? 'good' : 'warn'}>{x.outcome}</Badge> }]} />
    </Page>
  );
}
