import React, { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { useLoad, Status, Badge, Page, Table, ReasonConfirm } from './ui.jsx';
import { friendly } from './lib/api.js';
import { route, EVENT_STATUS } from './lib/format.js';
import { portalPages, prefillFromInbox, INBOX_TARGET, STATE_WORD, STATE_KIND, blankLine, today, dmy } from './lib/portal.js';

const idem = () => 'ui-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
const PNAME = { GT: 'Gate', HR: 'HR', PY: 'Payroll', ST: 'Store', PU: 'Purchase', OP: 'Operations', SF: 'Safety', AD: 'Admin' };
const StateBadge = ({ s }) => <Badge kind={STATE_KIND[s]}>{STATE_WORD[s] || s}</Badge>;

// ---------- workspace: one portal ----------
export function PortalWorkspace({ api, token, user, portal, page, setPage, inlineNav, onMeta }) {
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
      {page === 'dash' ? <PortalDash api={api} token={token} meta={m} go={go} /> : null}
      {page === 'inbox' ? <Inbox api={api} token={token} meta={m} go={go} /> : null}
      {page === 'muster' ? <Muster api={api} token={token} /> : null}
      {page === 'clearance' ? <Clearance api={api} token={token} /> : null}
      {page === 'stock' ? <Stock api={api} token={token} /> : null}
      {page === 'attendance' ? <Attendance api={api} token={token} /> : null}
      {page === 'expiry' ? <Expiry api={api} token={token} portal={portal} go={go} /> : null}
      {page === 'trace' ? <PortalTrace api={api} token={token} portal={portal} /> : null}
      {mod ? <ModulePage key={mod.key + ':' + nonce} api={api} token={token} meta={m} mod={mod} prefill={prefill} clearPrefill={() => setPrefill(null)} /> : null}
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
function ModulePage({ api, token, meta, mod, prefill, clearPrefill }) {
  const [view, setView] = useState(prefill ? { kind: 'new' } : { kind: 'list' });
  if (mod.waiting) return (
    <Page title={mod.label} sub={mod.idPrefix + '-0001 onwards'}>
      <div className="panel waitbox"><h3>Waiting for management decision {mod.waiting}</h3><p>{mod.waitingNote}.</p><p className="muted sm">This record type is built and locked. It opens as soon as management answers {mod.waiting}; nothing is assumed meanwhile.</p></div>
    </Page>
  );
  if (view.kind === 'new') return <RecordForm api={api} token={token} mod={mod} prefill={prefill} onDone={(r) => { clearPrefill(); setView(r ? { kind: 'rec', uid: r.uid } : { kind: 'list' }); }} />;
  if (view.kind === 'edit') return <RecordForm api={api} token={token} mod={mod} rec={view.rec} onDone={(r) => setView(r ? { kind: 'rec', uid: r.uid } : { kind: 'rec', uid: view.rec.uid })} />;
  if (view.kind === 'rec') return <RecordView api={api} token={token} mod={mod} uid={view.uid} back={() => setView({ kind: 'list' })} edit={(rec) => setView({ kind: 'edit', rec })} />;
  return <ModuleList api={api} token={token} mod={mod} open={(uid) => setView({ kind: 'rec', uid })} add={() => setView({ kind: 'new' })} />;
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
      actions={<><button className="btn ghost dark" onClick={csv} disabled={!r.data || !r.data.length}>Export CSV</button><button className="btn primary" onClick={add}>+ New</button></>}>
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
function fmt(f, v) { if (f.type === 'bool') return v ? 'Yes' : 'No'; if (f.type === 'date' || f.type === 'datetime') return dmy(v); return v; }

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
  async function save(andSubmit) {
    setErr(''); setBusy(andSubmit ? 'submit' : 'save');
    try {
      let r = await api.call('rec.save', { module: mod.key, uid: rec ? rec.uid : undefined, rowVersion: rec ? rec.rowVersion : undefined, docDate, data, lines, sourceEvent: prefill ? prefill.sourceEvent : undefined }, token, rec ? undefined : idem());
      if (andSubmit) r = await api.call('rec.submit', { module: mod.key, uid: r.uid, rowVersion: r.rowVersion }, token);
      onDone(r);
    } catch (e) { setErr(e.message && e.code === 'INVALID' ? e.message : friendly(e)); setBusy(''); }
  }
  return (
    <Page title={(rec ? (masterEdit ? 'Change ' : 'Edit ') + rec.docNo : 'New ' + (/^[A-Z]{2,}/.test(mod.label) ? mod.label : mod.label.toLowerCase()))} sub={prefill ? 'From Inbox item ' + prefill.sourceRef + ' — check every line before you submit.' : mod.note}>
      <form className="panel form" onSubmit={e => { e.preventDefault(); save(!masterEdit); }}>
        <div className="grid2">
          {!rec ? <div className="field"><label htmlFor="docdate">Date</label><input id="docdate" className="text" type="date" value={docDate} onChange={e => setDocDate(e.target.value)} /></div> : null}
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

function RecordView({ api, token, mod, uid, back, edit }) {
  const r = useLoad(api, token, 'rec.get', { module: mod.key, uid });
  const [act, setAct] = useState(''); const [reason, setReason] = useState(''); const [confirm, setConfirm] = useState(false); const [err, setErr] = useState(''); const [printing, setPrinting] = useState(false);
  const x = r.data;
  async function run(action) {
    setErr('');
    try { await api.call(action, { module: mod.key, uid: x.uid, rowVersion: x.rowVersion, reason: reason.trim() }, token); setAct(''); setReason(''); setConfirm(false); r.reload(); }
    catch (e) { setErr(e.code === 'INVALID' ? e.message : friendly(e)); }
  }
  if (!x) return <div className="page"><Status loading={r.loading} error={r.error} /></div>;
  const editable = x.state === 'DRAFT' || x.state === 'NEEDS_FIX' || (mod.master && x.state === 'VALID');
  const cancellable = ['DRAFT', 'VALID', 'NEEDS_FIX', 'BLOCKED', 'PENDING_APPROVAL'].includes(x.state) && !(mod.master && x.state === 'VALID');
  const completable = ['GT-RGP', 'OP-WO', 'OP-JC', 'SF-CAPA'].includes(mod.key) && x.state === 'VALID';
  if (printing) return <PrintView mod={mod} rec={x} close={() => setPrinting(false)} />;
  return (
    <Page title={x.docNo} sub={mod.label + ' · ' + dmy(x.docDate) + ' · FY ' + x.fy + (x.revision ? ' · revision ' + x.revision : '')}
      actions={<>
        <button className="btn ghost dark" onClick={back}>Back to list</button>
        {editable ? <button className="btn ghost dark" onClick={() => edit(x)}>{mod.master && x.state === 'VALID' ? 'Change' : 'Edit'}</button> : null}
        {(x.state === 'DRAFT' || x.state === 'NEEDS_FIX') ? <button className="btn primary" onClick={() => run('rec.submit')}>Submit</button> : null}
        {mod.print && x.state !== 'DRAFT' && x.state !== 'CANCELLED' ? <button className="btn ghost dark" onClick={() => setPrinting(true)}>Print</button> : null}
      </>}>
      <div className="state-line"><StateBadge s={x.state} />{x.reason ? <span className="muted">{x.reason}</span> : null}</div>
      {err ? <div className="msg error" role="alert">{err}</div> : null}
      <div className="panel"><dl className="dl">{mod.fields.map(f => <React.Fragment key={f.key}><dt>{f.label}</dt><dd>{fmt(f, x.data[f.key]) || <span className="muted">—</span>}</dd></React.Fragment>)}</dl></div>
      {x.lines && x.lines.length ? <><h3>Lines</h3><Table rows={x.lines.map((l, i) => ({ id: i, n: i + 1, ...l }))} cols={[{ k: 'n', h: '#' }].concat(mod.lines.map(f => ({ k: f.key, h: f.label })))} /></> : null}
      {x.extra && x.extra.totals ? <div className="panel totals"><span>Sub-total ₹{x.extra.totals.subTotal.toFixed(2)}</span><span>GST ₹{x.extra.totals.gst.toFixed(2)}</span><span>Freight ₹{x.extra.totals.freight.toFixed(2)}</span><strong>Total ₹{x.extra.totals.total.toFixed(2)}</strong></div> : null}
      {x.extra && x.extra.compare ? <><h3>Side-by-side</h3><Table rows={x.extra.compare.map(c => ({ id: c.ref, ...c }))} cols={[{ k: 'ref', h: 'Quotation' }, { k: 'vendor', h: 'Vendor' }, { k: 't', h: 'Total (₹)', r: (c) => c.totals.total.toFixed(2) }]} /></> : null}
      {x.extra && x.extra.clearance && x.extra.clearance.length ? <div className="msg error">Clearance now: {x.extra.clearance.join('; ')}</div> : null}
      {x.extra && x.extra.handovers && x.extra.handovers.length ? <><h3>Hand-overs sent</h3><Table rows={x.extra.handovers.map((h, i) => ({ id: i, ...h }))} cols={[{ k: 'code', h: 'Hand-over' }, { k: 'to', h: 'To', r: (h) => PNAME[h.to] }, { k: 'status', h: 'Status', r: (h) => EVENT_STATUS[h.status] || h.status }, { k: 'error', h: 'Note' }]} /></> : null}
      {completable || cancellable ? <div className="panel">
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
      {mod.print === 'idcard' && c ? <div className="idcards">
        <div className="idcard front"><div className="id-top"><img src="/logo.png" alt="BALSONS" /></div><div className="id-photo">Photo</div>
          <div className="id-name">{c.name}</div><div className="id-no">{c.id}</div><div className="id-des">{c.designation}</div><Qr text={c.id} size={70} /></div>
        <div className="idcard back"><div className="id-back-title">BALSONS Heavy Lift &amp; Shift</div><p>This card is the property of BALSONS. If found, please return it to the site office.</p><p className="sm">Jupiter JTRWF</p><div className="id-no">{c.id}</div></div>
        <p className="no-print muted sm">CR80 size, front and back, as approved (no blood group, emergency contact or other personal data). The photo is added when photo upload is built.</p>
      </div> : null}
      {mod.print !== 'idcard' ? <div className="slip">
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
    <Page title="Stock" sub="Accepted GRN − issues + good returns + approved adjustments. Available, issued and returned shown separately."
      actions={<><button className="btn ghost dark" onClick={r.reload}>Refresh</button><button className="btn primary" onClick={indent}>Send below-minimum list to Purchase</button></>}>
      {msg ? <div className="msg info">{msg}</div> : null}{err ? <div className="msg error">{err}</div> : null}
      <Status loading={r.loading && !r.data} error={r.error} />
      <Table rows={(r.data || []).map(x => ({ id: x.item, ...x }))} empty="No items yet." cols={[{ k: 'item', h: 'Item' }, { k: 'name', h: 'Name' }, { k: 'category', h: 'Category' }, { k: 'unit', h: 'Unit' },
        { k: 'received', h: 'Received' }, { k: 'issued', h: 'Issued' }, { k: 'returned', h: 'Returned' }, { k: 'available', h: 'Available', r: (x) => x.belowMin ? <Badge kind="warn">{x.available} (min {x.minStock})</Badge> : x.available },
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
