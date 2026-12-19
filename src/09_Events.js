/**
 * Events: the portals' hand-over mechanism. An event is written in the same locked step as the change that caused it,
 * delivered at least once to a handler, acknowledged, retried with growing delay, and reported as an exception if it dies.
 */
var Events = (function () {
  function publish(type, entity, entityId, payload) {
    return Platform.withLock(function () {
      var now = Util.iso(Platform.now());
      var e = { id: Ids.ulid(), type: type, entity: entity || '', entityId: entityId || '', payload: JSON.stringify(Audit.redact(payload || {})), status: 'PENDING', attempts: 0, nextAttempt: now, ackedAt: '', lastError: '', createdAt: now };
      Platform.store().table('EVENTS').insert(e); return e.id;
    });
  }
  /** handlers: { 'event.type': function (event) {...} }. A handler that returns without throwing acknowledges the event. */
  function deliver(handlers, limit) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), now = Platform.now(), done = 0, failed = 0, dead = 0;
      var due = t.find(function (e) { return (e.status === 'PENDING' || e.status === 'RETRY') && Date.parse(e.nextAttempt) <= now; }).slice(0, limit || 50);
      due.forEach(function (e) {
        var h = handlers[e.type];
        if (!h) return;                                   // nobody listens yet: stays pending
        try { h(Object.assign({}, e, { payload: JSON.parse(e.payload || '{}') })); t.update(e.id, { status: 'DELIVERED', ackedAt: Util.iso(Platform.now()), attempts: Number(e.attempts) + 1 }); done++; }
        catch (err) {
          var n = Number(e.attempts) + 1;
          if (n >= CONFIG.EVENT_MAX_ATTEMPTS) { t.update(e.id, { status: 'DEAD', attempts: n, lastError: String(err.message || err).slice(0, 300) }); dead++; Recon.raise('HIGH', 'events', 'Event ' + e.id + ' (' + e.type + ') failed ' + n + ' times'); }
          else { t.update(e.id, { status: 'RETRY', attempts: n, nextAttempt: Util.iso(now + Math.pow(2, n - 1) * 60000), lastError: String(err.message || err).slice(0, 300) }); failed++; }
        }
      });
      return { delivered: done, retrying: failed, dead: dead };
    });
  }
  function list(status) { return Platform.store().table('EVENTS').find(function (e) { return !status || e.status === status; }); }
  return { publish: publish, deliver: deliver, list: list };
})();

/** Reconciliation: automatic checks. Failures become exceptions for the Admin; nothing is silently repaired. */
var Recon = (function () {
  function raise(severity, source, detail) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EXCEPTIONS');
      var open = t.find(function (x) { return x.status === 'OPEN' && x.source === source && x.detail === detail; })[0];
      if (open) return open.id;
      var id = Ids.ulid(); t.insert({ id: id, ts: Util.iso(Platform.now()), severity: severity, source: source, detail: detail, status: 'OPEN', resolvedAt: '' }); return id;
    });
  }
  function run() {
    return Platform.withLock(function () {
      var s = Platform.store(), results = [], now = Platform.now();
      function note(check, ok, detail) {
        results.push({ check: check, ok: ok, detail: detail });
        s.table('RECON_LOG').insert({ ts: Util.iso(Platform.now()) + '#' + check + '#' + Ids.ulid().slice(-6), check: check, result: ok ? 'PASS' : 'FAIL', detail: detail || '' });
        if (!ok) raise(check === 'audit-chain' ? 'CRITICAL' : 'HIGH', check, detail);
      }
      var a = Audit.verify(); note('audit-chain', a.ok, a.ok ? a.rows + ' rows verified' : JSON.stringify(a.problems.slice(0, 3)));
      // numbering: the counter of every series must be at least the highest serial found in any record or user
      var bad = [], seen = {};
      function scan(id) { var p = Numbering.parse(id); if (!p) return; if (seen[id]) bad.push('duplicate ' + id); seen[id] = 1; if (p.serial > Numbering.lastSerial(p.typeKey)) bad.push(id + ' above counter'); }
      s.table('USERS').all().forEach(function (u) { scan(u.uid); });
      s.table('RECORDS').all().forEach(function (r) { scan(r.ref); });
      note('numbering', bad.length === 0, bad.slice(0, 5).join('; '));
      // one session per user
      var per = {}, multi = [];
      s.table('SESSIONS').find(function (x) { return !x.revokedAt && Date.parse(x.expiresAt) > now; }).forEach(function (x) { per[x.userId] = (per[x.userId] || 0) + 1; if (per[x.userId] > 1) multi.push(x.userId); });
      note('one-session-per-user', multi.length === 0, multi.join(','));
      // half-saved records
      var stuck = s.table('RECORDS').find(function (r) { return r.state === 'PENDING_RECOVERY' && now - Date.parse(r.createdAt) > 2 * 60000; });
      note('pending-recovery', stuck.length === 0, stuck.map(function (r) { return r.ref; }).slice(0, 5).join(','));
      // events
      var dead = s.table('EVENTS').find(function (e) { return e.status === 'DEAD'; }), old = s.table('EVENTS').find(function (e) { return e.status === 'PENDING' && now - Date.parse(e.createdAt) > 24 * 3600000; });
      note('events', dead.length === 0 && old.length === 0, 'dead ' + dead.length + ', pending over 24h ' + old.length);
      // admins
      var admins = s.table('USERS').find(function (u) { return u.role === 'ADMIN' && u.status === 'ACTIVE'; });
      note('active-admin', admins.length >= 1, admins.length + ' active');
      var failed = results.filter(function (r) { return !r.ok; }).length;
      Audit.appendLocked({ actor: 'SYSTEM', action: 'recon.run', entity: 'SYSTEM', outcome: failed ? 'FAIL' : 'OK', detail: { checks: results.length, failed: failed } });
      return { ok: failed === 0, results: results };
    });
  }
  function openExceptions() { return Platform.store().table('EXCEPTIONS').find(function (x) { return x.status === 'OPEN'; }); }
  return { raise: raise, run: run, openExceptions: openExceptions };
})();
