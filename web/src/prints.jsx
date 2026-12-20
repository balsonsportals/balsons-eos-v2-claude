import React from 'react';
import { inWords, inr } from './lib/words.js';
import { dmy } from './lib/portal.js';

// Fixed company details exactly as printed on the locked designs (03 Locked Designs: PO v1, challan v4, salary slip v2, wage slip v2).
const CO = {
  reg: ['Shop no. 4, Creative Paradise,', 'Near Shani Mandir, Plot 13, CDC Purna Nagar,', 'Chinchwad Pune Maharashtra India 411019'],
  ph: '+91 9860099326/+91 9527399199', email: 'info@balsonsheavylift.com', web: 'www.balsonsheavylift.com',
  from: ['Balsons Heavy Lift & Shift (BHLS)', 'At- Manjarwadi, Post- Narayan gaon,', 'Tal- Junner Dist-pune- 410504'], gstin: '27AOZPM9947H2ZS', state: '27',
  site: 'BALSONS Heavy Lift & Shift, JTRWFPL site, Haladiapada (Haldiapada), Khordha Tahasil, District Khurda, Odisha 752056',
  tagline: 'Difficult we do easily impossible takes little time…!', signatory: 'PRASHANT'
};
function Head() {
  return <div className="lp-head"><img src="/logo.png" alt="BALSONS Heavy Lift & Shift" className="lp-logo" />
    <div className="lp-reg"><div><b>Reg. Off:</b> {CO.reg[0]}</div><div>{CO.reg[1]}</div><div>{CO.reg[2]}</div><div><b>Ph:</b> {CO.ph}</div><div><b>Email :</b> {CO.email}</div><div><b>Website:</b> {CO.web}</div></div></div>;
}
function Bar() { return <div className="lp-bar"><span className="t" /><span className="r" /></div>; }
function Foot({ left, right }) { return <div className="lp-foot"><span>{left}</span><i>{CO.tagline}</i><span>{right}</span></div>; }
function Sign({ right }) {
  return <div className="lp-sign"><div className="box"><b>For (BALSONS HEAVY LIFT &amp; SHIFT)</b><div className="line" /><b>AUTHORISED SIGNATORY</b><i>{CO.signatory}</i></div>
    <div className="box dash"><b>{right}</b><div className="line" /><b>{right === 'Received by the employee' ? 'Signature & date' : 'Signature, seal & date'}</b></div></div>;
}

