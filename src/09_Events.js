/**
 * Events: the portals' hand-over mechanism (document 06). Lifecycle:
 *   CREATED -> DELIVERED (placed in the receiver's Inbox) -> ACKNOWLEDGED (receiver accepted) or RETURNED (receiver refused, with a reason)
 *   a failed delivery becomes FAILED and is retried hourly; still failing after 24 retries (or blocked by Admin) = STOPPED, a HIGH alert.
 * An event is written in the same locked step as the change that caused it. The same idempotency key never makes a second event.
 * Every step of a hand-over between portals is also written to HANDOVER_TRACE, so it can be followed from source to result.
 */
var Events = (function () {
  function trace(ev, step, actor, result, detail, resultRef) {
    if (!ev.toPortal) return;                      // internal events (no receiving portal) are not hand-overs
    Platform.store().table('HANDOVER_TRACE').insert({ id: Ids.ulid(), eventId: ev.id, step: step, ts: Util.iso(Platform.now()), actor: actor || 'SYSTEM', fromPortal: ev.fromPortal || '', toPortal: ev.toPortal, sourceRef: ev.sourceRef || '', resultRef: resultRef || '', result: result, detail: String(detail || '').slice(0, 300) });
  }
  function checkPortal(p) { if (p && CONFIG.PORTALS.indexOf(p) < 0) fail('BAD_PORTAL', 'Unknown portal ' + p, 400); }
  /** opts: { fromPortal, toPortal, sourceRef, idemKey, actor } */
  function publish(type, entity, entityId, payload, opts) {
    opts = opts || {}; checkPortal(opts.fromPortal); checkPortal(opts.toPortal);
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS');
      if (opts.idemKey) { var same = t.find(function (x) { return x.idemKey === opts.idemKey; })[0]; if (same) return same.id; }
      var now = Util.iso(Platform.now());
      var e = { id: Ids.ulid(), type: type, entity: entity || '', entityId: entityId || '', payload: JSON.stringify(Audit.redact(payload || {})), status: 'CREATED', attempts: 0, nextAttempt: now, ackedAt: '', lastError: '', createdAt: now,
                fromPortal: opts.fromPortal || '', toPortal: opts.toPortal || '', sourceRef: opts.sourceRef || entityId || '', idemKey: opts.idemKey || '' };
      t.insert(e); trace(e, 'EVENT_CREATED', opts.actor, 'OK', type); return e.id;
    });
  }
  /** handlers: { 'event.type': function (event) {...} }. A handler that returns without throwing has placed the event in the receiver's Inbox. */
  function deliver(handlers, limit) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), now = Platform.now(), done = 0, failed = 0, stopped = 0;
      var due = t.find(function (e) { return (e.status === 'CREATED' || e.status === 'FAILED') && Date.parse(e.nextAttempt) <= now; }).slice(0, limit || 50);
      due.forEach(function (e) {
        var h = handlers[e.type];
        if (!h) return;                                   // nobody listens yet: stays CREATED, nothing is lost
        var n = Number(e.attempts) + 1;
        try { h(Object.assign({}, e, { payload: JSON.parse(e.payload || '{}') })); t.update(e.id, { status: 'DELIVERED', attempts: n }); trace(e, 'DELIVERED', 'SYSTEM', 'OK', 'attempt ' + n); done++; }
        catch (err) {
          var msg = String(err.message || err).slice(0, 300);
          if (n > CONFIG.EVENT_MAX_RETRIES) {
            t.update(e.id, { status: 'STOPPED', attempts: n, lastError: msg }); trace(e, 'STOPPED', 'SYSTEM', 'FAIL', 'still failing after ' + CONFIG.EVENT_MAX_RETRIES + ' retries: ' + msg); stopped++;
            Recon.raise('HIGH', 'events', 'Event ' + e.id + ' (' + e.type + ') stopped after ' + n + ' attempts');
          } else {
            t.update(e.id, { status: 'FAILED', attempts: n, nextAttempt: Util.iso(now + CONFIG.EVENT_RETRY_MS), lastError: msg }); trace(e, 'DELIVERY_FAILED', 'SYSTEM', 'FAIL', 'attempt ' + n + ': ' + msg); failed++;
          }
        }
      });
      return { delivered: done, retrying: failed, stopped: stopped };
    });
  }
  function must(t, id) { var e = t.get(id); if (!e) fail('NOT_FOUND', 'No such event', 404); return e; }
  /** The receiver accepts a delivered hand-over. resultRef = the number of the record it created, so the trace can follow on to it. */
  function acknowledge(actor, id, resultRef) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), e = must(t, id);
      if (e.status !== 'DELIVERED') fail('BAD_STATE', 'Only a delivered hand-over can be acknowledged (it is ' + e.status + ')', 409);
      t.update(id, { status: 'ACKNOWLEDGED', ackedAt: Util.iso(Platform.now()) }); trace(e, 'ACKNOWLEDGED', actor, 'OK', '', resultRef); return { id: id, status: 'ACKNOWLEDGED' };
    });
  }
  /** The receiver refuses a delivered hand-over; the reason is kept and the sender can see it. */
  function returnEvent(actor, id, reason) {
    if (!reason || String(reason).trim().length < CONFIG.MIN_REASON) fail('REASON_REQUIRED', 'A reason is required', 400);
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), e = must(t, id);
      if (e.status !== 'DELIVERED') fail('BAD_STATE', 'Only a delivered hand-over can be returned (it is ' + e.status + ')', 409);
      t.update(id, { status: 'RETURNED', lastError: String(reason).slice(0, 300) }); trace(e, 'RETURNED', actor, 'RETURNED', reason); return { id: id, status: 'RETURNED' };
    });
  }
  /** Admin holds an event; the receiver is not affected. */
  function block(actor, id, reason) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), e = must(t, id);
      if (e.status !== 'CREATED' && e.status !== 'FAILED') fail('BAD_STATE', 'Only an event that has not been delivered can be blocked (it is ' + e.status + ')', 409);
      t.update(id, { status: 'STOPPED', lastError: 'BLOCKED by Admin: ' + String(reason).slice(0, 250) }); trace(e, 'BLOCKED', actor, 'BLOCKED', reason);
      Recon.raise('HIGH', 'events', 'Event ' + id + ' (' + e.type + ') blocked by Admin'); return { id: id, status: 'STOPPED' };
    });
  }
  /** Release a stopped or blocked event: it is queued again from the start. */
  function release(actor, id, reason) {
    return Platform.withLock(function () {
      var t = Platform.store().table('EVENTS'), e = must(t, id);
      if (e.status !== 'STOPPED') fail('BAD_STATE', 'Only a stopped or blocked event can be released (it is ' + e.status + ')', 409);
      t.update(id, { status: 'CREATED', attempts: 0, nextAttempt: Util.iso(Platform.now()), lastError: '' }); trace(e, 'RELEASED', actor, 'OK', reason); return { id: id, status: 'CREATED' };
    });
  }
  function list(status) { return Platform.store().table('EVENTS').find(function (e) { return !status || e.status === status; }); }
  return { publish: publish, deliver: deliver, acknowledge: acknowledge, returnEvent: returnEvent, block: block, release: release, list: list };
})();

