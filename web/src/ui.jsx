import React, { useCallback, useEffect, useState } from 'react';
import { friendly } from './lib/api.js';

// Loads data from the API; reload() refreshes it. Errors are shown in plain words.
export function useLoad(api, token, action, data, deps) {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const load = useCallback(() => {
    setState(s => ({ ...s, loading: true, error: '' }));
    return api.call(action, data || {}, token).then(d => setState({ loading: false, data: d, error: '' })).catch(e => setState({ loading: false, data: null, error: friendly(e) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, token, action, JSON.stringify(data || {}), ...(deps || [])]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}
export function Status({ loading, error }) {
  if (error) return <div className="msg error" role="alert">{error}</div>;
  if (loading) return <p className="muted">Loading...</p>;
  return null;
}
export function Badge({ kind, children }) { return <span className={'badge ' + (kind || '')}>{children}</span>; }
export function Page({ title, sub, actions, children }) {
  return <div className="page"><div className="page-head"><div><h2>{title}</h2>{sub ? <p className="muted">{sub}</p> : null}</div>{actions ? <div className="page-actions">{actions}</div> : null}</div>{children}</div>;
}
export function Table({ cols, rows, empty }) {
  if (!rows || !rows.length) return <p className="muted">{empty || 'Nothing to show.'}</p>;
  return <div className="table-wrap"><table className="table"><thead><tr>{cols.map(c => <th key={c.k}>{c.h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.id || r.seq || r.uid || r.ref || i}>{cols.map(c => <td key={c.k}>{c.r ? c.r(r) : r[c.k]}</td>)}</tr>)}</tbody></table></div>;
}
// A reason box plus a tick box: the same wording for every Emergency Control action.
export function ReasonConfirm({ reason, setReason, confirm, setConfirm, label }) {
  return <>
    <div className="field"><label>Reason (at least 5 characters, kept in the audit trail)</label><input className="text" value={reason} onChange={e => setReason(e.target.value)} /></div>
    <label className="check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> {label || 'I confirm this action'}</label>
  </>;
}
