'use strict';
// Remote Desktop di dalam app lewat Apache Guacamole.
//
//   renderer (guacamole-common-js) ⇄ IPC ⇄ main (modul ini) ⇄ TCP ⇄ guacd ⇄ RDP ⇄ Windows
//
// Handshake ke guacd dilakukan DI SINI (main process), jadi password RDP tidak pernah
// dikirim ke renderer. Setelah guacd membalas `ready`, aliran instruksi diteruskan apa adanya.
// Modul ini tidak bergantung pada Electron sehingga bisa dites langsung dengan Node.

const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const GUACD_IMAGE = 'guacamole/guacd:1.6.0';
const GUACD_CONTAINER = 'sshdeck-guacd';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const CLIENT_VERSIONS = ['VERSION_1_0_0', 'VERSION_1_1_0', 'VERSION_1_3_0', 'VERSION_1_5_0'];
const MAX_SEND = 4 * 1024 * 1024;

// ------------------------------------------------------------------ protokol Guacamole
// Panjang elemen dihitung dalam code point Unicode, bukan unit UTF-16.
const cpLen = (s) => { let n = 0; for (const _ of s) n++; return n; };
const encodeElement = (v) => { const s = String(v ?? ''); return `${cpLen(s)}.${s}`; };
const toInstruction = (op, ...args) => `${[op, ...args].map(encodeElement).join(',')};`;

class InstructionReader {
  constructor(maxBuffer = 1 << 20) { this.buf = ''; this.max = maxBuffer; }
  push(str) {
    this.buf += str;
    if (this.buf.length > this.max) throw new Error('Respons guacd terlalu besar saat handshake');
  }
  /** @returns {string[]|null} [opcode, ...args] atau null bila instruksi belum lengkap */
  next() {
    const b = this.buf;
    const out = [];
    let i = 0;
    for (;;) {
      const dot = b.indexOf('.', i);
      if (dot < 0) { if (b.length - i > 10) throw new Error('Protokol guacd tidak valid'); return null; }
      const lenStr = b.slice(i, dot);
      if (!/^\d{1,9}$/.test(lenStr)) throw new Error('Protokol guacd tidak valid');
      let n = Number(lenStr);
      let j = dot + 1;
      while (n > 0) {
        if (j >= b.length) return null;
        const c = b.charCodeAt(j);
        j += c >= 0xd800 && c <= 0xdbff ? 2 : 1;
        n--;
      }
      if (j >= b.length) return null;
      out.push(b.slice(dot + 1, j));
      const t = b[j];
      if (t === ';') { this.buf = b.slice(j + 1); return out; }
      if (t !== ',') throw new Error('Protokol guacd tidak valid');
      i = j + 1;
    }
  }
}

// ------------------------------------------------------------------ util
const clampInt = (v, lo, hi, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
const MIME_RE = /^[a-z]+\/[A-Za-z0-9.+-]+(;[A-Za-z0-9=.+-]+)*$/;
const mimeList = (arr, fallback) => {
  const a = Array.isArray(arr) ? arr.filter((m) => typeof m === 'string' && m.length < 64 && MIME_RE.test(m)).slice(0, 8) : [];
  return a.length ? a : fallback;
};
const TZ_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;

function splitHostPort(s, defPort) {
  const v = String(s || '');
  const m6 = v.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (m6) return { host: m6[1], port: m6[2] ? +m6[2] : defPort };
  const m = v.match(/^([^:]+):(\d+)$/);
  if (m) return { host: m[1], port: +m[2] };
  return { host: v, port: defPort };
}

function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const t = setTimeout(() => { sock.destroy(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, timeoutMs);
    sock.once('connect', () => { clearTimeout(t); resolve(sock); });
    sock.once('error', (e) => { clearTimeout(t); sock.destroy(); reject(e); });
  });
}

const certModeOf = (spec) => (['tofu', 'ignore', 'strict'].includes(spec.certMode) ? spec.certMode : spec.ignoreCert === false ? 'strict' : 'tofu');