export function PoPrint({ rec }) {
  const d = rec.data, v = (rec.extra && rec.extra.vendor) || {}, t = (rec.extra && rec.extra.totals) || { subTotal: 0, gst: 0, freight: 0, total: 0 };
  const intra = String(v.gstin || '').slice(0, 2) === CO.state;
  return <div className="lp-page">
    <Head /><Bar />
    <div className="lp-title"><div><h1>PURCHASE ORDER</h1><div>{rec.revision ? 'Revision ' + rec.revision : 'Original'}</div></div><div className="stamp">{intra ? 'CGST + SGST · Maharashtra' : 'IGST · inter-state'}</div></div>
    <div className="lp-grid4"><div><s>PO NO.</s><b>{rec.docNo}</b></div><div><s>PO DATE</s><b>{dmy(rec.docDate)}</b></div><div><s>REVISION</s><b>{rec.revision || 0}</b></div><div><s>DELIVER BY</s><b>{dmy(d.delivery_due)}</b></div></div>
    <div className="lp-two"><div className="box"><span className="tag t">TO (VENDOR)</span><b>{v.name || d.vendor}</b><div className="pre">{v.address}</div>{v.gstin ? <b>GSTIN - {v.gstin} · State code {String(v.gstin).slice(0, 2)}</b> : null}</div>
      <div className="box"><span className="tag r">BILL TO</span>{CO.from.map((x, i) => <b key={i}>{x}</b>)}<b>GSTIN – {CO.gstin} · State code {CO.state}</b></div></div>
    <div className="box lp-deliver"><span className="tag t">DELIVER TO</span> {CO.site}</div>
    <table className="lp-table"><thead><tr><th>SR. NO</th><th>DESCRIPTION</th><th>UNIT</th><th className="r">QTY.</th><th className="r">RATE (₹)</th><th>GST</th><th className="r">AMOUNT (₹)</th></tr></thead>
      <tbody>{(rec.lines || []).map((l, i) => <tr key={i}><td>{String(i + 1).padStart(2, '0')}</td><td>{l.description}</td><td>{String(l.unit || '').toUpperCase()}</td><td className="r">{l.qty}</td><td className="r">{inr(l.rate)}</td><td>{l.gst_pct}%</td><td className="r">{inr(Number(l.qty) * Number(l.rate))}</td></tr>)}
        {Array.from({ length: Math.max(0, 3 - (rec.lines || []).length) }).map((_, i) => <tr key={'e' + i}><td colSpan={7}>&nbsp;</td></tr>)}</tbody></table>
    <div className="lp-sum"><div className="box"><s>AMOUNT IN WORDS</s><div>{inWords(t.total)}</div></div>
      <table><tbody><tr><td>Subtotal</td><td className="r">{inr(t.subTotal)}</td></tr>
        {intra ? <><tr><td>CGST</td><td className="r">{inr(t.gst / 2)}</td></tr><tr><td>SGST</td><td className="r">{inr(t.gst / 2)}</td></tr></> : <tr><td>IGST</td><td className="r">{inr(t.gst)}</td></tr>}
        {t.freight ? <tr><td>Freight</td><td className="r">{inr(t.freight)}</td></tr> : null}
        <tr className="tot"><td>TOTAL</td><td className="r">₹ {inr(t.total)}</td></tr></tbody></table></div>
    {d.terms ? <div className="box lp-terms"><s>TERMS</s><ol>{String(d.terms).split(/\n+/).filter(Boolean).map((x, i) => <li key={i}>{x.replace(/^\d+\.\s*/, '')}</li>)}</ol></div> : null}
    <Sign right="Accepted by the vendor" />
    <Foot left={rec.docNo + ' · rev ' + (rec.revision || 0)} right={rec.state === 'APPROVED' ? 'Approved ' + dmy(String(rec.updatedAt).slice(0, 10)) : 'NOT APPROVED'} />
  </div>;
}