/**
 * Handover Trace (document 16): search by any number and follow the chain - source record, event, delivery, acknowledgement or return,
 * and the resulting record - each step with its time and result. Admin sees every trace; a portal's manager sees only the traces
 * in which that portal sends or receives (portalScope).
 */
var Handover = (function () {
  function trace(query, portalScope) {
    var q = String(query || '').trim(); if (q.length < 3) fail('BAD_QUERY', 'Enter a number or event ID', 400);
    var s = Platform.store(), events = s.table('EVENTS').all(), steps = s.table('HANDOVER_TRACE').all();
    function inScope(e) { return !portalScope || e.fromPortal === portalScope || e.toPortal === portalScope; }
    var byEvent = {}; steps.forEach(function (x) { (byEvent[x.eventId] = byEvent[x.eventId] || []).push(x); });
    function resultRefs(e) { return (byEvent[e.id] || []).filter(function (x) { return x.resultRef; }).map(function (x) { return x.resultRef; }); }
    function follows(a, b) { return !!b.sourceRef && resultRefs(a).indexOf(b.sourceRef) >= 0; }     // b was raised from a record that a produced
    var handovers = events.filter(function (e) { return e.toPortal; }), picked = {};
    var frontier = handovers.filter(function (e) { return e.id === q || e.sourceRef === q || e.entityId === q || resultRefs(e).indexOf(q) >= 0; });
    for (var round = 0; round < 6 && frontier.length; round++) {      // follow the chain both ways, a few hops
      frontier.forEach(function (e) { picked[e.id] = e; });
      frontier = handovers.filter(function (o) { return !picked[o.id] && Object.keys(picked).some(function (k) { return follows(picked[k], o) || follows(o, picked[k]); }); });
    }
    var out = Object.keys(picked).map(function (k) { return picked[k]; }).filter(inScope).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0; }).slice(0, 50);
    return {
      query: q,
      events: out.map(function (e) {
        return { eventId: e.id, type: e.type, fromPortal: e.fromPortal, toPortal: e.toPortal, sourceRef: e.sourceRef, status: e.status, attempts: e.attempts, lastError: e.lastError, createdAt: e.createdAt,
                 steps: (byEvent[e.id] || []).sort(function (a, b) { return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0; }).map(function (x) { return { step: x.step, ts: x.ts, actor: x.actor, result: x.result, detail: x.detail, resultRef: x.resultRef }; }) };
      })
    };
  }
  return { trace: trace };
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
      // a hand-over that never arrives must show up here (acceptance test 21): failed, stopped, or still undelivered after 24 hours
      var bad2 = s.table('EVENTS').find(function (e) { return e.status === 'STOPPED' || e.status === 'FAILED'; }), old = s.table('EVENTS').find(function (e) { return e.status === 'CREATED' && e.toPortal && now - Date.parse(e.createdAt) > 24 * 3600000; });
      note('events', bad2.length === 0 && old.length === 0, 'failed or stopped ' + bad2.length + ', undelivered over 24h ' + old.length);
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