/** Nilai parameter `connect` untuk protokol rdp guacd (nama parameter yang tidak dikenal → kosong). */
function rdpValues(spec, secrets, o, settings) {
  let hostname = spec.host;
  if (settings.guacdDocker && LOOPBACK.has(String(hostname).toLowerCase())) hostname = 'host.docker.internal';
  const gw = spec.gateway ? splitHostPort(spec.gateway, 443) : null;
  const fixed = /^\d+x\d+$/.test(spec.screen || '');
  const cert = certModeOf(spec);
  return {
    hostname,
    port: String(spec.port || 3389),
    domain: spec.domain || '',
    username: spec.username || '',
    password: secrets.password || '',
    width: String(o.width),
    height: String(o.height),
    dpi: String(o.dpi),
    security: ['any', 'nla', 'tls', 'rdp'].includes(spec.security) ? spec.security : 'any',
    'ignore-cert': cert === 'ignore' ? 'true' : '',
    'cert-tofu': cert === 'tofu' ? 'true' : '',
    'cert-fingerprints': '',
    console: spec.adminSession ? 'true' : '',
    'disable-audio': spec.audio === 'local' ? '' : 'true',
    'disable-copy': spec.clipboard === false ? 'true' : '',
    'disable-paste': spec.clipboard === false ? 'true' : '',
    'resize-method': fixed ? '' : 'display-update',
    'client-name': 'SSH Deck',
    'enable-font-smoothing': 'true',
    'enable-theming': 'true',
    'enable-full-window-drag': '',
    'enable-wallpaper': '',
    timezone: o.timezone || '',
    'gateway-hostname': gw ? gw.host : '',
    'gateway-port': gw ? String(gw.port) : '',
    'gateway-domain': gw ? spec.domain || '' : '',
    'gateway-username': gw ? spec.username || '' : '',
    'gateway-password': gw ? secrets.password || '' : '',
    // Sengaja dikosongkan: drive/printer/SFTP/rekaman tidak pernah diaktifkan dari sini.
    'enable-drive': '', 'drive-path': '', 'create-drive-path': '',
    'enable-printing': '', 'enable-sftp': '',
    'recording-path': '', 'create-recording-path': '',
    'typescript-path': '', 'create-typescript-path': '',
  };
}

// ------------------------------------------------------------------ manager
class GuacManager {
  /**
   * @param {{emit:Function, prompt:Function, store:object, handshakeTimeoutMs?:number}} o
   */
  constructor({ emit, prompt, store, handshakeTimeoutMs = 15000 }) {
    this.emit = emit;
    this.prompt = prompt;
    this.store = store;
    this.handshakeTimeoutMs = handshakeTimeoutMs;
    this.conns = new Map(); // connId -> conn
    this.endedHist = new Map(); // connId -> histId, supaya laporan status yang datang setelah socket tutup tetap tercatat
  }

  guacdAddr() {
    const st = this.store.data.settings;
    return { host: st.guacdHost || '127.0.0.1', port: st.guacdPort || 4822 };
  }

  async checkGuacd() {
    const { host, port } = this.guacdAddr();
    try {
      const s = await tcpConnect(host, port, 1500);
      s.destroy();
      return { ok: true, host, port };
    } catch (e) {
      return { ok: false, host, port, error: e.code || e.message };
    }
  }

  activeCount() {
    let n = 0;
    for (const c of this.conns.values()) if (c.ready && !c.closed) n++;
    return n;
  }

