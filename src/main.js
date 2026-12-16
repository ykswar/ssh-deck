'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage, nativeTheme, clipboard,
} = require('electron');
const { Store } = require('./store');
const { SshManager, stamp, ANSI_RE } = require('./sshManager');
const { GuacManager, startGuacdDocker, dockerCommand, findDocker } = require('./guacManager');

let win = null;
let store = null;
let ssh = null;
let guac = null;
const pending = new Map(); // prompt reqId -> resolve
let promptSeq = 0;

const isMac = process.platform === 'darwin';

// ---- serial console (Web Serial API di renderer, pemilihan port di sini)
let preferredPort = '';
let lastPicked = null;
const baseName = (p) => String(p || '').split('/').pop();
const isNoisePort = (p) => /Bluetooth|debug-console|wlan-debug/i.test(`${p.portName || ''} ${p.displayName || ''}`);

function listSerialDevices() {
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
    lastPicked = chosen ? { portName: baseName(chosen.portName), displayName: chosen.displayName || '' } : null;
    callback(chosen ? chosen.portId : '');
  });
}

// ---- RDP: buat file .rdp lalu buka di Microsoft Windows App
const net = require('net');
const { execFile } = require('child_process');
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
  nativeTheme.themeSource = store.data.settings.theme || 'system';
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 900,
    minHeight: 560,
    title: 'SSH Deck',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1216' : '#f6f7f9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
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
    const n = ssh.activeCount() + guac.activeCount();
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
  });
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const m = (action) => () => send('menu', action);
  const template = [
    ...(isMac ? [{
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
        { label: 'Session Baru…', accelerator: 'CmdOrCtrl+N', click: m('newSession') },
        { label: 'Group Baru…', accelerator: 'CmdOrCtrl+Shift+N', click: m('newGroup') },
        { label: 'Quick Connect', accelerator: 'CmdOrCtrl+K', click: m('quickConnect') },
        { label: 'Serial Console Baru…', accelerator: 'CmdOrCtrl+Shift+S', click: m('newConsole') },
        { label: 'Remote Desktop (RDP) Baru…', click: m('newRdp') },
        { type: 'separator' },
        { label: 'Duplikat Tab', accelerator: 'CmdOrCtrl+D', click: m('duplicateTab') },
        { label: 'Reconnect', accelerator: 'CmdOrCtrl+R', click: m('reconnect') },
        { label: 'Toggle Panel SFTP', accelerator: 'CmdOrCtrl+B', click: m('toggleSftp') },
        { label: 'Mulai / Stop Rekam Console', accelerator: 'CmdOrCtrl+Shift+R', click: m('toggleRecord') },
        { label: 'Export Layar ke File…', accelerator: 'CmdOrCtrl+Shift+E', click: m('exportScreen') },
        { label: 'Tutup Tab', accelerator: 'CmdOrCtrl+W', click: m('closeTab') },
        { type: 'separator' },
        { label: 'Import Sessions…', click: m('import') },
        { label: 'Export Sessions…', click: m('export') },
        { type: 'separator' },
        { label: 'Buka Folder Log', click: () => { fs.mkdirSync(logDir(), { recursive: true }); shell.openPath(logDir()); } },
        ...(isMac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: m('settings') }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Clear Terminal', accelerator: 'CmdOrCtrl+Shift+K', click: m('clearTerm') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Dark / Light', accelerator: 'CmdOrCtrl+Shift+L', click: m('toggleTheme') },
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
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => fn(...args));

  // --- state & data
  h('state:get', () => ({
    ...store.publicState(), logDir: logDir(), homeDir: os.homedir(), downloadsDir: app.getPath('downloads'), platform: process.platform,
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
  h('rdp:appStatus', () => ({ app: findRdpApp(), platform: process.platform }));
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
    fs.writeFileSync(file, rdpFileContent(spec), { mode: 0o600 });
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
    if (process.platform === 'win32') execFile('mstsc', [file]);
    else await shell.openPath(file);
    if (pw) copySecretTemporarily(pw);
    store.updateHistory(hist.id, { status: 'launched', connectedAt: Date.now() });
    return { ok: true, app: process.platform === 'win32' ? 'Remote Desktop Connection' : 'RDP client', copied: !!pw };
  });

  // --- RDP di dalam app (Guacamole)
  h('guac:open', async (connId, target, opts) => {
    try { return await guac.open(connId, target, opts || {}); } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.on('guac:send', (_e, connId, data) => guac.send(connId, data));
  h('guac:close', (connId) => guac.close(connId));
  h('guac:report', (connId, status, msg) => guac.report(connId, status, msg));
  h('guacd:check', () => guac.checkGuacd());
  h('guacd:info', () => ({ command: dockerCommand(store.data.settings.guacdPort), docker: !!findDocker() }));
  let starting = null;
  h('guacd:start', () => {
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

  // --- simpan teks (rekaman / export console)
  h('file:saveText', async (defaultName, content) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Simpan rekaman console',
      defaultPath: path.join(app.getPath('documents'), defaultName || 'console.txt'),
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
  applyTheme();
  registerIpc();
  buildMenu();
  createWindow();

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (ssh) ssh.disconnectAll();
  if (guac) guac.closeAll();
  app.quit();
});
