'use strict';
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const {
  app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage, nativeTheme, clipboard,
} = require('electron');
const { Store, LIGHT_THEMES } = require('./store');
const { SshManager, stamp, ANSI_RE, localName } = require('./sshManager');
const { GuacManager, startGuacdDocker, dockerCommand, findDocker } = require('./guacManager');
const { IronManager } = require('./ironManager');

let win = null;
let store = null;
let ssh = null;
let guac = null;
let iron = null;
const pending = new Map(); // prompt reqId -> resolve
let promptSeq = 0;

// ---- platform
// UI_PLATFORM menentukan tampilan & shortcut. SSHDECK_FORCE_PLATFORM hanya untuk tes di mesin dev
// (diabaikan di app yang sudah dipaket). Operasi OS (port serial, buka app, Docker) memakai platform asli.
const OS = process.platform;
const UI_PLATFORM = !app.isPackaged && ['darwin', 'win32', 'linux'].includes(process.env.SSHDECK_FORCE_PLATFORM)
  ? process.env.SSHDECK_FORCE_PLATFORM : OS;
const isMac = OS === 'darwin';
const isWin = OS === 'win32';
const uiMac = UI_PLATFORM === 'darwin';
const uiWin = UI_PLATFORM === 'win32';

// Mode uji otomatis (CI): app dibuka dengan profil sementara, dicek, lalu keluar dengan exit code.
const SMOKE = process.argv.includes('--smoke-test');
if (SMOKE) app.setPath('userData', path.join(os.tmpdir(), `sshdeck-smoke-${process.pid}`));

// ---- serial console (Web Serial API di renderer, pemilihan port di sini)
let preferredPort = '';
let lastPicked = null;
const baseName = (p) => String(p || '').split('/').pop();
const isNoisePort = (p) => /Bluetooth|debug-console|wlan-debug/i.test(`${p.portName || ''} ${p.displayName || ''}`);

const seenPorts = new Set(); // nama port yang pernah terlihat lewat Web Serial (mis. COM3 di Windows)
const comSort = (a, b) => (parseInt(a.slice(3), 10) || 0) - (parseInt(b.slice(3), 10) || 0) || a.localeCompare(b);
// Windows: daftar port COM dari registry (HARDWARE\DEVICEMAP\SERIALCOMM), memakai reg.exe bawaan Windows.
function listWindowsComPorts() {
  return new Promise((resolve) => {
    const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    execFile(fs.existsSync(reg) ? reg : 'reg.exe', ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      const found = new Set(seenPorts);
      if (!err) for (const m of String(stdout).matchAll(/REG_SZ\s+(COM\d+)\s*$/gim)) found.add(m[1].toUpperCase());
      resolve([...found].sort(comSort));
    });
  });
}
function listSerialDevices() {
  if (isWin) return listWindowsComPorts();
  try {
    if (isMac) return fs.readdirSync('/dev').filter((n) => n.startsWith('cu.') && !/Bluetooth|debug-console|wlan/i.test(n)).sort();
    if (process.platform === 'linux') return fs.readdirSync('/dev').filter((n) => /^tty(USB|ACM)\d+$/.test(n)).sort();
  } catch { /* ignore */ }
  return [];
}

let serialReady = false;
function setupSerial(ses) {
  if (serialReady) return;
  serialReady = true;
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'serial');
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');
  ses.on('select-serial-port', async (event, portList, _wc, callback) => {
    event.preventDefault();
    const ports = portList.filter((p) => !isNoisePort(p));
    const pref = baseName(preferredPort);
    preferredPort = '';
    let chosen = pref
      ? ports.find((p) => baseName(p.portName) === pref || (p.displayName || '') === pref) || null
      : null;
    if (!chosen) {
      const r = await prompt({
        kind: 'serialPick',
        missing: pref || '',
        ports: ports.map((p) => ({
          portId: p.portId, portName: baseName(p.portName), displayName: p.displayName || '',
          vendorId: p.vendorId || '', productId: p.productId || '', serialNumber: p.serialNumber || '',
        })),
      });
      chosen = r && r.portId ? ports.find((p) => p.portId === r.portId) || null : null;
    }
    for (const p of portList) if (p.portName && !isNoisePort(p)) seenPorts.add(baseName(p.portName));
    lastPicked = chosen ? { portName: baseName(chosen.portName), displayName: chosen.displayName || '' } : null;
    callback(chosen ? chosen.portId : '');
  });
}

// ---- RDP: buat file .rdp lalu buka di Microsoft Windows App
const net = require('net');
const { execFile } = require('child_process');
const MSTSC = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mstsc.exe');
const RDP_APPS = ['/Applications/Windows App.app', '/Applications/Microsoft Remote Desktop.app'];
const findRdpApp = () => (isMac ? RDP_APPS.find((p) => fs.existsSync(p)) || null : null);

