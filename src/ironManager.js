'use strict';
// RDP di dalam tab tanpa Docker. Protokol RDP (termasuk login NLA) dijalankan IronRDP (WASM) di renderer;
// modul ini hanya "proxy" RDCleanPath: buka TCP, naikkan ke TLS, verifikasi sertifikat, lalu teruskan byte.
// Semua lewat IPC, tidak ada port lokal yang dibuka. Alamat tujuan selalu dari sini, bukan dari renderer.
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const { resolveRdpTarget } = require('./rdpTarget');

const RDCLEANPATH_VERSION = 3390;
const MAX_CHUNK = 16 * 1024 * 1024;

// ---------------------------------------------------------------- DER secukupnya
function der(tag, body) {
  const n = body.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
}
const derInt = (v) => {
  const b = [];
  do { b.unshift(v & 255); v = Math.floor(v / 256); } while (v > 0);
  if (b[0] & 0x80) b.unshift(0);
  return der(0x02, Buffer.from(b));
};
const ctx = (n, body) => der(0xa0 | n, body);

function readTlv(buf, off) {
  if (off + 2 > buf.length) throw new Error('DER terpotong');
  const tag = buf[off];
  let len = buf[off + 1];
  let p = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 3 || p + n > buf.length) throw new Error('Panjang DER tidak valid');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p++];
  }
  if (p + len > buf.length) throw new Error('DER terpotong');
  return { tag, body: buf.subarray(p, p + len), next: p + len };
}

/** Ambil paket X.224 Connection Request dari permintaan RDCleanPath. */
function parseRequest(buf) {
  const seq = readTlv(buf, 0);
  if (seq.tag !== 0x30) throw new Error('Bukan RDCleanPath');
  let version = 0;
  let x224 = null;
  for (let off = 0; off < seq.body.length;) {
    const f = readTlv(seq.body, off);
    off = f.next;
    if (f.tag === 0xa0) version = readTlv(f.body, 0).body.reduce((a, b) => a * 256 + b, 0);
    if (f.tag === 0xa6) x224 = Buffer.from(readTlv(f.body, 0).body);
  }
  if (version !== RDCLEANPATH_VERSION) throw new Error(`Versi RDCleanPath ${version} tidak didukung`);
  if (!x224 || x224.length < 7 || x224.length > 4096) throw new Error('Paket X.224 tidak ada');
  return x224;
}

const buildResponse = (x224, chain, addr) => der(0x30, Buffer.concat([
  ctx(0, derInt(RDCLEANPATH_VERSION)), ctx(6, der(0x04, x224)),
  ctx(7, der(0x30, Buffer.concat(chain.map((c) => der(0x04, c))))), ctx(9, der(0x0c, Buffer.from(addr, 'utf8'))),
]));
const buildError = (code, x224) => der(0x30, Buffer.concat([
  ctx(0, derInt(RDCLEANPATH_VERSION)), ctx(1, der(0x30, ctx(0, derInt(code)))), ...(x224 ? [ctx(6, der(0x04, x224))] : []),
]));

// ---------------------------------------------------------------- jaringan
function friendlyNetError(e) {
  const c = e && e.code;
  if (c === 'ECONNREFUSED') return 'Koneksi ditolak — Remote Desktop di server belum aktif, atau port salah';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'Host tidak ditemukan (cek DNS / nama host)';
  if (c === 'ETIMEDOUT') return 'Server RDP tidak merespons (timeout) — cek firewall atau VPN';
  if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return 'Server RDP tidak terjangkau — cek jaringan atau VPN';
  return (e && e.message) || 'Gagal terhubung';
}

function tcp(host, port, ms, onSock) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port });
    onSock(s);
    const t = setTimeout(() => s.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms);
    s.once('error', (e) => { clearTimeout(t); reject(e); });
    s.once('close', () => { clearTimeout(t); reject(new Error('Koneksi ditutup')); });
    s.once('connect', () => { clearTimeout(t); resolve(s); });
  });
}

