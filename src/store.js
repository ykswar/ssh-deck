'use strict';
// Penyimpanan data aplikasi: session, group, history, settings, known hosts.
// Password & passphrase TIDAK pernah disimpan plaintext: dienkripsi lewat
// `cipher` (di main process = Electron safeStorage, kuncinya di macOS Keychain).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_SETTINGS = {
  theme: 'system',            // salah satu THEMES
  fontSize: 13,
  fontFamily: process.platform === 'win32'
    ? '"Cascadia Mono", Consolas, "Courier New", monospace'
    : 'Menlo, Monaco, "SF Mono", Consolas, monospace',
  scrollback: 10000,
  copyOnSelect: true,
  rightClickPaste: true,
  keepaliveSec: 30,
  logAll: false,
  confirmClose: true,
  historyLimit: 500,
  sidebarWidth: 270,
  sftpPanelDefault: true,
  rdpEngine: 'iron',          // RDP di dalam tab: iron (tanpa Docker) | guac (guacd di Docker)
  guacdHost: '127.0.0.1',     // guacd (Apache Guacamole) untuk RDP di dalam app
  guacdPort: 4822,
  guacdDocker: true,          // guacd jalan di Docker: target localhost → host.docker.internal
  rdpHiDpi: true,             // kirim resolusi Retina (lebih tajam, bandwidth lebih besar)
};