function tcpCheck(host, port, ms = 5000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (r) => { sock.destroy(); resolve(r); };
    sock.setTimeout(ms, () => done({ ok: false, error: `Timeout: ${host}:${port} tidak menjawab` }));
    sock.once('connect', () => done({ ok: true }));
    sock.once('error', (e) => done({
      ok: false,
      error: e.code === 'ECONNREFUSED' ? `Port ${port} ditolak (RDP tidak aktif?)`
        : e.code === 'ENOTFOUND' ? 'Host tidak ditemukan (cek DNS)'
          : e.code === 'EHOSTUNREACH' ? 'No route to host' : e.message,
    }));
  });
}

function rdpFileContent(spec) {
  // Pertahanan berlapis: tiap nilai satu baris, tanpa karakter kontrol (cegah injeksi setting .rdp).
  const one = (v) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, '');
  const s = { ...spec, host: one(spec.host), username: one(spec.username), domain: one(spec.domain), gateway: one(spec.gateway) };
  const user = s.username ? (s.domain ? `${s.domain}\\${s.username}` : s.username) : '';
  const full = s.screen === 'fullscreen';
  const [w, hgt] = full ? [1920, 1080] : s.screen.split('x').map(Number);
  const lines = [
    `full address:s:${s.host}${s.port && s.port !== 3389 ? `:${s.port}` : ''}`,
    user ? `username:s:${user}` : null,
    `screen mode id:i:${full ? 2 : 1}`,
    `desktopwidth:i:${w}`,
    `desktopheight:i:${hgt}`,
    `use multimon:i:${s.multimon ? 1 : 0}`,
    'dynamic resolution:i:1',
    'smart sizing:i:1',
    `redirectclipboard:i:${s.clipboard === false ? 0 : 1}`,
    `audiomode:i:${s.audio === 'remote' ? 1 : s.audio === 'off' ? 2 : 0}`,
    `administrative session:i:${s.adminSession ? 1 : 0}`,
    'authentication level:i:2',
    'prompt for credentials:i:0',
  ];
  if (s.gateway) lines.push(`gatewayhostname:s:${s.gateway}`, 'gatewayusagemethod:i:1', 'gatewayprofileusagemethod:i:1', 'gatewaycredentialssource:i:4');
  return `${lines.filter(Boolean).join('\r\n')}\r\n`;
}

let clipTimer = null;
function copySecretTemporarily(text, seconds = 30) {
  clipboard.writeText(text);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(() => { if (clipboard.readText() === text) clipboard.clear(); }, seconds * 1000);
}

// ---- log file untuk sesi console
const serialLogs = new Map();
let logSeq = 0;
const logDir = () => path.join(app.getPath('userData'), 'logs');

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function prompt(req) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) return resolve(null);
    const reqId = `p${++promptSeq}`;
    const timer = setTimeout(() => { pending.delete(reqId); resolve(null); }, 10 * 60 * 1000);
    pending.set(reqId, (val) => { clearTimeout(timer); resolve(val); });
    send('prompt:request', { reqId, ...req });
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

function applyTheme() {
  const t = store.data.settings.theme || 'system';
  nativeTheme.themeSource = t === 'system' ? 'system' : LIGHT_THEMES.includes(t) ? 'light' : 'dark';
}

// Mac: tombol jendela bawaan di kiri. Windows: title bar sendiri + tombol jendela Windows (overlay) di kanan.
const overlayColors = (dark) => (dark
  ? { color: '#12161c', symbolColor: '#a7b1be', height: 46 }
  : { color: '#eceef2', symbolColor: '#444d59', height: 46 });
function chromeOptions() {
  if (uiMac) return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 } };
  if (uiWin) return { titleBarStyle: 'hidden', titleBarOverlay: overlayColors(nativeTheme.shouldUseDarkColors) };
  return {};
}