/** Baca satu paket TPKT utuh (balasan negosiasi X.224). */
function readTpkt(sock, ms) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const done = (fn, v) => { clearTimeout(t); sock.off('data', onData); sock.off('close', onClose); sock.off('error', onErr); sock.pause(); fn(v); };
    const onErr = (e) => done(reject, e);
    const onClose = () => done(reject, new Error('Server menutup koneksi saat negosiasi RDP'));
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length < 4) return;
      const len = buf.readUInt16BE(2);
      if (buf[0] !== 3 || len < 7 || len > 4096) { done(reject, new Error('Balasan server bukan protokol RDP')); return; }
      if (buf.length >= len) done(resolve, buf.subarray(0, len));
    };
    const t = setTimeout(() => done(reject, Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms);
    sock.on('data', onData); sock.once('close', onClose); sock.once('error', onErr);
    sock.resume();
  });
}

function startTls(sock, host, ms, strict) {
  return new Promise((resolve, reject) => {
    let ca;
    if (strict && typeof tls.getCACertificates === 'function') {
      try { ca = [...tls.getCACertificates('default'), ...tls.getCACertificates('system')]; } catch { /* pakai CA bawaan */ }
    }
    // Sertifikat RDP Windows umumnya self-signed: handshake dibiarkan jalan, lalu dicek sendiri di _checkCert.
    const t = tls.connect({ socket: sock, rejectUnauthorized: false, minVersion: 'TLSv1', ...(ca ? { ca } : {}), ...(net.isIP(host) ? {} : { servername: host }) });
    const timer = setTimeout(() => t.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), ms);
    t.once('error', (e) => { clearTimeout(timer); reject(e.code === 'ETIMEDOUT' ? e : new Error(`TLS gagal: ${e.message}`)); });
    t.once('close', () => { clearTimeout(timer); reject(new Error('Server menutup koneksi saat TLS')); });
    t.once('secureConnect', () => { clearTimeout(timer); resolve(t); });
  });
}

function certChain(t) {
  const out = [];
  const seen = new Set();
  for (let c = t.getPeerCertificate(true); c && c.raw && !seen.has(c.fingerprint256); c = c.issuerCertificate) {
    seen.add(c.fingerprint256);
    out.push(c.raw);
  }
  return out;
}

// ---------------------------------------------------------------- pengurut reaktivasi
// Saat resolusi berubah, server mengirim Deactivate All lalu mengulang negosiasi sampai Font Map. IronRDP 0.9 hanya
// menerima paket channel utama (1003) di fase itu; paket channel lain (suara, clipboard, …) yang datang di tengahnya
// membuat sesi putus. Paket itu ditahan di sini dan dikirim, dengan urutan tetap, setelah Font Map.
const IO_CHANNEL = 1003;
const HOLD_MAX = 8 * 1024 * 1024;
class ReactivationGate {
  constructor() { this.framed = false; this.off = false; this.buf = Buffer.alloc(0); this.held = []; this.heldSize = 0; this.holding = false; }

  /** @returns {Buffer[]} byte yang boleh diteruskan sekarang */
  push(d) {
    if (this.off) return [d];
    if (!this.framed) {
      // Sebelum MCS Connect Response isinya CredSSP (bukan TPKT): teruskan apa adanya.
      if (d.length < 4 || d[0] !== 3 || d[1] !== 0) return [d];
      this.framed = true;
    }
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    const out = [];
    let off = 0;
    for (;;) {
      const b = this.buf;
      const left = b.length - off;
      if (left < 2) break;
      let len;
      if (b[off] === 3) { if (left < 4) break; len = b.readUInt16BE(off + 2); if (len < 7) return this._giveUp(out, off); }
      else if ((b[off] & 3) === 0) { // fast-path
        if (b[off + 1] & 0x80) { if (left < 3) break; len = ((b[off + 1] & 0x7f) << 8) | b[off + 2]; } else len = b[off + 1];
        if (len < 2) return this._giveUp(out, off);
      } else return this._giveUp(out, off);
      if (left < len) break;
      this._packet(b.subarray(off, off + len), out);
      off += len;
    }
    this.buf = off ? Buffer.from(this.buf.subarray(off)) : this.buf;
    return out;
  }

  // Format tidak dikenal: berhenti mengurai, teruskan semuanya.
  _giveUp(out, off) {
    this.off = true;
    out.push(...this.held, this.buf.subarray(off));
    this.held = []; this.buf = Buffer.alloc(0);
    return out;
  }

