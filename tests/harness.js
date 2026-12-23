'use strict';
// Loads the Apps Script source files into an isolated context with a test Platform (memory store, controllable clock).
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

function makeEnv(opts) {
  opts = opts || {};
  const clock = { t: Date.UTC(2026, 11, 19, 8, 30, 0) };
  const props = { ENV: 'TEST', PIN_PEPPER: 'test-pepper-0123456789abcdef' };
  if (opts.noPepper) delete props.PIN_PEPPER;
  const mail = [];
  let lockDepth = 0, lockCount = 0, override = null;
  const ctx = vm.createContext({ console, Uint32Array, Date, JSON, Math, Object, Array, String, Number, Error, RegExp, parseInt, isNaN });
  ctx.__TEST_PLATFORM__ = {
    name: 'test',
    now: () => clock.t,
    randomBytes: (n) => Array.from(crypto.randomBytes(n)),
    withLock: (fn) => { if (lockDepth === 0 && opts.busy && opts.busy()) { const E = ctx.ApiError; throw new E('BUSY', 'The system is busy with another save. Please try again in a moment.', 503); } lockDepth++; lockCount++; try { return fn(); } finally { lockDepth--; } },
    tryLock: (fn) => { if (lockDepth === 0 && opts.busy && opts.busy()) return undefined; lockDepth++; lockCount++; try { return fn(); } finally { lockDepth--; } },
    prop: (k) => props[k] === undefined ? null : props[k],
    setProp: (k, v) => { props[k] = v; },
    sendMail: (to, s, b) => mail.push({ to, s, b }),
    store: () => override || base,
    useStore: (s) => { override = s; },
    resetStoreCache: () => {},
    portalStore: (p) => pstores[p] || (pstores[p] = (() => { const sc = ctx.Modules.schemas(p); return ctx.MemoryStore.create(sc.schemas, sc.pks); })())
  };
  const pstores = {};
  const dir = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
  const code = files.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n;\n');
  vm.runInContext(code, ctx, { filename: 'eos-src.js' });
  const base = vm.runInContext('MemoryStore.create()', ctx);
  if (opts.iterations) vm.runInContext('CONFIG.PIN_ITERATIONS = ' + opts.iterations, ctx);
  else vm.runInContext('CONFIG.PIN_ITERATIONS = 2000', ctx);     // fast in tests; the real value is timed separately
  return {
    ctx, clock, props, mail, store: base,
    advance: (ms) => { clock.t += ms; },
    lockCount: () => lockCount,
    run: (src) => vm.runInContext(src, ctx),
    pstores,
    call: (action, data, token, idemKey) => JSON.parse(JSON.stringify(ctx.Api.handle({ action, data, token, idemKey })))
  };
}
// Makes an Admin and a signed-in session; returns helpers.
function withAdmin(env) {
  const a = env.ctx.Auth.createUser(null, { name: 'Test Admin', role: 'ADMIN', tempPin: '482915' });
  const s = env.ctx.Auth.login(a.uid, '482915');
  env.call('auth.changePin', { oldPin: '482915', newPin: '615204' }, s.token);
  const s2 = env.ctx.Auth.login(a.uid, '615204');
  return { admin: a, token: s2.token, uid: a.uid };
}
module.exports = { makeEnv, withAdmin };
