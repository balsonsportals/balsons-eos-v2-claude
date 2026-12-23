/**
 * BALSONS EOS V2 - Phase 1 foundation (TEST only).
 * Config: every value here comes from an approved decision (see R1 in the Phase 0 documents).
 * Nothing here is a payroll, approval or site rule.
 */
var CONFIG = {
  SYSTEM: 'BALSONS EOS V2',
  VERSION: '2.5.0',                 // v2.<phase>.<build>
  COMPANY: 'BHLS',                  // P19: brand prefix
  PROJECT_SITE: 'JTRWF',            // P27: separate field, never inside an ID
  PIN_LENGTH: 6,                    // P15: user ID + 6-digit PIN
  PIN_ITERATIONS: 100000,           // D2: PBKDF2-HMAC-SHA256; measured in Google at about 13 microseconds per round (210000 took 2.8 s); 100000 (about 1.3 s) approved 20 Dec 2026
  LOCK_AFTER_FAILS: 5,              // 5 wrong PINs
  LOCK_MINUTES: 15,                 // lock for 15 minutes
  SESSION_HOURS: 12,                // absolute session length
  IDLE_MINUTES: 30,                 // P23: inactivity time-out
  TOUCH_SECONDS: 60,                // a session's "last seen" is written at most once a minute (keeps reads off the write lock)
  BACKUP_KEEP_DAYS: 30,             // P23: backup retention
  EVENT_MAX_RETRIES: 24,            // document 06: a failed delivery is retried hourly; still failing after 24 retries = STOPPED
  EVENT_RETRY_MS: 3600000,
  PORTALS: ['AD', 'GT', 'HR', 'PY', 'ST', 'PU', 'OP', 'SF'],   // the 8 portal codes (document 06)
  MIN_REASON: 5,                    // Emergency Control: every action needs a written reason
  SERIAL_MIN_WIDTH: 4,              // BHLS-EMP-0001; continues past 9999 as 10000
  SHIFT: { start: '08:00', end: '20:00' }   // P5, approved 20 Dec 2026: one 12-hour shift, 8 am to 8 pm
};

/**
 * Who approves what (P7 and P2, owner's written decisions in chat, 20 Dec 2026):
 *  - P7: "only MD i.e. Admin" approves purchase orders, PO amendments, stock adjustments, outward challans, cash advances and payroll adjustments.
 *    This is management's written authority for Admin; without it Admin would hold no financial approval (document 07).
 *  - P2: the Payroll Approver (Pramod Muley) approves payroll runs and releases payment batches.
 * Maker-checker always holds: nobody approves a record they made or last changed.
 */
var APPROVAL_AUTHORITY = {
  'PU-PO': { roles: ['ADMIN'], decision: 'P7' }, 'PU-PAM': { roles: ['ADMIN'], decision: 'P7' }, 'ST-ADJ': { roles: ['ADMIN'], decision: 'P7' },
  'ST-CHL': { roles: ['ADMIN'], decision: 'P7' }, 'PY-ADV': { roles: ['ADMIN'], decision: 'P7' }, 'PY-ADJ': { roles: ['ADMIN'], decision: 'P7' },
  'PY-RUN': { roles: ['PAYROLL_APPROVER'], decision: 'P2' }, 'PY-PAY': { roles: ['PAYROLL_APPROVER'], decision: 'P2' }
};

/** Role names (Blueprint 2.1). P2 answered 20 Dec 2026: the Payroll Approver is Pramod Muley; he approves payroll runs and releases payments. */
var ROLES = ['ADMIN', 'GATE_MGR', 'HR_MGR', 'PAYROLL_MGR', 'STORE_MGR', 'PURCHASE_MGR', 'OPS_MGR', 'SAFETY_MGR', 'PAYROLL_APPROVER'];
var ROLES_WAITING = {};   // P2 answered 20 Dec 2026; a role listed here would have no login until its decision is answered

/** Record states (Blueprint 2.1). */
var STATES = ['DRAFT', 'VALID', 'PENDING_APPROVAL', 'APPROVED', 'NEEDS_FIX', 'BLOCKED', 'COMPLETED', 'CANCELLED', 'PENDING_RECOVERY'];

