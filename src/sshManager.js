'use strict';
// Mengelola koneksi SSH (terminal) & SFTP per tab. Tidak bergantung ke Electron
// supaya bisa dites langsung dengan Node.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { StringDecoder } = require('string_decoder');
const { Client, utils: sshUtils } = require('ssh2');

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]|\r/g;

function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || (process.platform === 'win32' && p.startsWith('~\\'))) return path.join(os.homedir(), p.slice(2));
  return p;
}

// ssh-agent: SSH_AUTH_SOCK bila diset (Mac/Linux, atau Pageant/1Password di Windows).
// Windows tanpa SSH_AUTH_SOCK: service "OpenSSH Authentication Agent" bawaan Windows (named pipe).
const WIN_OPENSSH_AGENT = '\\\\.\\pipe\\openssh-ssh-agent';
function agentPath(env = process.env, platform = process.platform, exists = fs.existsSync) {
  if (env.SSH_AUTH_SOCK) return env.SSH_AUTH_SOCK;
  if (platform === 'win32') {
    try { if (exists(WIN_OPENSSH_AGENT)) return WIN_OPENSSH_AGENT; } catch { /* service mati */ }
  }
  return null;
}

function fingerprint(keyBuf) {
  const fp = crypto.createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '');
  let type = 'unknown';
  try {
    const len = keyBuf.readUInt32BE(0);
    type = keyBuf.slice(4, 4 + len).toString('ascii');
  } catch { /* ignore */ }
  return { fingerprint: `SHA256:${fp}`, keyType: type };
}

function permString(mode) {
  const t = (mode & 0o170000) === 0o040000 ? 'd' : (mode & 0o170000) === 0o120000 ? 'l' : '-';
  const r = (b, c) => (mode & b ? c : '-');
  return t
    + r(0o400, 'r') + r(0o200, 'w') + r(0o100, 'x')
    + r(0o040, 'r') + r(0o020, 'w') + r(0o010, 'x')
    + r(0o004, 'r') + r(0o002, 'w') + r(0o001, 'x');
}

const rjoin = (dir, name) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Nama dari server tidak boleh keluar dari folder tujuan (mis. "../../.zshrc").
function safeRemoteName(name) {
  const n = String(name || '');
  if (!n || n === '.' || n === '..' || /[\/\\\0]/.test(n) || /[\x00-\x1f]/.test(n)) return null;
  return n;
}

// Nama file remote → nama file lokal yang valid. Di Windows karakter <>:"|?* tidak boleh dipakai
// (":" bahkan membuat alternate data stream), begitu juga nama device (CON, NUL, COM1 …) dan titik/spasi di akhir.
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
function localName(name, platform = process.platform) {
  let n = String(name || '');
  if (platform !== 'win32') return n;
  n = n.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, (m) => '_'.repeat(m.length));
  if (WIN_RESERVED.test(n)) n = `_${n}`;
  return n || '_';
}

function insideDir(dir, child) {
  const d = path.resolve(dir);
  const c = path.resolve(child);
  return c === d || c.startsWith(d + path.sep);
}

const MAX_DEPTH = 64;

function uniqueLocalPath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; i < 1000; i++) {
    const c = path.join(dir, `${name} (${i})${ext}`);
    if (!fs.existsSync(c)) return c;
  }
  return p;
}

class SshManager {
  /**
   * @param {object} deps
   * @param {(channel:string, ...args:any[])=>void} deps.emit       kirim event ke UI
   * @param {(req:object)=>Promise<any>} deps.prompt                 minta input user (hostkey/password/...)
   * @param {import('./store').Store} deps.store
   * @param {string} deps.logDir
   */
  constructor({ emit, prompt, store, logDir }) {
    this.emit = emit;
    this.prompt = prompt;
    this.store = store;
    this.logDir = logDir;
    this.conns = new Map(); // tabId -> conn
    this.transferSeq = 0;
  }

  activeCount() {
    let n = 0;
    for (const c of this.conns.values()) if (c.ready && !c.closed) n++;
    return n;
  }