  _packet(p, out) {
    // TPKT(4) + X.224 Data(3) + MCS Send Data Indication(0x68, initiator 2, channel 2, flag 1, panjang PER 1–2)
    if (p[0] !== 3 || p.length < 15 || p[7] !== 0x68) { out.push(p); return; }
    if (p.readUInt16BE(10) !== IO_CHANNEL) {
      if (!this.holding) { out.push(p); return; }
      this.held.push(Buffer.from(p));
      this.heldSize += p.length;
      if (this.heldSize > HOLD_MAX) this._release(out);
      return;
    }
    out.push(p);
    const o = p[13] & 0x80 ? 15 : 14;
    if (p.length < o + 6) return;
    const type = p.readUInt16LE(o + 2) & 0x0f;
    if (type === 6) this.holding = true; // Deactivate All
    else if (type === 7 && this.holding && p.length > o + 14 && p[o + 14] === 0x28) this._release(out); // Font Map
  }

  _release(out) { this.holding = false; out.push(...this.held); this.held = []; this.heldSize = 0; }
}

class IronManager {
  constructor({ emit, prompt, store, timeoutMs = 15000 }) {
    this.emit = emit; this.prompt = prompt; this.store = store; this.timeoutMs = timeoutMs;
    this.conns = new Map();
    this.hist = new Map(); // connId → histId, juga untuk laporan setelah koneksi tutup
  }

  /** Siapkan koneksi: kredensial + history. Jaringan baru dibuka saat IronRDP mengirim permintaan pertamanya. */
  async open(connId, target, opts = {}) {
    if (typeof connId !== 'string' || !/^[\w:.-]{1,80}$/.test(connId)) return { ok: false, error: 'connId tidak valid' };
    if (this.conns.has(connId)) return { ok: false, error: 'Koneksi sudah ada' };
    const conn = { id: connId, spec: null, sock: null, state: 'wait', closed: false, out: [], queued: false };
    this.conns.set(connId, conn);
    const r = await resolveRdpTarget(this, connId, target, opts);
    if (r.error || conn.closed) {
      this.conns.delete(connId);
      return { ok: false, error: r.error || 'Dibatalkan', cancelled: !!r.cancelled || conn.closed };
    }
    const { spec, password, sessionId } = r;
    conn.spec = spec;
    const h = this.store.addHistory({
      sessionId, name: spec.name, host: spec.host, port: spec.port || 3389,
      username: spec.domain && spec.username ? `${spec.domain}\\${spec.username}` : spec.username, kind: 'rdp',
    });
    this.hist.set(connId, h.id);
    if (this.hist.size > 80) this.hist.delete(this.hist.keys().next().value);
    return { ok: true, host: spec.host, port: spec.port || 3389, username: spec.username, domain: spec.domain || '', password, audio: spec.audio === 'local' };
  }

  send(connId, bytes) {
    const c = this.conns.get(connId);
    if (!c || c.closed || !bytes || !bytes.byteLength || bytes.byteLength > MAX_CHUNK) return;
    const buf = Buffer.from(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength);
    if (c.state === 'relay') { c.sock.write(buf); return; }
    if (c.state !== 'wait' || !c.spec) return;
    c.state = 'handshake';
    this._handshake(c, buf).catch((e) => {
      if (c.closed) return;
      c.error = friendlyNetError(e);
      this._out(c, buildError(1));
      this._flush(c);
      this._end(c);
    });
  }