const THEMES = ['system', 'dark', 'light', 'samudra', 'hutan', 'senja', 'fosfor', 'kertas'];
const LIGHT_THEMES = ['light', 'kertas'];
const uid = () => crypto.randomUUID();
// Buang karakter kontrol (CR/LF, ESC, dll.) dari field satu baris.
const line = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim();
const multiline = (v) => String(v ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
const HOST_RE = /^[A-Za-z0-9._\-:%\[\]]+$/;

class Store {
  /**
   * @param {string} dir  folder data (userData)
   * @param {{available:()=>boolean, encrypt:(s:string)=>string, decrypt:(s:string)=>string}} cipher
   */
  constructor(dir, cipher) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.cipher = cipher;
    this.data = this._load();
    this._fixStaleHistory();
  }

  // Entri yang masih "connected/connecting" dari sesi app sebelumnya = sudah tidak aktif.
  _fixStaleHistory() {
    let changed = false;
    for (const h of this.data.history) {
      if (h.status === 'connected' || h.status === 'connecting') {
        h.status = h.status === 'connected' ? 'closed' : 'failed';
        if (!h.end) h.end = null;
        changed = true;
      }
    }
    if (changed) { try { this.save(); } catch { /* ignore */ } }
  }

  _default() {
    return { version: 1, groups: [], sessions: [], history: [], knownHosts: {}, settings: { ...DEFAULT_SETTINGS } };
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const d = this._default();
      return {
        ...d,
        ...raw,
        groups: Array.isArray(raw.groups) ? raw.groups : [],
        sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
        history: Array.isArray(raw.history) ? raw.history : [],
        knownHosts: raw.knownHosts && typeof raw.knownHosts === 'object' ? raw.knownHosts : {},
        settings: { ...d.settings, ...(raw.settings || {}) },
      };
    } catch (e) {
      if (fs.existsSync(this.file)) {
        // File rusak: simpan cadangan, jangan ditimpa diam-diam.
        try { fs.copyFileSync(this.file, `${this.file}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      }
      return this._default();
    }
  }

  save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  // ---------- state untuk renderer (tanpa secret) ----------
  publicSession(s) {
    const { encPassword, encPassphrase, ...rest } = s;
    return { ...rest, hasPassword: !!encPassword, hasPassphrase: !!encPassphrase };
  }

  publicState() {
    return {
      groups: this.data.groups,
      sessions: this.data.sessions.map((s) => this.publicSession(s)),
      history: this.data.history,
      settings: this.data.settings,
      knownHostsCount: Object.keys(this.data.knownHosts).length,
      encryptionAvailable: this.cipher.available(),
    };
  }

  // ---------- sessions ----------
  getSession(id) {
    return this.data.sessions.find((s) => s.id === id) || null;
  }

  _clean(input) {
    const common = {
      groupId: input.groupId && this.data.groups.some((g) => g.id === input.groupId) ? input.groupId : null,
      logging: !!input.logging,
      color: /^#[0-9a-fA-F]{3,8}$/.test(String(input.color || '')) ? String(input.color) : '',
      notes: multiline(input.notes).slice(0, 4000),
    };
    if (input.type === 'serial') {
      const baud = parseInt(input.baudRate, 10);
      if (!(baud >= 50 && baud <= 4000000)) throw new Error('Baud rate tidak valid');
      const portName = line(input.portName);
      return {
        ...common,
        type: 'serial',
        name: line(input.name) || portName || 'Console',
        host: '', port: 22, username: '', authType: 'password', keyPath: '', savePassword: false, startupCmd: '',
        portName,
        baudRate: baud,
        dataBits: [5, 6, 7, 8].includes(+input.dataBits) ? +input.dataBits : 8,
        parity: ['none', 'even', 'odd'].includes(input.parity) ? input.parity : 'none',
        stopBits: +input.stopBits === 2 ? 2 : 1,
        flowControl: input.flowControl === 'hardware' ? 'hardware' : 'none',
        bsCtrlH: !!input.bsCtrlH,
      };
    }
    if (input.type === 'rdp') {
      const host = line(input.host);
      const port = parseInt(input.port, 10) || 3389;
      if (!host) throw new Error('Host wajib diisi');
      if (!HOST_RE.test(host)) throw new Error('Host mengandung karakter tidak valid');
      if (!(port >= 1 && port <= 65535)) throw new Error('Port harus 1–65535');
      const gateway = line(input.gateway);
      if (gateway && !HOST_RE.test(gateway)) throw new Error('RD Gateway mengandung karakter tidak valid');
      const SIZES = ['fullscreen', '1280x720', '1280x800', '1440x900', '1600x900', '1920x1080', '2560x1440'];
      return {
        ...common,
        type: 'rdp',
        name: line(input.name) || host,
        host,
        port,
        username: line(input.username),
        domain: line(input.domain),
        authType: 'password',
        keyPath: '',
        savePassword: !!input.savePassword,
        startupCmd: '',
        screen: SIZES.includes(input.screen) ? input.screen : 'fullscreen',
        multimon: !!input.multimon,
        clipboard: input.clipboard !== false,
        audio: ['local', 'remote', 'off'].includes(input.audio) ? input.audio : 'local',
        adminSession: !!input.adminSession,
        gateway,
        rdpMode: input.rdpMode === 'external' ? 'external' : 'embedded',
        security: ['any', 'nla', 'tls', 'rdp'].includes(input.security) ? input.security : 'any',
        // tofu: percayai sertifikat saat pertama connect lalu verifikasi (guacd ≥ 1.6) · ignore · strict (wajib valid CA)
        certMode: ['tofu', 'ignore', 'strict'].includes(input.certMode) ? input.certMode : input.ignoreCert === false ? 'strict' : 'tofu',
      };
    }
    const port = parseInt(input.port, 10);
    const authType = ['password', 'key', 'agent'].includes(input.authType) ? input.authType : 'password';
    const host = line(input.host);
    if (!host) throw new Error('Host wajib diisi');
    if (!HOST_RE.test(host)) throw new Error('Host mengandung karakter tidak valid');
    if (!(port >= 1 && port <= 65535)) throw new Error('Port harus 1–65535');
    return {
      ...common,
      type: 'ssh',
      name: line(input.name) || `${line(input.username) ? line(input.username) + '@' : ''}${host}`,
      host,
      port,
      username: line(input.username),
      authType,
      keyPath: line(input.keyPath),
      savePassword: !!input.savePassword,
      startupCmd: multiline(input.startupCmd).slice(0, 2000),
    };
  }

  /**
   * @param {object} input field session dari form
   * @param {{password?:string, passphrase?:string}} secrets password baru (kosong = pakai yang lama)
   */
  // Enkripsi lewat cipher (bisa sync atau async) — semua method yang menyentuh rahasia async.
  async upsertSession(input, secrets = {}) {
    const clean = this._clean(input);
    let s = input.id ? this.getSession(input.id) : null;
    if (!s) {
      s = { id: uid(), created: Date.now() };
      this.data.sessions.push(s);
    }
    Object.assign(s, clean, { updated: Date.now() });
    delete s.confirmStartup; // user sudah melihat isi session di dialog

    const canEncrypt = this.cipher.available();
    if (!s.savePassword) {
      delete s.encPassword;
      delete s.encPassphrase;
    } else {
      const enc = async (v) => { try { return await this.cipher.encrypt(v); } catch { return null; } };
      if (secrets.password && canEncrypt) { const e = await enc(secrets.password); if (e) s.encPassword = e; }
      if (secrets.passphrase && canEncrypt) { const e = await enc(secrets.passphrase); if (e) s.encPassphrase = e; }
      if (s.authType !== 'password') delete s.encPassword;
      if (s.authType !== 'key') delete s.encPassphrase;
    }
    this.save();
    return this.publicSession(s);
  }

  async setSecret(id, field, value) {
    if (!this.getSession(id) || !value || !this.cipher.available()) return false;
    let e;
    try { e = await this.cipher.encrypt(value); } catch { return false; }
    const s = this.getSession(id); // bisa terhapus selama menunggu Keychain
    if (!s) return false;
    s.savePassword = true;
    s[field === 'passphrase' ? 'encPassphrase' : 'encPassword'] = e;
    this.save();
    return true;
  }

  clearSecret(id, field) {
    const s = this.getSession(id);
    if (!s) return;
    delete s[field === 'passphrase' ? 'encPassphrase' : 'encPassword'];
    this.save();
  }

  async getSecrets(id) {
    const s = this.getSession(id);
    const out = { password: '', passphrase: '' };
    if (!s) return out;
    try { if (s.encPassword) out.password = await this.cipher.decrypt(s.encPassword); } catch { /* key keychain berubah */ }
    try { if (s.encPassphrase) out.passphrase = await this.cipher.decrypt(s.encPassphrase); } catch { /* ignore */ }
    return out;
  }

  duplicateSession(id) {
    const s = this.getSession(id);
    if (!s) throw new Error('Session tidak ditemukan');
    const copy = { ...s, id: uid(), name: `${s.name} (copy)`, created: Date.now(), updated: Date.now() };
    this.data.sessions.push(copy);
    this.save();
    return this.publicSession(copy);
  }

  moveSession(id, groupId) {
    const s = this.getSession(id);
    if (!s) return;
    s.groupId = groupId && this.data.groups.some((g) => g.id === groupId) ? groupId : null;
    this.save();
  }

  deleteSession(id) {
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    this.save();
  }

  approveStartup(id) {
    const s = this.getSession(id);
    if (s && s.confirmStartup) { delete s.confirmStartup; this.save(); }
  }

  touchSession(id) {
    const s = this.getSession(id);
    if (s) { s.lastUsed = Date.now(); this.save(); }
  }

  // ---------- groups ----------
  upsertGroup(input) {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('Nama group wajib diisi');
    let g = input.id ? this.data.groups.find((x) => x.id === input.id) : null;
    if (!g) {
      g = { id: uid(), collapsed: false };
      this.data.groups.push(g);
    }
    g.name = name;
    if (typeof input.collapsed === 'boolean') g.collapsed = input.collapsed;
    this.data.groups.sort((a, b) => a.name.localeCompare(b.name));
    this.save();
    return g;
  }

  setGroupCollapsed(id, collapsed) {
    const g = this.data.groups.find((x) => x.id === id);
    if (g) { g.collapsed = !!collapsed; this.save(); }
  }

  /** Hapus group. deleteSessions=false → session dipindah ke "Tanpa group". */
  deleteGroup(id, deleteSessions = false) {
    this.data.groups = this.data.groups.filter((g) => g.id !== id);
    if (deleteSessions) this.data.sessions = this.data.sessions.filter((s) => s.groupId !== id);
    else this.data.sessions.forEach((s) => { if (s.groupId === id) s.groupId = null; });
    this.save();
  }

  // ---------- settings ----------
  updateSettings(patch) {
    const s = this.data.settings;
    for (const [k, v] of Object.entries(patch || {})) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      const def = DEFAULT_SETTINGS[k];
      if (typeof def === 'number') {
        const n = Number(v);
        if (Number.isFinite(n)) s[k] = n;
      } else if (typeof def === 'boolean') s[k] = !!v;
      else s[k] = String(v);
    }
    s.fontSize = Math.min(32, Math.max(8, s.fontSize));
    s.scrollback = Math.min(200000, Math.max(500, s.scrollback));
    s.keepaliveSec = Math.min(600, Math.max(0, s.keepaliveSec));
    s.historyLimit = Math.min(5000, Math.max(10, s.historyLimit));
    s.guacdPort = Math.min(65535, Math.max(1, Math.round(s.guacdPort) || 4822));
    if (!['iron', 'guac'].includes(s.rdpEngine)) s.rdpEngine = 'iron';
    s.guacdHost = line(s.guacdHost);
    if (!s.guacdHost || !HOST_RE.test(s.guacdHost)) s.guacdHost = DEFAULT_SETTINGS.guacdHost;
    if (!THEMES.includes(s.theme)) s.theme = 'system';
    this.save();
    return s;
  }

  // ---------- history ----------
  addHistory(entry) {
    const h = { id: uid(), start: Date.now(), status: 'connecting', ...entry };
    this.data.history.unshift(h);
    const lim = this.data.settings.historyLimit || 500;
    if (this.data.history.length > lim) this.data.history.length = lim;
    this.save();
    return h;
  }

  updateHistory(id, patch) {
    const h = this.data.history.find((x) => x.id === id);
    if (h) { Object.assign(h, patch); this.save(); }
    return h;
  }

  clearHistory() {
    this.data.history = [];
    this.save();
  }

  // ---------- known hosts ----------
  getKnownHost(hostport) { return this.data.knownHosts[hostport] || null; }

  setKnownHost(hostport, info) {
    this.data.knownHosts[hostport] = { ...info, added: Date.now() };
    this.save();
  }

  clearKnownHosts() {
    this.data.knownHosts = {};
    this.save();
  }

  // ---------- import / export (tanpa password) ----------
  exportData() {
    return {
      app: 'ssh-deck',
      version: 1,
      exported: new Date().toISOString(),
      groups: this.data.groups.map(({ id, name }) => ({ id, name })),
      sessions: this.data.sessions.map((s) => {
        const { encPassword, encPassphrase, lastUsed, ...rest } = s;
        return { ...rest, savePassword: false };
      }),
    };
  }

  importData(obj) {
    if (!obj || !Array.isArray(obj.sessions)) throw new Error('Format file tidak dikenali');
    const groupMap = new Map();
    for (const g of obj.groups || []) {
      const name = String(g.name || '').trim();
      if (!name) continue;
      let existing = this.data.groups.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!existing) {
        existing = { id: uid(), name, collapsed: false };
        this.data.groups.push(existing);
      }
      groupMap.set(g.id, existing.id);
    }
    let count = 0;
    for (const raw of obj.sessions) {
      try {
        const clean = this._clean({ ...raw, groupId: groupMap.get(raw.groupId) || null });
        clean.groupId = groupMap.get(raw.groupId) || null;
        clean.savePassword = false;
        // startup command dari file orang lain wajib dikonfirmasi sebelum dijalankan pertama kali
        if (clean.startupCmd && clean.startupCmd.trim()) clean.confirmStartup = true;
        this.data.sessions.push({ id: uid(), created: Date.now(), ...clean });
        count++;
      } catch { /* lewati entri invalid */ }
    }
    this.data.groups.sort((a, b) => a.name.localeCompare(b.name));
    this.save();
    return count;
  }
}

module.exports = { Store, DEFAULT_SETTINGS, LIGHT_THEMES };