  // ---------------------------------------------------------------- connect
  /**
   * @param {string} tabId
   * @param {{sessionId?:string, quick?:{host:string,port?:number,username:string}}} target
   * @param {{kind?:'ssh'|'sftp', cols?:number, rows?:number, forcePrompt?:boolean}} opts
   */
  async connect(tabId, target, opts = {}) {
    this.disconnect(tabId, true);
    const kind = opts.kind === 'sftp' ? 'sftp' : 'ssh';
    const settings = this.store.data.settings;

    let spec;
    let secrets = { password: '', passphrase: '' };
    if (target.sessionId) {
      const s = this.store.getSession(target.sessionId);
      if (!s) throw new Error('Session tidak ditemukan');
      if (s.type === 'serial') throw new Error('Session serial dibuka lewat Console, bukan SSH');
      spec = { ...s };
      if (!opts.forcePrompt) secrets = await this.store.getSecrets(s.id);
      if (opts.oncePassword && !secrets.password) secrets.password = String(opts.oncePassword);
    } else if (target.quick) {
      spec = {
        name: `${target.quick.username}@${target.quick.host}`,
        host: target.quick.host,
        port: Number(target.quick.port) || 22,
        username: target.quick.username,
        authType: target.quick.authType || 'auto',
        keyPath: target.quick.keyPath || '',
      };
    } else throw new Error('Target koneksi tidak valid');

    const conn = {
      tabId, kind, spec, sessionId: target.sessionId || null,
      client: new Client(), stream: null, sftp: null, ready: false, closed: false,
      log: null, historyId: null, outBuf: '', flushTimer: null, decoder: new StringDecoder('utf8'),
    };
    this.conns.set(tabId, conn);
    const label = `${spec.username}@${spec.host}:${spec.port}`;
    this.emit('ssh:status', tabId, 'connecting', `Menghubungkan ke ${label} …`);

    const h = this.store.addHistory({
      sessionId: conn.sessionId, name: spec.name, host: spec.host, port: spec.port,
      username: spec.username, kind,
    });
    conn.historyId = h.id;

    // ----- konfigurasi auth -----
    const cfg = {
      host: spec.host,
      port: spec.port,
      username: spec.username,
      readyTimeout: 300000, // termasuk waktu user mengisi prompt (host key/password)
      keepaliveInterval: settings.keepaliveSec > 0 ? settings.keepaliveSec * 1000 : 0,
      keepaliveCountMax: 3,
      tryKeyboard: true,
      hostVerifier: (key, verify) => {
        this._verifyHost(spec.host, spec.port, key)
          .then((ok) => verify(!!ok))
          .catch(() => verify(false));
      },
    };

    try {
      const auth = spec.authType;
      if (auth === 'key' || (auth === 'auto' && spec.keyPath)) {
        await this._applyKey(cfg, spec, secrets, conn);
      } else if (auth === 'auto') {
        this._applyDefaultKey(cfg);
      }
      const agent = (auth === 'agent' || auth === 'auto') ? agentPath() : null;
      if (agent) cfg.agent = agent;
    } catch (e) {
      this._fail(conn, e.message);
      throw e;
    }
    cfg.authHandler = this._makeAuthHandler(conn, cfg, secrets.password || '', label);
    const client = conn.client;

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        if (err) reject(err); else resolve({ ok: true });
      };

      // Timeout koneksi TCP sendiri (readyTimeout panjang karena ada prompt interaktif)
      let tcpOk = false;
      const tcpTimer = setTimeout(() => {
        if (tcpOk || conn.closed) return;
        this._fail(conn, `Timeout saat menghubungkan ke ${spec.host}:${spec.port}`);
        try { client.end(); } catch { /* ignore */ }
        done(new Error('Timeout'));
      }, 20000);
      client.on('connect', () => { tcpOk = true; clearTimeout(tcpTimer); });

