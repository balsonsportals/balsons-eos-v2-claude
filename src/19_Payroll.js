/**
 * Payroll (P6, approved 20 Dec 2026: "as per your recommendation" = the rules printed on the locked v1.0 payslips).
 * From "Salary slip - monthly - v2 - LOCKED" and "Wage slip - daily - v2 - LOCKED":
 *  Monthly: earned = monthly rate x paid days / days in month, per component, rounded to the rupee; paid days = days in month - loss-of-pay days.
 *           PF 12% of PF wages (earned Basic + DA, up to the ceiling printed on the slip); employer EPS 8.33%, EPF = 12% - EPS, EDLI 0.5%.
 *           ESIC 0.75% (employer 3.25%) only when earned gross is 21,000 or less. Professional tax and TDS as set per employee.
 *  Daily wage: wages = days worked x daily rate; paid holidays at the daily rate; overtime at twice the ordinary hourly rate (daily rate / 8 x 2)
 *           for verified overtime hours only; PF and ESIC are not deducted.
 *  Both: advances are recovered by the instalment set on each approved advance, never more than its balance or the pay left;
 *        approved adjustments for the month are added (plus) or deducted (minus). Only verified attendance is used (document 09).
 * Statutory rates and ceilings must be confirmed by BALSONS' accountant before PROD; they are kept in one place (PAYROLL_RULES).
 */
// overtimePaid false: the owner's site rule (18 Dec 2026, v1.0) - no overtime is paid on the one 12-hour shift. The wage slip keeps its overtime line at 0.
var PAYROLL_RULES = { overtimePaid: false, pfRate: 0.12, pfCeiling: 25000, epsRate: 0.0833, edliRate: 0.005, esicEmp: 0.0075, esicEr: 0.0325, esicLimit: 21000, otMultiplier: 2, hoursPerDay: 8 };
var ATT_STATUS = ['PRESENT', 'ABSENT', 'WEEKLY_OFF', 'HOLIDAY', 'APPROVED_LEAVE', 'LEAVE_WITHOUT_PAY'];