export function ChallanPrint({ rec }) {
  const d = rec.data, ret = d.kind === 'RETURNABLE', lines = rec.lines || [];
  const units = {}; lines.forEach(l => { const u = String(l.unit || '').toUpperCase(); units[u] = (units[u] || 0) + Number(l.qty || 0); });
  return <div className="lp-page">
    <Head />
    <div className="lp-spec"><div><b className="teal">Specialized in….</b><ul><li>Heavy Cargo Lifters, Movers &amp; Erectors</li><li>Loading, Unloading, Internal Shifting of Cargo</li><li>Dismantling, Erection, Assembly &amp; Commissioning</li><li>Plant Relocation on Turnkey Basis.</li></ul></div>
      <ul><li>Project Logistics, Project Engineering</li><li>Heavy Project handling</li><li>Heavy Crane &amp; Gantry Supplier</li></ul>
      <div className="sect">Automobile, Forging, Stamping, Petrochemical, Ports, Steel, Railways, Power, Off-Shore Services, Civil Sectors.</div></div>
    <div className="lp-title"><div><h1>MATERIAL CHALLAN</h1><div>{ret ? 'Returnable material' : 'Non-returnable material'}{d.purpose ? ' · ' + String(d.purpose).split('\n')[0].slice(0, 60) : ''}</div></div><div className="stamp">{ret ? 'Not for sale - Returnable Material' : 'Not for sale'}</div></div>
    <div className="lp-grid4"><div><s>REF</s><b>{rec.docNo}</b></div><div><s>DATE</s><b>{dmy(rec.docDate)}</b></div><div><s>VEHICLE</s><b>{d.vehicle_no}</b></div><div><s>{ret ? 'EXPECTED BACK BY' : 'MATERIAL'}</s><b>{ret ? dmy(d.expected_back) : 'NON-RETURNABLE'}</b></div></div>
    <div className="lp-two"><div className="box"><span className="tag t">TO</span><b>{d.party}</b><div className="pre b">{d.party_address}</div></div>
      <div className="box"><span className="tag r">FROM</span>{CO.from.map((x, i) => <b key={i}>{x}</b>)}<b>GSTIN – {CO.gstin}</b></div></div>
    <div className="lp-caption">{ret ? 'RETURNABLE MATERIAL' : 'NON-RETURNABLE MATERIAL'}</div>
    <table className="lp-table"><thead><tr><th>SR. NO</th><th>DESCRIPTION</th><th>UNIT</th><th className="r">QTY.</th>{ret ? <th>RECEIVED BACK</th> : null}</tr></thead>
      <tbody>{Array.from({ length: Math.max(12, lines.length) }).map((_, i) => { const l = lines[i]; return <tr key={i}><td>{String(i + 1).padStart(2, '0')}</td><td>{l ? l.description : ''}</td><td>{l ? String(l.unit || '').toUpperCase() : ''}</td><td className="r">{l ? l.qty : ''}</td>{ret ? <td /> : null}</tr>; })}
        <tr className="tot"><td /><td>TOTAL ({lines.length} lines)</td><td colSpan={2} className="r">{Object.keys(units).map(u => units[u] + ' ' + u).join(' + ')}</td>{ret ? <td /> : null}</tr></tbody></table>
    <div className="lp-note"><b><i>Note : {d.purpose}</i></b>{ret ? <div>Will be returned after completing work.</div> : null}</div>
    <div className="lp-sign three"><div className="box"><b>For (BALSONS HEAVY LIFT &amp; SHIFT)</b><div className="line" /><b>AUTHORISED SIGNATORY</b><i>{d.signatory || CO.signatory}</i></div><div className="box"><b>Checked By</b><div className="line" /><b>Name &amp; signature</b></div><div className="box dash"><b>Client seal</b></div></div>
    <Foot left="Page | 1" right={rec.docNo} />
  </div>;
}