// ---- rekaman video: potongan dari renderer ditulis ke file sementara di userData/recordings
const recs = new Map(); // id → {file, fd, ext, size}
const recDir = () => path.join(app.getPath('userData'), 'recordings');
function recClose(r) { if (r.fd != null) { try { fs.closeSync(r.fd); } catch { /* ignore */ } r.fd = null; } }
function recDrop(id) {
  const r = recs.get(id);
  if (!r) return;
  recClose(r);
  recs.delete(id);
  try { fs.unlinkSync(r.file); } catch { /* ignore */ }
  recThrottle();
}
// Saat merekam, timer renderer tidak boleh diperlambat walau jendela tertutup app lain.
function recThrottle() {
  if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(![...recs.values()].some((r) => r.fd != null));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 900,
    minHeight: 560,
    title: 'SSH Deck',
    ...chromeOptions(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1216' : '#f6f7f9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: [`--sshdeck-platform=${UI_PLATFORM}`],
    },
  });
  setupSerial(win.webContents.session);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Link di terminal dibuka di browser default, bukan di dalam app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.on('close', (e) => {
    if (recs.size > 0) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Buang rekaman & tutup', 'Batal'],
        defaultId: 1,
        cancelId: 1,
        message: `Ada ${recs.size} rekaman yang belum disimpan.`,
        detail: 'Rekaman akan hilang bila app ditutup sekarang.',
      });
      if (r === 1) { e.preventDefault(); return; }
    }
    const n = ssh.activeCount() + guac.activeCount() + iron.activeCount();
    if (n > 0 && store.data.settings.confirmClose) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Tutup', 'Batal'],
        defaultId: 1,
        cancelId: 1,
        message: `Masih ada ${n} koneksi aktif. Tutup semua?`,
      });
      if (r === 1) { e.preventDefault(); return; }
    }
    ssh.disconnectAll();
    guac.closeAll();
    iron.closeAll();
    for (const id of [...recs.keys()]) recDrop(id);
  });
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const m = (action) => () => send('menu', action);
  // Mac memakai ⌘ (tidak bentrok dengan terminal). Windows/Linux memakai Ctrl+Shift ala Windows Terminal,
  // karena Ctrl+W/R/D/K/B/N dipakai shell (hapus kata, cari history, EOF, tmux, …).
  const K = (mac, other) => (uiMac ? mac : other) || undefined;
  const template = [
    ...(uiMac ? [{
      label: app.name,
      submenu: [
        { role: 'about', label: 'Tentang SSH Deck' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: m('settings') },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'Session',
      submenu: [
        { label: 'Session Baru…', accelerator: K('Cmd+N', 'Ctrl+Shift+N'), click: m('newSession') },
        { label: 'Group Baru…', accelerator: K('Cmd+Shift+N', null), click: m('newGroup') },
        { label: 'Quick Connect', accelerator: K('Cmd+K', 'Ctrl+Shift+K'), click: m('quickConnect') },
        { label: 'Serial Console Baru…', accelerator: K('Cmd+Shift+S', 'Ctrl+Shift+S'), click: m('newConsole') },
        { label: 'Remote Desktop (RDP) Baru…', click: m('newRdp') },
        { type: 'separator' },
        { label: 'Duplikat Tab', accelerator: K('Cmd+D', 'Ctrl+Shift+D'), click: m('duplicateTab') },
        { label: 'Reconnect', accelerator: K('Cmd+R', 'Ctrl+Shift+R'), click: m('reconnect') },
        { label: 'Toggle Panel SFTP', accelerator: K('Cmd+B', 'Ctrl+Shift+B'), click: m('toggleSftp') },
        { label: 'Mulai / Stop Rekam', accelerator: K('Cmd+Shift+R', 'Ctrl+Shift+M'), click: m('toggleRecord') },
        { label: 'Export Layar ke File…', accelerator: K('Cmd+Shift+E', 'Ctrl+Shift+E'), click: m('exportScreen') },
        { label: 'Tutup Tab', accelerator: K('Cmd+W', 'Ctrl+Shift+W'), click: m('closeTab') },
        { type: 'separator' },
        { label: 'Import Sessions…', click: m('import') },
        { label: 'Export Sessions…', click: m('export') },
        { type: 'separator' },
        { label: 'Buka Folder Log', click: () => { fs.mkdirSync(logDir(), { recursive: true }); shell.openPath(logDir()); } },
        ...(uiMac ? [] : [
          { type: 'separator' },
          { label: 'Settings…', accelerator: 'Ctrl+,', click: m('settings') },
          { label: 'Tentang SSH Deck', click: m('about') },
          { label: 'Keluar', click: () => app.quit() },
        ]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Clear Terminal', accelerator: K('Cmd+Shift+K', 'Ctrl+Shift+L'), click: m('clearTerm') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Bagi Layar', submenu: [
          { label: 'Bagi / Kembali 1 Layar', accelerator: K('Cmd+Shift+G', 'Ctrl+Shift+G'), click: m('toggleSplit') },
          { type: 'separator' },
          ...[['c2', '2 Kolom'], ['r2', '2 Baris'], ['g4', '4 Session (2×2)'], ['g6', '6 Session (3×2)'], ['g9', '9 Session (3×3)']]
            .map(([id, label]) => ({ label, click: m(`split:${id}`) })),
        ] },
        { label: 'Multi-execution (ketik ke semua)', accelerator: K('Cmd+Shift+X', 'Ctrl+Shift+X'), click: m('toggleMulti') },
        { type: 'separator' },
        { label: 'Tema', submenu: [['system', 'System'], ['dark', 'Dark'], ['light', 'Light'], ['samudra', 'Samudra'], ['hutan', 'Hutan'], ['senja', 'Senja'], ['fosfor', 'Fosfor'], ['kertas', 'Kertas']]
          .map(([id, label]) => ({ label, click: m(`theme:${id}`) })) },
        { label: 'Toggle Dark / Light', accelerator: K('Cmd+Shift+L', null), click: m('toggleTheme') },
        { label: 'Perbesar Font', accelerator: 'CmdOrCtrl+=', click: m('fontUp') },
        { label: 'Perkecil Font', accelerator: 'CmdOrCtrl+-', click: m('fontDown') },
        { label: 'Reset Font', accelerator: 'CmdOrCtrl+0', click: m('fontReset') },
        { type: 'separator' },
        { label: 'Tab Berikutnya', accelerator: 'Ctrl+Tab', click: m('nextTab') },
        { label: 'Tab Sebelumnya', accelerator: 'Ctrl+Shift+Tab', click: m('prevTab') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    // Windows: tanpa role bawaan (Close = Ctrl+W & Minimize = Ctrl+M bentrok dengan shell)
    uiMac ? { role: 'windowMenu' } : {
      label: 'Window',
      submenu: [
        { label: 'Minimize', click: () => win && win.minimize() },
        { label: 'Maximize / Restore', click: () => { if (win) { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } } },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));

  // --- state & data
  h('state:get', () => ({
    ...store.publicState(), logDir: logDir(), homeDir: os.homedir(), downloadsDir: app.getPath('downloads'), platform: UI_PLATFORM, appVersion: app.getVersion(),
  }));
  h('session:save', (s, secrets) => store.upsertSession(s, secrets));
  h('session:delete', (id) => store.deleteSession(id));
  h('session:duplicate', (id) => store.duplicateSession(id));
  h('session:move', (id, groupId) => store.moveSession(id, groupId));
  h('session:clearSecret', (id, field) => store.clearSecret(id, field));
  h('group:save', (g) => store.upsertGroup(g));
  h('group:delete', (id, deleteSessions) => store.deleteGroup(id, deleteSessions));
  h('group:collapse', (id, c) => store.setGroupCollapsed(id, c));
  h('settings:save', (patch) => { const s = store.updateSettings(patch); applyTheme(); return s; });
  h('history:clear', () => store.clearHistory());
  h('knownhosts:clear', () => store.clearKnownHosts());

  h('data:export', async () => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Export Sessions',
      defaultPath: path.join(app.getPath('documents'), `ssh-deck-sessions-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(store.exportData(), null, 2));
    return r.filePath;
  });
  h('data:import', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Import Sessions', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const obj = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    return store.importData(obj);
  });

  // --- dialog & shell
  h('dialog:keyFile', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Pilih Private Key', defaultPath: path.join(os.homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  h('dialog:openFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Pilih file/folder untuk di-upload',
      properties: ['openFile', 'openDirectory', 'multiSelections', 'showHiddenFiles'],
    });
    return r.canceled ? [] : r.filePaths;
  });
  h('dialog:folder', async (title) => {
    const r = await dialog.showOpenDialog(win, {
      title: title || 'Pilih folder tujuan', defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  h('shell:openLogDir', () => { fs.mkdirSync(logDir(), { recursive: true }); return shell.openPath(logDir()); });
  h('shell:showItem', (p) => shell.showItemInFolder(p));
  h('shell:openExternal', (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); });
  h('clipboard:write', (t) => clipboard.writeText(String(t || '')));
  h('clipboard:read', () => clipboard.readText());

  // --- SSH
  h('ssh:connect', async (tabId, target, opts) => {
    try { return await ssh.connect(tabId, target, opts); } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.on('ssh:write', (_e, tabId, data) => ssh.write(tabId, data));
  ipcMain.on('ssh:resize', (_e, tabId, cols, rows) => ssh.resize(tabId, cols, rows));
  h('ssh:disconnect', (tabId, silent) => ssh.disconnect(tabId, !!silent));

  // --- SFTP (semua error dikembalikan sebagai {error})
  const wrap = (fn) => async (...a) => { try { return { ok: true, data: await fn(...a) }; } catch (e) { return { ok: false, error: e.message }; } };
  h('sftp:list', wrap((t, p) => ssh.sftpList(t, p)));
  h('sftp:realpath', wrap((t, p) => ssh.sftpRealpath(t, p)));
  h('sftp:mkdir', wrap((t, p) => ssh.sftpMkdir(t, p)));
  h('sftp:rename', wrap((t, a, b) => ssh.sftpRename(t, a, b)));
  h('sftp:delete', wrap((t, entries) => ssh.sftpDelete(t, entries)));
  h('sftp:chmod', wrap((t, p, mode) => ssh.sftpChmod(t, p, mode)));
  h('sftp:upload', wrap((t, paths, dir) => ssh.sftpUpload(t, paths, dir)));
  h('sftp:download', wrap((t, entries, dir) => ssh.sftpDownload(t, entries, dir)));

  // --- serial console
  h('serial:list', () => listSerialDevices());
  h('serial:prefer', (name) => { preferredPort = String(name || ''); });
  h('serial:lastPicked', () => lastPicked);
  h('history:add', (entry) => store.addHistory(entry || {}).id);
  h('history:update', (id, patch) => { store.updateHistory(id, patch || {}); });
  h('log:open', (name) => {
    fs.mkdirSync(logDir(), { recursive: true, mode: 0o700 });
    const safe = String(name || 'console').replace(/[^\w.@-]+/g, '_').slice(0, 60);
    const file = path.join(logDir(), `${safe}_${stamp()}.log`);
    const stream = fs.createWriteStream(file, { flags: 'a', mode: 0o600 });
    stream.write(`# SSH Deck console log — ${name} — ${new Date().toString()}\n`);
    const id = `l${++logSeq}`;
    serialLogs.set(id, stream);
    return { id, file };
  });
  ipcMain.on('log:write', (_e, id, text) => {
    const s = serialLogs.get(id);
    if (s) s.write(String(text || '').replace(ANSI_RE, ''));
  });
  h('log:close', (id) => {
    const s = serialLogs.get(id);
    if (s) { s.end(); serialLogs.delete(id); }
  });

  // --- RDP
  h('rdp:appStatus', () => ({ app: findRdpApp(), platform: UI_PLATFORM }));

  // Windows: menu bar tersembunyi (title bar sendiri), jadi menu dibuka dari tombol ≡ di title bar.
  h('menu:popup', (x, y) => {
    const menu = Menu.getApplicationMenu();
    if (!menu || !win) return;
    menu.popup({ window: win, x: Math.max(0, Math.round(Number(x) || 0)), y: Math.max(0, Math.round(Number(y) || 0)) });
  });
  // Warna tombol jendela Windows mengikuti tema app.
  h('win:titlebar', (colors) => {
    if (!win || !uiWin || typeof win.setTitleBarOverlay !== 'function') return;
    const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
    const color = hex(colors && colors.color);
    const symbolColor = hex(colors && colors.symbolColor);
    if (color && symbolColor) win.setTitleBarOverlay({ color, symbolColor, height: 46 });
  });
  h('rdp:launch', async (target, oncePassword) => {
    let spec;
    let secrets = { password: '' };
    if (target && target.sessionId) {
      const s = store.getSession(target.sessionId);
      if (!s) return { ok: false, error: 'Session tidak ditemukan' };
      spec = { ...s };
      secrets = await store.getSecrets(s.id);
      store.touchSession(s.id);
    } else if (target && target.spec) {
      spec = store._clean({ ...target.spec, type: 'rdp' });
    } else return { ok: false, error: 'Target tidak valid' };
    const port = spec.port || 3389;
    const hist = store.addHistory({
      sessionId: target.sessionId || null, name: spec.name, host: spec.host, port,
      username: spec.domain ? `${spec.domain}\\${spec.username}` : spec.username, kind: 'rdp',
    });
    const reach = await tcpCheck(spec.host, port);
    if (!reach.ok) {
      store.updateHistory(hist.id, { status: 'failed', end: Date.now(), error: reach.error });
      return { ok: false, error: reach.error };
    }
    const tmpDir = path.join(app.getPath('temp'), 'ssh-deck-rdp');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    const file = path.join(tmpDir, `${String(spec.name || spec.host).replace(/[^\w.@-]+/g, '_').slice(0, 60)}.rdp`);
    // mstsc membaca UTF-16 LE (format aslinya) supaya username/domain non-ASCII tidak rusak
    fs.writeFileSync(file, isWin ? Buffer.from(`\ufeff${rdpFileContent(spec)}`, 'utf16le') : rdpFileContent(spec), { mode: 0o600 });
    setTimeout(() => fs.unlink(file, () => {}), 120000);

    const pw = oncePassword || secrets.password;
    if (isMac) {
      const appPath = findRdpApp();
      if (!appPath) {
        store.updateHistory(hist.id, { status: 'failed', end: Date.now(), error: 'Windows App belum terinstall' });
        return { ok: false, needApp: true, error: 'Microsoft Windows App belum terinstall' };
      }
      await new Promise((resolve) => execFile('open', ['-a', appPath, file], () => resolve()));
      if (pw) copySecretTemporarily(pw);
      store.updateHistory(hist.id, { status: 'launched', connectedAt: Date.now() });
      return { ok: true, app: path.basename(appPath, '.app'), copied: !!pw };
    }
    if (isWin) {
      // Remote Desktop Connection bawaan Windows (path absolut, bukan lewat PATH)
      if (!fs.existsSync(MSTSC())) {
        store.updateHistory(hist.id, { status: 'failed', end: Date.now(), error: 'mstsc.exe tidak ditemukan' });
        return { ok: false, error: 'Remote Desktop Connection (mstsc.exe) tidak ditemukan di Windows ini' };
      }
      execFile(MSTSC(), [file], { windowsHide: false }, () => {});
    } else await shell.openPath(file);
    if (pw) copySecretTemporarily(pw);
    store.updateHistory(hist.id, { status: 'launched', connectedAt: Date.now() });
    return { ok: true, app: isWin ? 'Remote Desktop Connection' : 'RDP client', copied: !!pw };
  });

  // --- RDP di dalam app (Guacamole). Windows memakai mstsc bawaan, jadi jalur ini dimatikan di sana.
  h('guac:open', async (connId, target, opts) => {
    if (uiWin) return { ok: false, error: 'RDP dalam tab tidak tersedia di Windows' };
    try { return await guac.open(connId, target, opts || {}); } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.on('guac:send', (_e, connId, data) => guac.send(connId, data));
  h('guac:close', (connId) => { guac.close(connId); iron.close(connId); });
  h('guac:report', (connId, status, msg) => { guac.report(connId, status, msg); iron.report(connId, status, msg); });
  // --- RDP di dalam app tanpa Docker (IronRDP)
  h('iron:wasm', () => fs.promises.readFile(path.join(__dirname, '..', 'renderer', 'vendor', 'ironrdp.wasm')));
  h('iron:open', (connId, target, opts) => iron.open(connId, target, opts || {}));
  ipcMain.on('iron:send', (_e, connId, bytes) => iron.send(connId, bytes));
  h('guacd:check', () => guac.checkGuacd());
  h('guacd:info', () => ({ command: dockerCommand(store.data.settings.guacdPort), docker: !!findDocker() }));
  let starting = null;
  h('guacd:start', () => {
    if (uiWin) return { ok: false, error: 'guacd tidak dipakai di Windows' };
    if (starting) return starting;
    const g = guac.guacdAddr();
    if (!['127.0.0.1', 'localhost', '::1'].includes(g.host)) {
      return { ok: false, error: `guacd diset ke ${g.host}. Jalankan guacd di mesin itu secara manual.` };
    }
    starting = (async () => {
      const r = await startGuacdDocker({
        port: g.port,
        onProgress: (m) => send('guacd:progress', m),
        openApp: isMac ? async () => {
          for (const a of ['/Applications/Docker.app', '/Applications/OrbStack.app']) {
            if (fs.existsSync(a)) { await new Promise((res) => execFile('open', ['-g', '-a', a], () => res())); return; }
          }
        } : null,
      });
      if (!r.ok) return r;
      send('guacd:progress', 'Menunggu guacd siap…');
      for (let i = 0; i < 30; i++) {
        if ((await guac.checkGuacd()).ok) return { ok: true };
        await new Promise((res) => setTimeout(res, 1000));
      }
      return { ok: false, error: 'Container jalan tapi port guacd belum terbuka. Cek "docker logs sshdeck-guacd".' };
    })().finally(() => { starting = null; });
    return starting;
  });

  // --- rekaman video
  h('rec:start', (ext) => {
    if (!['mp4', 'webm'].includes(ext)) throw new Error('Format video tidak dikenal');
    fs.mkdirSync(recDir(), { recursive: true, mode: 0o700 });
    const id = crypto.randomUUID();
    const file = path.join(recDir(), `${id}.${ext}`);
    recs.set(id, { file, ext, size: 0, fd: fs.openSync(file, 'wx', 0o600) });
    recThrottle();
    return id;
  });
  h('rec:write', async (id, bytes) => {
    const r = recs.get(id);
    if (!r || r.fd == null) throw new Error('rekaman sudah ditutup');
    const buf = Buffer.from(bytes);
    for (let off = 0; off < buf.length;) off += fs.writeSync(r.fd, buf, off, buf.length - off);
    r.size += buf.length;
  });
  h('rec:stop', (id) => {
    const r = recs.get(id);
    if (!r) return null;
    recClose(r);
    recThrottle();
    return { size: r.size };
  });
  h('rec:save', async (id, defaultName) => {
    const r = recs.get(id);
    if (!r) throw new Error('Rekaman tidak ditemukan');
    const base = localName(path.basename(String(defaultName || ''))).replace(/\.(mp4|webm)$/i, '') || 'rekaman';
    const d = await dialog.showSaveDialog(win, {
      title: 'Simpan rekaman video',
      defaultPath: path.join(app.getPath('documents'), `${base}.${r.ext}`),
      filters: [{ name: 'Video', extensions: [r.ext] }],
    });
    if (d.canceled || !d.filePath) return null;
    await fs.promises.copyFile(r.file, d.filePath);
    return d.filePath;
  });
  h('rec:drop', (id) => recDrop(id));

  // --- simpan teks (rekaman / export console)
  h('file:saveText', async (defaultName, content) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Simpan rekaman console',
      defaultPath: path.join(app.getPath('documents'), localName(path.basename(String(defaultName || ''))) || 'console.txt'),
      filters: [{ name: 'Teks', extensions: ['txt', 'log'] }, { name: 'Semua file', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(content || ''), 'utf8');
    return r.filePath;
  });

  // --- jawaban prompt dari UI
  ipcMain.on('prompt:response', (_e, reqId, value) => {
    const fn = pending.get(reqId);
    if (fn) { pending.delete(reqId); fn(value); }
  });
}

app.setName('SSH Deck');
if (isWin) app.setAppUserModelId('local.sshdeck.app');

app.whenReady().then(async () => {
  let encOk = false;
  try {
    encOk = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
      ? await safeStorage.isAsyncEncryptionAvailable()
      : safeStorage.isEncryptionAvailable();
  } catch { encOk = false; }
  // Electron 45: API sinkron safeStorage deprecated → pakai versi async (pasangan isAsyncEncryptionAvailable).
  const hasAsync = typeof safeStorage.encryptStringAsync === 'function' && typeof safeStorage.decryptStringAsync === 'function';
  const cipher = {
    available: () => encOk,
    encrypt: async (s) => (hasAsync ? await safeStorage.encryptStringAsync(s) : safeStorage.encryptString(s)).toString('base64'),
    decrypt: async (s) => {
      const buf = Buffer.from(s, 'base64');
      if (hasAsync) {
        try {
          const r = await safeStorage.decryptStringAsync(buf);
          return typeof r === 'string' ? r : r.result;
        } catch { /* data versi lama: coba API sinkron */ }
      }
      return safeStorage.decryptString(buf);
    },
  };
  store = new Store(app.getPath('userData'), cipher);
  ssh = new SshManager({ emit: send, prompt, store, logDir: logDir() });
  guac = new GuacManager({ emit: send, prompt, store });
  iron = new IronManager({ emit: send, prompt, store });
  applyTheme();
  registerIpc();
  // Sisa rekaman dari app yang berhenti mendadak. Hanya yang > 1 hari, karena bisa jadi milik jendela app lain.
  try {
    for (const f of fs.readdirSync(recDir())) {
      const p = path.join(recDir(), f);
      if (Date.now() - fs.statSync(p).mtimeMs > 864e5) fs.unlinkSync(p);
    }
  } catch { /* belum ada folder */ }
  buildMenu();
  createWindow();
  if (SMOKE) runSmokeTest();

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// ---- smoke test: dipakai CI untuk menguji app hasil build di macOS & Windows sungguhan
function runSmokeTest() {
  const errors = [];
  const out = { platform: OS, uiPlatform: UI_PLATFORM, version: app.getVersion(), arch: process.arch };
  const finish = (ok, extra = {}) => {
    Object.assign(out, extra, { ok, consoleErrors: errors });
    const json = JSON.stringify(out, null, 2);
    if (process.env.SSHDECK_SMOKE_OUT) { try { fs.writeFileSync(process.env.SSHDECK_SMOKE_OUT, json); } catch { /* ignore */ } }
    process.stdout.write(`${json}\n`);
    try { fs.rmSync(app.getPath('userData'), { recursive: true, force: true }); } catch { /* ignore */ }
    app.exit(ok ? 0 : 1);
  };
  const killer = setTimeout(() => finish(false, { error: 'timeout' }), 60000);
  win.webContents.on('console-message', (e, level, message) => {
    const lv = typeof level === 'number' ? level : e.level;
    if (lv === 3 || lv === 'error') errors.push(String(message ?? e.message));
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      let ready = false;
      for (let i = 0; i < 50 && !ready; i++) {
        ready = await win.webContents.executeJavaScript('window.__sshdeckReady === true');
        if (!ready) await new Promise((r) => setTimeout(r, 200));
      }
      const ui = await win.webContents.executeJavaScript(`({
        titlebar: !!document.querySelector('.titlebar'),
        platformClass: document.getElementById('app').className,
        xterm: typeof Terminal === 'function',
        guacamole: typeof Guacamole === 'object' && typeof Guacamole.Client === 'function',
        sessionsTree: !!document.getElementById('sessionTree'),
      })`);
      // Enkripsi password sungguhan (Keychain / DPAPI): simpan → baca harus sama
      const enc = store.cipher.available();
      let encRoundtrip = false;
      if (enc) encRoundtrip = (await store.cipher.decrypt(await store.cipher.encrypt('uji-✓'))) === 'uji-✓';
      const winInfo = isWin ? { mstsc: fs.existsSync(MSTSC()), comPorts: await listWindowsComPorts() } : {};
      const video = await win.webContents.executeJavaScript(`(async () => {
        const R = window.SshDeckRecorder;
        const term = new Terminal({ cols: 80, rows: 24, theme: { background: '#000', foreground: '#fff', cursor: '#fff' } });
        const box = document.createElement('div'); document.body.append(box); term.open(box);
        const p = R.terminalPainter(term);
        let err = '';
        const rec = new R.VideoRecorder({ paint: p.paint, ...R.terminalSize(term), fps: 8, bitrate: 1e6, onError: (m) => { err = m; } });
        await rec.start();
        for (let i = 0; i < 12; i++) { term.write('baris ' + i + '\\r\\n'); await new Promise((r) => setTimeout(r, 200)); }
        const out = await rec.stop();
        p.dispose(); term.dispose(); box.remove();
        if (out) await api.recDrop(out.id);
        return { ext: out && out.ext, bytes: out && out.bytes, err };
      })()`);
      const ironOk = await win.webContents.executeJavaScript('SshDeckIron.load().then(() => typeof IronRdp.Backend.SessionBuilder === "function")');
      const sshCheck = await smokeSsh();
      clearTimeout(killer);
      const ok = ready && ui.titlebar && ui.xterm && ui.guacamole && errors.length === 0 && sshCheck === 'ok' && ironOk && video.bytes > 1000 && !video.err
        && (!enc || encRoundtrip) && (!isWin || (enc && winInfo.mstsc));
      finish(ok, { ready, ui, encryption: enc, encRoundtrip, ...winInfo, video, iron: ironOk, ssh: sshCheck });
    } catch (e) {
      clearTimeout(killer);
      finish(false, { error: String(e && e.stack || e) });
    }
  });
}

// Uji SSH end-to-end tanpa jaringan: server ssh2 lokal (127.0.0.1, port acak) ↔ client ssh2 di app hasil build.
// Memastikan modul kripto (kex, cipher, host key ed25519) dan exec channel jalan di macOS/Windows sungguhan.
function smokeSsh() {
  return new Promise((resolve) => {
    const { Server, Client, utils } = require('ssh2');
    const hostKey = utils.generateKeyPairSync('ed25519').private;
    let finished = false;
    const server = new Server({ hostKeys: [hostKey] }, (conn) => {
      conn.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === 'smoke' && ctx.password === 'smoke-test' ? ctx.accept() : ctx.reject(['password'])));
      conn.on('ready', () => conn.on('session', (accept) => {
        const session = accept();
        session.on('exec', (acc, _rej, info) => {
          const ch = acc();
          ch.write(`echo:${info.command}`);
          ch.exit(0);
          ch.end();
        });
      }));
      conn.on('error', () => {});
    });
    const done = (r) => {
      if (finished) return;
      finished = true;
      try { server.close(); } catch { /* ignore */ }
      resolve(r);
    };
    const t = setTimeout(() => done('failed'), 20000);
    server.listen(0, '127.0.0.1', () => {
      const c = new Client();
      c.on('ready', () => c.exec('ping', (err, stream) => {
        if (err) { clearTimeout(t); c.end(); done('failed'); return; }
        let out = '';
        stream.on('data', (d) => { out += d; });
        stream.on('close', () => { clearTimeout(t); c.end(); done(out === 'echo:ping' ? 'ok' : 'failed'); });
      }));
      c.on('error', () => { clearTimeout(t); done('failed'); });
      c.connect({
        host: '127.0.0.1', port: server.address().port, username: 'smoke', password: 'smoke-test',
        hostVerifier: () => true, readyTimeout: 15000,
      });
    });
  });
}

app.on('window-all-closed', () => {
  if (ssh) ssh.disconnectAll();
  if (guac) guac.closeAll();
  if (iron) iron.closeAll();
  app.quit();
});