      client.on('ready', () => {
        conn.ready = true;
        this.store.updateHistory(conn.historyId, { status: 'connected', connectedAt: Date.now() });
        if (conn.sessionId) this.store.touchSession(conn.sessionId);
        if (kind === 'sftp') {
          client.sftp((err, sftp) => {
            if (err) { this._fail(conn, `SFTP gagal: ${err.message}`); client.end(); return done(err); }
            conn.sftp = sftp;
            sftp.on('close', () => { conn.sftp = null; });
            this.emit('ssh:status', tabId, 'connected', `Terhubung (SFTP) ke ${label}`);
            done();
          });
          return;
        }
        client.shell({ term: 'xterm-256color', cols: opts.cols || 120, rows: opts.rows || 32 }, (err, stream) => {
          if (err) { this._fail(conn, `Shell gagal: ${err.message}`); client.end(); return done(err); }
          conn.stream = stream;
          if (spec.logging || settings.logAll) this._openLog(conn);
          stream.on('data', (d) => this._out(conn, d));
          stream.stderr.on('data', (d) => this._out(conn, d));
          stream.on('close', () => client.end());
          this.emit('ssh:status', tabId, 'connected', `Terhubung ke ${label}`);
          if (spec.startupCmd && spec.startupCmd.trim()) {
            const runCmd = () => { if (!conn.closed) stream.write(`${spec.startupCmd.replace(/\r?\n/g, '\r')}\r`); };
            if (spec.confirmStartup && conn.sessionId) {
              this.prompt({ kind: 'confirmStartup', tabId, name: spec.name, cmd: spec.startupCmd }).then((r) => {
                if (r && r.accept) { this.store.approveStartup(conn.sessionId); runCmd(); }
              });
            } else setTimeout(runCmd, 400);
          }
          done();
        });
      });

      client.on('error', (err) => {
        const msg = conn.userCancelled ? 'Login dibatalkan' : this._friendlyError(err);
        if (!conn.ready) this._fail(conn, msg, err.level === 'client-authentication' ? 'auth' : 'error');
        else if (this._isCurrent(conn)) this.emit('ssh:status', tabId, 'error', msg);
        done(new Error(msg));
      });

      client.on('close', () => {
        clearTimeout(tcpTimer);
        this._flush(conn);
        if (!conn.closed) {
          conn.closed = true;
          if (conn.log) { conn.log.end(); conn.log = null; }
          const cur = this._isCurrent(conn);
          if (conn.ready) {
            this.store.updateHistory(conn.historyId, { status: 'closed', end: Date.now() });
            if (cur) this.emit('ssh:status', tabId, 'closed', 'Koneksi terputus');
          } else {
            this.store.updateHistory(conn.historyId, { status: 'failed', end: Date.now(), error: 'Koneksi ditutup' });
            if (cur) this.emit('ssh:status', tabId, 'failed', 'Koneksi ditutup oleh server');
          }
        }
        done(new Error('Koneksi ditutup'));
      });