  /**
   * Buka koneksi RDP lewat guacd.
   * @param {string} connId  id unik per percobaan connect (dari renderer)
   * @param {{sessionId?:string, spec?:object}} target
   * @param {{width:number,height:number,dpi:number,audio?:string[],image?:string[],timezone?:string,oncePassword?:string,forcePrompt?:boolean}} opts
   */
  async open(connId, target, opts = {}) {
    if (typeof connId !== 'string' || !/^[\w:.-]{1,80}$/.test(connId)) return { ok: false, error: 'connId tidak valid' };
    if (this.conns.has(connId)) return { ok: false, error: 'Koneksi sudah ada' };

    let spec;
    let secrets = { password: '' };
    const sessionId = target && target.sessionId ? target.sessionId : null;
    if (sessionId) {
      const s = this.store.getSession(sessionId);
      if (!s || s.type !== 'rdp') return { ok: false, error: 'Session RDP tidak ditemukan' };
      spec = { ...s };
      secrets = await this.store.getSecrets(s.id);
      this.store.touchSession(s.id);
    } else if (target && target.spec) {
      try { spec = this.store._clean({ ...target.spec, type: 'rdp' }); } catch (e) { return { ok: false, error: e.message }; }
    } else return { ok: false, error: 'Target tidak valid' };

    const conn = {
      id: connId, sessionId, sock: null, ready: false, closed: false, histId: null, outBuf: [], flushQueued: false,
    };
    this.conns.set(connId, conn);
    const fail = (error, extra = {}) => {
      this._drop(conn);
      if (conn.histId) this.store.updateHistory(conn.histId, { status: 'failed', end: Date.now(), error });
      return { ok: false, error, ...extra };
    };

    // --- kredensial: ditanyakan di sini bila belum lengkap (NLA butuh username + password sebelum login).
    // Password tersimpan tidak pernah dikirim ke renderer.
    let password = typeof opts.oncePassword === 'string' && opts.oncePassword ? opts.oncePassword : secrets.password || '';
    if (!spec.username || !password || opts.forcePrompt) {
      const canSave = !!sessionId && this.store.cipher.available();
      const r = await this.prompt({
        kind: 'rdpLogin', tabId: opts.tabId || connId, canSave, retry: !!opts.forcePrompt,
        host: spec.host, username: spec.username || '', domain: spec.domain || '',
      });
      if (conn.closed) return { ok: false, cancelled: true, error: 'Dibatalkan' };
      if (!r || r.cancelled) return fail('Dibatalkan', { cancelled: true });
      const line = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256);
      spec.username = line(r.username) || spec.username;
      spec.domain = r.domain !== undefined ? line(r.domain) : spec.domain;
      password = String(r.value || '').replace(/[\x00\r\n]/g, '').slice(0, 512);
      if (r.save && sessionId && password) {
        const cur = this.store.getSession(sessionId);
        if (cur && (cur.username !== spec.username || (cur.domain || '') !== (spec.domain || ''))) {
          await this.store.upsertSession({ ...cur, username: spec.username, domain: spec.domain });
        }
        await this.store.setSecret(sessionId, 'password', password);
      }
    }

    const hist = this.store.addHistory({
      sessionId, name: spec.name, host: spec.host, port: spec.port || 3389,
      username: spec.domain && spec.username ? `${spec.domain}\\${spec.username}` : spec.username, kind: 'rdp',
    });
    conn.histId = hist.id;

    // --- TCP ke guacd
    const { host: gHost, port: gPort } = this.guacdAddr();
    let sock;
    try {
      sock = await tcpConnect(gHost, gPort, 4000);
    } catch (e) {
      const down = ['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND', 'ECONNRESET'].includes(e.code);
      return fail(down ? `guacd tidak bisa dihubungi di ${gHost}:${gPort}` : `guacd: ${e.message}`, { code: down ? 'GUACD_DOWN' : 'GUACD_ERROR' });
    }
    if (conn.closed) { sock.destroy(); return { ok: false, cancelled: true, error: 'Dibatalkan' }; }
    conn.sock = sock;
    sock.setNoDelay(true);
    sock.setEncoding('utf8'); // StringDecoder: karakter multibyte yang terpotong antar-chunk tetap utuh

    // --- handshake
    const width = clampInt(opts.width, 200, 8192, 1280);
    const height = clampInt(opts.height, 200, 8192, 800);
    const dpi = clampInt(opts.dpi, 48, 480, 96);
    const fixed = /^(\d+)x(\d+)$/.exec(spec.screen || '');
    const size = fixed ? { width: +fixed[1], height: +fixed[2], dpi: 96 } : { width, height, dpi };
    const timezone = typeof opts.timezone === 'string' && TZ_RE.test(opts.timezone) ? opts.timezone : '';
    const audio = spec.audio === 'local' ? mimeList(opts.audio, ['audio/L16', 'audio/L8']) : [];
    const image = mimeList(opts.image, ['image/png', 'image/jpeg']);