/** ID registry, from R2. Masters: BHLS-EMP-0001. Documents: BHLS-GT-IN-0001. Each key is an independent, continuous series. */
var ID_TYPES = (function () {
  var t = {};
  function master(code, portal) { t[code] = { key: code, kind: 'master', portal: portal, code: code }; }
  function docs(portal, codes) { codes.forEach(function (c) { t[portal + '-' + c] = { key: portal + '-' + c, kind: 'document', portal: portal, code: portal + '-' + c }; }); }
  ['USR', 'ROL', 'DEP', 'CFG'].forEach(function (c) { master(c, 'AD'); });
  ['EMP', 'CON', 'LAB'].forEach(function (c) { master(c, 'HR'); });
  master('ITM', 'ST'); master('VEN', 'PU');
  docs('AD', ['APR', 'CR', 'BKP']);
  docs('GT', ['IN', 'OUT', 'VIS', 'VEH', 'MIN', 'MOUT', 'RGP', 'NRG', 'TM', 'MUS']);
  docs('HR', ['DOC', 'LV', 'JN', 'SEP', 'IDC', 'TRN']);
  docs('PY', ['RUN', 'MS', 'DS', 'ADV', 'REC', 'ADJ', 'PAY', 'EXC']);
  docs('ST', ['GRN', 'ISS', 'RET', 'TAL', 'TIS', 'TRN', 'ADJ', 'REC', 'INS', 'CHL']);   // CHL outward challan: P29, approved 20 Dec 2026
  docs('PU', ['IND', 'REQ', 'RFQ', 'QTN', 'CS', 'PO', 'PAM', 'DEL', 'VE']);
  docs('OP', ['WO', 'JC', 'MD', 'ED', 'PR', 'DT', 'HO', 'MR']);
  docs('SF', ['PTW', 'JSA', 'TBT', 'RA', 'INSP', 'INC', 'NM', 'CAPA', 'TRN', 'PPE']);
  return t;
})();

/** Sheet schemas for the Admin workspace (portal 00). Column order is the sheet's header row. */
var SCHEMAS = {
  USERS:            ['id', 'uid', 'name', 'role', 'status', 'pinHash', 'pinSalt', 'pinIter', 'mustChangePin', 'failCount', 'lockedUntil', 'lastLogin', 'createdAt', 'createdBy', 'rowVersion', 'projectSite', 'login'],   // login: optional short sign-in name, e.g. MGR.GATE (21 Dec 2026)
  SESSIONS:         ['id', 'userId', 'tokenHash', 'createdAt', 'lastSeen', 'expiresAt', 'revokedAt', 'revokeReason'],
  AUDIT_LOG:        ['seq', 'ts', 'actor', 'role', 'action', 'entity', 'entityId', 'outcome', 'detail', 'prevHash', 'hash'],
  NUMBER_SEQUENCES: ['seriesKey', 'lastSerial', 'updatedAt', 'rowVersion'],
  NUMBER_GAPS:      ['ts', 'seriesKey', 'issuedId', 'reason', 'actor'],
  IDEMPOTENCY:      ['key', 'actor', 'action', 'status', 'response', 'createdAt'],
  // Events follow the approved lifecycle: CREATED, DELIVERED, ACKNOWLEDGED, RETURNED, FAILED, STOPPED (document 06).
  // New columns are only ever appended on the right, so an existing TEST workbook is extended and never rebuilt.
  EVENTS:           ['id', 'type', 'entity', 'entityId', 'payload', 'status', 'attempts', 'nextAttempt', 'ackedAt', 'lastError', 'createdAt', 'fromPortal', 'toPortal', 'sourceRef', 'idemKey'],
  HANDOVER_TRACE:   ['id', 'eventId', 'step', 'ts', 'actor', 'fromPortal', 'toPortal', 'sourceRef', 'resultRef', 'result', 'detail'],
  EMERGENCY_CONTROLS: ['id', 'pauseType', 'target', 'reason', 'setBy', 'setAt', 'liftedBy', 'liftedAt', 'liftReason'],
  RECON_LOG:        ['ts', 'check', 'result', 'detail'],
  EXCEPTIONS:       ['id', 'ts', 'severity', 'source', 'detail', 'status', 'resolvedAt'],
  SYSTEM_CONFIG:    ['key', 'value', 'updatedAt'],
  RECORDS:          ['id', 'type', 'ref', 'state', 'data', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'rowVersion', 'projectSite']
};