      try {
        client.connect(cfg);
      } catch (e) {
        this._fail(conn, e.message);
        done(e);
      }
    });
  }

  /**
   * Urutan auth: agent -> private key -> password (prompt bila perlu, maks 3x) -> keyboard-interactive.
   * Prompt password baru muncul SETELAH host key diverifikasi.
   */
  _makeAuthHandler(conn, cfg, knownPassword, label) {
    const username = cfg.username;
    const queue = [];
    if (cfg.agent) queue.push({ type: 'agent', username, agent: cfg.agent });
    if (cfg.privateKey) queue.push({ type: 'publickey', username, key: cfg.privateKey, passphrase: cfg.passphrase });
    queue.push('password', 'keyboard-interactive');
    delete cfg.agent;
    delete cfg.privateKey;
    delete cfg.passphrase;

    let pwTries = 0;
    let lastPw = knownPassword;
    const canSave = !!conn.sessionId && this.store.cipher.available();
    const allowed = (methodsLeft, type) => !methodsLeft || methodsLeft.includes(type);

    const askPassword = async (retry) => {
      if (!retry && lastPw) return lastPw;
      const r = await this.prompt({
        kind: 'password', tabId: conn.tabId, canSave,
        title: retry ? `Password salah — coba lagi (${label})` : `Password untuk ${label}`,
      });
      if (!r || r.cancelled) return null;
      if (r.save && conn.sessionId) await this.store.setSecret(conn.sessionId, 'password', r.value);
      lastPw = r.value;
      return r.value;
    };

    return (methodsLeft, _partial, cb) => {
      const next = () => {
        const m = queue.shift();
        if (!m || conn.closed) return cb(false);
        if (typeof m === 'object') {
          return allowed(methodsLeft, 'publickey') ? cb(m) : next();
        }
        if (m === 'password') {
          if (!allowed(methodsLeft, 'password')) return next();
          const retry = pwTries > 0;
          pwTries++;
          askPassword(retry).then((pw) => {
            if (pw == null) { conn.userCancelled = true; return cb(false); }
            if (pwTries < 3) queue.unshift('password'); // boleh coba ulang bila salah
            return cb({ type: 'password', username, password: pw });
          }).catch(() => cb(false));
          return undefined;
        }
        if (m === 'keyboard-interactive') {
          if (!allowed(methodsLeft, 'keyboard-interactive')) return next();
          let usedKnown = false;
          return cb({
            type: 'keyboard-interactive',
            username,
            prompt: async (_name, instructions, _lang, prompts, finish) => {
              try {
                if (!prompts.length) return finish([]);
                if (prompts.length === 1 && /pass(word|code)?/i.test(prompts[0].prompt) && lastPw && !usedKnown) {
                  usedKnown = true;
                  return finish([lastPw]);
                }
                const r = await this.prompt({
                  kind: 'kbdint', tabId: conn.tabId, title: `Autentikasi ${label}`, instructions,
                  prompts: prompts.map((pr) => ({ prompt: pr.prompt, echo: !!pr.echo })),
                });
                if (!r || r.cancelled) { conn.userCancelled = true; return finish([]); }
                return finish(r.values || []);
              } catch { return finish([]); }
            },
          });
        }
        return next();
      };
      next();
    };
  }

  async _applyKey(cfg, spec, secrets, conn) {
    const keyPath = expandHome(spec.keyPath) || this._findDefaultKey();
    if (!keyPath) throw new Error('Private key tidak ditemukan (isi path key di session)');
    let data;
    try { data = fs.readFileSync(keyPath); } catch (e) { throw new Error(`Gagal membaca key ${keyPath}: ${e.code || e.message}`); }
    let passphrase = secrets.passphrase || undefined;
    let parsed = sshUtils.parseKey(data, passphrase);
    if (parsed instanceof Error && /passphrase|encrypted|decrypt/i.test(parsed.message)) {
      const r = await this.prompt({
        kind: 'passphrase', tabId: conn.tabId, title: `Passphrase untuk ${path.basename(keyPath)}`,
        canSave: !!conn.sessionId && this.store.cipher.available(),
      });
      if (!r || r.cancelled) throw new Error('Dibatalkan');
      passphrase = r.value;
      parsed = sshUtils.parseKey(data, passphrase);
      if (parsed instanceof Error) throw new Error('Passphrase salah');
      if (r.save && conn.sessionId) await this.store.setSecret(conn.sessionId, 'passphrase', passphrase);
    } else if (parsed instanceof Error) {
      throw new Error(`Format key tidak didukung: ${parsed.message}`);
    }
    cfg.privateKey = data;
    if (passphrase) cfg.passphrase = passphrase;
  }

  _findDefaultKey() {
    for (const n of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
      const p = path.join(os.homedir(), '.ssh', n);
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  _applyDefaultKey(cfg) {
    const p = this._findDefaultKey();
    if (!p) return;
    try {
      const data = fs.readFileSync(p);
      const parsed = sshUtils.parseKey(data);
      if (!(parsed instanceof Error)) cfg.privateKey = data; // key terenkripsi dilewati di mode auto
    } catch { /* ignore */ }
  }

  async _verifyHost(host, port, keyBuf) {
    const hostport = `${host}:${port}`;
    const { fingerprint: fp, keyType } = fingerprint(keyBuf);
    const known = this.store.getKnownHost(hostport);
    if (known && known.fingerprint === fp) return true;
    const r = await this.prompt({
      kind: 'hostkey', host, port, keyType, fingerprint: fp,
      changed: !!known, oldFingerprint: known ? known.fingerprint : null,
    });
    if (r && r.accept) {
      this.store.setKnownHost(hostport, { fingerprint: fp, keyType });
      return true;
    }
    return false;
  }

  _friendlyError(err) {
    const m = err && err.message ? err.message : String(err);
    if (err && err.level === 'client-authentication') return 'Autentikasi gagal (username/password/key salah)';
    if (/ECONNREFUSED/.test(m)) return 'Koneksi ditolak (port SSH tertutup?)';
    if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'Host tidak ditemukan (cek DNS / nama host)';
    if (/ETIMEDOUT|Timed out/i.test(m)) return 'Timeout saat menghubungkan';
    if (/EHOSTUNREACH/.test(m)) return 'No route to host';
    if (/host.*verif|Host denied/i.test(m)) return 'Host key ditolak';
    return m;
  }

  _fail(conn, msg, code = 'error') {
    if (conn.closed) return;
    conn.closed = true;
    this.store.updateHistory(conn.historyId, { status: 'failed', end: Date.now(), error: msg });
    if (this._isCurrent(conn)) this.emit('ssh:status', conn.tabId, code === 'auth' ? 'auth-failed' : 'failed', msg);
  }

  // --------------------------------------------------------------- terminal
  _out(conn, chunk) {
    const text = conn.decoder.write(chunk);
    if (!text) return;
    if (conn.log) conn.log.write(text.replace(ANSI_RE, ''));
    conn.outBuf += text;
    if (!conn.flushTimer) conn.flushTimer = setTimeout(() => this._flush(conn), 8);
  }

  _isCurrent(conn) {
    const cur = this.conns.get(conn.tabId);
    return !cur || cur === conn;
  }

  _flush(conn) {
    if (conn.flushTimer) { clearTimeout(conn.flushTimer); conn.flushTimer = null; }
    if (conn.outBuf && !this._isCurrent(conn)) { conn.outBuf = ''; return; }
    if (conn.outBuf) {
      const data = conn.outBuf;
      conn.outBuf = '';
      this.emit('ssh:data', conn.tabId, data);
    }
  }

  _openLog(conn) {
    try {
      fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
      const safe = (conn.spec.name || conn.spec.host).replace(/[^\w.@-]+/g, '_').slice(0, 60);
      const file = path.join(this.logDir, `${safe}_${stamp()}.log`);
      conn.log = fs.createWriteStream(file, { flags: 'a', mode: 0o600 });
      conn.log.write(`# SSH Deck log — ${conn.spec.username}@${conn.spec.host}:${conn.spec.port} — ${new Date().toString()}\n`);
      this.store.updateHistory(conn.historyId, { logFile: file });
    } catch (e) {
      this.emit('ssh:status', conn.tabId, 'warn', `Gagal membuat file log: ${e.message}`);
    }
  }

  write(tabId, data) {
    const c = this.conns.get(tabId);
    if (c && c.stream && !c.closed) c.stream.write(data);
  }

  resize(tabId, cols, rows) {
    const c = this.conns.get(tabId);
    if (c && c.stream && !c.closed && cols > 0 && rows > 0) c.stream.setWindow(rows, cols, 0, 0);
  }

  disconnect(tabId, silent = false) {
    const c = this.conns.get(tabId);
    if (!c) return;
    if (silent) c.closed = true;
    if (c.log) { c.log.end(); c.log = null; }
    if (c.ready && silent) this.store.updateHistory(c.historyId, { status: 'closed', end: Date.now() });
    try { c.client.end(); } catch { /* ignore */ }
    this.conns.delete(tabId);
  }

  disconnectAll() {
    for (const id of [...this.conns.keys()]) this.disconnect(id, true);
  }

  // ------------------------------------------------------------------- SFTP
  _getSftp(tabId) {
    const c = this.conns.get(tabId);
    if (!c || !c.ready || c.closed) return Promise.reject(new Error('Tidak terhubung'));
    if (c.sftp) return Promise.resolve(c.sftp);
    if (c.sftpPending) return c.sftpPending;
    c.sftpPending = new Promise((resolve, reject) => {
      c.client.sftp((err, sftp) => {
        c.sftpPending = null;
        if (err) return reject(new Error(`SFTP tidak tersedia: ${err.message}`));
        c.sftp = sftp;
        sftp.on('close', () => { c.sftp = null; });
        resolve(sftp);
      });
    });
    return c.sftpPending;
  }

  _p(fn) {
    return new Promise((resolve, reject) => fn((err, res) => (err ? reject(err) : resolve(res))));
  }

  async sftpRealpath(tabId, p) {
    const sftp = await this._getSftp(tabId);
    return this._p((cb) => sftp.realpath(p || '.', cb));
  }

  async sftpList(tabId, dir) {
    const sftp = await this._getSftp(tabId);
    const real = await this._p((cb) => sftp.realpath(dir || '.', cb));
    const items = await this._p((cb) => sftp.readdir(real, cb));
    const out = items
      .filter((it) => it.filename !== '.' && it.filename !== '..')
      .map((it) => {
        const mode = it.attrs.mode || 0;
        const type = mode & 0o170000;
        return {
          name: it.filename,
          size: it.attrs.size || 0,
          mtime: (it.attrs.mtime || 0) * 1000,
          isDir: type === 0o040000,
          isLink: type === 0o120000,
          perms: permString(mode),
          uid: it.attrs.uid,
          gid: it.attrs.gid,
        };
      });
    // symlink: cek target apakah folder
    await Promise.all(out.filter((x) => x.isLink).map(async (x) => {
      try {
        const st = await this._p((cb) => sftp.stat(rjoin(real, x.name), cb));
        x.isDir = st.isDirectory();
      } catch { /* link rusak */ }
    }));
    out.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    return { path: real, items: out };
  }

  async sftpMkdir(tabId, p) {
    const sftp = await this._getSftp(tabId);
    await this._p((cb) => sftp.mkdir(p, cb));
  }

  async sftpRename(tabId, from, to) {
    const sftp = await this._getSftp(tabId);
    await this._p((cb) => sftp.rename(from, to, cb));
  }

  async sftpDelete(tabId, entries) {
    const sftp = await this._getSftp(tabId);
    const rm = async (p, isDir) => {
      if (!isDir) return this._p((cb) => sftp.unlink(p, cb));
      const list = await this._p((cb) => sftp.readdir(p, cb));
      for (const it of list) {
        if (it.filename === '.' || it.filename === '..') continue;
        const t = (it.attrs.mode || 0) & 0o170000;
        await rm(rjoin(p, it.filename), t === 0o040000);
      }
      return this._p((cb) => sftp.rmdir(p, cb));
    };
    for (const e of entries) await rm(e.path, e.isDir && !e.isLink);
  }

  async sftpChmod(tabId, p, mode) {
    const sftp = await this._getSftp(tabId);
    await this._p((cb) => sftp.chmod(p, mode, cb));
  }

  _transfer(tabId, direction, name) {
    const t = { id: `t${++this.transferSeq}`, tabId, direction, name, transferred: 0, total: 0, state: 'running', files: 0 };
    let last = 0;
    t.update = (force) => {
      const now = Date.now();
      if (!force && now - last < 150) return;
      last = now;
      const { update, ...pub } = t;
      this.emit('transfer:progress', pub);
    };
    return t;
  }

  /** Upload file/folder lokal ke folder remote. */
  async sftpUpload(tabId, localPaths, remoteDir) {
    const sftp = await this._getSftp(tabId);
    const results = [];
    for (const lp of localPaths) {
      const base = path.basename(lp);
      const t = this._transfer(tabId, 'up', base);
      try {
        // hitung total
        const files = [];
        let skipped = 0;
        const walk = (p, rp, depth, top) => {
          if (depth > MAX_DEPTH) { skipped++; return; }
          const ls = fs.lstatSync(p);
          if (ls.isSymbolicLink() && !top) { skipped++; return; } // symlink di dalam folder dilewati
          const st = ls.isSymbolicLink() ? fs.statSync(p) : ls;
          if (st.isDirectory()) {
            files.push({ dir: true, rp });
            for (const n of fs.readdirSync(p)) walk(path.join(p, n), rjoin(rp, n), depth + 1, false);
          } else if (st.isFile()) {
            files.push({ dir: false, lp: p, rp, size: st.size });
            t.total += st.size;
          } else skipped++;
        };
        walk(lp, rjoin(remoteDir, base), 0, true);
        t.skipped = skipped;
        t.update(true);
        let doneBytes = 0;
        for (const f of files) {
          if (f.dir) {
            await this._p((cb) => sftp.mkdir(f.rp, cb)).catch(() => {});
            continue;
          }
          await this._p((cb) => sftp.fastPut(f.lp, f.rp, {
            step: (sent) => { t.transferred = doneBytes + sent; t.update(); },
          }, cb));
          doneBytes += f.size;
          t.transferred = doneBytes;
          t.files++;
        }
        t.state = 'done';
        t.update(true);
        results.push({ name: base, ok: true });
      } catch (e) {
        t.state = 'error';
        t.error = e.message;
        t.update(true);
        results.push({ name: base, ok: false, error: e.message });
      }
    }
    return results;
  }

  /** Download file/folder remote ke folder lokal. */
  async sftpDownload(tabId, entries, localDir) {
    const sftp = await this._getSftp(tabId);
    const results = [];
    for (const e of entries) {
      const base = safeRemoteName(e.path.split('/').filter(Boolean).pop()) || 'download';
      const t = this._transfer(tabId, 'down', base);
      try {
        const files = [];
        const target = uniqueLocalPath(path.join(localDir, localName(base)));
        // Windows & macOS: nama file tidak case-sensitive dan nama bisa sama setelah disanitasi → beri akhiran (1), (2) …
        const used = new Set([target.toLowerCase()]);
        const claim = (lp) => {
          let p = lp;
          for (let i = 1; used.has(p.toLowerCase()) && i < 10000; i++) {
            const { dir, name, ext } = path.parse(lp);
            p = path.join(dir, `${name} (${i})${ext}`);
          }
          used.add(p.toLowerCase());
          return p;
        };
        let skipped = 0;
        // Item yang dipilih user boleh berupa symlink (diikuti sekali); isi folder tidak mengikuti symlink.
        const walk = async (rp, lp, kind, depth) => {
          if (depth > MAX_DEPTH) { skipped++; return; }
          if (!insideDir(target, lp)) throw new Error('Nama file dari server tidak aman (path traversal)');
          if (kind === 'top') {
            const st = await this._p((cb) => sftp.stat(rp, cb));
            if (st.isDirectory()) return walk(rp, lp, 'dir', depth);
            files.push({ dir: false, rp, lp, size: st.size });
            t.total += st.size;
            return undefined;
          }
          if (kind === 'file') {
            const st = await this._p((cb) => sftp.stat(rp, cb));
            files.push({ dir: false, rp, lp, size: st.size });
            t.total += st.size;
            return undefined;
          }
          files.push({ dir: true, lp });
          const list = await this._p((cb) => sftp.readdir(rp, cb));
          for (const it of list) {
            const name = safeRemoteName(it.filename);
            if (!name) { if (it.filename !== '.' && it.filename !== '..') skipped++; continue; }
            const ty = (it.attrs.mode || 0) & 0o170000;
            if (ty === 0o120000) { skipped++; continue; } // symlink di dalam folder: dilewati
            if (ty !== 0o040000 && ty !== 0o100000) { skipped++; continue; } // device, socket, dll.
            await walk(rjoin(rp, name), claim(path.join(lp, localName(name))), ty === 0o040000 ? 'dir' : 'file', depth + 1);
          }
          return undefined;
        };
        await walk(e.path, target, e.isDir ? 'dir' : 'top', 0);
        t.skipped = skipped;
        t.update(true);
        let doneBytes = 0;
        for (const f of files) {
          if (!insideDir(target, f.lp)) throw new Error('Path tujuan tidak aman');
          if (f.dir) { fs.mkdirSync(f.lp, { recursive: true }); continue; }
          fs.mkdirSync(path.dirname(f.lp), { recursive: true });
          await this._p((cb) => sftp.fastGet(f.rp, f.lp, {
            step: (got) => { t.transferred = doneBytes + got; t.update(); },
          }, cb));
          doneBytes += f.size;
          t.transferred = doneBytes;
          t.files++;
        }
        t.state = 'done';
        t.localPath = target;
        t.update(true);
        results.push({ name: base, ok: true, localPath: target, skipped });
      } catch (err) {
        t.state = 'error';
        t.error = err.message;
        t.update(true);
        results.push({ name: base, ok: false, error: err.message });
      }
    }
    return results;
  }
}

module.exports = { SshManager, fingerprint, permString, expandHome, agentPath, localName, WIN_OPENSSH_AGENT, stamp, ANSI_RE, safeRemoteName, insideDir };