  async _handshake(c, req) {
    const x224 = parseRequest(req);
    const { host } = c.spec;
    const port = c.spec.port || 3389;
    const raw = await tcp(host, port, this.timeoutMs, (s) => { c.sock = s; });
    raw.setNoDelay(true);
    raw.write(x224);
    const reply = await readTpkt(raw, this.timeoutMs);
    // RDP Negotiation Response ada di 8 byte terakhir: tipe 2 = protokol terpilih, 3 = gagal
    const neg = reply.length >= 19 ? reply.subarray(11, 19) : null;
    if (!neg || (neg[0] === 2 && neg.readUInt32LE(4) === 0)) throw new Error('Server hanya mendukung RDP standar tanpa TLS. Set Keamanan ke "RDP standar" di Edit session');
    if (neg[0] === 3) {
      const code = neg.readUInt32LE(4);
      throw new Error(code === 5 ? 'Server mewajibkan NLA' : `Server menolak negosiasi keamanan RDP (kode ${code})`);
    }
    const t = await startTls(raw, host, this.timeoutMs, c.spec.certMode === 'strict');
    if (c.closed) { t.destroy(); return; }
    c.sock = t;
    const chain = certChain(t);
    if (!chain.length) throw new Error('Server tidak mengirim sertifikat');
    // Data tidak dialirkan dulu sampai sertifikat disetujui.
    if (!await this._checkCert(c, host, port, t, chain[0])) throw new Error('Sertifikat server tidak disetujui');
    if (c.closed) return;
    if (t.destroyed) throw new Error('Server menutup koneksi');
    this._out(c, buildResponse(reply, chain, `${raw.remoteAddress || host}:${port}`));
    c.state = 'relay';
    t.removeAllListeners('error');
    t.removeAllListeners('close');
    t.on('error', (e) => { if (e.code !== 'ECONNRESET') c.error = c.error || friendlyNetError(e); });
    t.on('close', () => { if (!c.closed) { this._flush(c); this._end(c); } });
    const gate = new ReactivationGate();
    t.on('data', (d) => { for (const x of gate.push(d)) this._out(c, x); });
  }

  async _checkCert(c, host, port, t, raw) {
    const mode = c.spec.certMode === 'ignore' || c.spec.certMode === 'strict' ? c.spec.certMode : 'tofu';
    if (mode === 'ignore') return true;
    if (mode === 'strict') {
      if (t.authorized) return true;
      throw new Error(`Sertifikat server tidak valid (${t.authorizationError}). Atur di Edit session → "Sertifikat server"`);
    }
    const key = `rdp:${host}:${port}`;
    const fp = `SHA256:${crypto.createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')}`;
    const known = this.store.getKnownHost(key);
    if (known && known.fingerprint === fp) return true;
    if (known) {
      const r = await this.prompt({ kind: 'hostkey', rdp: true, host, port, keyType: 'Sertifikat TLS', fingerprint: fp, changed: true, oldFingerprint: known.fingerprint });
      if (!r || !r.accept) return false;
    }
    this.store.setKnownHost(key, { fingerprint: fp, keyType: 'rdp-tls' });
    return true;
  }

  // digabung per tick supaya IPC tidak banjir pesan kecil
  _out(c, d) {
    c.out.push(d);
    if (c.queued) return;
    c.queued = true;
    setImmediate(() => { c.queued = false; this._flush(c); });
  }

  _flush(c) {
    if (!c.out.length) return;
    const d = c.out.length === 1 ? c.out[0] : Buffer.concat(c.out);
    c.out = [];
    if (!c.closed) this.emit('iron:data', c.id, d);
  }

  _end(c) {
    if (c.closed) return;
    c.closed = true;
    this.conns.delete(c.id);
    if (c.sock && !c.sock.destroyed) c.sock.destroy();
    this._stamp(c.id, { end: Date.now() });
    this.emit('iron:closed', c.id, c.error || '');
  }

  _stamp(connId, patch) { const h = this.hist.get(connId); if (h) this.store.updateHistory(h, patch); }

  report(connId, status, msg) {
    if (status === 'connected') this._stamp(connId, { status: 'connected', connectedAt: Date.now() });
    else if (status === 'failed') this._stamp(connId, { status: 'failed', end: Date.now(), error: String(msg || '').slice(0, 300) });
  }

  activeCount() { return [...this.conns.values()].filter((c) => c.state === 'relay').length; }

  close(connId) {
    const c = this.conns.get(connId);
    if (!c) return;
    c.closed = true;
    this.conns.delete(connId);
    if (c.sock && !c.sock.destroyed) c.sock.destroy();
    this._stamp(connId, { end: Date.now() });
  }

  closeAll() { for (const id of [...this.conns.keys()]) this.close(id); }
}

module.exports = { IronManager, ReactivationGate, parseRequest, buildResponse, buildError, readTlv, der, derInt, ctx };
