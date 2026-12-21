/** Utilities: errors, time, pure-JS SHA-256 / HMAC / PBKDF2 (identical in Apps Script and Node, so tests prove what runs in production). */
function ApiError(code, message, status, extra) {
  this.name = 'ApiError'; this.code = code; this.message = message || code; this.status = status || 400; this.extra = extra || null;
}
ApiError.prototype = Object.create(Error.prototype);
function fail(code, message, status, extra) { throw new ApiError(code, message, status, extra); }

var Util = (function () {
  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  var IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var W = new Uint32Array(64);

  function compress(h, blk, off) {   // h: Uint32Array(8) updated in place; blk: byte array
    var i, a, b, c, d, e, f, g, hh, t1, t2, x, y;
    for (i = 0; i < 16; i++) { var j = off + i * 4; W[i] = ((blk[j] << 24) | (blk[j + 1] << 16) | (blk[j + 2] << 8) | blk[j + 3]) >>> 0; }
    for (i = 16; i < 64; i++) {
      x = W[i - 15]; y = W[i - 2];
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    a = h[0]; b = h[1]; c = h[2]; d = h[3]; e = h[4]; f = h[5]; g = h[6]; hh = h[7];
    for (i = 0; i < 64; i++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var ch = (e & f) ^ (~e & g);
      t1 = (hh + S1 + ch + K[i] + W[i]) >>> 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var mj = (a & b) ^ (a & c) ^ (b & c);
      t2 = (S0 + mj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  function toBytes(x) {
    if (typeof x !== 'string') return Array.prototype.slice.call(x);
    var out = [], i, c;
    for (i = 0; i < x.length; i++) {
      c = x.charCodeAt(i);
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < x.length) { c = 0x10000 + ((c - 0xd800) << 10) + (x.charCodeAt(++i) - 0xdc00); }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function pad(msg, prefixLen) {   // returns padded byte array for message of msg.length bytes preceded by prefixLen already-hashed bytes
    var bytes = msg.slice(); var bitLen = (msg.length + prefixLen) * 8;
    bytes.push(0x80); while ((bytes.length % 64) !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    return bytes;
  }
  function digestFrom(state, msg, prefixLen) {   // state: Uint32Array copy; returns 32-byte array
    var h = new Uint32Array(state), bytes = pad(msg, prefixLen);
    for (var o = 0; o < bytes.length; o += 64) compress(h, bytes, o);
    var out = []; for (var i = 0; i < 8; i++) out.push((h[i] >>> 24) & 255, (h[i] >>> 16) & 255, (h[i] >>> 8) & 255, h[i] & 255);
    return out;
  }
  function sha256Bytes(data) { return digestFrom(new Uint32Array(IV), toBytes(data), 0); }
  function hex(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return s; }
  function fromHex(s) { var o = []; for (var i = 0; i < s.length; i += 2) o.push(parseInt(s.substr(i, 2), 16)); return o; }
  function sha256Hex(data) { return hex(sha256Bytes(data)); }

  function hmacStates(key) {
    var k = toBytes(key); if (k.length > 64) k = sha256Bytes(k);
    var ip = [], op = [], i; for (i = 0; i < 64; i++) { var kb = i < k.length ? k[i] : 0; ip.push(kb ^ 0x36); op.push(kb ^ 0x5c); }
    var si = new Uint32Array(IV), so = new Uint32Array(IV); compress(si, ip, 0); compress(so, op, 0);
    return { si: si, so: so };
  }
  function hmacWith(st, msg) { var inner = digestFrom(st.si, toBytes(msg), 64); return digestFrom(st.so, inner, 64); }
  function hmacSha256Bytes(key, msg) { return hmacWith(hmacStates(key), msg); }
  function hmacSha256Hex(key, msg) { return hex(hmacSha256Bytes(key, msg)); }

  /** PBKDF2-HMAC-SHA256, one 32-byte block (dkLen = 32). */
  function pbkdf2Hex(password, saltBytes, iterations) {
    var st = hmacStates(password);
    var u = hmacWith(st, saltBytes.concat([0, 0, 0, 1])), t = u.slice();
    for (var n = 1; n < iterations; n++) { u = hmacWith(st, u); for (var i = 0; i < 32; i++) t[i] ^= u[i]; }
    return hex(t);
  }
  function safeEqual(a, b) {
    a = String(a); b = String(b); var r = a.length ^ b.length, n = Math.max(a.length, b.length);
    for (var i = 0; i < n; i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return r === 0;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function iso(ms) { return new Date(ms).toISOString(); }
  function canonical(v) {    // stable JSON (sorted keys) for hash chains
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
  }
  function padSerial(n, width) { var s = String(n); while (s.length < width) s = '0' + s; return s; }
  /** Short fingerprint of a text (to notice sheet design changes; not for security). */
  function hashString(str) { return sha256Hex(String(str)).slice(0, 16); }
  return { hashString: hashString, sha256Hex: sha256Hex, sha256Bytes: sha256Bytes, hmacSha256Hex: hmacSha256Hex, pbkdf2Hex: pbkdf2Hex, hex: hex, fromHex: fromHex, safeEqual: safeEqual, iso: iso, canonical: canonical, padSerial: padSerial, toBytes: toBytes };
})();
