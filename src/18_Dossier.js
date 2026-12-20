/**
 * 360 dossier (owner's request, 20 Dec 2026): everything the system holds about one tool, person, item, work order or task, across portals.
 * Admin sees every portal; a manager sees only their own portal's part (document 07: a manager has access to their own portal only).
 * Read only. It searches each portal's own records for the ID in any field or line, plus hand-overs, trace and audit.
 */
var Dossier = (function () {
  function get(ctx, d) {
    var id = String(d.id || '').trim().toUpperCase(); if (id.length < 3) fail('BAD_QUERY', 'Enter an ID', 400);
    var portals = Modules.portalsFor(ctx.user).filter(function (p) { return p !== 'AD'; }), found = [], subject = null;
    var own = Numbering.parse(id), ownKey = own ? own.typeKey : null;     // the module that issues this ID owns it (an employee is HR's; Payroll's master is linked)
    portals.forEach(function (p) {
      Modules.forPortal(p).forEach(function (m) {
        if (m.waiting) return;
        var t = Records.tbl(m), hits = {};
        t.all().forEach(function (r) {
          if (r.DOC_NO === id && (!ownKey || m.key === ownKey || (!subject && !MODULES[ownKey]))) { subject = { portal: p, module: m.key, label: m.label, record: Records.view(m, r, true) }; return; }
          if (r.DOC_NO === id) { hits[r.RECORD_UID] = { row: r, via: 'same ID' }; return; }
          var via = m.fields.filter(function (f) { return String(r[f.key.toUpperCase()] || '').toUpperCase() === id; }).map(function (f) { return f.label; });
          if (via.length) hits[r.RECORD_UID] = { row: r, via: via.join(', ') };
        });
        if (m.lines) Platform.portalStore(p).table(m.lines.sheet).all().forEach(function (l) {
          if (/^REPLACED:/.test(l.PARENT_UID)) return;
          var via = m.lines.fields.filter(function (f) { return String(l[f.key.toUpperCase()] || '').toUpperCase() === id; });
          if (via.length && !hits[l.PARENT_UID]) { var r = t.get(l.PARENT_UID); if (r) hits[l.PARENT_UID] = { row: r, via: 'line: ' + via[0].label }; }
        });
        Object.keys(hits).forEach(function (k) {
          var r = hits[k].row; if (r.RECORD_STATE === 'PENDING_RECOVERY') return;
          found.push({ portal: p, module: m.key, label: m.label, docNo: r.DOC_NO, date: r.DOC_DATE, state: r.RECORD_STATE, title: r[String(m.title || '').toUpperCase()] || '', via: hits[k].via, at: r.CREATED_AT });
        });
      });
    });
    found.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    var out = { id: id, subject: subject, related: found, portals: portals };
    if (portals.indexOf('GT') >= 0 && /^BHLS-(EMP|LAB)-/.test(id)) out.gate = { validity: Portals.Gate.validity(id), problems: Portals.Gate.clearanceProblems(id), inside: !!Portals.Gate.openEntry(id) };
    if (portals.indexOf('ST') >= 0) {
      var tool = Portals.Store.toolStatus().filter(function (x) { return x.tool === id; })[0]; if (tool) out.tool = tool;
      var item = Portals.Store.stock().filter(function (x) { return x.item === id; })[0]; if (item) out.stock = item;
    }
    if (portals.indexOf('PY') >= 0 && /^BHLS-(EMP|LAB)-/.test(id)) out.attendanceDays = Platform.portalStore('PY').table('ATTENDANCE_EVENTS').find(function (e) { return e.PERSON_ID === id; }).length;
    var tr = { events: [] }; try { tr = Handover.trace(id, ctx.user.role === 'ADMIN' ? null : portals[0]); } catch (e) { /* nothing to trace */ }
    out.handovers = tr.events;
    out.audit = Platform.store().table('AUDIT_LOG').find(function (a) { return a.entityId === id && (ctx.user.role === 'ADMIN' || (MODULES[a.entity] && portals.indexOf(MODULES[a.entity].portal) >= 0)); }).slice(-50).reverse().map(function (a) { return { ts: a.ts, actor: a.actor, action: a.action, outcome: a.outcome }; });
    return out;
  }
  return { get: get };
})();
