import React, { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { useLoad, Status, Badge, Page, Table, ReasonConfirm } from './ui.jsx';
import { friendly } from './lib/api.js';
import { route, EVENT_STATUS } from './lib/format.js';
import { PoPrint, ChallanPrint, PayslipPrint } from './prints.jsx';
import { inr } from './lib/words.js';
import { portalPages, prefillFromInbox, INBOX_TARGET, STATE_WORD, STATE_KIND, blankLine, today, dmy } from './lib/portal.js';

const idem = () => 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
const PNAME = { GT: 'Gate', HR: 'HR', PY: 'Payroll', ST: 'Store', PU: 'Purchase', OP: 'Operations', SF: 'Safety', AD: 'Admin' };
const StateBadge = ({ s }) => <Badge kind={STATE_KIND[s]}>{STATE_WORD[s] || s}</Badge>;

// ---------- workspace: one portal ----------
export function PortalWorkspace({ api, token, user, portal, page, setPage, inlineNav, onMeta, reset }) {
  const meta = useLoad(api, token, 'portal.meta', { portal });
  useEffect(() => { if (onMeta && meta.data) onMeta(meta.data); }, [meta.data, onMeta]);
  const [prefill, setPrefill] = useState(null);
  const [nonce, setNonce] = useState(0);
  const m = meta.data;
  const pages = portalPages(m);
  const go = (p, pf) => { setPrefill(pf || null); setNonce(n => n + 1); setPage(p); };
  if (!m) return <div className="page"><Status loading={meta.loading} error={meta.error} /></div>;
  const mod = page.startsWith('mod:') ? m.modules.find(x => x.key === page.slice(4)) : null;
  return (
    <div>
      {inlineNav ? <div className="chips">{pages.map(p => <button key={p.id} className={'chip' + (page === p.id ? ' on' : '') + (p.waiting ? ' wait' : '')} onClick={() => go(p.id)}>{p.label}</button>)}</div> : null}
      <div key={nonce + ':' + (reset || 0)}>
      {page === 'dash' ? <PortalDash api={api} token={token} meta={m} go={go} /> : null}
      {page === 'inbox' ? <Inbox api={api} token={token} meta={m} go={go} /> : null}
      {page === 'muster' ? <Muster api={api} token={token} /> : null}
      {page === 'clearance' ? <Clearance api={api} token={token} /> : null}
      {page === 'stock' ? <Stock api={api} token={token} /> : null}
      {page === 'attendance' ? <Attendance api={api} token={token} /> : null}
      {page === 'expiry' ? <Expiry api={api} token={token} portal={portal} go={go} /> : null}
      {page === 'trace' ? <PortalTrace api={api} token={token} portal={portal} /> : null}
      {page === 'dossier' || page.startsWith('dossier:') ? <Dossier key={page} api={api} token={token} initial={page.slice(8)} /> : null}
      {page === 'approvals' ? <Approvals api={api} token={token} user={user} /> : null}
      {page === 'tools' ? <Tools api={api} token={token} user={user} /> : null}
      {page === 'verify' ? <VerifyAttendance api={api} token={token} user={user} /> : null}
      {mod ? <ModulePage key={mod.key} api={api} token={token} user={user} meta={m} mod={mod} prefill={prefill} clearPrefill={() => setPrefill(null)} go={go} /> : null}
      </div>
    </div>
  );
}

function PortalDash({ api, token, meta, go }) {
  const s = useLoad(api, token, 'portal.summary', { portal: meta.portal });
  const d = s.data;
  const card = (k, v, sub, warn, to) => <div className={'card' + (warn ? ' warn' : '') + (to ? ' click' : '')} onClick={to ? () => go(to) : undefined}><div className="k">{k}</div><div className="v">{v}</div><div className="s">{sub}</div></div>;
  return (
    <Page title={meta.title + ' dashboard'} sub={'Portal ' + meta.no + ' · Jupiter JTRWF'}>
      <Status loading={s.loading && !d} error={s.error} />
      {d ? <>
        <div className="cards">
          {card('Inbox', d.inboxWaiting, 'hand-overs waiting for you', d.inboxWaiting > 0, 'inbox')}
          {card('Expiry alerts', d.expiring, 'expired or due within 30 days', d.expiring > 0, 'expiry')}
          {d.insideNow !== undefined ? card('Inside now', d.insideNow, d.visitorsInside + ' visitors', false, 'muster') : null}
          {d.rgpOverdue !== undefined ? card('RGP overdue', d.rgpOverdue, 'past the expected return date', d.rgpOverdue > 0, 'muster') : null}
          {d.items !== undefined ? card('Below minimum', d.belowMin, 'of ' + d.items + ' items', d.belowMin > 0, 'stock') : null}
          {d.inspectionDue !== undefined ? card('Inspection due', d.inspectionDue, 'cannot be issued', d.inspectionDue > 0, 'stock') : null}
        </div>
        <h3>Records</h3>
        <Table rows={d.modules.map(x => ({ id: x.key, ...x }))} cols={[
          { k: 'label', h: 'Record type', r: (x) => <button className="link-btn dark" onClick={() => go('mod:' + x.key)}>{x.label}</button> },
          { k: 'counts', h: 'Count by state', r: (x) => x.waiting ? <Badge kind="warn">Waiting for management decision {x.waiting}</Badge> : Object.keys(x.counts).length ? Object.keys(x.counts).map(k => <span key={k} className="cnt"><StateBadge s={k} /> {x.counts[k]}</span>) : <span className="muted sm">None yet</span> }]} />
      </> : null}
    </Page>
  );
}

// ---------- module: list, form, record ----------
function ModulePage({ api, token, user, meta, mod, prefill, clearPrefill, go }) {
  const [view, setView] = useState(prefill ? { kind: 'new' } : { kind: 'list' });
  if (mod.waiting) return (
    <Page title={mod.label} sub={mod.idPrefix + '-0001 onwards'}>
      <div className="panel waitbox"><h3>Waiting for management decision {mod.waiting}</h3><p>{mod.waitingNote}.</p><p className="muted sm">This record type is built and locked. It opens as soon as management answers {mod.waiting}; nothing is assumed meanwhile.</p></div>
    </Page>
  );
  if (view.kind === 'new') return <RecordForm api={api} token={token} mod={mod} prefill={prefill} onDone={(r) => { clearPrefill(); setView(r ? { kind: 'rec', uid: r.uid } : { kind: 'list' }); }} />;
  if (view.kind === 'edit') return <RecordForm api={api} token={token} mod={mod} rec={view.rec} onDone={(r) => setView(r ? { kind: 'rec', uid: r.uid } : { kind: 'rec', uid: view.rec.uid })} />;
  if (view.kind === 'rec') return <RecordView api={api} token={token} user={user} mod={mod} uid={view.uid} back={() => setView({ kind: 'list' })} edit={(rec) => setView({ kind: 'edit', rec })} go={go} />;
  const canAdd = !mod.systemOnly && user.role !== 'PAYROLL_APPROVER';
  return <ModuleList api={api} token={token} mod={mod} open={(uid) => setView({ kind: 'rec', uid })} add={canAdd ? () => setView({ kind: 'new' }) : null} />;
}

function ModuleList({ api, token, mod, open, add }) {
  const [q, setQ] = useState(''); const [state, setState] = useState(''); const [query, setQuery] = useState({ q: '', state: '' });
  const r = useLoad(api, token, 'rec.list', { module: mod.key, q: query.q, state: query.state });
  const show = mod.fields.filter(f => f.type !== 'textarea').slice(0, 3);
  function csv() {
    const head = ['Number', 'Date', 'State'].concat(mod.fields.map(f => f.label));
    const rows = (r.data || []).map(x => [x.docNo, x.docDate, x.state].concat(mod.fields.map(f => x.data[f.key])));
    const text = [head].concat(rows).map(l => l.map(v => '"' + String(v === undefined ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv' })); a.download = mod.key + '-' + today() + '.csv'; a.click();
  }
  return (
    <Page title={mod.label} sub={mod.note || (mod.idPrefix + '-0001 onwards')}
      actions={<><button className="btn ghost dark" onClick={csv} disabled={!r.data || !r.data.length}>Export CSV</button>{add ? <button className="btn primary" onClick={add}>+ New</button> : null}</>}>
      <form className="panel form inline" onSubmit={(e) => { e.preventDefault(); setQuery({ q, state }); }}>
        <input className="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Search number, name, anything" />
        <select className="text sm" value={state} onChange={e => { setState(e.target.value); setQuery({ q, state: e.target.value }); }}><option value="">All states</option>{Object.keys(STATE_WORD).map(k => <option key={k} value={k}>{STATE_WORD[k]}</option>)}</select>
        <button className="btn primary">Search</button>
      </form>
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={r.data} empty="No records yet." cols={[
        { k: 'docNo', h: 'Number', r: (x) => <button className="link-btn dark" onClick={() => open(x.uid)}>{x.docNo}</button> },
        { k: 'docDate', h: 'Date', r: (x) => dmy(x.docDate) }]
        .concat(show.map(f => ({ k: f.key, h: f.label, r: (x) => fmt(f, x.data[f.key]) })))
        .concat([{ k: 'state', h: 'State', r: (x) => <StateBadge s={x.state} /> }])} />
    </Page>
  );
}
function Pic({ src, big }) { return src && /^\/tools\/[A-Z0-9-]+\.jpg$/.test(src) ? <img className={big ? 'pic big' : 'pic'} src={src} alt="" loading="lazy" /> : null; }
function fmt(f, v) { if (f.type === 'picture') return <Pic src={v} big />; if (f.type === 'bool') return v ? 'Yes' : 'No'; if (f.type === 'date' || f.type === 'datetime') return dmy(v); return v; }

function Field({ f, value, set, refs }) {
  const common = { className: 'text', value: value === undefined ? '' : value, onChange: e => set(e.target.value), id: 'f-' + f.key };
  if (f.system) return <input {...common} disabled />;
  if (f.fixed) return <input {...common} disabled value={value || f.fixed} />;
  switch (f.type) {
    case 'textarea': return <textarea {...common} rows={3} className="text area" />;
    case 'date': return <input {...common} type="date" />;
    case 'datetime': return <input {...common} type="datetime-local" />;
    case 'number': case 'money': return <input {...common} inputMode="decimal" />;
    case 'mobile': return <input {...common} inputMode="numeric" maxLength={10} />;
    case 'last4': return <input {...common} maxLength={4} placeholder="Last 4 only" />;
    case 'select': return <select {...common}><option value="">Choose...</option>{f.options.map(o => <option key={o} value={o}>{o}</option>)}</select>;
    case 'bool': return <label className="check"><input type="checkbox" checked={!!value} onChange={e => set(e.target.checked)} /> Yes</label>;
    case 'person': return <input {...common} placeholder="BHLS-EMP-0001 or BHLS-LAB-0001" onChange={e => set(e.target.value.toUpperCase())} />;
    case 'ref': return <><input {...common} list={'dl-' + f.ref} placeholder={'Number, e.g. BHLS-…'} onChange={e => set(e.target.value.toUpperCase())} />{refs && refs[f.ref] ? <datalist id={'dl-' + f.ref}>{refs[f.ref].map(r => <option key={r.docNo} value={r.docNo}>{r.label}</option>)}</datalist> : null}</>;
    case 'picture': return <input {...common} placeholder="/tools/BHLS-LF-0001.jpg" />;
    case 'docref': return <input {...common} placeholder="Number" onChange={e => set(e.target.value.toUpperCase())} />;
    default: return <input {...common} />;
  }
}

function useRefs(api, token, mod) {
  const [refs, setRefs] = useState({});
  useEffect(() => {
    const keys = new Set(); mod.fields.concat(mod.lines || []).forEach(f => { if (f.type === 'ref') keys.add(f.ref); });
    let live = true;
    keys.forEach(k => api.call('rec.list', { module: k, state: 'VALID', limit: 1000 }, token).then(list => {
      if (live) setRefs(r => ({ ...r, [k]: list.map(x => ({ docNo: x.docNo, label: x.data.name || x.data.full_name || x.data.title || '' })) }));
    }).catch(() => {}));
    return () => { live = false; };
  }, [api, token, mod]);
  return refs;
}

function RecordForm({ api, token, mod, rec, prefill, onDone }) {
  const [data, setData] = useState(() => rec ? { ...rec.data } : { ...(prefill ? prefill.data : {}) });
  const [lines, setLines] = useState(() => rec ? (rec.lines || []) : (prefill && prefill.lines && prefill.lines.length ? prefill.lines.map(l => ({ ...blankLine(mod.lines), ...l })) : mod.lines ? [blankLine(mod.lines)] : []));
  const [docDate, setDocDate] = useState(rec ? rec.docDate : today());
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const refs = useRefs(api, token, mod);
  const set = (k) => (v) => setData(d => ({ ...d, [k]: v }));
  const setLine = (i, k, v) => setLines(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l));
  const masterEdit = rec && mod.master && rec.state === 'VALID';
  // If the save worked but the submit was refused, the record now exists as a draft: the next press corrects THAT draft
  // instead of making a second number (TEST, 21 Dec 2026: TIS-0002, MD-0001, GT-IN-0003, GT-MOUT-0001 were left behind).
  const [draft, setDraft] = useState(null);
  const cur = draft || rec;
  async function save(andSubmit) {
    setErr(''); setBusy(andSubmit ? 'submit' : 'save');
    let r = null;
    try {
      r = await api.call('rec.save', { module: mod.key, uid: cur ? cur.uid : undefined, rowVersion: cur ? cur.rowVersion : undefined, docDate, data, lines, sourceEvent: prefill ? prefill.sourceEvent : undefined }, token, cur ? undefined : idem());
      if (andSubmit) r = await api.call('rec.submit', { module: mod.key, uid: r.uid, rowVersion: r.rowVersion }, token);
      onDone(r);
    } catch (e) {
      const why = e.message && e.code === 'INVALID' ? e.message : friendly(e);
      if (r && r.uid) setDraft({ uid: r.uid, rowVersion: r.rowVersion, docNo: r.docNo });
      setErr(r && r.uid ? why + ' — kept as draft ' + r.docNo + '. Correct it and press the button again; no new number is made.' : why);
      setBusy('');
    }
  }
  return (
    <Page title={(cur ? (masterEdit ? 'Change ' : 'Edit ') + cur.docNo : 'New ' + (/^[A-Z]{2,}/.test(mod.label) ? mod.label : mod.label.toLowerCase()))} sub={prefill ? 'From Inbox item ' + prefill.sourceRef + ' — check every line before you submit.' : mod.note}>
      <form className="panel form" onSubmit={e => { e.preventDefault(); save(!masterEdit); }}>
        <div className="grid2">
          {!cur ? <div className="field"><label htmlFor="docdate">Date</label><input id="docdate" className="text" type="date" value={docDate} onChange={e => setDocDate(e.target.value)} /></div> : null}
          {mod.fields.filter(f => !f.system).map(f => (
            <div key={f.key} className={'field' + (f.type === 'textarea' ? ' wide' : '')}>
              <label htmlFor={'f-' + f.key}>{f.label}{f.required ? <span className="req"> *</span> : null}</label>
              <Field f={f} value={data[f.key]} set={set(f.key)} refs={refs} />
              {f.note ? <div className="hint">{f.note}</div> : null}
            </div>))}
        </div>
        {mod.lines && !masterEdit ? <>
          <h3>Lines</h3>
          <div className="table-wrap"><table className="table lines"><thead><tr><th>#</th>{mod.lines.filter(f => !f.system).map(f => <th key={f.key}>{f.label}{f.required ? ' *' : ''}</th>)}<th /></tr></thead>
            <tbody>{lines.map((l, i) => <tr key={i}><td>{i + 1}</td>{mod.lines.filter(f => !f.system).map(f => <td key={f.key}><Field f={f} value={l[f.key]} set={(v) => setLine(i, f.key, v)} refs={refs} /></td>)}
              <td><button type="button" className="link-btn dark" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>Remove</button></td></tr>)}</tbody></table></div>
          <button type="button" className="btn ghost dark sm" onClick={() => setLines(ls => ls.concat([blankLine(mod.lines)]))}>+ Add line</button>
        </> : null}
        {err ? <div className="msg error" role="alert">{err}</div> : null}
        <div className="form-actions">
          {masterEdit ? <button className="btn primary" disabled={!!busy}>{busy ? 'Saving...' : 'Save change'}</button> : <>
            <button className="btn primary" disabled={!!busy}>{busy === 'submit' ? 'Submitting...' : 'Save and submit'}</button>
            <button type="button" className="btn ghost dark" disabled={!!busy} onClick={() => save(false)}>{busy === 'save' ? 'Saving...' : 'Save as draft'}</button></>}
          <button type="button" className="btn ghost dark" onClick={() => onDone(rec || null)}>Cancel</button>
        </div>
      </form>
    </Page>
  );
}

// Payroll calculation stored with a run line or payslip: shown as readable tables, never as raw text (TEST, 21 Dec 2026).
function calcOf(v) { if (!v || typeof v !== 'string' || v.charAt(0) !== '{') return null; try { const c = JSON.parse(v); return c && (c.earnings || c.deductions) ? c : null; } catch (e) { return null; } }
function CalcPanel({ c }) {
  const sum = (a, k) => (a || []).reduce((t, x) => t + (Number(x[k]) || 0), 0);
  return (
    <div className="panel"><h3>Calculation</h3>
      <div className="table-wrap"><table className="table"><thead><tr><th>Earnings</th><th>Monthly rate (₹)</th><th>Earned (₹)</th></tr></thead>
        <tbody>{(c.earnings || []).map((e, i) => <tr key={i}><td>{e.name}</td><td>{inr(e.rate)}</td><td>{inr(e.earned)}</td></tr>)}
          <tr><td><b>Gross earnings</b></td><td /><td><b>{inr(sum(c.earnings, 'earned'))}</b></td></tr></tbody></table></div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Deductions</th><th>Amount (₹)</th></tr></thead>
        <tbody>{(c.deductions || []).map((d, i) => <tr key={i}><td>{d.name}</td><td>{d.amount === null ? d.text : inr(d.amount)}</td></tr>)}
          <tr><td><b>Total deductions</b></td><td><b>{inr(sum(c.deductions, 'amount'))}</b></td></tr></tbody></table></div>
      {(c.employer || []).length ? <div className="table-wrap"><table className="table"><thead><tr><th>Paid by BALSONS on top of pay</th><th>Amount (₹)</th></tr></thead>
        <tbody>{c.employer.map((d, i) => <tr key={i}><td>{d.name}</td><td>{d.amount === null ? d.text : inr(d.amount)}</td></tr>)}</tbody></table></div> : null}
      {(c.notes || []).map((n, i) => <p key={i} className="muted sm">{n}</p>)}
    </div>
  );
}

function RecordView({ api, token, user, mod, uid, back, edit, go }) {
  const r = useLoad(api, token, 'rec.get', { module: mod.key, uid });
  const [act, setAct] = useState(''); const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false); const [err, setErr] = useState(''); const [printing, setPrinting] = useState(false);
  const x = r.data;
  async function run(action) {
    setErr('');
    try { await api.call(action, { module: mod.key, uid: x.uid, rowVersion: x.rowVersion, reason: reason.trim() }, token); setAct(''); setReason(''); setConfirm(false); r.reload(); }
    catch (e) { setErr(e.code === 'INVALID' ? e.message : friendly(e)); }
  }
  if (!x) return <div className="page"><Status loading={r.loading} error={r.error} /></div>;
  const maker = user.role !== 'PAYROLL_APPROVER' && !mod.systemOnly;
  const editable = maker && (x.state === 'DRAFT' || x.state === 'NEEDS_FIX' || (mod.master && x.state === 'VALID'));
  const canDecide = x.state === 'PENDING_APPROVAL' && (mod.approvers || []).includes(user.role);
  const cancellable = maker && ['DRAFT', 'VALID', 'NEEDS_FIX', 'BLOCKED', 'PENDING_APPROVAL'].includes(x.state) && !(mod.master && x.state === 'VALID');
  const completable = maker && (['GT-RGP', 'OP-WO', 'OP-JC', 'SF-CAPA'].includes(mod.key) && x.state === 'VALID' || (mod.key === 'ST-CHL' && x.state === 'APPROVED'));
  if (printing) return <PrintView mod={mod} rec={x} close={() => setPrinting(false)} />;
  return (
    <Page title={x.docNo} sub={mod.label + ' · ' + dmy(x.docDate) + ' · FY ' + x.fy + (x.revision ? ' · revision ' + x.revision : '')}
      actions={<>
        <button className="btn ghost dark" onClick={back}>Back to list</button>
        {editable ? <button className="btn ghost dark" onClick={() => edit(x)}>{mod.master && x.state === 'VALID' ? 'Change' : 'Edit'}</button> : null}
        {maker && (x.state === 'DRAFT' || x.state === 'NEEDS_FIX') ? <button className="btn primary" onClick={() => run('rec.submit')}>Submit</button> : null}
        {canDecide ? <><button className="btn primary" onClick={() => run('rec.approve')}>Approve</button><button className="btn ghost dark" onClick={() => setAct('rec.sendBack')}>Send back</button></> : null}
        <button className="btn ghost dark" onClick={() => go('dossier:' + x.docNo)}>360 dossier</button>
        {mod.print && x.state !== 'DRAFT' && x.state !== 'CANCELLED' && !(mod.print === 'po' && x.state !== 'APPROVED') && !(mod.print === 'challan' && x.state === 'PENDING_APPROVAL') ? <button className="btn ghost dark" onClick={() => setPrinting(true)}>Print</button> : null}
      </>}>
      <div className="state-line"><StateBadge s={x.state} />{x.reason ? <span className="muted">{x.reason}</span> : null}</div>
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <div className="panel"><dl className="dl">{mod.fields.filter(f => !(f.key === 'detail' && calcOf(x.data.detail))).map(f => <React.Fragment key={f.key}><dt>{f.label}</dt><dd>{fmt(f, x.data[f.key]) || <span className="muted">—</span>}</dd></React.Fragment>)}</dl></div>
      {calcOf(x.data.detail) ? <CalcPanel c={calcOf(x.data.detail)} /> : null}
      {x.lines && x.lines.length ? <><h3>Lines</h3><Table rows={x.lines.map((l, i) => ({ id: i, n: i + 1, ...l }))} cols={[{ k: 'n', h: '#' }].concat(mod.lines.filter(f => f.key !== 'detail').map(f => ({ k: f.key, h: f.label, r: f.type === 'money' ? (l) => inr(l[f.key]) : undefined })))} /></> : null}
      {x.extra && x.extra.score !== undefined ? <div className="panel"><strong>Average score {x.extra.score} / 5</strong></div> : null}
      {x.extra && x.extra.challan ? <div className="panel"><h3>Challan {x.extra.challan.challanRef}</h3><Payload p={x.extra.challan} /></div> : null}
      {x.extra && x.extra.tool ? <div className="panel"><strong>Status: {x.extra.tool.status}</strong>{x.extra.tool.issuedTo ? ' · with ' + x.extra.tool.issuedTo + ' (' + x.extra.tool.issueRef + ')' : ''}</div> : null}
      {x.extra && x.extra.totals ? <div className="panel totals"><span>Sub-total ₹{x.extra.totals.subTotal.toFixed(2)}</span><span>GST ₹{x.extra.totals.gst.toFixed(2)}</span><span>Freight ₹{x.extra.totals.freight.toFixed(2)}</span><strong>Total ₹{x.extra.totals.total.toFixed(2)}</strong></div> : null}
      {x.extra && x.extra.compare ? <><h3>Side-by-side</h3><Table rows={x.extra.compare.map(c => ({ id: c.ref, ...c }))} cols={[{ k: 'ref', h: 'Quotation' }, { k: 'vendor', h: 'Vendor' }, { k: 't', h: 'Total (₹)', r: (c) => c.totals.total.toFixed(2) }]} /></> : null}
      {x.extra && x.extra.clearance && x.extra.clearance.length ? <div className="msg error">Clearance now: {x.extra.clearance.join('; ')}</div> : null}
      {x.extra && x.extra.handovers && x.extra.handovers.length ? <><h3>Hand-overs sent</h3><Table rows={x.extra.handovers.map((h, i) => ({ id: i, ...h }))} cols={[{ k: 'code', h: 'Hand-over' }, { k: 'to', h: 'To', r: (h) => PNAME[h.to] }, { k: 'status', h: 'Status', r: (h) => EVENT_STATUS[h.status] || h.status }, { k: 'error', h: 'Note' }]} /></> : null}
      {canDecide && act === 'rec.sendBack' ? <div className="panel"><h3>Send back for correction</h3>
        <div className="field"><label>What must be fixed (the maker sees it)</label><input className="text" value={reason} onChange={e => setReason(e.target.value)} /></div>
        <div className="form-actions"><button className="btn danger" disabled={reason.trim().length < 5} onClick={() => run('rec.sendBack')}>Send back</button><button className="btn ghost dark" onClick={() => setAct('')}>Back</button></div></div> : null}
      {(completable || cancellable) && act !== 'rec.sendBack' ? <div className="panel">
        {act ? <>
          <h3>{act === 'rec.cancel' ? 'Cancel this record' : 'Close this record'}</h3>
          <p className="muted sm">{act === 'rec.cancel' ? 'Nothing is deleted. The record stays with the state Cancelled and your reason.' : 'Write what was done.'}</p>
          <ReasonConfirm reason={reason} setReason={setReason} confirm={confirm} setConfirm={setConfirm} label={act === 'rec.cancel' ? 'Cancel ' + x.docNo : 'Close ' + x.docNo} />
          <div className="form-actions"><button className={'btn ' + (act === 'rec.cancel' ? 'danger' : 'primary')} disabled={reason.trim().length < 5 || !confirm} onClick={() => run(act)}>Confirm</button><button className="btn ghost dark" onClick={() => setAct('')}>Back</button></div>
        </> : <div className="form-actions">
          {completable ? <button className="btn primary" onClick={() => setAct('rec.complete')}>Mark {mod.key === 'GT-RGP' ? 'returned' : 'completed'}</button> : null}
          {cancellable ? <button className="btn ghost dark" onClick={() => setAct('rec.cancel')}>Cancel record</button> : null}
        </div>}
      </div> : null}
      <h3>History</h3>
      <Table rows={x.history} cols={[{ k: 'ts', h: 'When', r: (h) => dmy(h.ts) }, { k: 'actor', h: 'Who' }, { k: 'action', h: 'What' }, { k: 'outcome', h: 'Result' }]} />
    </Page>
  );
}

// ---------- print: ID card (approved CR80 layout, P28) and gate passes / slips ----------
function Qr({ text, size }) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return <img className="qr" alt="QR" style={{ width: size, height: size }} src={q.createDataURL(4, 0)} />;
}
function PrintView({ mod, rec, close }) {
  const c = rec.extra && rec.extra.card;
  return (
    <div className="print-wrap">
      <div className="no-print form-actions"><button className="btn primary" onClick={() => window.print()}>Print</button><button className="btn ghost dark" onClick={close}>Back</button></div>
      {mod.print === 'po' ? <PoPrint rec={rec} /> : null}
      {mod.print === 'challan' ? <ChallanPrint rec={rec} /> : null}
      {mod.print === 'payslip' ? <PayslipPrint rec={rec} /> : null}
      {mod.print === 'idcard' && c ? <div className="idcards">
        <div className="idcard front"><div className="id-top"><img src="/logo.png" alt="BALSONS" /></div><div className="id-photo">Photo</div>
          <div className="id-name">{c.name}</div><div className="id-no">{c.id}</div><div className="id-des">{c.designation}</div><Qr text={c.id} size={70} /></div>
        <div className="idcard back"><div className="id-back-title">BALSONS Heavy Lift &amp; Shift</div><p>This card is the property of BALSONS. If found, please return it to the site office.</p><p className="sm">Jupiter JTRWF</p><div className="id-no">{c.id}</div></div>
        <p className="no-print muted sm">CR80 size, front and back, as approved (no blood group, emergency contact or other personal data). The photo is added when photo upload is built.</p>
      </div> : null}
      {['pass', 'slip'].includes(mod.print) ? <div className="slip">
        <div className="slip-head"><img src="/logo.png" alt="BALSONS" /><div><strong>{mod.label}</strong><div>{rec.docNo} · {dmy(rec.docDate)}</div></div><Qr text={rec.docNo} size={80} /></div>
        <dl className="dl">{mod.fields.map(f => <React.Fragment key={f.key}><dt>{f.label}</dt><dd>{fmt(f, rec.data[f.key])}</dd></React.Fragment>)}</dl>
        {rec.lines && rec.lines.length ? <table className="table"><thead><tr><th>#</th>{mod.lines.map(f => <th key={f.key}>{f.label}</th>)}</tr></thead><tbody>{rec.lines.map((l, i) => <tr key={i}><td>{i + 1}</td>{mod.lines.map(f => <td key={f.key}>{l[f.key]}</td>)}</tr>)}</tbody></table> : null}
        <div className="sign"><span>Gate</span><span>Receiver</span></div>
        <p className="sm muted">BALSONS Heavy Lift &amp; Shift · Jupiter JTRWF · TEST</p>
      </div> : null}
    </div>
  );
}

// ---------- Inbox ----------
function Inbox({ api, token, meta, go }) {
  const [status, setStatus] = useState('WAITING');
  const r = useLoad(api, token, 'inbox.list', { portal: meta.portal, status });
  const [ret, setRet] = useState(''); const [reason, setReason] = useState(''); const [err, setErr] = useState('');
  const targetMod = (code) => { const k = INBOX_TARGET[code]; return k ? meta.modules.find(m => m.key === k && !m.waiting) : null; };
  async function accept(it) { setErr(''); try { await api.call('inbox.accept', { portal: meta.portal, eventId: it.eventId }, token); r.reload(); } catch (e) { setErr(friendly(e)); } }
  async function doReturn(it) { setErr(''); try { await api.call('inbox.return', { portal: meta.portal, eventId: it.eventId, reason: reason.trim() }, token); setRet(''); setReason(''); r.reload(); } catch (e) { setErr(friendly(e)); } }
  return (
    <Page title="Inbox" sub="What other portals have handed over to you. Accept it, make the record it asks for, or return it with a reason."
      actions={<select className="text sm" value={status} onChange={e => setStatus(e.target.value)}><option value="WAITING">Waiting</option><option value="">All</option><option value="ACCEPTED">Accepted</option><option value="RETURNED">Returned</option><option value="APPLIED">Applied automatically</option></select>}>
      {err ? <div className="msg error">{err}</div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      {r.data && !r.data.length ? <p className="muted">Nothing here.</p> : null}
      {(r.data || []).map(it => { const tm = targetMod(it.code); return (
        <div key={it.eventId} className="panel">
          <div className="panel-head"><h3>{it.code} · from {PNAME[it.from]} · {it.sourceRef}</h3><Badge kind={it.status === 'WAITING' ? 'warn' : it.status === 'RETURNED' ? 'bad' : 'good'}>{it.status}</Badge></div>
          <Payload p={it.payload} />
          <div className="muted sm">Received {dmy(it.receivedAt)}{it.resultRef ? ' · result ' + it.resultRef : ''}{it.reason ? ' · ' + it.reason : ''}</div>
          {it.status === 'WAITING' ? (ret === it.eventId ? <div className="inline-form">
            <div className="field"><label>Reason for returning (the sender sees it)</label><input className="text" value={reason} onChange={e => setReason(e.target.value)} /></div>
            <div className="form-actions"><button className="btn danger" disabled={reason.trim().length < 5} onClick={() => doReturn(it)}>Return</button><button className="btn ghost dark" onClick={() => setRet('')}>Back</button></div></div>
            : <div className="form-actions">
              {tm ? <button className="btn primary" onClick={() => go('mod:' + tm.key, { ...prefillFromInbox(it), sourceEvent: it.eventId, sourceRef: it.sourceRef })}>Make {tm.label}</button> : null}
              <button className={'btn ' + (tm ? 'ghost dark' : 'primary')} onClick={() => accept(it)}>Accept</button>
              <button className="btn ghost dark" onClick={() => { setRet(it.eventId); setReason(''); }}>Return</button></div>) : null}
        </div>); })}
    </Page>
  );
}
function Payload({ p }) {
  const simple = Object.keys(p || {}).filter(k => k !== 'lines' && p[k] !== '' && p[k] !== null);
  return <div>
    <dl className="dl small">{simple.map(k => <React.Fragment key={k}><dt>{k}</dt><dd>{String(p[k])}</dd></React.Fragment>)}</dl>
    {p && p.lines && p.lines.length ? <table className="table"><tbody>{p.lines.map((l, i) => <tr key={i}><td>{i + 1}</td>{Object.keys(l).map(k => <td key={k}>{l[k]}</td>)}</tr>)}</tbody></table> : null}
  </div>;
}

// ---------- Gate ----------
function Muster({ api, token }) {
  const r = useLoad(api, token, 'gate.muster');
  const d = r.data;
  return (
    <Page title="Inside now" sub="Live muster from the Gate's own records." actions={<button className="btn ghost dark" onClick={r.reload}>Refresh</button>}>
      <Status loading={r.loading && !d} error={r.error} />
      {d ? <>
        <h3>People ({d.people.length})</h3>
        <Table rows={d.people.map(x => ({ id: x.ref, ...x }))} empty="Nobody inside." cols={[{ k: 'person', h: 'Person' }, { k: 'name', h: 'Name' }, { k: 'area', h: 'Area' }, { k: 'since', h: 'In since', r: (x) => dmy(x.since) },
          { k: 'problems', h: 'Status', r: (x) => x.problems.length ? <Badge kind="bad">BLOCKED: {x.problems.join('; ')}</Badge> : <Badge kind="good">IN · CLEARED</Badge> }]} />
        <h3>Visitors ({d.visitors.length})</h3>
        <Table rows={d.visitors.map(x => ({ id: x.ref, ...x }))} empty="No visitors inside." cols={[{ k: 'ref', h: 'Pass' }, { k: 'name', h: 'Visitor' }, { k: 'host', h: 'Host' }, { k: 'since', h: 'In since', r: (x) => dmy(x.since) },
          { k: 'expectedExit', h: 'Expected exit', r: (x) => x.expectedExit ? (x.expectedExit < new Date(Date.now() + 19800000).toISOString().slice(0, 16) ? <Badge kind="bad">OVERDUE {dmy(x.expectedExit)}</Badge> : dmy(x.expectedExit)) : '' }]} />
        <h3>Vehicles ({d.vehicles.length})</h3>
        <Table rows={d.vehicles.map(x => ({ id: x.ref, ...x }))} empty="No vehicles inside." cols={[{ k: 'ref', h: 'Entry' }, { k: 'vehicle', h: 'Vehicle' }, { k: 'driver', h: 'Driver' }, { k: 'since', h: 'In since', r: (x) => dmy(x.since) }]} />
        <h3>Open RGP</h3>
        <Table rows={d.rgpOpen.map(x => ({ id: x.ref, ...x }))} empty="No open RGP." cols={[{ k: 'ref', h: 'RGP' }, { k: 'party', h: 'Party' }, { k: 'expectedReturn', h: 'Expected return', r: (x) => x.overdue ? <Badge kind="bad">OVERDUE {dmy(x.expectedReturn)}</Badge> : dmy(x.expectedReturn) }]} />
      </> : null}
    </Page>
  );
}
function Clearance({ api, token }) {
  const [p, setP] = useState(''); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  async function look(e) { e.preventDefault(); setErr(''); setRes(null); try { setRes(await api.call('gate.validity', { person: p }, token)); } catch (x) { setErr(friendly(x)); } }
  return (
    <Page title="Clearance check" sub="What HR and Safety have sent to the Gate for one person. Missing evidence is never treated as clearance.">
      <form className="panel form inline" onSubmit={look}><input className="text" value={p} onChange={e => setP(e.target.value.toUpperCase())} placeholder="BHLS-EMP-0001 or BHLS-LAB-0001" /><button className="btn primary" disabled={p.length < 8}>Check</button></form>
      {err ? <div className="msg error">{err}</div> : null}
      {res ? <div className="panel">
        <h3>{res.person} {res.record ? '· ' + res.record.NAME : ''}</h3>
        <p>{res.problems.length ? <Badge kind="bad">PENDING CLEARANCE</Badge> : <Badge kind="good">CLEARED</Badge>} {res.inside ? <Badge kind="info">IN</Badge> : <Badge>OUT</Badge>}</p>
        {res.problems.length ? <ul>{res.problems.map(x => <li key={x}>{x}</li>)}</ul> : null}
        {res.record ? <dl className="dl small"><dt>HR status</dt><dd>{res.record.HR_STATUS} ({res.record.HR_REF})</dd><dt>HR valid to</dt><dd>{dmy(res.record.HR_VALID_TO) || '—'}</dd><dt>Safety</dt><dd>{res.record.SAFETY_TRAINING || '—'} {res.record.SAFETY_REF ? '(' + res.record.SAFETY_REF + ')' : ''}</dd><dt>Safety valid to</dt><dd>{dmy(res.record.SAFETY_VALID_TO) || '—'}</dd></dl> : null}
      </div> : null}
    </Page>
  );
}

// ---------- Store ----------
function Stock({ api, token }) {
  const r = useLoad(api, token, 'store.stock'); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  async function indent() { setErr(''); setMsg(''); try { const d = await api.call('store.indentBelowMin', {}, token); setMsg(d.items + ' item(s) sent to Purchase as an indent request (H14).'); } catch (e) { setErr(friendly(e)); } }
  return (
    <Page title="Stock" sub="Available = accepted GRN − issues − approved outward challans + good returns + approved adjustments. Figures are read fresh each time you open this screen or press Refresh."
      actions={<><button className="btn ghost dark" onClick={r.reload}>Refresh</button><button className="btn primary" onClick={indent}>Send below-minimum list to Purchase</button></>}>
      {msg ? <div className="msg info">{msg}</div> : null}{err ? <div className="msg error">{err}</div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={(r.data || []).map(x => ({ id: x.item, ...x }))} empty="No items yet." cols={[{ k: 'item', h: 'Item' }, { k: 'name', h: 'Name' }, { k: 'category', h: 'Category' }, { k: 'unit', h: 'Unit' },
        { k: 'received', h: 'Received' }, { k: 'issued', h: 'Issued' }, { k: 'challan', h: 'Out on challan' }, { k: 'returned', h: 'Returned' }, { k: 'adjusted', h: 'Adjusted', r: (x) => x.adjusted > 0 ? '+' + x.adjusted : x.adjusted }, { k: 'available', h: 'Available', r: (x) => x.belowMin ? <Badge kind="warn">{x.available} (min {x.minStock})</Badge> : x.available },
        { k: 'insp', h: 'Inspection', r: (x) => x.inspection ? (x.inspection.ok ? 'Due ' + dmy(x.inspection.nextDue) : <Badge kind="bad">{x.inspection.result === 'FAIL' ? 'FAILED' : 'OVERDUE'} · cannot issue</Badge>) : '—' }]} />
    </Page>
  );
}

// ---------- Payroll ----------
function Attendance({ api, token }) {
  const [from, setFrom] = useState(today().slice(0, 8) + '01'); const [to, setTo] = useState(today());
  const r = useLoad(api, token, 'py.attendance', { from, to });
  return (
    <Page title="Proposed attendance" sub="Built from Gate IN and OUT (H07). Proposed only: verification and every payroll rule wait on management decisions P5 and P6.">
      <div className="panel form inline"><label>From</label><input className="text sm" type="date" value={from} onChange={e => setFrom(e.target.value)} /><label>To</label><input className="text sm" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={(r.data || []).map((x, i) => ({ id: i, ...x }))} empty="No gate entries in this period." cols={[{ k: 'person', h: 'Person' }, { k: 'date', h: 'Date', r: (x) => dmy(x.date) }, { k: 'firstIn', h: 'First IN', r: (x) => dmy(x.firstIn).slice(11) }, { k: 'lastOut', h: 'Last OUT', r: (x) => dmy(x.lastOut).slice(11) },
        { k: 'status', h: 'Status', r: (x) => <Badge kind={x.status === 'MISSING_PUNCH' ? 'warn' : 'info'}>{x.status}</Badge> }]} />
    </Page>
  );
}

// ---------- common ----------
function Expiry({ api, token, portal, go }) {
  const r = useLoad(api, token, 'portal.expiring', { portal });
  return (
    <Page title="Expiry alerts" sub="Valid records with a valid-to or due date, soonest first.">
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={(r.data || []).map(x => ({ id: x.ref, ...x }))} empty="Nothing with a date yet." cols={[{ k: 'ref', h: 'Record', r: (x) => <button className="link-btn dark" onClick={() => go('mod:' + x.module)}>{x.ref}</button> }, { k: 'label', h: 'Type' }, { k: 'title', h: 'About' },
        { k: 'due', h: 'Due', r: (x) => dmy(x.due) }, { k: 'days', h: 'Status', r: (x) => x.expired ? <Badge kind="bad">EXPIRED {-x.days} days ago</Badge> : x.days <= 30 ? <Badge kind="warn">{x.days} days left</Badge> : x.days + ' days' }]} />
    </Page>
  );
}
function PortalTrace({ api, token, portal }) {
  const [q, setQ] = useState(''); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  async function find(e) { e.preventDefault(); setErr(''); setRes(null); try { setRes(await api.call('portal.trace', { portal, query: q.trim() }, token)); } catch (x) { setErr(friendly(x)); } }
  return (
    <Page title="Handover trace" sub="Follow a record from source to result: event, delivery, acceptance or return.">
      <form className="panel form inline" onSubmit={find}><input className="text" value={q} onChange={e => setQ(e.target.value.toUpperCase())} placeholder="Any number, e.g. BHLS-GT-MIN-0001" /><button className="btn primary" disabled={q.trim().length < 3}>Trace</button></form>
      {err ? <div className="msg error">{err}</div> : null}
      {res ? (res.events.length ? res.events.map(e => <div key={e.eventId} className="panel"><div className="panel-head"><h3>{route(e)} · {e.sourceRef}</h3><Badge>{EVENT_STATUS[e.status] || e.status}</Badge></div>
        <ol className="steps">{e.steps.map((s, i) => <li key={i}><strong>{s.step}</strong> <span className="muted sm">{dmy(s.ts)} · {s.actor} · {s.result}{s.resultRef ? ' · ' + s.resultRef : ''}</span></li>)}</ol></div>) : <p className="muted">Nothing found for {res.query}.</p>) : null}
    </Page>
  );
}

// ---------- approvals (P7: the MD; P2: the Payroll Approver) ----------
export function Approvals({ api, token, user }) {
  const r = useLoad(api, token, 'approvals.waiting');
  const [err, setErr] = useState(''); const [back, setBack] = useState(''); const [reason, setReason] = useState('');
  async function decide(x, ok) {
    setErr('');
    try { await api.call(ok ? 'rec.approve' : 'rec.sendBack', { module: x.module, uid: x.uid, rowVersion: x.rowVersion, reason: reason.trim() }, token); setBack(''); setReason(''); r.reload(); }
    catch (e) { setErr(e.message && ['MAKER_CHECKER', 'RUN_CHANGED', 'NOT_ENOUGH_STOCK'].includes(e.code) ? e.message : friendly(e)); }
  }
  return (
    <Page title="Approvals" sub={user.role === 'ADMIN' ? 'As MD you approve purchase orders, PO amendments, stock adjustments, outward challans, cash advances and payroll adjustments (P7). You never approve your own record.' : 'As Payroll Approver you approve payroll runs and release payment batches (P2).'}>
      {err ? <div className="msg error">{err}</div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      {r.data && !r.data.length ? <p className="muted">Nothing is waiting for you.</p> : null}
      {(r.data || []).map(x => <div key={x.uid} className="panel">
        <div className="panel-head"><h3>{x.label} · {x.docNo}</h3><span className="muted sm">{PNAME[x.portal]} · by {x.updatedBy} · {dmy(x.updatedAt)}</span></div>
        <dl className="dl small">{Object.keys(x.data).filter(k => x.data[k] !== '' && k !== 'detail').slice(0, 8).map(k => <React.Fragment key={k}><dt>{k}</dt><dd>{String(x.data[k])}</dd></React.Fragment>)}</dl>
        {x.mine ? <p className="muted sm">You made or submitted this one, so someone else must approve it.</p> : back === x.uid ? <div className="inline-form"><div className="field"><label>What must be fixed</label><input className="text" value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div className="form-actions"><button className="btn danger" disabled={reason.trim().length < 5} onClick={() => decide(x, false)}>Send back</button><button className="btn ghost dark" onClick={() => setBack('')}>Back</button></div></div>
          : <div className="form-actions"><button className="btn primary" onClick={() => decide(x, true)}>Approve</button><button className="btn ghost dark" onClick={() => { setBack(x.uid); setReason(''); }}>Send back</button></div>}
      </div>)}
    </Page>
  );
}

// ---------- 360 dossier ----------
export function Dossier({ api, token, initial }) {
  const [q, setQ] = useState(initial || ''); const [res, setRes] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function find(id) { setErr(''); setRes(null); setBusy(true); try { setRes(await api.call('dossier.get', { id: id.trim() }, token)); } catch (x) { setErr(friendly(x)); } setBusy(false); }
  useEffect(() => { if (initial) find(initial); /* eslint-disable-next-line */ }, []);
  const by = {}; (res ? res.related : []).forEach(x => { (by[x.portal] = by[x.portal] || []).push(x); });
  return (
    <Page title="360 dossier" sub="Everything about one tool, person, item, work order or task, across portals. Admin sees every portal; a manager sees their own.">
      <form className="panel form inline" onSubmit={e => { e.preventDefault(); find(q); }}><input className="text" value={q} onChange={e => setQ(e.target.value.toUpperCase())} placeholder="BHLS-EMP-0001, a tool ID, BHLS-OP-WO-0001, BHLS-OP-JC-0001 …" /><button className="btn primary" disabled={busy || q.trim().length < 3}>{busy ? 'Searching...' : 'Open'}</button></form>
      {err ? <div className="msg error">{err}</div> : null}
      {res ? <>
        <div className="panel"><h3>{res.id}{res.subject ? ' · ' + res.subject.label : ''}</h3>
          {res.subject ? <dl className="dl small">{Object.keys(res.subject.record.data).filter(k => res.subject.record.data[k] !== '' && k !== 'detail').map(k => <React.Fragment key={k}><dt>{k}</dt><dd>{k === 'picture' ? <Pic src={res.subject.record.data[k]} big /> : String(res.subject.record.data[k])}</dd></React.Fragment>)}<dt>state</dt><dd><StateBadge s={res.subject.record.state} /></dd></dl> : <p className="muted sm">The record itself is not in your portal{res.portals.length > 1 ? 's' : ''}; below is what your portal holds about it.</p>}
        </div>
        <div className="cards">
          {res.gate ? <div className={'card' + (res.gate.problems.length ? ' warn' : '')}><div className="k">Gate</div><div className="v sm">{res.gate.inside ? 'IN' : 'OUT'} · {res.gate.problems.length ? 'PENDING CLEARANCE' : 'CLEARED'}</div><div className="s">{res.gate.problems.join('; ')}</div></div> : null}
          {res.tool ? <div className={'card' + (res.tool.status !== 'AVAILABLE' ? ' warn' : '')}><div className="k">Tool</div><div className="v sm">{res.tool.status}</div><div className="s">{res.tool.issuedTo ? 'with ' + res.tool.issuedTo : res.tool.location || ''}{res.tool.inspection ? ' · inspection ' + (res.tool.inspection.ok ? 'due ' + dmy(res.tool.inspection.nextDue) : 'NOT VALID') : ''}</div></div> : null}
          {res.stock ? <div className={'card' + (res.stock.belowMin ? ' warn' : '')}><div className="k">Stock</div><div className="v sm">{res.stock.available} {res.stock.unit}</div><div className="s">received {res.stock.received} · issued {res.stock.issued}</div></div> : null}
          {res.attendanceDays !== undefined ? <div className="card"><div className="k">Gate IN / OUT events</div><div className="v sm">{res.attendanceDays}</div><div className="s">received by Payroll</div></div> : null}
          <div className="card"><div className="k">Linked records</div><div className="v sm">{res.related.length}</div><div className="s">{Object.keys(by).map(p => PNAME[p] + ' ' + by[p].length).join(' · ')}</div></div>
        </div>
        {Object.keys(by).map(p => <React.Fragment key={p}><h3>{PNAME[p]}</h3><Table rows={by[p].map(x => ({ id: x.docNo, ...x }))} cols={[{ k: 'docNo', h: 'Number' }, { k: 'label', h: 'Type' }, { k: 'date', h: 'Date', r: (x) => dmy(x.date) }, { k: 'title', h: 'About' }, { k: 'via', h: 'Linked by' }, { k: 'state', h: 'State', r: (x) => <StateBadge s={x.state} /> }]} /></React.Fragment>)}
        {res.handovers.length ? <><h3>Hand-overs</h3>{res.handovers.map(e => <div key={e.eventId} className="panel"><strong>{route(e)} · {e.sourceRef}</strong> <Badge>{EVENT_STATUS[e.status] || e.status}</Badge><ol className="steps">{e.steps.map((s, i) => <li key={i}>{s.step} <span className="muted sm">{dmy(s.ts)} · {s.actor}</span></li>)}</ol></div>)}</> : null}
        {res.audit.length ? <><h3>History</h3><Table rows={res.audit.map((a, i) => ({ id: i, ...a }))} cols={[{ k: 'ts', h: 'When', r: (a) => dmy(a.ts) }, { k: 'actor', h: 'Who' }, { k: 'action', h: 'What' }, { k: 'outcome', h: 'Result' }]} /></> : null}
      </> : null}
    </Page>
  );
}

// ---------- Store: tool status and loading the tool list ----------
function parseCsv(text) {
  text = String(text).replace(/^\ufeff/, '');   // Excel and Google add an invisible marker (BOM) before the first column name
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim()));
}
function Tools({ api, token, user }) {
  const r = useLoad(api, token, 'store.tools');
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [rows, setRows] = useState(null); const [refused, setRefused] = useState([]);
  async function file(e) {
    setErr(''); setMsg(''); setRefused([]); const f = e.target.files[0]; if (!f) return;
    const table = parseCsv(await f.text()); const head = table[0].map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    const need = ['tool_id', 'name', 'category']; const miss = need.filter(n => !head.includes(n));
    if (miss.length) { setErr('The file needs the columns tool_id, name, category (also allowed: make, capacity, serial_no, location, remarks, picture). Missing: ' + miss.join(', ')); return; }
    setRows(table.slice(1).map(l => { const o = {}; head.forEach((h, i) => { o[h] = (l[i] || '').trim(); }); return o; }));
  }
  async function load() {
    setErr(''); try { const d = await api.call('store.importTools', { rows }, token); if (d.refused.length) { setRefused(d.refused); setErr('Nothing was loaded: ' + d.refused.length + ' row(s) need fixing.'); } else { setMsg(d.created + ' tool(s) loaded with quantity 0; ' + d.skipped + ' already there' + (d.picturesAdded ? '; pictures added to ' + d.picturesAdded + ' tool(s) that had none' : '') + '.'); setRows(null); r.reload(); } }
    catch (e) { setErr(friendly(e)); }
  }
  const [confirm, setConfirm] = useState(''); const [rmsg, setRmsg] = useState(''); const [rerr, setRerr] = useState('');
  async function reset() {
    setRmsg(''); setRerr('');
    try { const d = await api.call('store.resetTools', { confirm }, token); setRmsg(d.archived + ' tool(s) moved to the archive sheet ' + d.archiveSheet + '. The tool list is now empty: load the final list.'); setConfirm(''); r.reload(); }
    catch (e) { setRerr(friendly(e)); }
  }
  const list = r.data || [], counts = {}; list.forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1; });
  return (
    <Page title="Tool status" sub={'All tools with their existing IDs. ' + list.length + ' tools · ' + Object.keys(counts).map(k => k + ' ' + counts[k]).join(' · ')}>
      {user.role !== 'PAYROLL_APPROVER' ? <div className="panel"><h3>Load the validated tool list (P3)</h3>
        <p className="muted sm">A CSV with the columns tool_id, name, category (category = LF, PT, MT, HF, CC, ELE, SF or HT, or the full name). IDs are kept exactly; quantity starts at 0; tools already there are skipped and never changed, except that a tool with no picture gets the picture from the file. If any row is wrong, nothing is loaded.</p>
        <input type="file" accept=".csv,text/csv" onChange={file} />
        {rows ? <div className="form-actions"><span>{rows.length} rows ready.</span><button className="btn primary" onClick={load}>Load {rows.length} tools</button></div> : null}
        {msg ? <div className="msg info">{msg}</div> : null}{err ? <div className="msg error">{err}</div> : null}
        {refused.length ? <Table rows={refused.map((x, i) => ({ id: i, ...x }))} cols={[{ k: 'row', h: 'Row' }, { k: 'id', h: 'Tool ID' }, { k: 'reason', h: 'Problem' }]} /> : null}
      </div> : null}
      {rmsg ? <div className="msg info" role="status">{rmsg}</div> : null}
      {user.role === 'ADMIN' && list.length ? <div className="panel"><h3>TEST only: start the tool list again</h3>
        <p className="muted sm">Moves all {list.length} tools to an archive sheet in the Store TEST workbook (nothing is deleted) and empties the tool list, so the final list can be loaded with its own IDs. Refused if any tool has already been issued, allocated, inspected, sent on a challan or moved at the gate. Type RESET TOOLS to confirm.</p>
        <div className="form-actions"><input className="text" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="RESET TOOLS" aria-label="Type RESET TOOLS to confirm" />
          <button className="btn danger" disabled={confirm.trim().toUpperCase() !== 'RESET TOOLS'} onClick={reset}>Reset tool list</button></div>
        {rerr ? <div className="msg error">{rerr}</div> : null}
      </div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={list.map(t => ({ id: t.tool, ...t }))} empty="No tools loaded yet." cols={[{ k: 'picture', h: 'Picture', r: (t) => t.picture ? <Pic src={t.picture} /> : <span className="muted">—</span> }, { k: 'tool', h: 'Tool ID' }, { k: 'name', h: 'Name' }, { k: 'category', h: 'Category' }, { k: 'qty', h: 'Qty' },
        { k: 'status', h: 'Status', r: (t) => <Badge kind={t.status === 'AVAILABLE' ? 'good' : t.status === 'ISSUED' ? 'info' : 'bad'}>{t.status}</Badge> }, { k: 'issuedTo', h: 'With', r: (t) => t.issuedTo ? t.issuedTo + ' (' + t.issueRef + ')' : t.allocatedTo },
        { k: 'insp', h: 'Inspection', r: (t) => t.inspection ? (t.inspection.ok ? 'Due ' + dmy(t.inspection.nextDue) : <Badge kind="bad">NOT VALID</Badge>) : '—' }]} />
    </Page>
  );
}

// ---------- Payroll: verify attendance (document 09) ----------
const ATT = ['PRESENT', 'ABSENT', 'WEEKLY_OFF', 'HOLIDAY', 'APPROVED_LEAVE', 'LEAVE_WITHOUT_PAY'];
function VerifyAttendance({ api, token, user }) {
  const [month, setMonth] = useState(today().slice(0, 7)); const [cat, setCat] = useState('');
  const r = useLoad(api, token, 'py.month', { month, category: cat || undefined });
  const [emp, setEmp] = useState(''); const [rows, setRows] = useState([]); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const person = r.data ? r.data.people.find(p => p.employee === emp) : null;
  useEffect(() => { if (person) setRows(person.days.map(d => ({ ...d, status: d.status || (d.proposed === 'MISSING_PUNCH' ? '' : d.proposed), reason: d.reason || '' }))); /* eslint-disable-next-line */ }, [emp, r.data]);
  const set = (i, k, v) => setRows(rs => rs.map((x, j) => j === i ? { ...x, [k]: v } : x));
  async function save() {
    setErr(''); setMsg('');
    try { const d = await api.call('py.verify', { month, employee: emp, days: rows.map(x => ({ date: x.date, status: x.status, otHours: x.otHours, reason: x.reason })) }, token); setMsg(d.verified + ' days verified for ' + emp + '.'); r.reload(); }
    catch (e) { setErr(e.message && ['INVALID', 'REASON_REQUIRED', 'PERIOD_LOCKED'].includes(e.code) ? e.message : friendly(e)); }
  }
  const ro = user.role === 'PAYROLL_APPROVER' || (r.data && r.data.locked);
  return (
    <Page title="Verify attendance" sub="Proposed from Gate IN and OUT and HR leave. Only verified days are paid. A change from the proposal needs a reason; a missing punch must be resolved. Shift 08:00 to 20:00 (P5).">
      <div className="panel form inline"><label>Month</label><input className="text sm" type="month" value={month} onChange={e => { setMonth(e.target.value); setEmp(''); }} />
        <select className="text sm" value={cat} onChange={e => setCat(e.target.value)}><option value="">Both categories</option><option value="MONTHLY_EMPLOYEE">Monthly</option><option value="DAILY_WAGE_EMPLOYEE">Daily wage</option></select>
        <select className="text sm" value={emp} onChange={e => setEmp(e.target.value)}><option value="">Choose employee…</option>{(r.data ? r.data.people : []).map(p => <option key={p.employee} value={p.employee}>{p.employee} · {p.name} {p.days.every(d => d.status) ? '✓' : '(' + p.days.filter(d => !d.status).length + ' to verify)'}</option>)}</select>
        {r.data && r.data.locked ? <Badge kind="warn">Month locked by an approved run</Badge> : null}</div>
      <Status loading={r.loading && !r.data} error={r.error} />
      {msg ? <div className="msg info">{msg}</div> : null}{err ? <div className="msg error">{err}</div> : null}
      {person ? <><div className="table-wrap"><table className="table lines"><thead><tr><th>Date</th><th>IN</th><th>OUT</th><th>Proposed</th><th>Verified status</th><th>OT hours (not paid)</th><th>Reason (if changed)</th></tr></thead>
        <tbody>{rows.map((x, i) => <tr key={x.date} className={x.status && x.status !== x.proposed ? 'changed' : ''}><td>{dmy(x.date)}</td><td>{dmy(x.firstIn).slice(11)}</td><td>{dmy(x.lastOut).slice(11)}</td><td><Badge kind={x.proposed === 'MISSING_PUNCH' ? 'warn' : ''}>{x.proposed}</Badge></td>
          <td><select className="text" disabled={ro} value={x.status} onChange={e => set(i, 'status', e.target.value)}><option value="">Choose…</option>{ATT.map(s => <option key={s} value={s}>{s}</option>)}</select></td>
          <td><input className="text" disabled inputMode="decimal" value={x.otHours || ''} onChange={e => set(i, 'otHours', e.target.value)} /></td>
          <td><input className="text" disabled={ro} value={x.reason} onChange={e => set(i, 'reason', e.target.value)} /></td></tr>)}</tbody></table></div>
        {!ro ? <div className="form-actions"><button className="btn primary" onClick={save}>Save verified month for {emp}</button></div> : null}</> : null}
    </Page>
  );
}