    let rest = '';
    let readyId = '';
    let certFallback = false;
    try {
      readyId = await new Promise((resolve, reject) => {
        const reader = new InstructionReader();
        let stage = 'args';
        let timer = null;
        const cleanup = () => { clearTimeout(timer); sock.removeListener('data', onData); sock.removeListener('close', onClose); sock.removeListener('error', onErr); };
        timer = setTimeout(() => { cleanup(); reject(new Error('guacd tidak merespons (timeout handshake)')); }, this.handshakeTimeoutMs);
        const onErr = (e) => { cleanup(); reject(e); };
        const onClose = () => { cleanup(); reject(new Error('guacd menutup koneksi saat handshake')); };
        const onData = (chunk) => {
          try {
            reader.push(chunk);
            let ins;
            while ((ins = reader.next())) {
              const [op, ...args] = ins;
              if (op === 'error') { cleanup(); reject(new Error(`guacd: ${args[0] || 'error'}`)); return; }
              if (stage === 'args' && op === 'args') {
                const vals = rdpValues(spec, { password }, { ...size, timezone }, this.store.data.settings);
                // guacd < 1.6 tidak kenal cert-tofu: tanpa fallback, sertifikat self-signed Windows selalu ditolak.
                if (vals['cert-tofu'] && !args.includes('cert-tofu')) { vals['ignore-cert'] = 'true'; certFallback = true; }
                const response = args.map((name, idx) => {
                  if (idx === 0 && /^VERSION_\d+_\d+_\d+$/.test(name)) {
                    return CLIENT_VERSIONS.includes(name) ? name : CLIENT_VERSIONS[CLIENT_VERSIONS.length - 1];
                  }
                  return Object.prototype.hasOwnProperty.call(vals, name) ? vals[name] : '';
                });
                sock.write(
                  toInstruction('size', size.width, size.height, size.dpi)
                  + toInstruction('audio', ...audio)
                  + toInstruction('video')
                  + toInstruction('image', ...image)
                  + (timezone ? toInstruction('timezone', timezone) : '')
                  + toInstruction('connect', ...response),
                );
                stage = 'ready';
              } else if (stage === 'ready' && op === 'ready') {
                cleanup();
                rest = reader.buf;
                resolve(args[0] || '');
                return;
              }
            }
          } catch (e) { cleanup(); reject(e); }
        };
        sock.on('data', onData);
        sock.once('close', onClose);
        sock.once('error', onErr);
        sock.write(toInstruction('select', 'rdp'));
      });
    } catch (e) {
      if (conn.closed) { this._drop(conn); return { ok: false, cancelled: true, error: 'Dibatalkan' }; }
      return fail(e.message || String(e));
    }
    if (conn.closed) { this._drop(conn); return { ok: false, cancelled: true, error: 'Dibatalkan' }; }
    password = '';

    // --- relay: guacd → renderer (digabung per tick supaya IPC tidak banjir)
    conn.ready = true;
    const pushOut = (text) => {
      conn.outBuf.push(text);
      if (conn.flushQueued) return;
      conn.flushQueued = true;
      setImmediate(() => {
        conn.flushQueued = false;
        if (!conn.outBuf.length) return;
        const data = conn.outBuf.length === 1 ? conn.outBuf[0] : conn.outBuf.join('');
        conn.outBuf = [];
        if (!conn.closed) this.emit('guac:data', connId, data);
      });
    };
    sock.on('data', pushOut);
    sock.on('error', () => { /* ditangani di close */ });
    sock.on('close', () => {
      if (conn.closed) return;
      // kirim sisa data dulu (mis. instruksi `error` terakhir) sebelum status ditutup
      if (conn.outBuf.length) { this.emit('guac:data', connId, conn.outBuf.join('')); conn.outBuf = []; }
      conn.closed = true;
      this.conns.delete(connId);
      this._remember(conn);
      if (conn.histId) this.store.updateHistory(conn.histId, { end: Date.now() });
      this.emit('guac:closed', connId);
    });
    if (rest) pushOut(rest);
    const viaDocker = !!this.store.data.settings.guacdDocker && LOOPBACK.has(String(spec.host).toLowerCase());
    return { ok: true, connectionId: readyId, host: spec.host, port: spec.port, size, guacd: `${gHost}:${gPort}`, viaDocker, certFallback };
  }

  send(connId, data) {
    const c = this.conns.get(connId);
    if (!c || !c.ready || c.closed || typeof data !== 'string' || !data || data.length > MAX_SEND) return;
    c.sock.write(data);
  }

  /** Renderer melaporkan status sesi (untuk history). */
  report(connId, status, msg) {
    const c = this.conns.get(connId);
    const histId = c ? c.histId : this.endedHist.get(connId);
    if (!histId) return;
    if (status === 'connected') this.store.updateHistory(histId, { status: 'connected', connectedAt: Date.now() });
    else if (status === 'failed') this.store.updateHistory(histId, { status: 'failed', error: String(msg || '').slice(0, 300) });
  }

  _remember(c) {
    if (!c.histId) return;
    this.endedHist.set(c.id, c.histId);
    if (this.endedHist.size > 50) this.endedHist.delete(this.endedHist.keys().next().value);
  }

  close(connId) {
    const c = this.conns.get(connId);
    if (!c) return;
    if (c.sock && c.ready && !c.sock.destroyed) {
      try { c.sock.write(toInstruction('disconnect')); } catch { /* ignore */ }
    }
    if (c.histId) this.store.updateHistory(c.histId, { end: Date.now() });
    this._drop(c);
  }

  closeAll() { for (const id of [...this.conns.keys()]) this.close(id); }

  _drop(c) {
    c.closed = true;
    this.conns.delete(c.id);
    this._remember(c);
    if (c.sock && !c.sock.destroyed) {
      c.sock.end();
      const s = c.sock;
      setTimeout(() => { if (!s.destroyed) s.destroy(); }, 1000).unref();
    }
  }
}