export function PayslipPrint({ rec }) {
  let o = {}; try { o = JSON.parse(rec.data.detail || '{}'); } catch (e) { o = {}; }
  const monthly = o.category === 'MONTHLY_EMPLOYEE', mn = o.month ? new Date(o.month + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  const info = monthly
    ? [['EMPLOYEE NAME', o.name], ['EMPLOYEE NO.', o.employee], ['DESIGNATION', o.designation], ['DEPARTMENT', o.department], ['SITE', 'OR - JTRWFPL site'], ['DATE OF JOINING', dmy(o.doj)], ['UAN (PF)', o.uan ? 'xxxx' + o.uan : '—'], ['ESIC IP NO.', o.esicIp || '—'], ['PAN', o.pan ? 'xxxxxx' + o.pan : '—'], ['BANK ACCOUNT', o.bank ? o.bank + ' xxxx' + o.bankLast4 : '—']]
    : [['WORKER NAME', o.name], ['EMPLOYEE NO.', o.employee], ['TRADE / DESIGNATION', o.designation], ['SITE', 'OR - JTRWFPL site'], ['DAILY WAGE RATE', '₹ ' + inr(o.earnings && o.earnings[0] && o.earnings[0].rate)], ['DATE OF JOINING', dmy(o.doj)], ['MOBILE', '—'], ['WAGE PERIOD', mn], ['BANK ACCOUNT', o.bank ? o.bank + ' xxxx' + o.bankLast4 : '—'], ['PAYMENT MODE', o.mode || '—']];
  const days = monthly ? [['DAYS IN MONTH', o.days.inMonth], ['PAID DAYS', o.days.paid], ['LOSS OF PAY DAYS', o.days.lop], ['WEEKLY OFFS', o.days.weeklyOffs], ['HOLIDAYS', o.days.holidays]]
    : [['DAYS WORKED', o.days.worked], ['PAID HOLIDAYS', o.days.paidHolidays], ['ABSENT', o.days.absent], ['OVERTIME HOURS', o.days.otHours], ['OVERTIME RATE / H', inr(o.days.otRate)]];
  const adv = o.advances || [];
  return <div className="lp-page">
    <Head /><Bar />
    <div className="lp-title"><div><h1>{monthly ? 'SALARY SLIP' : 'WAGE SLIP'}</h1><div>{monthly ? 'Monthly-salaried employee' : 'Daily-wage employee'} · slip {rec.docNo}</div></div><div className="stamp">{mn}</div></div>
    <table className="lp-info"><tbody>{[0, 2, 4, 6, 8].map(i => <tr key={i}><td>{info[i][0]}</td><td><b>{info[i][1]}</b></td><td>{info[i + 1][0]}</td><td><b>{info[i + 1][1]}</b></td></tr>)}</tbody></table>
    <div className="lp-days">{days.map(x => <div key={x[0]}><s>{x[0]}</s><b>{x[1]}</b></div>)}</div>
    <div className="lp-ed"><table className="lp-table"><thead><tr><th>EARNINGS</th><th className="r">{monthly ? 'MONTHLY RATE' : 'RATE'}</th><th className="r">EARNED (₹)</th></tr></thead>
      <tbody>{(o.earnings || []).map((e, i) => <tr key={i}><td>{e.name}</td><td className="r">{e.rate === null ? '' : inr(e.rate)}</td><td className="r">{inr(e.earned)}</td></tr>)}<tr className="tot"><td>Gross earnings</td><td /><td className="r">{inr(o.gross)}</td></tr></tbody></table>
      <table className="lp-table"><thead><tr><th>DEDUCTIONS</th><th className="r">AMOUNT (₹)</th></tr></thead>
      <tbody>{(o.deductions || []).map((e, i) => <tr key={i}><td>{e.name}</td><td className="r">{e.amount === null ? e.text : inr(e.amount)}</td></tr>)}<tr className="tot"><td>Total deductions</td><td className="r">{inr(o.totalDeductions)}</td></tr></tbody></table></div>
    <div className="box lp-net"><div><s>NET PAY IN WORDS</s><div>{inWords(o.net || 0)}</div></div><b>NET PAY ₹ {inr(o.net)}</b></div>
    {adv.length ? <table className="lp-table sm"><thead><tr><th>ADVANCE DETAILS</th><th>DATE GIVEN</th><th>PURPOSE</th><th className="r">AMOUNT GIVEN</th><th className="r">RECOVERED EARLIER</th><th className="r">RECOVERED THIS SLIP</th><th className="r">BALANCE DUE</th><th className="r">NEXT INSTALMENT</th></tr></thead>
      <tbody>{adv.map(a => <tr key={a.ref}><td>{a.ref}</td><td>{dmy(a.date)}</td><td>{a.purpose}</td><td className="r">{inr(a.amount)}</td><td className="r">{inr(a.recoveredBefore)}</td><td className="r">{inr(a.recoveredNow)}</td><td className="r">{inr(a.balanceAfter)}</td><td className="r">{inr(a.next)}</td></tr>)}
        <tr className="tot"><td>Total</td><td /><td /><td className="r">{inr(adv.reduce((s, a) => s + a.amount, 0))}</td><td className="r">{inr(adv.reduce((s, a) => s + a.recoveredBefore, 0))}</td><td className="r">{inr(adv.reduce((s, a) => s + a.recoveredNow, 0))}</td><td className="r">{inr(adv.reduce((s, a) => s + a.balanceAfter, 0))}</td><td /></tr></tbody></table> : null}
    {monthly && o.employer && o.employer.length ? <table className="lp-table sm"><thead><tr><th>PAID BY BALSONS ON TOP OF YOUR PAY (NOT DEDUCTED)</th><th /></tr></thead><tbody>{o.employer.map((e, i) => <tr key={i}><td>{e.name}</td><td className="r">{e.amount === null ? e.text : inr(e.amount)}</td></tr>)}</tbody></table> : null}
    <div className="lp-notes">{(o.notes || []).map((n, i) => <div key={i}>{n}</div>)}</div>
    <Sign right="Received by the employee" />
    <Foot left={rec.docNo} right={rec.data.paid_on ? 'Paid ' + dmy(rec.data.paid_on) : 'Not yet paid'} />
  </div>;
}
