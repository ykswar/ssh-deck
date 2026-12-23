'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => {
  const h = (_e, ...a) => fn(...a);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

const platArg = process.argv.find((a) => a.startsWith('--sshdeck-platform='));
const platform = platArg ? platArg.split('=')[1] : process.platform;

contextBridge.exposeInMainWorld('api', {
  platform,
  // data
  getState: () => inv('state:get'),
  saveSession: (s, secrets) => inv('session:save', s, secrets),
  deleteSession: (id) => inv('session:delete', id),
  duplicateSession: (id) => inv('session:duplicate', id),
  moveSession: (id, groupId) => inv('session:move', id, groupId),
  clearSecret: (id, field) => inv('session:clearSecret', id, field),
  saveGroup: (g) => inv('group:save', g),
  deleteGroup: (id, deleteSessions) => inv('group:delete', id, deleteSessions),
  collapseGroup: (id, c) => inv('group:collapse', id, c),
  saveSettings: (patch) => inv('settings:save', patch),
  clearHistory: () => inv('history:clear'),
  clearKnownHosts: () => inv('knownhosts:clear'),
  exportData: () => inv('data:export'),
  importData: () => inv('data:import'),

  // dialog / shell / clipboard
  pickKeyFile: () => inv('dialog:keyFile'),
  pickFiles: () => inv('dialog:openFiles'),
  pickFolder: (title) => inv('dialog:folder', title),
  openLogDir: () => inv('shell:openLogDir'),
  showItem: (p) => inv('shell:showItem', p),
  openExternal: (u) => inv('shell:openExternal', u),
  clipboardWrite: (t) => inv('clipboard:write', t),
  clipboardRead: () => inv('clipboard:read'),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },

  // ssh
  connect: (tabId, target, opts) => inv('ssh:connect', tabId, target, opts),
  write: (tabId, data) => ipcRenderer.send('ssh:write', tabId, data),
  resize: (tabId, cols, rows) => ipcRenderer.send('ssh:resize', tabId, cols, rows),
  disconnect: (tabId, silent) => inv('ssh:disconnect', tabId, silent),

  // sftp
  sftp: {
    list: (t, p) => inv('sftp:list', t, p),
    realpath: (t, p) => inv('sftp:realpath', t, p),
    mkdir: (t, p) => inv('sftp:mkdir', t, p),
    rename: (t, a, b) => inv('sftp:rename', t, a, b),
    remove: (t, entries) => inv('sftp:delete', t, entries),
    chmod: (t, p, m) => inv('sftp:chmod', t, p, m),
    upload: (t, paths, dir) => inv('sftp:upload', t, paths, dir),
    download: (t, entries, dir) => inv('sftp:download', t, entries, dir),
  },

  // jendela (Windows: menu dari tombol ≡, warna tombol jendela ikut tema)
  menuPopup: (x, y) => inv('menu:popup', x, y),
  setTitlebarColors: (c) => inv('win:titlebar', c),

  // RDP & simpan teks
  rdpLaunch: (target, oncePassword) => inv('rdp:launch', target, oncePassword),
  rdpAppStatus: () => inv('rdp:appStatus'),
  guacOpen: (connId, target, opts) => inv('guac:open', connId, target, opts),
  guacSend: (connId, data) => ipcRenderer.send('guac:send', connId, data),
  guacClose: (connId) => inv('guac:close', connId),
  guacReport: (connId, status, msg) => inv('guac:report', connId, status, msg),
  // IronRDP (RDP tanpa Docker)
  ironWasm: () => inv('iron:wasm'),
  ironOpen: (connId, target, opts) => inv('iron:open', connId, target, opts),
  ironSend: (connId, bytes) => ipcRenderer.send('iron:send', connId, bytes),
  onIronData: (fn) => on('iron:data', fn),
  onIronClosed: (fn) => on('iron:closed', fn),
  guacdCheck: () => inv('guacd:check'),
  guacdInfo: () => inv('guacd:info'),
  guacdStart: () => inv('guacd:start'),
  // rekaman video: ditulis bertahap ke file sementara, lalu disimpan ke lokasi pilihan user
  recStart: (ext) => inv('rec:start', ext),
  recWrite: (id, bytes) => inv('rec:write', id, bytes),
  recStop: (id) => inv('rec:stop', id),
  recSave: (id, name) => inv('rec:save', id, name),
  recDrop: (id) => inv('rec:drop', id),
  saveText: (name, content) => inv('file:saveText', name, content),

  // serial console & log
  serialList: () => inv('serial:list'),
  serialPrefer: (name) => inv('serial:prefer', name),
  serialLastPicked: () => inv('serial:lastPicked'),
  historyAdd: (entry) => inv('history:add', entry),
  historyUpdate: (id, patch) => inv('history:update', id, patch),
  logOpen: (name) => inv('log:open', name),
  logWrite: (id, text) => ipcRenderer.send('log:write', id, text),
  logClose: (id) => inv('log:close', id),

  // events
  onData: (fn) => on('ssh:data', fn),
  onStatus: (fn) => on('ssh:status', fn),
  onTransfer: (fn) => on('transfer:progress', fn),
  onPrompt: (fn) => on('prompt:request', fn),
  respondPrompt: (reqId, value) => ipcRenderer.send('prompt:response', reqId, value),
  onMenu: (fn) => on('menu', fn),
  onGuacData: (fn) => on('guac:data', fn),
  onGuacClosed: (fn) => on('guac:closed', fn),
  onGuacdProgress: (fn) => on('guacd:progress', fn),
});