// ------------------------------------------------------------------ jalankan guacd lewat Docker
function dockerCandidates(home = os.homedir()) {
  return [
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    path.join(home, '.orbstack/bin/docker'),
    path.join(home, '.docker/bin/docker'),
    '/Applications/Docker.app/Contents/Resources/bin/docker',
    '/Applications/OrbStack.app/Contents/MacOS/xbin/docker',
    path.join(home, '.rd/bin/docker'),
    '/usr/bin/docker',
  ];
}

function findDocker(candidates = dockerCandidates()) {
  for (const p of candidates) {
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* lanjut */ }
  }
  return null;
}

function run(file, args, env, timeout) {
  return new Promise((resolve) => {
    execFile(file, args, { env, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() });
    });
  });
}

/**
 * Pastikan container guacd jalan (start bila sudah ada, run bila belum).
 * Semua argumen tetap — tidak ada input pengguna yang masuk ke perintah.
 */
async function startGuacdDocker({ docker = findDocker(), port = 4822, onProgress = () => {}, openApp = null } = {}) {
  if (!docker) {
    return { ok: false, code: 'NO_DOCKER', error: 'Docker tidak ditemukan. Install Docker Desktop atau OrbStack dulu.' };
  }
  const p = clampInt(port, 1, 65535, 4822);
  const binDir = path.dirname(docker);
  const env = {
    ...process.env,
    // App GUI di macOS tidak membawa PATH shell; docker butuh credential helper di folder yang sama.
    PATH: [binDir, '/usr/local/bin', '/opt/homebrew/bin', '/Applications/Docker.app/Contents/Resources/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', process.env.PATH || ''].join(':'),
  };

  onProgress('Mengecek Docker…');
  let info = await run(docker, ['info', '--format', '{{.ServerVersion}}'], env, 20000);
  if (info.code !== 0 && openApp) {
    onProgress('Menyalakan Docker…');
    await openApp();
    for (let i = 0; i < 45 && info.code !== 0; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      info = await run(docker, ['info', '--format', '{{.ServerVersion}}'], env, 10000);
    }
  }
  if (info.code !== 0) {
    return { ok: false, code: 'DOCKER_DOWN', error: 'Docker belum jalan. Buka Docker Desktop / OrbStack, tunggu sampai siap, lalu coba lagi.', detail: info.err.slice(0, 400) };
  }

  const exists = await run(docker, ['container', 'inspect', '-f', '{{.State.Running}}', GUACD_CONTAINER], env, 20000);
  let r;
  if (exists.code === 0) {
    if (exists.out === 'true') return { ok: true, already: true };
    onProgress('Menjalankan container guacd…');
    r = await run(docker, ['start', GUACD_CONTAINER], env, 60000);
  } else {
    onProgress('Download & menjalankan guacd (pertama kali ±1 menit)…');
    r = await run(docker, [
      'run', '-d', '--name', GUACD_CONTAINER, '--restart', 'unless-stopped',
      '-p', `127.0.0.1:${p}:4822`, GUACD_IMAGE,
    ], env, 10 * 60 * 1000);
  }
  if (r.code !== 0) return { ok: false, code: 'DOCKER_RUN', error: 'Gagal menjalankan container guacd', detail: r.err.slice(0, 600) };
  return { ok: true };
}

const dockerCommand = (port = 4822) => `docker run -d --name ${GUACD_CONTAINER} --restart unless-stopped -p 127.0.0.1:${port}:4822 ${GUACD_IMAGE}`;

module.exports = {
  GuacManager, InstructionReader, toInstruction, encodeElement, rdpValues, splitHostPort, certModeOf,
  startGuacdDocker, findDocker, dockerCandidates, dockerCommand, GUACD_IMAGE, GUACD_CONTAINER, LOOPBACK,
};
