/**
 * Generic record engine, idempotency and optimistic locking.
 * Portal phases register their own schemas and transitions on top of this. Here:
 *  - every record has a permanent ref (BHLS-... from the numbering service), an internal ULID and a row version;
 *  - a save never half-completes silently: the row is first written as PENDING_RECOVERY and moved to DRAFT only after the
 *    audit entry and the event are written, so reconciliation can find and report anything interrupted;
 *  - an update must quote the row version it read; a stale version is refused (VERSION_CONFLICT);
 *  - the same idempotency key returns the same answer and never creates a second record.
 * The state transitions below are the foundation default; each portal phase confirms its own before it is built.
 */
var TRANSITIONS = {
  DRAFT: ['VALID', 'CANCELLED'],
  VALID: ['PENDING_APPROVAL', 'NEEDS_FIX', 'BLOCKED', 'COMPLETED', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'NEEDS_FIX', 'BLOCKED', 'CANCELLED'],
  APPROVED: ['COMPLETED', 'CANCELLED'],
  NEEDS_FIX: ['DRAFT', 'CANCELLED'],
  BLOCKED: ['VALID', 'CANCELLED'],
  PENDING_RECOVERY: ['DRAFT', 'CANCELLED'],
  COMPLETED: [], CANCELLED: []
};

var Idem = (function () {
  /** Run fn once per (actor, action, key). Repeats get the stored answer. */
  function run(actor, action, key, fn) {
    if (!key) return fn();
    if (!/^[A-Za-z0-9._:-]{8,80}$/.test(String(key))) fail('BAD_IDEMPOTENCY_KEY', 'Idempotency key must be 8-80 safe characters', 400);
    return Platform.withLock(function () {
      var t = Platform.store().table('IDEMPOTENCY'), row = t.get(key);
      if (row) {
        if (row.actor !== actor || row.action !== action) fail('KEY_REUSE', 'This key was used for a different request', 409);
        if (row.status === 'DONE') return JSON.parse(row.response);
        if (row.status === 'RUNNING') fail('IN_PROGRESS', 'The first request with this key is still running', 409);
        t.update(key, { status: 'RUNNING' });          // FAILED earlier: allow a retry
      } else t.insert({ key: key, actor: actor, action: action, status: 'RUNNING', response: '', createdAt: Util.iso(Platform.now()) });
      try {
        var out = fn(); t.update(key, { status: 'DONE', response: JSON.stringify(out === undefined ? null : out) }); return out;
      } catch (e) { t.update(key, { status: 'FAILED', response: JSON.stringify({ error: e.code || 'ERROR' }) }); throw e; }
    });
  }
  return { run: run };
})();

var Data = (function () {
  function view(r) { return { id: r.id, type: r.type, ref: r.ref, state: r.state, data: JSON.parse(r.data || '{}'), createdAt: r.createdAt, createdBy: r.createdBy, updatedAt: r.updatedAt, updatedBy: r.updatedBy, rowVersion: Number(r.rowVersion), projectSite: r.projectSite }; }
  function create(ctx, typeKey, data, opts) {
    opts = opts || {};
    if (!ID_TYPES[typeKey]) fail('UNKNOWN_ID_TYPE', 'Unknown record type ' + typeKey, 400);
    if (data === null || typeof data !== 'object' || Array.isArray(data)) fail('BAD_DATA', 'Record data must be an object', 400);
    return Idem.run(ctx.user.uid, 'record.create.' + typeKey, opts.idemKey, function () {
      return Platform.withLock(function () {
        var t = Platform.store().table('RECORDS'), now = Util.iso(Platform.now());
        var rec = { id: Ids.ulid(), type: typeKey, ref: Numbering.issueLocked(typeKey), state: 'PENDING_RECOVERY', data: JSON.stringify(data), createdAt: now, createdBy: ctx.user.uid, updatedAt: now, updatedBy: ctx.user.uid, rowVersion: 1, projectSite: CONFIG.PROJECT_SITE };
        t.insert(rec);
        if (opts.faultAfterInsert) throw new Error('simulated crash after insert');   // test hook only
        Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'record.create', entity: typeKey, entityId: rec.ref, detail: { id: rec.id } });
        Events.publish('record.created', typeKey, rec.ref, { id: rec.id });
        var done = t.update(rec.id, { state: 'DRAFT', rowVersion: 2 });
        return view(done);
      });
    });
  }
  function get(id) { var r = Platform.store().table('RECORDS').get(id); if (!r) fail('NOT_FOUND', 'No such record', 404); return view(r); }
  function update(ctx, id, patch, expectedVersion, opts) {
    opts = opts || {};
    if (expectedVersion === undefined || expectedVersion === null) fail('VERSION_REQUIRED', 'Quote the row version you read', 400);
    return Idem.run(ctx.user.uid, 'record.update', opts.idemKey, function () {
      return Platform.withLock(function () {
        var t = Platform.store().table('RECORDS'), r = t.get(id);
        if (!r) fail('NOT_FOUND', 'No such record', 404);
        if (Number(r.rowVersion) !== Number(expectedVersion)) fail('VERSION_CONFLICT', 'The record changed. Reload and try again.', 409, { currentVersion: Number(r.rowVersion) });
        var p = { updatedAt: Util.iso(Platform.now()), updatedBy: ctx.user.uid, rowVersion: Number(r.rowVersion) + 1 };
        if (patch.state !== undefined && patch.state !== r.state) {
          if (STATES.indexOf(patch.state) < 0) fail('BAD_STATE', 'Unknown state', 400);
          if ((TRANSITIONS[r.state] || []).indexOf(patch.state) < 0) fail('BAD_TRANSITION', r.state + ' cannot go to ' + patch.state, 409);
          p.state = patch.state;
        }
        if (patch.data !== undefined) { if (patch.data === null || typeof patch.data !== 'object') fail('BAD_DATA', 'Record data must be an object', 400); p.data = JSON.stringify(patch.data); }
        var out = t.update(id, p);
        Audit.appendLocked({ actor: ctx.user.uid, role: ctx.user.role, action: 'record.update', entity: r.type, entityId: r.ref, detail: { from: r.state, to: p.state || r.state, version: p.rowVersion } });
        Events.publish('record.updated', r.type, r.ref, { id: id, version: p.rowVersion });
        return view(out);
      });
    });
  }
  return { create: create, get: get, update: update };
})();