var Payroll = (function () {
  var r2 = function (x) { return Math.round(x * 100) / 100; }, r0 = function (x) { return Math.round(x); };
  function st() { return Platform.portalStore('PY'); }
  function days(month) {
    if (!/^\d{4}-\d{2}$/.test(month)) fail('INVALID', 'Month must be YYYY-MM', 400);
    var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), out = [];
    for (var i = 1; i <= n; i++) out.push(month + '-' + (i < 10 ? '0' : '') + i);
    return out;
  }
  function masters(category) { return Records.tbl(MODULES.PYM).find(function (r) { return Records.live(r) && (!category || r.CATEGORY === category); }); }
  function istDay(ts) { return Util.iso(Date.parse(ts) + 19800000).slice(0, 10); }
  /** Proposed attendance from Gate evidence (H07) and HR leave (H08), plus what the Payroll Manager has verified. */
  function month(ctx, d) {
    Modules.assertPortal(ctx.user, 'PY');
    var ds = days(d.month), evs = st().table('ATTENDANCE_EVENTS').all(), att = st().table('ATTENDANCE').all(), leaves = [];
    st().table('INBOX').find(function (x) { return x.CODE === 'H08' && x.STATUS !== 'RETURNED'; }).forEach(function (x) { var p = JSON.parse(x.PAYLOAD || '{}'); if (p.kind === 'LEAVE') leaves.push(p); });
    var people = masters(d.category).filter(function (r) { return !d.employee || r.DOC_NO === d.employee; });
    return { month: d.month, locked: lockedFor(d.month, d.category), people: people.map(function (r) {
      var mine = evs.filter(function (e) { return e.PERSON_ID === r.DOC_NO; }).sort(function (a, b) { return a.TS < b.TS ? -1 : 1; });
      return { employee: r.DOC_NO, name: r.NAME, category: r.CATEGORY, days: ds.map(function (day) {
        var ins = mine.filter(function (e) { return e.DIRECTION === 'IN' && istDay(e.TS) === day; }), firstIn = ins.length ? ins[0].TS : '';
        // an OUT after midnight closes the previous day's line (document 09): the first OUT within 24 hours of the IN
        var out = firstIn ? mine.filter(function (e) { return e.DIRECTION === 'OUT' && e.TS > firstIn && Date.parse(e.TS) - Date.parse(firstIn) < 86400000; }).pop() : null;
        var lv = leaves.filter(function (l) { return l.personId === r.DOC_NO && l.from <= day && l.to >= day; })[0];
        var proposed = lv ? (lv.leaveType === 'Paid leave' ? 'APPROVED_LEAVE' : 'LEAVE_WITHOUT_PAY') : firstIn ? (out ? 'PRESENT' : 'MISSING_PUNCH') : 'ABSENT';
        var v = att.filter(function (a) { return a.KEY === r.DOC_NO + '|' + day; })[0];
        return { date: day, firstIn: firstIn, lastOut: out ? out.TS : '', proposed: proposed, status: v ? v.STATUS : '', otHours: v ? Number(v.OT_HOURS || 0) : 0, reason: v ? v.REASON : '', verifiedBy: v ? v.VERIFIED_BY : '' };
      }) };
    }) };
  }
  function lockedFor(monthStr, category) {
    return Records.tbl(MODULES['PY-RUN']).find(function (r) { return r.MONTH === monthStr && (!category || r.CATEGORY === category) && (r.RECORD_STATE === 'APPROVED' || r.RECORD_STATE === 'COMPLETED'); }).length > 0;
  }
  /** The Payroll Manager verifies a month for one employee. A change from the proposal needs a reason; a missing punch must be resolved. */
  function verify(ctx, d) {
    Modules.assertPortal(ctx.user, 'PY'); if (ctx.user.role === 'PAYROLL_APPROVER') fail('FORBIDDEN', 'The Payroll Approver approves and releases only', 403);
    var cur = month(ctx, { month: d.month, employee: d.employee }).people[0]; if (!cur) fail('NOT_FOUND', d.employee + ' has no valid payroll master', 404);
    if (lockedFor(d.month, cur.category)) fail('PERIOD_LOCKED', d.month + ' is approved and locked. Corrections go to the next month as adjustments.', 409);
    var byDate = {}; (d.days || []).forEach(function (x) { byDate[x.date] = x; });
    return Platform.withLock(function () {
      var t = st().table('ATTENDANCE'), n = 0, now = Records.nowIso();
      cur.days.forEach(function (day) {
        var x = byDate[day.date]; if (!x) return;
        var status = String(x.status || ''), ot = Number(x.otHours || 0), reason = String(x.reason || '').trim();
        if (ATT_STATUS.indexOf(status) < 0) fail('INVALID', day.date + ': choose a verified status (a missing punch must be resolved)', 400);
        if (!(ot >= 0 && ot <= 12)) fail('INVALID', day.date + ': overtime hours must be 0 to 12', 400);
        if (ot > 0 && !PAYROLL_RULES.overtimePaid) fail('INVALID', day.date + ': no overtime is paid on the 12-hour shift (site rule)', 400);
        if (ot > 0 && status !== 'PRESENT') fail('INVALID', day.date + ': overtime only on a PRESENT day', 400);
        if (status !== day.proposed && reason.length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', day.date + ': say why ' + day.proposed + ' became ' + status, 400);
        var key = cur.employee + '|' + day.date, row = { PERSON_ID: cur.employee, DATE: day.date, FIRST_IN: day.firstIn, LAST_OUT: day.lastOut, STATUS: status, OT_HOURS: String(ot), REASON: reason.slice(0, 200), VERIFIED_BY: ctx.user.uid, VERIFIED_AT: now };
        if (t.get(key)) t.update(key, row); else { row.KEY = key; t.insert(row); }
        n++;
      });
      Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'py.verify', entity: 'PYM', entityId: cur.employee, detail: { month: d.month, days: n } });
      return { employee: cur.employee, verified: n };
    });
  }
  function advancesOf(emp) {
    var recs = Records.tbl(MODULES['PY-REC']).find(function (r) { return Records.live(r); });
    return Records.tbl(MODULES['PY-ADV']).find(function (a) { return a.PERSON === emp && (a.RECORD_STATE === 'APPROVED' || a.RECORD_STATE === 'COMPLETED'); }).map(function (a) {
      var got = recs.filter(function (x) { return x.ADVANCE_REF === a.DOC_NO; }).reduce(function (s, x) { return s + Number(x.AMOUNT); }, 0);
      return { ref: a.DOC_NO, date: a.ADVANCE_DATE, purpose: a.PURPOSE, amount: Number(a.AMOUNT), recoveredBefore: r2(got), balance: r2(Number(a.AMOUNT) - got), instalment: Number(a.INSTALMENT) };
    }).filter(function (a) { return a.balance > 0; });
  }
  function adjustmentsOf(emp, monthStr) { return Records.tbl(MODULES['PY-ADJ']).find(function (a) { return a.PERSON === emp && a.PERIOD === monthStr && (a.RECORD_STATE === 'APPROVED' || a.RECORD_STATE === 'COMPLETED'); }).map(function (a) { return { ref: a.DOC_NO, amount: Number(a.AMOUNT), reason: a.REASON }; }); }
  /** One employee's pay for one month. Returns the full breakdown the payslip prints. */
  function calcOne(r, monthStr) {
    var ds = days(monthStr), att = {}, ex = [];
    st().table('ATTENDANCE').find(function (a) { return a.PERSON_ID === r.DOC_NO && a.DATE.slice(0, 7) === monthStr; }).forEach(function (a) { att[a.DATE] = a; });
    var from = r.DATE_OF_JOINING && r.DATE_OF_JOINING.slice(0, 7) === monthStr ? r.DATE_OF_JOINING : ds[0];
    var count = function (s) { return ds.filter(function (d) { return d >= from && att[d] && att[d].STATUS === s; }).length; };
    var missing = ds.filter(function (d) { return d >= from && !att[d]; });
    if (missing.length) ex.push(missing.length + ' day(s) not verified (' + missing.slice(0, 3).join(', ') + (missing.length > 3 ? '...' : '') + ')');
    var adj = adjustmentsOf(r.DOC_NO, monthStr), plus = adj.filter(function (a) { return a.amount > 0; }).reduce(function (s, a) { return s + a.amount; }, 0), minus = adj.filter(function (a) { return a.amount < 0; }).reduce(function (s, a) { return s - a.amount; }, 0);
    var o = { employee: r.DOC_NO, name: r.NAME, designation: r.DESIGNATION, department: r.DEPARTMENT, doj: r.DATE_OF_JOINING, category: r.CATEGORY, month: monthStr, uan: r.UAN_LAST4, esicIp: r.ESIC_IP, pan: r.PAN_LAST4, bank: r.BANK, bankLast4: r.BANK_LAST4, mode: r.PAYMENT_MODE, earnings: [], deductions: [], employer: [], notes: [], adjustments: adj };
    if (r.CATEGORY === 'MONTHLY_EMPLOYEE') {
      var dim = ds.length, lop = count('ABSENT') + count('LEAVE_WITHOUT_PAY') + ds.filter(function (d) { return d < from; }).length, paid = dim - lop;
      var comps = [['Basic', r.BASIC], ['Dearness allowance', r.DA], ['House rent allowance', r.HRA], ['Conveyance', r.CONVEYANCE], ['Special allowance', r.SPECIAL]].filter(function (c) { return Number(c[1]) > 0; });
      if (!comps.length) ex.push('no salary structure');
      o.days = { inMonth: dim, paid: paid, lop: lop, weeklyOffs: count('WEEKLY_OFF'), holidays: count('HOLIDAY') };
      comps.forEach(function (c) { o.earnings.push({ name: c[0], rate: Number(c[1]), earned: r0(Number(c[1]) * paid / dim) }); });
      if (plus) o.earnings.push({ name: 'Other earnings (approved adjustments)', rate: null, earned: r2(plus) });
      var gross = o.earnings.reduce(function (s, e) { return s + e.earned; }, 0);
      var basicDa = o.earnings.filter(function (e) { return e.name === 'Basic' || e.name === 'Dearness allowance'; }).reduce(function (s, e) { return s + e.earned; }, 0);
      if (r.PF_APPLICABLE === 'TRUE') {
        var pfw = Math.min(basicDa, PAYROLL_RULES.pfCeiling), pf = r0(pfw * PAYROLL_RULES.pfRate), eps = r0(pfw * PAYROLL_RULES.epsRate);
        o.deductions.push({ name: 'Provident fund (12% of ' + pfw.toFixed(2) + ')', amount: pf });
        o.employer.push({ name: 'Employer PF - pension (EPS 8.33%)', amount: eps }, { name: 'Employer PF - provident fund (EPF)', amount: pf - eps }, { name: 'EDLI insurance (0.5%)', amount: r0(pfw * PAYROLL_RULES.edliRate) });
        o.notes.push('PF wages = Basic + DA (' + basicDa.toFixed(2) + '), up to the ' + PAYROLL_RULES.pfCeiling + ' ceiling.');
      } else o.deductions.push({ name: 'Provident fund', amount: null, text: 'Not applicable' });
      if (r.ESIC_APPLICABLE === 'TRUE' && gross <= PAYROLL_RULES.esicLimit) { o.deductions.push({ name: 'ESIC (0.75%)', amount: Math.ceil(gross * PAYROLL_RULES.esicEmp) }); o.employer.push({ name: 'Employer ESIC (3.25%)', amount: Math.ceil(gross * PAYROLL_RULES.esicEr) }); }
      else { o.deductions.push({ name: 'ESIC (0.75%)', amount: null, text: 'Not applicable' }); o.employer.push({ name: 'Employer ESIC (3.25%)', amount: null, text: gross > PAYROLL_RULES.esicLimit ? 'Not applicable - wages above ' + PAYROLL_RULES.esicLimit : 'Not applicable' }); }
      o.notes.push('ESIC applies when monthly gross wages are ' + PAYROLL_RULES.esicLimit + ' or less.');
      if (lop) o.notes.push('Loss of pay: ' + lop + ' day(s). Earned = monthly rate x ' + paid + ' / ' + dim + ', rounded to the rupee.');
      o.deductions.push({ name: 'Professional tax', amount: Number(r.PROFESSIONAL_TAX || 0) }, { name: 'Income tax (TDS)', amount: Number(r.TDS || 0) });
      o.gross = r2(gross);
    } else {
      var rate = Number(r.DAILY_RATE || 0); if (!rate) ex.push('no daily wage rate');
      var worked = count('PRESENT'), hol = count('HOLIDAY'), absent = count('ABSENT') + count('LEAVE_WITHOUT_PAY') + count('APPROVED_LEAVE');
      var otH = ds.reduce(function (s, d) { return s + (att[d] && att[d].STATUS === 'PRESENT' ? Number(att[d].OT_HOURS || 0) : 0); }, 0), otRate = r2(rate / PAYROLL_RULES.hoursPerDay * PAYROLL_RULES.otMultiplier);
      o.days = { worked: worked, paidHolidays: hol, absent: absent, otHours: otH, otRate: otRate };
      o.earnings.push({ name: 'Wages (' + worked + ' days x ' + rate.toFixed(2) + ')', rate: rate, earned: r2(worked * rate) });
      o.earnings.push({ name: 'Paid holiday (' + hol + ' day' + (hol === 1 ? '' : 's') + ')', rate: rate, earned: r2(hol * rate) });
      o.earnings.push({ name: 'Overtime (' + otH + ' h at double rate)', rate: otRate, earned: r2(otH * otRate) });
      o.earnings.push({ name: 'Other allowance', rate: null, earned: r2(plus) });
      o.gross = r2(o.earnings.reduce(function (s, e) { return s + e.earned; }, 0));
      o.notes.push(PAYROLL_RULES.overtimePaid ? 'Overtime is paid at twice the ordinary hourly rate (daily rate / 8 hours x 2).' : 'No overtime is paid: one 12-hour shift (site rule).', 'PF and ESIC are not deducted for daily-wage employees.');
    }
    if (minus) o.deductions.push({ name: 'Other deduction (approved adjustments)', amount: r2(minus) });
    var before = o.deductions.reduce(function (s, x) { return s + (x.amount || 0); }, 0), room = Math.max(0, o.gross - before);
    o.advances = advancesOf(r.DOC_NO).map(function (a) { var take = r2(Math.min(a.instalment, a.balance, room)); room = r2(room - take); return Object.assign(a, { recoveredNow: take, balanceAfter: r2(a.balance - take), next: r2(Math.min(a.instalment, a.balance - take)) }); });
    var adv = o.advances.reduce(function (s, a) { return s + a.recoveredNow; }, 0);
    o.deductions.push({ name: 'Advance recovery', amount: r2(adv) });
    o.totalDeductions = r2(o.deductions.reduce(function (s, x) { return s + (x.amount || 0); }, 0));
    o.net = r2(o.gross - o.totalDeductions);
    if (o.net < 0) ex.push('net pay below zero');
    return { line: o, exceptions: ex };
  }
  function calc(monthStr, category) {
    var lines = [], ex = [];
    masters(category).filter(function (r) { return !r.DATE_OF_JOINING || r.DATE_OF_JOINING.slice(0, 7) <= monthStr; }).forEach(function (r) {
      var c = calcOne(r, monthStr); if (c.exceptions.length) ex.push(r.DOC_NO + ': ' + c.exceptions.join('; ')); lines.push(c.line);
    });
    if (!lines.length) ex.push('no employee with a valid payroll master in this category');
    return { lines: lines, exceptions: ex };
  }
  function runLines(c) { return c.lines.map(function (o) { return { employee: o.employee, name: o.name, gross: o.gross.toFixed(2), deductions: o.totalDeductions.toFixed(2), net: o.net.toFixed(2), detail: JSON.stringify(o) }; }); }
  function checkRun(ctx, d) {
    days(d.month);
    if (Records.tbl(MODULES['PY-RUN']).find(function (r) { return r.MONTH === d.month && r.CATEGORY === d.category && ['PENDING_APPROVAL', 'APPROVED', 'COMPLETED'].indexOf(r.RECORD_STATE) >= 0; }).length) fail('DUPLICATE_RUN', 'A run for ' + d.month + ' ' + d.category + ' already exists', 409);
    var c = calc(d.month, d.category);
    if (c.exceptions.length) fail('PAYROLL_EXCEPTIONS', 'Cannot calculate: ' + c.exceptions.slice(0, 8).join(' | '), 409, { exceptions: c.exceptions });
    return { lines: runLines(c) };
  }
  /** Just before approval the run is calculated again; if anything changed since submission it must be sent back. */
  function recheckRun(cur) {
    var c = calc(cur.MONTH, cur.CATEGORY), now = runLines(c), was = Records.linesOf(MODULES['PY-RUN'], cur.RECORD_UID);
    if (c.exceptions.length || JSON.stringify(now.map(function (l) { return [l.employee, l.net]; })) !== JSON.stringify(was.map(function (l) { return [l.employee, l.net]; })))
      fail('RUN_CHANGED', 'Attendance, advances or adjustments changed after this run was submitted. Send it back to be recalculated.', 409);
  }
  function issuePayslips(ctx, run) {
    Records.linesOf(MODULES['PY-RUN'], run.RECORD_UID).forEach(function (l) {
      var o = JSON.parse(l.detail), key = o.category === 'MONTHLY_EMPLOYEE' ? 'PY-MS' : 'PY-DS';
      Records.systemCreate(ctx, key, { employee: o.employee, name: o.name, month: o.month, run_ref: run.DOC_NO, net: o.net.toFixed(2), paid_on: '', detail: l.detail }, 'Issued by approved run ' + run.DOC_NO);
      o.advances.forEach(function (a) { if (a.recoveredNow > 0) Records.systemCreate(ctx, 'PY-REC', { advance_ref: a.ref, employee: o.employee, run_ref: run.DOC_NO, amount: a.recoveredNow.toFixed(2) }, 'Recovered in ' + run.DOC_NO); });
    });
  }
  function checkPay(ctx, d, lines) {
    var run = Records.byDocNo('PY-RUN', d.run_ref); if (!run || run.RECORD_STATE !== 'APPROVED') fail('INVALID', d.run_ref + ' is not an approved payroll run', 409);
    var due = {}; Records.linesOf(MODULES['PY-RUN'], run.RECORD_UID).forEach(function (l) { due[l.employee] = Number(l.net); });
    var paidBefore = {}, refs = {};
    Records.tbl(MODULES['PY-PAY']).find(function (b) { return b.RUN_REF === d.run_ref && ['PENDING_APPROVAL', 'APPROVED', 'COMPLETED'].indexOf(b.RECORD_STATE) >= 0; })
      .forEach(function (b) { Records.linesOf(MODULES['PY-PAY'], b.RECORD_UID).forEach(function (l) { paidBefore[l.employee] = 1; }); });
    Records.tbl(MODULES['PY-PAY']).find(function (b) { return ['PENDING_APPROVAL', 'APPROVED', 'COMPLETED'].indexOf(b.RECORD_STATE) >= 0; })
      .forEach(function (b) { Records.linesOf(MODULES['PY-PAY'], b.RECORD_UID).forEach(function (l) { refs[String(l.payment_ref).toUpperCase()] = b.DOC_NO; }); });
    var seen = {};
    lines.forEach(function (l, i) {
      var n = 'Line ' + (i + 1) + ': ';
      if (!(l.employee in due)) fail('INVALID', n + l.employee + ' is not in ' + d.run_ref, 400);
      if (paidBefore[l.employee] || seen[l.employee]) fail('DUPLICATE_PAYMENT', n + l.employee + ' is already in a payment batch', 409);
      if (Math.abs(Number(l.amount) - due[l.employee]) > 0.001) fail('INVALID', n + 'amount must equal the net pay ' + due[l.employee].toFixed(2), 400);
      var ref = String(l.payment_ref).toUpperCase(); if (refs[ref] || seen['ref:' + ref]) fail('DUPLICATE_PAYMENT_REF', n + 'payment reference ' + l.payment_ref + ' is already used', 409);
      seen[l.employee] = 1; seen['ref:' + ref] = 1;
    });
    return {};
  }
  function markPaid(ctx, batch) {
    var paid = {}; Records.linesOf(MODULES['PY-PAY'], batch.RECORD_UID).forEach(function (l) { paid[l.employee] = 1; });
    ['PY-MS', 'PY-DS'].forEach(function (k) {
      Records.tbl(MODULES[k]).find(function (s) { return s.RUN_REF === batch.RUN_REF && paid[s.EMPLOYEE] && Records.live(s); }).forEach(function (s) {
        Records.tbl(MODULES[k]).update(s.RECORD_UID, { PAID_ON: batch.PAYMENT_DATE, STATE_REASON: 'Paid by ' + batch.DOC_NO, UPDATED_AT: Records.nowIso(), UPDATED_BY: ctx.user.uid, ROW_VERSION: String(Number(s.ROW_VERSION) + 1) });
      });
    });
  }
  function preview(ctx, d) { Modules.assertPortal(ctx.user, 'PY'); var c = calc(d.month, d.category); return { lines: c.lines, exceptions: c.exceptions }; }
  return { month: month, verify: verify, calc: calc, calcOne: calcOne, checkRun: checkRun, recheckRun: recheckRun, issuePayslips: issuePayslips, checkPay: checkPay, markPaid: markPaid, preview: preview, days: days };
})();
