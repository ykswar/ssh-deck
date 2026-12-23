'use strict';
/* global Terminal, FitAddon, WebLinksAddon, icon */
(() => {
  const api = window.api;

  // ================================================================ utils
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '');
  const fmtSize = (n) => {
    if (n == null) return '';
    if (n < 1024) return `${n} B`;
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
  };
  // ================================================================ platform
  // Diisi dari main saat init. Mac: shortcut ⌘. Windows: Ctrl+Shift ala Windows Terminal (Ctrl biasa milik shell).
  let PLAT = ['darwin', 'win32', 'linux'].includes(api.platform) ? api.platform : 'darwin';
  { const appEl = document.getElementById('app'); if (appEl) appEl.className = `platform-${PLAT}`; } // sebelum render pertama
  const MAC = () => PLAT === 'darwin';
  const DEFAULT_MONO = () => (PLAT === 'win32' ? '"Cascadia Mono", Consolas, "Courier New", monospace' : 'Menlo, Monaco, "SF Mono", Consolas, monospace');
  const WIN = () => PLAT === 'win32';
  const SHORTCUTS = {
    newSession: [['⌘', 'N'], ['Ctrl', 'Shift', 'N']],
    newGroup: [['⌘', '⇧', 'N'], null],
    quickConnect: [['⌘', 'K'], ['Ctrl', 'Shift', 'K']],
    newConsole: [['⌘', '⇧', 'S'], ['Ctrl', 'Shift', 'S']],
    duplicateTab: [['⌘', 'D'], ['Ctrl', 'Shift', 'D']],
    reconnect: [['⌘', 'R'], ['Ctrl', 'Shift', 'R']],
    toggleSftp: [['⌘', 'B'], ['Ctrl', 'Shift', 'B']],
    toggleRecord: [['⌘', '⇧', 'R'], ['Ctrl', 'Shift', 'M']],
    toggleSplit: [['⌘', '⇧', 'G'], ['Ctrl', 'Shift', 'G']],
    toggleMulti: [['⌘', '⇧', 'X'], ['Ctrl', 'Shift', 'X']],
    exportScreen: [['⌘', '⇧', 'E'], ['Ctrl', 'Shift', 'E']],
    closeTab: [['⌘', 'W'], ['Ctrl', 'Shift', 'W']],
    clearTerm: [['⌘', '⇧', 'K'], ['Ctrl', 'Shift', 'L']],
    toggleTheme: [['⌘', '⇧', 'L'], null],
    settings: [['⌘', ','], ['Ctrl', ',']],
    font: [['⌘', '+ / −'], ['Ctrl', '+ / −']],
    tabs: [['⌘', '1–9'], ['Ctrl', '1–9']],
  };
  const scKeys = (k) => (SHORTCUTS[k] || [null, null])[MAC() ? 0 : 1];
  const scLabel = (k) => { const a = scKeys(k); return a ? a.join(MAC() ? '' : '+') : ''; };
  const withKey = (label, k) => (scLabel(k) ? `${label} (${scLabel(k)})` : label);
  const PASTE_KEY = () => (MAC() ? '⌘V' : 'Ctrl+V');
  const ENC_AT = () => (MAC() ? 'di Keychain macOS' : WIN() ? 'dengan Windows DPAPI' : 'di keyring sistem');
  const SAVE_SECRET = () => (MAC() ? 'Simpan di Keychain macOS' : `Simpan (terenkripsi ${ENC_AT()})`);
  const RDP_APP = () => (MAC() ? 'Windows App' : 'Remote Desktop Connection');
  // Mesin RDP: 'iron' (di dalam tab, tanpa Docker), 'guac' (di dalam tab lewat guacd, Mac saja), 'external' (mstsc / Windows App).
  // RD Gateway, admin session, dan RDP standar tanpa TLS belum didukung IronRDP.
  const HAS_GUAC = () => !WIN();
  const ironCant = (sp) => (sp.gateway ? 'RD Gateway' : sp.adminSession ? 'admin session' : sp.security === 'rdp' ? 'RDP standar tanpa TLS' : '');
  function rdpEngine(sp) {
    if (sp.rdpMode === 'external') return 'external';
    if (!api.ironWasm) return 'guac'; // demo di browser
    if (!HAS_GUAC()) return ironCant(sp) ? 'external' : 'iron';
    return settings().rdpEngine === 'guac' || ironCant(sp) ? 'guac' : 'iron';
  }
  const THIS_PC = () => (MAC() ? 'Mac ini' : 'PC ini');
  // Windows: tombol shortcut (Ctrl+Shift+huruf) → aksi menu. Ditangani di sini karena Ctrl+Shift+huruf
  // juga dikirim xterm sebagai karakter kontrol; preventDefault mencegah akselerator menu ikut jalan.
  const WIN_SHIFT_KEYS = {
    KeyN: 'newSession', KeyK: 'quickConnect', KeyS: 'newConsole', KeyD: 'duplicateTab', KeyR: 'reconnect',
    KeyB: 'toggleSftp', KeyM: 'toggleRecord', KeyE: 'exportScreen', KeyW: 'closeTab', KeyL: 'clearTerm',
    KeyG: 'toggleSplit', KeyX: 'toggleMulti',
  };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (ms) => {
    if (!ms) return '';
    const d = new Date(ms);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return `${d.getDate()} ${MONTHS[d.getMonth()]}${sameYear ? '' : ` ${d.getFullYear()}`} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const fmtTime = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtDur = (ms) => {
    if (ms == null || ms < 0) return '';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} dtk`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} mnt`;
    return `${Math.floor(m / 60)} jam ${m % 60} mnt`;
  };
  const dayLabel = (ms) => {
    const d = new Date(ms); d.setHours(0, 0, 0, 0);
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((t - d) / 86400000);
    if (diff === 0) return 'Hari ini';
    if (diff === 1) return 'Kemarin';
    return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  };
  const newId = () => `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400];
  const PARITY_SHORT = { none: 'N', even: 'E', odd: 'O' };
  const serialCfg = (s = {}) => ({
    portName: s.portName || '', baudRate: +s.baudRate || 9600, dataBits: +s.dataBits || 8, parity: s.parity || 'none',
    stopBits: +s.stopBits || 1, flowControl: s.flowControl || 'none', bsCtrlH: !!s.bsCtrlH,
  });
  const frame = (c) => `${c.baudRate} ${c.dataBits}${PARITY_SHORT[c.parity] || 'N'}${c.stopBits}`;
  const serialLabel = (c) => `${c.portName || 'pilih port'} · ${frame(c)}`;
  const rdpLabel = (s) => `${s.username ? `${s.domain ? `${s.domain}\\` : ''}${s.username}@` : ''}${s.host}${Number(s.port) && Number(s.port) !== 3389 ? `:${s.port}` : ''} · RDP`;
  const RE_ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;

  // Perekam teks console: simpan per baris + waktu, tanpa kode warna.
  class Recorder {
    constructor() { this.start = Date.now(); this.lines = []; this.cur = ''; this.curT = 0; this.bytes = 0; }
    feed(text) {
      const t = text.replace(RE_ANSI, '');
      this.bytes += t.length;
      for (const ch of t) {
        if (ch === '\n') { this.lines.push({ t: this.curT || Date.now(), s: this.cur }); this.cur = ''; this.curT = 0; }
        else if (ch === '\r') continue;
        else if (ch === '\b') this.cur = this.cur.slice(0, -1);
        else if (ch === '\t' || ch >= ' ') { if (!this.cur) this.curT = Date.now(); this.cur += ch; }
      }
    }
    all() { return this.cur ? [...this.lines, { t: this.curT || Date.now(), s: this.cur }] : this.lines; }
    text(stamps) {
      const ts = (ms) => { const d = new Date(ms); return `[${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}] `; };
      return this.all().map((l) => (stamps ? ts(l.t) : '') + l.s.replace(/\s+$/, '')).join('\n') + '\n';
    }
  }
  const COLORS = ['', '#4f8cff', '#33c27f', '#f2b440', '#f0596b', '#b38cff', '#2dd4bf', '#ff8a4c'];

  const TERM_THEMES = {
    dark: {
      background: '#0b0e12', foreground: '#d6dde6', cursor: '#4f8cff', cursorAccent: '#0b0e12',
      selectionBackground: 'rgba(79,140,255,0.35)',
      black: '#1b2028', red: '#f0596b', green: '#33c27f', yellow: '#f2b440', blue: '#4f8cff', magenta: '#b38cff', cyan: '#2dd4bf', white: '#c9d1db',
      brightBlack: '#5b6675', brightRed: '#ff7b8a', brightGreen: '#5ee0a0', brightYellow: '#ffd06b', brightBlue: '#7aa8ff', brightMagenta: '#cbb0ff', brightCyan: '#5eead4', brightWhite: '#ffffff',
    },
    light: {
      background: '#fbfbfc', foreground: '#1f2328', cursor: '#3b78f0', cursorAccent: '#ffffff',
      selectionBackground: 'rgba(79,140,255,0.25)',
      black: '#24292f', red: '#cf222e', green: '#1a7f37', yellow: '#9a6700', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
      brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#116329', brightYellow: '#7d4e00', brightBlue: '#0550ae', brightMagenta: '#6639ba', brightCyan: '#136061', brightWhite: '#8c959f',
    },
    samudra: {
      background: '#05161f', foreground: '#cfe6ec', cursor: '#3cc4c9', cursorAccent: '#05161f', selectionBackground: 'rgba(60,196,201,0.3)',
      black: '#12303d', red: '#f2757c', green: '#5fd3a0', yellow: '#e9c46a', blue: '#5aa9e6', magenta: '#b69cf0', cyan: '#3cc4c9', white: '#c4dbe1',
      brightBlack: '#5a8190', brightRed: '#ff9aa0', brightGreen: '#8be8bf', brightYellow: '#ffdf94', brightBlue: '#8cc6f7', brightMagenta: '#d0bcff', brightCyan: '#78e3e6', brightWhite: '#f2fbfd',
    },
    hutan: {
      background: '#0c130d', foreground: '#dbe5d4', cursor: '#8cc265', cursorAccent: '#0c130d', selectionBackground: 'rgba(140,194,101,0.28)',
      black: '#223024', red: '#e57f6b', green: '#8cc265', yellow: '#dcb95c', blue: '#7fb2c9', magenta: '#c59ac4', cyan: '#72c2a2', white: '#cbd6c4',
      brightBlack: '#6d806b', brightRed: '#f59f8d', brightGreen: '#aede8a', brightYellow: '#f2d483', brightBlue: '#a4cfe2', brightMagenta: '#ddb9dc', brightCyan: '#9adcc0', brightWhite: '#f5faf1',
    },
    senja: {
      background: '#190f21', foreground: '#efe2ec', cursor: '#ff9466', cursorAccent: '#190f21', selectionBackground: 'rgba(255,148,102,0.28)',
      black: '#36264a', red: '#ff6f7d', green: '#95cf8f', yellow: '#ffc169', blue: '#8f9dff', magenta: '#e78bd0', cyan: '#7fcfd6', white: '#dccbdc',
      brightBlack: '#7d6690', brightRed: '#ff98a2', brightGreen: '#b7e6b0', brightYellow: '#ffd899', brightBlue: '#b3bdff', brightMagenta: '#f6b3e4', brightCyan: '#a6e6ec', brightWhite: '#fff6fb',
    },
    fosfor: {
      background: '#070705', foreground: '#ffc04d', cursor: '#ffb224', cursorAccent: '#070705', selectionBackground: 'rgba(255,178,36,0.3)',
      black: '#2b2617', red: '#ff7a45', green: '#c9c54a', yellow: '#ffb224', blue: '#d69a45', magenta: '#e8895a', cyan: '#dcb96a', white: '#f0c987',
      brightBlack: '#806734', brightRed: '#ff9d73', brightGreen: '#e2de75', brightYellow: '#ffd06b', brightBlue: '#eab870', brightMagenta: '#ffab85', brightCyan: '#f2d594', brightWhite: '#fff0cc',
    },
    kertas: {
      background: '#f8f3e5', foreground: '#33302a', cursor: '#24737a', cursorAccent: '#f8f3e5', selectionBackground: 'rgba(36,115,122,0.22)',
      black: '#33302a', red: '#b23a30', green: '#4f7327', yellow: '#8f6200', blue: '#2a62a0', magenta: '#87479a', cyan: '#1f7277', white: '#6b6557',
      brightBlack: '#5d574a', brightRed: '#94281f', brightGreen: '#3d5c1b', brightYellow: '#744f00', brightBlue: '#1c4c82', brightMagenta: '#6c337e', brightCyan: '#165a5e', brightWhite: '#857d6b',
    },
  };

  const THEMES = [
    ['system', 'System'], ['dark', 'Dark'], ['light', 'Light'], ['samudra', 'Samudra'], ['hutan', 'Hutan'],
    ['senja', 'Senja'], ['fosfor', 'Fosfor'], ['kertas', 'Kertas'],
  ];
  const isLightTheme = (t) => t === 'light' || t === 'kertas';

  // ================================================================ state
  const S = {
    data: null,
    tabs: [],
    active: null,
    sideTab: 'sessions',
    filter: '',
    selected: null,
    transfers: new Map(),
    split: null,   // null = 1 layar, atau id LAYOUTS
    panes: [],     // tab per slot saat layar dibagi (null = slot kosong)
    wantSlot: null,
    multi: false,  // multi-execution: ketikan dikirim ke semua terminal yang tampil
    lastSftpWidth: 440,
  };
  const settings = () => S.data.settings;

  // ================================================================ theme
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const resolvedTheme = () => (TERM_THEMES[settings().theme] ? settings().theme : (mq.matches ? 'dark' : 'light'));
  function applyTheme() {
    const t = resolvedTheme();
    document.documentElement.dataset.theme = t;
    for (const tab of S.tabs) if (tab.term) tab.term.options.theme = TERM_THEMES[t];
    const btn = $('#btnTheme');
    if (btn) btn.title = `Tema: ${(THEMES.find(([v]) => v === settings().theme) || THEMES[0])[1]}`;
    // Windows: warna tombol jendela (minimize/maximize/close) mengikuti tema
    if (WIN() && api.setTitlebarColors) {
      const cs = getComputedStyle(document.documentElement);
      api.setTitlebarColors({ color: cs.getPropertyValue('--bg-2').trim(), symbolColor: cs.getPropertyValue('--text-2').trim() });
    }
  }
  mq.addEventListener('change', () => { if (settings().theme === 'system') applyTheme(); });

  async function saveSettings(patch) {
    S.data.settings = await api.saveSettings(patch);
    applyTheme();
    for (const tab of S.tabs) {
      if (!tab.term) continue;
      tab.term.options.fontSize = settings().fontSize;
      tab.term.options.fontFamily = settings().fontFamily;
      tab.term.options.scrollback = settings().scrollback;
    }
    fitActive();
  }

  // ================================================================ toast
  function toast(msg, kind = 'info', action) {
    const ic = kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'bolt';
    const el = h(`<div class="toast ${kind}">${icon(ic)}<span>${esc(msg)}</span></div>`);
    if (action) {
      const b = h(`<button class="btn btn-sm">${esc(action.label)}</button>`);
      b.onclick = () => { action.fn(); el.remove(); };
      el.append(b);
    }
    $('#toasts').append(el);
    setTimeout(() => el.remove(), kind === 'err' ? 8000 : 4500);
  }

  // ================================================================ context menu
  const ctx = $('#ctxMenu');
  function showMenu(x, y, items) {
    ctx.innerHTML = '';
    for (const it of items) {
      if (!it) continue;
      if (it === 'sep') { ctx.append(h('<div class="ctx-sep"></div>')); continue; }
      if (it.header) { ctx.append(h(`<div class="ctx-label">${esc(it.header)}</div>`)); continue; }
      const el = h(`<div class="ctx-item ${it.danger ? 'danger' : ''} ${it.disabled ? 'disabled' : ''}">${icon(it.icon || 'chevronRight', 'ic-sm')}<span>${esc(it.label)}</span></div>`);
      el.onclick = () => { hideMenu(); it.fn && it.fn(); };
      ctx.append(el);
    }
    ctx.classList.remove('hidden');
    const r = ctx.getBoundingClientRect();
    ctx.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
    ctx.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;
  }
  const hideMenu = () => ctx.classList.add('hidden');
  document.addEventListener('mousedown', (e) => {
    if (!ctx.contains(e.target)) hideMenu();
    const pop = $('#transferPop');
    if (!pop.contains(e.target) && !$('#sbTransfers').contains(e.target)) pop.classList.add('hidden');
  });
  window.addEventListener('blur', hideMenu);
  window.addEventListener('resize', hideMenu);

  // ================================================================ modal
  let modalDepth = 0;
  function modal({ title, body, icon: ic, iconKind = '', wide = false, buttons, onMount, validate }) {
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const root = h(`<div class="modal-backdrop"><div class="modal ${wide ? 'wide' : ''}" role="dialog">
        <div class="modal-head">${ic ? `<div class="modal-icon ${iconKind}">${icon(ic)}</div>` : ''}<h3>${esc(title)}</h3></div>
        <div class="modal-body"></div><div class="modal-foot"></div></div></div>`);
      const bodyEl = $('.modal-body', root);
      if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
      let primary = null;
      const close = (val) => {
        root.remove();
        modalDepth--;
        document.removeEventListener('keydown', onKey, true);
        resolve(val);
        if (prevFocus && document.contains(prevFocus)) prevFocus.focus();
        else if (S.active && S.active.term) S.active.term.focus();
      };
      for (const b of buttons) {
        const btn = h(`<button class="btn ${b.primary ? 'btn-primary' : ''} ${b.danger ? 'btn-danger' : ''} ${b.left ? 'left' : ''}">${esc(b.label)}</button>`);
        btn.onclick = async () => {
          if (b.cancel) return close(null);
          let value;
          if (validate && !b.noValidate) {
            try { value = await validate(root, b.id); } catch (e) {
              let err = $('.form-err', root);
              if (!err) { err = h('<div class="warn-box form-err"></div>'); bodyEl.prepend(err); }
              err.textContent = e.message;
              return undefined;
            }
          }
          return close({ id: b.id, value });
        };
        if (b.primary) primary = btn;
        $('.modal-foot', root).append(btn);
      }
      const onKey = (e) => {
        if (!document.contains(root) || root !== $('#modalRoot').lastElementChild) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); }
        if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && primary) {
          e.preventDefault(); e.stopPropagation(); primary.click();
        }
      };
      document.addEventListener('keydown', onKey, true);
      $('#modalRoot').append(root);
      modalDepth++;
      if (onMount) onMount(root);
      const first = $('input:not([type=checkbox]):not([disabled]), select, textarea', root);
      (first || primary || $('button', root))?.focus();
    });
  }

  async function confirmBox(title, message, okLabel = 'OK', danger = false) {
    const r = await modal({
      title, icon: danger ? 'alert' : 'bolt', iconKind: danger ? 'danger' : '',
      body: `<p>${message}</p>`,
      buttons: [{ id: 'no', label: 'Batal', cancel: true }, { id: 'yes', label: okLabel, primary: !danger, danger }],
    });
    return !!r;
  }

  async function askText({ title, label, value = '', placeholder = '', okLabel = 'OK', ic = 'edit', mono = false }) {
    const r = await modal({
      title, icon: ic,
      body: `<div class="field"><label>${esc(label)}</label><input class="input ${mono ? 'mono' : ''}" id="askInput" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false"></div>`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'ok', label: okLabel, primary: true }],
      onMount: (el) => { const i = $('#askInput', el); setTimeout(() => { i.focus(); i.select(); }, 0); },
      validate: (el) => {
        const v = $('#askInput', el).value.trim();
        if (!v) throw new Error('Tidak boleh kosong');
        return v;
      },
    });
    return r ? r.value : null;
  }

  // ================================================================ data
  async function refreshData() {
    S.data = await api.getState();
    renderSidebar();
    renderWelcome();
    renderQuickList();
  }
  const refreshSoon = debounce(refreshData, 200);

  // ================================================================ chrome
  function setupChrome() {
    $('#brandLogo').innerHTML = icon('terminal');
    $('#quickIc').innerHTML = icon('bolt', 'ic-sm');
    $('#searchIc').innerHTML = icon('search', 'ic-sm');
    $('#tabAdd').innerHTML = icon('plus');
    $('#quickInput').setAttribute('list', 'quickList');
    document.body.append(h('<datalist id="quickList"></datalist>'));

    if (!MAC()) {
      // Windows/Linux: menu aplikasi dibuka dari tombol ≡ (title bar dibuat sendiri, tanpa menu bar bawaan)
      const mb = h(`<button class="icon-btn menu-btn" id="btnAppMenu" title="Menu (Alt)">${icon('menu')}</button>`);
      $('.titlebar').prepend(mb);
      const openMenu = () => { const r = mb.getBoundingClientRect(); api.menuPopup(r.left, r.bottom + 2); };
      mb.onclick = openMenu;
      // Alt saja (ditekan lalu dilepas tanpa tombol lain) membuka menu, seperti app Windows pada umumnya
      let altAlone = false;
      document.addEventListener('keydown', (e) => { altAlone = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey; }, true);
      document.addEventListener('keyup', (e) => {
        // Tidak saat fokus di terminal / RDP: di sana Alt dipakai sebagai Meta (Alt+B, Alt+F, …).
        const busy = document.activeElement && document.activeElement.closest('.xterm, .rdp-wrap');
        if (e.key === 'Alt' && altAlone && !modalDepth && !busy) openMenu();
        altAlone = false;
      }, true);
      window.addEventListener('blur', () => { altAlone = false; });
    }

    const ta = $('#titleActions');
    ta.innerHTML = `
      <button class="icon-btn" id="btnConsole" title="${withKey('Serial console baru', 'newConsole')}">${icon('plug')}</button>
      <button class="icon-btn" id="btnImport" title="Import sessions">${icon('import')}</button>
      <button class="icon-btn" id="btnExport" title="Export sessions">${icon('export')}</button>
      <button class="icon-btn" id="btnSplit" title="${withKey('Bagi layar', 'toggleSplit')}">${icon('grid')}</button>
      <button class="icon-btn" id="btnMulti" title="${withKey('Multi-execution: ketik ke semua terminal', 'toggleMulti')}">${icon('broadcast')}</button>
      <button class="icon-btn" id="btnTheme">${icon('palette')}</button>
      <button class="icon-btn" id="btnSettings" title="${withKey('Settings', 'settings')}">${icon('sliders')}</button>`;
    $('#btnConsole').onclick = () => openConsoleDialog();
    $('#btnImport').onclick = doImport;
    $('#btnExport').onclick = doExport;
    $('#btnTheme').onclick = themeMenu;
    $('#btnSplit').onclick = splitMenu;
    $('#btnMulti').onclick = toggleMulti;
    $('#btnSettings').onclick = openSettings;

    $('#sideBtns').innerHTML = `
      <button class="icon-btn" id="btnNewSession" title="${withKey('Session baru', 'newSession')}">${icon('plus')}</button>
      <button class="icon-btn" id="btnNewGroup" title="${withKey('Group baru', 'newGroup')}">${icon('folderPlus')}</button>`;
    $('#btnNewSession').onclick = () => openSessionDialog();
    $('#btnNewGroup').onclick = () => openGroupDialog();
    $('#tabAdd').onclick = () => openSessionDialog();
    $('#tabAdd').title = withKey('Session baru (SSH, serial console, Remote Desktop)', 'newSession');

    $('#sideTabs').onclick = (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      S.sideTab = b.dataset.tab;
      $$('#sideTabs button').forEach((x) => x.classList.toggle('active', x === b));
      $('#sessionTree').classList.toggle('hidden', S.sideTab !== 'sessions');
      $('#historyList').classList.toggle('hidden', S.sideTab !== 'history');
      $('#searchInput').placeholder = S.sideTab === 'sessions' ? 'Cari session…' : 'Cari history…';
      if (S.sideTab === 'history') refreshData(); else renderSidebar();
    };
    $('#searchInput').oninput = (e) => { S.filter = e.target.value; renderSidebar(); };

    $('#quickForm').onsubmit = (e) => { e.preventDefault(); quickConnect(); };

    // sidebar resize
    document.documentElement.style.setProperty('--sidebar-w', `${settings().sidebarWidth || 270}px`);
    dragResize($('#sideSplitter'), (dx, start) => {
      const w = Math.max(200, Math.min(520, start + dx));
      document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
      fitActive();
      return w;
    }, () => $('#sidebar').getBoundingClientRect().width, (w) => { settings().sidebarWidth = Math.round(w); api.saveSettings({ sidebarWidth: Math.round(w) }); });

    $('#sbTransfers').onclick = () => {
      const pop = $('#transferPop');
      pop.classList.toggle('hidden');
      renderTransferPop();
    };
  }

  function dragResize(handle, onMove, getStart, onEnd) {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const x0 = e.clientX;
      const start = getStart();
      let last = start;
      handle.classList.add('dragging');
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = 'col-resize';
      const move = (ev) => { last = onMove(ev.clientX - x0, start); };
      const up = () => {
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        if (onEnd) onEnd(last);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }

  function toggleTheme() {
    saveSettings({ theme: isLightTheme(resolvedTheme()) ? 'dark' : 'light' });
  }

  function themeMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, [{ header: 'Tema' }, ...THEMES.map(([v, l]) => ({
      label: l, icon: settings().theme === v ? 'check' : 'palette', fn: () => saveSettings({ theme: v }),
    }))]);
  }

  const themeCard = ([v, l]) => {
    const t = TERM_THEMES[v] || TERM_THEMES[mq.matches ? 'dark' : 'light'];
    return `<button type="button" class="theme-card" data-v="${v}"><span class="theme-prev" style="background:${t.background};color:${t.foreground}"><b>~ $ ls</b>${['cursor', 'green', 'yellow', 'red'].map((c) => `<i style="background:${t[c]}"></i>`).join('')}</span><span class="theme-name">${l}</span></button>`;
  };

  function renderQuickList() {
    const seen = new Set();
    const opts = [];
    for (const hh of S.data.history) {
      if (hh.kind === 'serial' || hh.kind === 'rdp') continue;
      const k = `${hh.username}@${hh.host}${hh.port !== 22 ? `:${hh.port}` : ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      opts.push(`<option value="${esc(k)}"></option>`);
      if (opts.length >= 20) break;
    }
    $('#quickList').innerHTML = opts.join('');
  }

  // ================================================================ sidebar: sessions
  const liveSessions = () => {
    const m = new Map();
    for (const t of S.tabs) if (t.target.sessionId && t.status === 'connected') m.set(t.target.sessionId, (m.get(t.target.sessionId) || 0) + 1);
    return m;
  };
  const sessMatch = (s) => {
    const f = S.filter.trim().toLowerCase();
    if (!f) return true;
    return [s.name, s.host, s.username, s.notes, s.portName].some((x) => (x || '').toLowerCase().includes(f));
  };
  const hostLabel = (s) => (s.type === 'rdp' ? rdpLabel(s) : s.type === 'serial' ? serialLabel(serialCfg(s)) : `${s.username ? `${s.username}@` : ''}${s.host}${Number(s.port) !== 22 ? `:${s.port}` : ''}`);

  function sessHtml(s, live) {
    const c = safeColor(s.color);
    return `<div class="sess ${S.selected === s.id ? 'selected' : ''}" draggable="true" data-sid="${s.id}" title="${esc(hostLabel(s))}">
      ${c ? `<span class="sess-color" style="background:${c}"></span>` : ''}
      <span class="sess-ic">${icon(s.type === 'rdp' ? 'monitor' : s.type === 'serial' ? 'plug' : 'terminal')}</span>
      <div class="sess-text"><div class="sess-name">${esc(s.name)}</div><div class="sess-sub">${esc(hostLabel(s))}</div></div>
      <span class="sess-badges">${s.type === 'ssh' || !s.type ? (s.authType === 'key' ? icon('key', 'ic-sm') : '') : ''}${s.hasPassword || s.hasPassphrase ? icon('lock', 'ic-sm') : ''}${live.get(s.id) ? '<span class="sess-live" title="Sedang terhubung"></span>' : ''}</span>
    </div>`;
  }

  function renderTree() {
    const el = $('#sessionTree');
    const { groups, sessions } = S.data;
    const live = liveSessions();
    if (!sessions.length && !groups.length) {
      el.innerHTML = `<div class="empty">${icon('server')}Belum ada session.<br><a class="link" id="emptyNew" style="color:var(--accent);cursor:pointer">+ Buat session baru</a></div>`;
      $('#emptyNew').onclick = () => openSessionDialog();
      return;
    }
    let html = '';
    for (const g of groups) {
      const items = sessions.filter((s) => s.groupId === g.id && sessMatch(s));
      if (S.filter && !items.length) continue;
      const collapsed = g.collapsed && !S.filter;
      html += `<div class="grp ${collapsed ? 'collapsed' : ''}" data-gid="${g.id}">
        <div class="grp-head" data-gid="${g.id}">${icon('chevronDown', 'ic-sm chev')}${icon('folder', 'ic-sm grp-folder')}
          <span class="grp-name">${esc(g.name)}</span><span class="count">${items.length}</span>
          <button class="icon-btn grp-add" data-act="add" title="Session baru di group ini">${icon('plus', 'ic-sm')}</button></div>
        <div class="grp-items" data-gid="${g.id}">${items.map((s) => sessHtml(s, live)).join('')}</div></div>`;
    }
    const ung = sessions.filter((s) => !s.groupId && sessMatch(s));
    if (ung.length || (!S.filter && groups.length)) {
      html += `<div class="grp ungrouped" data-gid=""><div class="grp-head static">${groups.length ? 'Tanpa group' : 'Sessions'}</div>
        <div class="grp-items" data-gid="" style="min-height:24px">${ung.map((s) => sessHtml(s, live)).join('')}</div></div>`;
    }
    if (!html) html = `<div class="empty">Tidak ada yang cocok dengan “${esc(S.filter)}”</div>`;
    el.innerHTML = html;
  }

  function bindTree() {
    const el = $('#sessionTree');
    el.addEventListener('click', (e) => {
      const add = e.target.closest('[data-act="add"]');
      if (add) { e.stopPropagation(); openSessionDialog(null, { groupId: add.closest('.grp-head').dataset.gid }); return; }
      const gh = e.target.closest('.grp-head[data-gid]');
      if (gh && !gh.classList.contains('static')) {
        const g = S.data.groups.find((x) => x.id === gh.dataset.gid);
        if (!g) return;
        g.collapsed = !g.collapsed;
        gh.parentElement.classList.toggle('collapsed', g.collapsed);
        api.collapseGroup(g.id, g.collapsed);
        return;
      }
      const s = e.target.closest('.sess');
      if (s) { S.selected = s.dataset.sid; $$('.sess', el).forEach((x) => x.classList.toggle('selected', x === s)); }
    });
    el.addEventListener('dblclick', (e) => {
      const s = e.target.closest('.sess');
      if (s) openSession(s.dataset.sid, 'ssh');
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const s = e.target.closest('.sess');
      if (s) {
        S.selected = s.dataset.sid;
        $$('.sess', el).forEach((x) => x.classList.toggle('selected', x === s));
        return sessionMenu(e.clientX, e.clientY, s.dataset.sid);
      }
      const gh = e.target.closest('.grp-head[data-gid]');
      if (gh && gh.dataset.gid) return groupMenu(e.clientX, e.clientY, gh.dataset.gid);
      return showMenu(e.clientX, e.clientY, [
        { label: 'Session baru…', icon: 'plus', fn: () => openSessionDialog() },
        { label: 'Group baru…', icon: 'folderPlus', fn: () => openGroupDialog() },
        { label: 'Serial console baru…', icon: 'plug', fn: () => openConsoleDialog() },
        { label: 'Remote Desktop (RDP) baru…', icon: 'monitor', fn: () => openSessionDialog(null, { type: 'rdp' }) },
      ]);
    });
    // drag & drop session ke group
    el.addEventListener('dragstart', (e) => {
      const s = e.target.closest('.sess');
      if (!s) return;
      e.dataTransfer.setData('text/x-sshdeck-session', s.dataset.sid);
      e.dataTransfer.effectAllowed = 'move';
      s.classList.add('dragging');
    });
    el.addEventListener('dragend', () => $$('.dragging, .drop-target', el).forEach((x) => x.classList.remove('dragging', 'drop-target')));
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/x-sshdeck-session')) return;
      const g = e.target.closest('.grp');
      $$('.drop-target', el).forEach((x) => x !== g && x.classList.remove('drop-target'));
      if (g) { e.preventDefault(); g.classList.add('drop-target'); }
    });
    el.addEventListener('drop', async (e) => {
      const sid = e.dataTransfer.getData('text/x-sshdeck-session');
      const g = e.target.closest('.grp');
      if (!sid || !g) return;
      e.preventDefault();
      await api.moveSession(sid, g.dataset.gid || null);
      refreshData();
    });
  }

  function sessionMenu(x, y, sid) {
    const s = S.data.sessions.find((z) => z.id === sid);
    if (!s) return;
    if (s.type === 'rdp') {
      showMenu(x, y, [
        { header: s.name },
        { label: s.rdpMode === 'external' ? `Buka di ${RDP_APP()}` : 'Buka di tab', icon: 'monitor', fn: () => openSession(sid) },
        s.rdpMode === 'external'
          ? { label: 'Buka di tab SSH Deck', icon: 'monitor', fn: () => createTab({ target: { sessionId: sid }, kind: 'rdp', title: s.name, color: safeColor(s.color), host: hostLabel(s) }) }
          : { label: `Buka di ${RDP_APP()}`, icon: 'external', fn: () => launchRdp({ sessionId: sid }, s.name) },
        'sep',
        { label: 'Edit…', icon: 'edit', fn: () => openSessionDialog(s) },
        { label: 'Duplikat', icon: 'copy', fn: async () => { await api.duplicateSession(sid); refreshData(); } },
        { label: 'Salin alamat', icon: 'link', fn: () => { api.clipboardWrite(`${s.host}${s.port !== 3389 ? `:${s.port}` : ''}`); toast('Alamat disalin', 'ok'); } },
        s.hasPassword ? { label: 'Hapus password tersimpan', icon: 'lock', fn: async () => { await api.clearSecret(sid, 'password'); refreshData(); toast('Password dihapus dari penyimpanan', 'ok'); } } : null,
        'sep',
        { label: 'Hapus session', icon: 'trash', danger: true, fn: async () => {
          if (await confirmBox('Hapus session', `Hapus session <b>${esc(s.name)}</b>?`, 'Hapus', true)) { await api.deleteSession(sid); refreshData(); }
        } },
      ]);
      return;
    }
    if (s.type === 'serial') {
      showMenu(x, y, [
        { header: s.name },
        { label: 'Buka Console', icon: 'plug', fn: () => openSession(sid) },
        'sep',
        { label: 'Edit…', icon: 'edit', fn: () => openSessionDialog(s) },
        { label: 'Duplikat', icon: 'copy', fn: async () => { await api.duplicateSession(sid); refreshData(); } },
        'sep',
        { label: 'Hapus session', icon: 'trash', danger: true, fn: async () => {
          if (await confirmBox('Hapus session', `Hapus session <b>${esc(s.name)}</b>?`, 'Hapus', true)) { await api.deleteSession(sid); refreshData(); }
        } },
      ]);
      return;
    }
    showMenu(x, y, [
      { header: s.name },
      { label: 'Buka SSH', icon: 'terminal', fn: () => openSession(sid, 'ssh') },
      { label: 'Buka SFTP saja', icon: 'folder', fn: () => openSession(sid, 'sftp') },
      'sep',
      { label: 'Edit…', icon: 'edit', fn: () => openSessionDialog(s) },
      { label: 'Duplikat', icon: 'copy', fn: async () => { await api.duplicateSession(sid); refreshData(); } },
      { label: 'Salin perintah ssh', icon: 'link', fn: () => { api.clipboardWrite(`ssh ${s.port !== 22 ? `-p ${s.port} ` : ''}${s.username ? `${s.username}@` : ''}${s.host}`); toast('Perintah ssh disalin', 'ok'); } },
      (s.hasPassword || s.hasPassphrase) ? { label: 'Hapus password tersimpan', icon: 'lock', fn: async () => { await api.clearSecret(sid, 'password'); await api.clearSecret(sid, 'passphrase'); refreshData(); toast('Password dihapus dari penyimpanan', 'ok'); } } : null,
      'sep',
      { label: 'Hapus session', icon: 'trash', danger: true, fn: async () => {
        if (await confirmBox('Hapus session', `Hapus session <b>${esc(s.name)}</b>? Password tersimpan juga ikut dihapus.`, 'Hapus', true)) {
          await api.deleteSession(sid); refreshData();
        }
      } },
    ]);
  }

  function groupMenu(x, y, gid) {
    const g = S.data.groups.find((z) => z.id === gid);
    if (!g) return;
    const n = S.data.sessions.filter((s) => s.groupId === gid).length;
    showMenu(x, y, [
      { header: g.name },
      { label: 'Session baru di group ini…', icon: 'plus', fn: () => openSessionDialog(null, { groupId: gid }) },
      { label: 'Rename…', icon: 'edit', fn: () => openGroupDialog(g) },
      'sep',
      { label: 'Hapus group', icon: 'trash', danger: true, fn: async () => {
        if (!n) { await api.deleteGroup(gid, false); return refreshData(); }
        const r = await modal({
          title: `Hapus group “${g.name}”`, icon: 'alert', iconKind: 'danger',
          body: `<p>Group ini berisi <b>${n}</b> session. Session-nya mau diapakan?</p>`,
          buttons: [
            { id: 'c', label: 'Batal', cancel: true, left: true },
            { id: 'all', label: `Hapus juga ${n} session`, danger: true },
            { id: 'keep', label: 'Pindahkan ke “Tanpa group”', primary: true },
          ],
        });
        if (!r) return undefined;
        await api.deleteGroup(gid, r.id === 'all');
        return refreshData();
      } },
    ]);
  }

  // ================================================================ sidebar: history
  function renderHistory() {
    const el = $('#historyList');
    const f = S.filter.trim().toLowerCase();
    const list = S.data.history.filter((x) => !f || [x.name, x.host, x.username].some((v) => (v || '').toLowerCase().includes(f)));
    if (!list.length) {
      el.innerHTML = `<div class="empty">${icon('clock')}${f ? 'Tidak ada yang cocok' : 'Belum ada history koneksi'}</div>`;
      return;
    }
    let html = '';
    let lastDay = '';
    for (const x of list.slice(0, 300)) {
      const day = dayLabel(x.start);
      if (day !== lastDay) { html += `<div class="hist-day">${day}</div>`; lastDay = day; }
      const dur = x.connectedAt ? (x.end ? fmtDur(x.end - x.connectedAt) : (x.status === 'connected' ? 'aktif' : '')) : '';
      html += `<div class="hist" data-hid="${x.id}">
        <span class="dot ${esc(x.status)}"></span>
        <div class="hist-main">
          <div class="hist-title"><span class="hist-name">${esc(x.name)}</span><span class="badge ${x.kind === 'sftp' ? 'sftp' : x.kind === 'serial' ? 'serial' : x.kind === 'rdp' ? 'rdp' : 'ssh'}">${x.kind === 'sftp' ? 'SFTP' : x.kind === 'serial' ? 'CONSOLE' : x.kind === 'rdp' ? 'RDP' : 'SSH'}</span></div>
          <div class="hist-sub"><span class="mono">${x.kind === 'serial' ? `${esc(x.host || 'serial')} · ${esc(x.serial ? frame(serialCfg(x.serial)) : '')}` : x.kind === 'rdp' ? `${x.username ? `${esc(x.username)}@` : ''}${esc(x.host)}${x.port !== 3389 ? `:${x.port}` : ''}` : `${esc(x.username)}@${esc(x.host)}:${x.port}`}</span><span>${fmtTime(x.start)}</span>${dur ? `<span>${dur}</span>` : ''}${x.logFile ? `<span title="Ada file log">${icon('fileText', 'ic-sm')}</span>` : ''}</div>
          ${x.error ? `<div class="hist-err" title="${esc(x.error)}">${esc(x.error)}</div>` : ''}
        </div></div>`;
    }
    el.innerHTML = html;
  }

  function bindHistory() {
    const el = $('#historyList');
    const find = (e) => { const r = e.target.closest('.hist'); return r ? S.data.history.find((x) => x.id === r.dataset.hid) : null; };
    const open = (x, kind) => {
      if (x.sessionId && S.data.sessions.some((s) => s.id === x.sessionId)) openSession(x.sessionId, kind);
      else if (x.kind === 'rdp') openRdpQuick({ host: x.host, port: x.port, username: (x.username || '').split('\\').pop(), domain: (x.username || '').includes('\\') ? x.username.split('\\')[0] : '' }, x.name);
      else if (x.kind === 'serial') openSerialQuick({ ...serialCfg(x.serial), portName: (x.serial && x.serial.portName) || x.host || '' });
      else openQuick({ host: x.host, port: x.port, username: x.username }, kind);
    };
    el.addEventListener('dblclick', (e) => { const x = find(e); if (x) open(x, x.kind || 'ssh'); });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const x = find(e);
      if (!x) return;
      const hasSession = x.sessionId && S.data.sessions.some((s) => s.id === x.sessionId);
      if (x.kind === 'rdp') {
        showMenu(e.clientX, e.clientY, [
          { header: x.host },
          { label: 'Buka Remote Desktop', icon: 'monitor', fn: () => open(x, 'rdp') },
          !hasSession ? { label: 'Simpan sebagai session…', icon: 'save', fn: () => openSessionDialog(null, { type: 'rdp', host: x.host, port: x.port, username: (x.username || '').split('\\').pop() }) } : null,
          { label: 'Salin host', icon: 'copy', fn: () => api.clipboardWrite(x.host) },
        ]);
        return;
      }
      if (x.kind === 'serial') {
        showMenu(e.clientX, e.clientY, [
          { header: `${x.host || 'serial'}` },
          { label: 'Buka Console', icon: 'plug', fn: () => open(x, 'serial') },
          !hasSession ? { label: 'Simpan sebagai session…', icon: 'save', fn: () => openSessionDialog(null, { type: 'serial', ...serialCfg(x.serial), portName: x.host || '' }) } : null,
          x.logFile ? { label: 'Tampilkan file log', icon: 'fileText', fn: () => api.showItem(x.logFile) } : null,
        ]);
        return;
      }
      showMenu(e.clientX, e.clientY, [
        { header: `${x.username}@${x.host}:${x.port}` },
        { label: 'Buka SSH', icon: 'terminal', fn: () => open(x, 'ssh') },
        { label: 'Buka SFTP', icon: 'folder', fn: () => open(x, 'sftp') },
        !hasSession ? { label: 'Simpan sebagai session…', icon: 'save', fn: () => openSessionDialog(null, { host: x.host, port: x.port, username: x.username }) } : null,
        x.logFile ? { label: 'Tampilkan file log', icon: 'fileText', fn: () => api.showItem(x.logFile) } : null,
        { label: 'Salin host', icon: 'copy', fn: () => api.clipboardWrite(x.host) },
      ]);
    });
  }

  function renderSidebar() {
    if (S.sideTab === 'sessions') renderTree(); else renderHistory();
    const f = $('#sideFooter');
    if (S.sideTab === 'sessions') {
      f.innerHTML = `<span>${S.data.sessions.length} session · ${S.data.groups.length} group</span><a id="sfLog">Folder log</a>`;
      $('#sfLog').onclick = () => api.openLogDir();
    } else {
      f.innerHTML = `<span>${S.data.history.length} entri · dobel-klik untuk buka</span><a id="sfClear">Hapus history</a>`;
      $('#sfClear').onclick = async () => {
        if (await confirmBox('Hapus history', 'Hapus semua history koneksi? File log tidak ikut terhapus.', 'Hapus', true)) {
          await api.clearHistory(); refreshData();
        }
      };
    }
  }

  // ================================================================ dialogs: session & group
  async function openGroupDialog(g = null) {
    const name = await askText({ title: g ? 'Rename group' : 'Group baru', label: 'Nama group', value: g ? g.name : '', placeholder: 'contoh: Production, Client A, Lab', ic: 'folderPlus', okLabel: g ? 'Simpan' : 'Buat' });
    if (!name) return null;
    try {
      const saved = await api.saveGroup({ id: g ? g.id : undefined, name });
      await refreshData();
      return saved;
    } catch (e) { toast(e.message, 'err'); return null; }
  }

  function serialFieldsHtml(c) {
    return `
      <div class="field"><label>Port serial</label>
        <div class="input-row"><input class="input mono grow" id="f_sport" list="f_sportList" value="${esc(c.portName)}" placeholder="Kosongkan = pilih saat connect (contoh: ${MAC() ? 'cu.usbserial-1410' : WIN() ? 'COM3' : 'ttyUSB0'})" spellcheck="false"><button type="button" class="btn" id="f_sscan">Deteksi</button></div>
        <datalist id="f_sportList"></datalist>
        <div class="hint" id="f_sportHint" style="margin-top:5px">Colok kabel USB-console, lalu klik Deteksi.</div></div>
      <div class="grid4">
        <div class="field"><label>Baud rate</label><input class="input mono" id="f_baud" list="f_baudList" value="${esc(c.baudRate)}"><datalist id="f_baudList">${BAUDS.map((b) => `<option value="${b}"></option>`).join('')}</datalist></div>
        <div class="field"><label>Data bits</label><select class="input" id="f_db">${[8, 7].map((v) => `<option ${+c.dataBits === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>Parity</label><select class="input" id="f_par">${['none', 'even', 'odd'].map((v) => `<option value="${v}" ${c.parity === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></div>
        <div class="field"><label>Stop bits</label><select class="input" id="f_sb">${[1, 2].map((v) => `<option ${+c.stopBits === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      </div>
      <div class="grid2">
        <div class="field"><label>Flow control</label><select class="input" id="f_fc"><option value="none" ${c.flowControl !== 'hardware' ? 'selected' : ''}>None</option><option value="hardware" ${c.flowControl === 'hardware' ? 'selected' : ''}>Hardware (RTS/CTS)</option></select></div>
        <div class="field"><label>Backspace</label><label class="check" style="height:32px"><input type="checkbox" id="f_bs" ${c.bsCtrlH ? 'checked' : ''}> Kirim ^H (bukan DEL)</label></div>
      </div>
      <p class="hint" style="margin:0 0 12px">Default umum: Palo Alto, Cisco, Juniper, FortiGate = <b>9600 8N1</b> · F5 BIG-IP = 19200 · Aruba CX, MikroTik = 115200.</p>`;
  }

  function mountSerialFields(el) {
    const scan = async () => {
      const ports = await api.serialList();
      $('#f_sportList', el).innerHTML = ports.map((p) => `<option value="${esc(p)}"></option>`).join('');
      $('#f_sportHint', el).textContent = ports.length
        ? `Terdeteksi: ${ports.join(', ')}`
        : 'Belum ada port terdeteksi. Cek kabel; adaptor Prolific / Silicon Labs (CP210x) kadang perlu driver dari vendor.';
      if (ports.length === 1 && !$('#f_sport', el).value) $('#f_sport', el).value = ports[0];
    };
    $('#f_sscan', el).onclick = scan;
    scan();
  }

  function readSerialFields(el) {
    const baud = parseInt($('#f_baud', el).value, 10);
    if (!(baud >= 50 && baud <= 4000000)) throw new Error('Baud rate tidak valid');
    return {
      portName: $('#f_sport', el).value.trim(),
      baudRate: baud,
      dataBits: +$('#f_db', el).value,
      parity: $('#f_par', el).value,
      stopBits: +$('#f_sb', el).value,
      flowControl: $('#f_fc', el).value,
      bsCtrlH: $('#f_bs', el).checked,
    };
  }

  async function openSessionDialog(existing = null, preset = {}) {
    const s = existing ? { ...existing } : {
      type: preset.type || 'ssh', domain: preset.domain || '',
      name: '', groupId: preset.groupId || null, host: preset.host || '', port: preset.port || 22,
      username: preset.username || '', authType: preset.authType || 'password', keyPath: preset.keyPath || '',
      savePassword: true, startupCmd: '', logging: false, color: '', notes: '',
      ...serialCfg(preset),
    };
    let type = ['serial', 'rdp'].includes(s.type) ? s.type : 'ssh';
    const SCREENS = [['fullscreen', 'Otomatis (ikuti ukuran tab / layar penuh)'], ['1280x720', '1280 × 720'], ['1280x800', '1280 × 800'], ['1440x900', '1440 × 900'], ['1600x900', '1600 × 900'], ['1920x1080', '1920 × 1080'], ['2560x1440', '2560 × 1440']];
    const rd = {
      host: s.host || '', port: existing && s.type === 'rdp' ? s.port : ((preset.type === 'rdp' && preset.port) || 3389), username: s.username || '', domain: s.domain || preset.domain || '',
      screen: s.screen || 'fullscreen', multimon: !!s.multimon, clipboard: s.clipboard !== false, audio: s.audio || 'local', adminSession: !!s.adminSession, gateway: s.gateway || '',
      rdpMode: s.rdpMode === 'external' ? 'external' : 'embedded', security: s.security || 'any',
      certMode: ['tofu', 'ignore', 'strict'].includes(s.certMode) ? s.certMode : s.ignoreCert === false ? 'strict' : 'tofu',
    };
    const enc = S.data.encryptionAvailable;
    const groupOpts = () => `<option value="">— Tanpa group —</option>${S.data.groups.map((g) => `<option value="${g.id}" ${g.id === s.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}<option value="__new">+ Group baru…</option>`;
    const body = `
      <div class="seg type-seg" id="f_type"><button type="button" data-v="ssh">SSH / SFTP</button><button type="button" data-v="serial">Serial Console</button><button type="button" data-v="rdp">Remote Desktop</button></div>
      <div class="grid2">
        <div class="field"><label>Nama session</label><input class="input" id="f_name" value="${esc(s.name)}" placeholder="contoh: Web Server Prod / Console PA-3220"></div>
        <div class="field"><label>Group</label><select class="input" id="f_group">${groupOpts()}</select></div>
      </div>
      <div id="sec_ssh">
        <div class="grid-hp">
          <div class="field"><label>Host / IP</label><input class="input mono" id="f_host" value="${esc(s.host)}" placeholder="10.10.1.5 atau server.domain.com" spellcheck="false"></div>
          <div class="field"><label>Port</label><input class="input mono" id="f_port" type="number" min="1" max="65535" value="${esc(s.port)}"></div>
        </div>
        <div class="field"><label>Username</label><input class="input mono" id="f_user" value="${esc(s.username)}" placeholder="root" spellcheck="false"></div>
        <div class="field"><label>Autentikasi</label>
          <div class="seg" id="f_auth">
            <button type="button" data-v="password">Password</button><button type="button" data-v="key">Private Key</button><button type="button" data-v="agent">SSH Agent</button>
          </div></div>
        <div id="sec_password">
          <div class="field"><label>Password</label><input class="input" id="f_pw" type="password" placeholder="${s.hasPassword ? '•••••••• tersimpan — kosongkan bila tidak diubah' : 'Kosongkan untuk ditanya saat connect'}"></div>
        </div>
        <div id="sec_key">
          <div class="field"><label>File private key</label>
            <div class="input-row"><input class="input mono grow" id="f_key" value="${esc(s.keyPath)}" placeholder="~/.ssh/id_ed25519" spellcheck="false"><button type="button" class="btn" id="f_keyBrowse">Pilih…</button></div></div>
          <div class="field"><label>Passphrase key (bila ada)</label><input class="input" id="f_pp" type="password" placeholder="${s.hasPassphrase ? '•••••••• tersimpan — kosongkan bila tidak diubah' : 'Kosongkan bila key tidak ber-passphrase / ditanya saat connect'}"></div>
        </div>
        <div id="sec_agent"><p class="hint" style="margin:0 0 12px">${WIN()
          ? 'Memakai OpenSSH Authentication Agent Windows (service <span class="mono">ssh-agent</span>) atau Pageant/1Password bila <span class="mono">SSH_AUTH_SOCK</span> diset. Cocok bila key sudah di-<span class="mono">ssh-add</span>. Bila ditolak, app akan menanyakan password.'
          : `Memakai ssh-agent ${MAC() ? 'macOS' : ''} (<span class="mono">SSH_AUTH_SOCK</span>). Cocok bila key sudah di-<span class="mono">ssh-add</span> atau memakai 1Password${MAC() ? '/Secretive' : ''}. Bila ditolak, app akan menanyakan password.`}</p></div>
        <label class="check" style="margin-bottom:6px"><input type="checkbox" id="f_save" ${s.savePassword ? 'checked' : ''} ${enc ? '' : 'disabled'}> Simpan password/passphrase (terenkripsi ${ENC_AT()})</label>
        ${enc ? '' : `<p class="hint">Enkripsi ${MAC() ? 'Keychain ' : ''}tidak tersedia, password tidak akan disimpan.</p>`}
      </div>
      <div id="sec_serial">${serialFieldsHtml(serialCfg(s))}</div>
      <div id="sec_rdp">
        <div class="field"><label>Tampilkan di</label>
          <div class="seg" id="r_mode"><button type="button" data-v="embedded">Tab SSH Deck</button><button type="button" data-v="external">${MAC() ? 'Microsoft Windows App' : 'Remote Desktop Connection'}</button></div></div>
        <div class="grid-hp">
          <div class="field"><label>Host / IP Windows</label><input class="input mono" id="r_host" value="${esc(rd.host)}" placeholder="10.0.0.50 atau jumpserver.domain.local" spellcheck="false"></div>
          <div class="field"><label>Port</label><input class="input mono" id="r_port" type="number" min="1" max="65535" value="${esc(rd.port)}"></div>
        </div>
        <div class="grid2">
          <div class="field"><label>Username</label><input class="input mono" id="r_user" value="${esc(rd.username)}" placeholder="administrator" spellcheck="false"></div>
          <div class="field"><label>Domain (opsional)</label><input class="input mono" id="r_dom" value="${esc(rd.domain)}" placeholder="CORP" spellcheck="false"></div>
        </div>
        <div class="field"><label>Password</label><input class="input" id="r_pw" type="password" placeholder="${s.type === 'rdp' && s.hasPassword ? '•••••••• tersimpan — kosongkan bila tidak diubah' : 'Kosongkan untuk ditanya saat connect'}"></div>
        <label class="check" style="margin-bottom:12px"><input type="checkbox" id="r_save" ${s.type !== 'rdp' || s.savePassword ? 'checked' : ''} ${enc ? '' : 'disabled'}> Simpan password (terenkripsi ${ENC_AT()})</label>
        <div class="grid2">
          <div class="field"><label>Layar</label><select class="input" id="r_screen">${SCREENS.map(([v, l]) => `<option value="${v}" ${rd.screen === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label>Suara</label><select class="input" id="r_audio"><option value="local" ${rd.audio === 'local' ? 'selected' : ''}>Putar di ${THIS_PC()}</option><option value="remote" ${rd.audio === 'remote' ? 'selected' : ''}>Putar di server</option><option value="off" ${rd.audio === 'off' ? 'selected' : ''}>Mati</option></select></div>
        </div>
        <div class="grid2" style="margin-bottom:10px">
          <label class="check"><input type="checkbox" id="r_clip" ${rd.clipboard ? 'checked' : ''}> Clipboard bersama</label>
          <label class="check"><input type="checkbox" id="r_admin" ${rd.adminSession ? 'checked' : ''}> Admin / console session</label>
          <label class="check r-ext"><input type="checkbox" id="r_mm" ${rd.multimon ? 'checked' : ''}> Pakai semua monitor</label>
        </div>
        <div class="field r-emb"><label>Sertifikat server</label><select class="input" id="r_cert">${[['tofu', 'Percayai saat pertama connect, lalu verifikasi (disarankan)'], ['ignore', 'Abaikan — tidak diverifikasi'], ['strict', 'Wajib valid (sertifikat CA)']].map(([v, l]) => `<option value="${v}" ${rd.certMode === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="grid2">
          <div class="field"><label>RD Gateway (opsional)</label><input class="input mono" id="r_gw" value="${esc(rd.gateway)}" placeholder="rdgw.domain.com[:443]" spellcheck="false"></div>
          <div class="field r-emb"><label>Keamanan</label><select class="input" id="r_sec">${[['any', 'Otomatis'], ['nla', 'NLA'], ['tls', 'TLS'], ['rdp', 'RDP standar']].map(([v, l]) => `<option value="${v}" ${rd.security === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
        <p class="hint r-emb" style="margin:0 0 12px">Desktop Windows tampil di dalam tab SSH Deck ${HAS_GUAC() && settings().rdpEngine === 'guac' ? 'lewat <b>guacd</b> (Apache Guacamole) di Docker' : 'langsung, tanpa Docker'}. ${MAC() ? '⌘C / ⌘V di Mac menjadi Ctrl+C / Ctrl+V di Windows' : `Shortcut Windows (Ctrl+C, Ctrl+V, Alt+F4 …) diteruskan ke server; ${scLabel('closeTab')} menutup tab`}, clipboard teks otomatis tersinkron. RD Gateway, admin session, dan RDP standar ${HAS_GUAC() ? 'tetap lewat guacd (Docker)' : `dibuka di ${RDP_APP()}`}.</p>
        <p class="hint r-ext" style="margin:0 0 12px">${MAC()
          ? 'Dibuka di <b>Microsoft Windows App</b> (gratis di App Store) sebagai jendela terpisah.'
          : 'Dibuka di <b>Remote Desktop Connection</b> (mstsc, bawaan Windows) sebagai jendela terpisah.'} Password yang tersimpan disalin otomatis ke clipboard selama 30 detik — tinggal ${PASTE_KEY()} saat diminta.</p>
      </div>
      <div class="section-title">Lanjutan</div>
      <div class="field" id="sec_cmd"><label>Startup command (opsional)</label><input class="input mono" id="f_cmd" value="${esc(s.startupCmd)}" placeholder="contoh: sudo -i  atau  cd /var/log" spellcheck="false"></div>
      <div class="grid2">
        <div class="field"><label>Warna label</label><div class="colors" id="f_colors">${COLORS.map((c) => `<span class="color-sw ${c ? '' : 'none'} ${c === (s.color || '') ? 'active' : ''}" data-c="${c}" style="background:${c || 'transparent'}" title="${c || 'Tanpa warna'}"></span>`).join('')}</div></div>
        <div class="field" id="sec_log"><label>Logging</label><label class="check"><input type="checkbox" id="f_log" ${s.logging ? 'checked' : ''}> Catat output terminal ke file log</label></div>
      </div>
      <div class="field"><label>Catatan</label><textarea class="input" id="f_notes" rows="2" placeholder="opsional">${esc(s.notes)}</textarea></div>`;

    let authType = s.authType;
    let rdpMode = rd.rdpMode;
    let color = s.color || '';
    const r = await modal({
      title: existing ? `Edit session` : 'Session baru', icon: 'server', wide: true, body,
      buttons: [
        { id: 'c', label: 'Batal', cancel: true },
        { id: 'save', label: 'Simpan' },
        { id: 'go', label: 'Simpan & Connect', primary: true },
      ],
      onMount: (el) => {
        const setType = (v) => {
          type = v;
          $$('#f_type button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === v));
          $('#sec_ssh', el).classList.toggle('hidden', v !== 'ssh');
          $('#sec_cmd', el).classList.toggle('hidden', v !== 'ssh');
          $('#sec_serial', el).classList.toggle('hidden', v !== 'serial');
          $('#sec_rdp', el).classList.toggle('hidden', v !== 'rdp');
          $('#sec_log', el).classList.toggle('hidden', v === 'rdp');
        };
        setType(type);
        const setMode = (v) => {
          rdpMode = v;
          $$('#r_mode button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === v));
          $$('.r-emb', el).forEach((x) => x.classList.toggle('hidden', v !== 'embedded'));
          $$('.r-ext', el).forEach((x) => x.classList.toggle('hidden', v !== 'external'));
        };
        setMode(rdpMode);
        $('#r_mode', el).onclick = (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); };
        $('#f_type', el).onclick = (e) => { const b = e.target.closest('button'); if (b) setType(b.dataset.v); };
        if (existing) $$('#f_type button', el).forEach((b) => { b.disabled = b.dataset.v !== type; });
        const setAuth = (v) => {
          authType = v;
          $$('#f_auth button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === v));
          $('#sec_password', el).classList.toggle('hidden', v !== 'password');
          $('#sec_key', el).classList.toggle('hidden', v !== 'key');
          $('#sec_agent', el).classList.toggle('hidden', v !== 'agent');
        };
        setAuth(authType);
        $('#f_auth', el).onclick = (e) => { const b = e.target.closest('button'); if (b) setAuth(b.dataset.v); };
        $('#f_keyBrowse', el).onclick = async () => { const p = await api.pickKeyFile(); if (p) $('#f_key', el).value = p; };
        mountSerialFields(el);
        $('#f_colors', el).onclick = (e) => {
          const sw = e.target.closest('.color-sw');
          if (!sw) return;
          color = sw.dataset.c;
          $$('.color-sw', el).forEach((x) => x.classList.toggle('active', x === sw));
        };
        const sel = $('#f_group', el);
        sel.onchange = async () => {
          if (sel.value !== '__new') return;
          const g = await openGroupDialog();
          if (g) { s.groupId = g.id; sel.innerHTML = groupOpts(); sel.value = g.id; } else sel.value = s.groupId || '';
        };
        setTimeout(() => $(existing || type === 'serial' ? '#f_name' : type === 'rdp' ? '#r_host' : '#f_host', el).focus(), 0);
      },
      validate: (el) => {
        const g = $('#f_group', el).value;
        const common = {
          id: existing ? existing.id : undefined,
          name: $('#f_name', el).value.trim(),
          groupId: g && g !== '__new' ? g : null,
          logging: $('#f_log', el).checked,
          color,
          notes: $('#f_notes', el).value,
        };
        if (type === 'serial') return { data: { ...common, type: 'serial', ...readSerialFields(el) }, secrets: {} };
        if (type === 'rdp') {
          const rhost = $('#r_host', el).value.trim();
          const rport = parseInt($('#r_port', el).value, 10) || 3389;
          if (!rhost) throw new Error('Host wajib diisi');
          if (/\s/.test(rhost)) throw new Error('Host tidak boleh mengandung spasi');
          if (!(rport >= 1 && rport <= 65535)) throw new Error('Port harus 1–65535');
          return {
            data: {
              ...common, type: 'rdp', host: rhost, port: rport,
              username: $('#r_user', el).value.trim(), domain: $('#r_dom', el).value.trim(),
              savePassword: $('#r_save', el).checked, screen: $('#r_screen', el).value, audio: $('#r_audio', el).value,
              clipboard: $('#r_clip', el).checked, multimon: $('#r_mm', el).checked, adminSession: $('#r_admin', el).checked,
              gateway: $('#r_gw', el).value.trim(),
              rdpMode, security: $('#r_sec', el).value, certMode: $('#r_cert', el).value,
            },
            secrets: { password: $('#r_pw', el).value },
          };
        }
        const host = $('#f_host', el).value.trim();
        const port = parseInt($('#f_port', el).value, 10);
        if (!host) throw new Error('Host wajib diisi');
        if (/\s/.test(host)) throw new Error('Host tidak boleh mengandung spasi');
        if (!(port >= 1 && port <= 65535)) throw new Error('Port harus 1–65535');
        return {
          data: {
            ...common,
            type: 'ssh',
            host, port,
            username: $('#f_user', el).value.trim(),
            authType,
            keyPath: $('#f_key', el).value.trim(),
            savePassword: $('#f_save', el).checked,
            startupCmd: $('#f_cmd', el).value,
          },
          secrets: { password: $('#f_pw', el).value, passphrase: $('#f_pp', el).value },
        };
      },
    });
    if (!r) return;
    try {
      const saved = await api.saveSession(r.value.data, r.value.secrets);
      await refreshData();
      toast(existing ? 'Session diperbarui' : 'Session disimpan', 'ok');
      if (r.id === 'go') {
        // password yang diketik tapi tidak disimpan tetap dipakai sekali untuk connect ini
        const once = r.value.secrets.password && !saved.hasPassword ? r.value.secrets.password : null;
        openSession(saved.id, 'ssh', once);
      }
    } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'err'); }
  }

  async function openConsoleDialog() {
    const last = S.lastConsole || serialCfg({});
    const r = await modal({
      title: 'Serial console', icon: 'plug', wide: true,
      body: `<p>Sambungkan kabel console (USB-to-serial / RJ45) ke perangkat, lalu pilih port dan baud rate.</p>${serialFieldsHtml(last)}`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'go', label: 'Connect', primary: true }],
      onMount: (el) => mountSerialFields(el),
      validate: (el) => readSerialFields(el),
    });
    if (!r) return;
    S.lastConsole = r.value;
    openSerialQuick(r.value);
  }

  // ================================================================ import / export / settings
  async function doExport() {
    const p = await api.exportData();
    if (p) toast('Sessions di-export (tanpa password)', 'ok', { label: 'Tampilkan', fn: () => api.showItem(p) });
  }
  async function doImport() {
    try {
      const n = await api.importData();
      if (n == null) return;
      await refreshData();
      toast(`${n} session di-import`, 'ok');
    } catch (e) { toast(`Import gagal: ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 'err'); }
  }

  async function openSettings() {
    const st = settings();
    const row = (label, hint, control) => `<div class="settings-row"><div><div class="label">${label}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>${control}</div>`;
    const chk = (id, v) => `<input type="checkbox" id="${id}" ${v ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)">`;
    const body = `
      <div class="settings-row" style="border:0"><div><div class="label">Tema</div><div class="hint">System mengikuti tampilan ${MAC() ? 'macOS' : WIN() ? 'Windows' : 'sistem'}</div></div></div>
      <div class="theme-grid" id="s_theme">${THEMES.map(themeCard).join('')}</div>
      ${row('Ukuran font terminal', `${MAC() ? '⌘+ / ⌘−' : 'Ctrl+= / Ctrl+−'} untuk ubah cepat`, `<input class="input" type="number" id="s_fs" min="8" max="32" value="${st.fontSize}">`)}
      ${row('Font terminal', '', `<input class="input mono" id="s_ff" value="${esc(st.fontFamily)}">`)}
      ${row('Scrollback', 'Jumlah baris riwayat di terminal', `<input class="input" type="number" id="s_sb" min="500" max="200000" step="500" value="${st.scrollback}">`)}
      ${row('Copy saat seleksi', 'Teks yang diseleksi langsung tersalin (gaya MobaXterm)', chk('s_cos', st.copyOnSelect))}
      ${row('Klik kanan = paste', 'Bila mati, klik kanan menampilkan menu', chk('s_rcp', st.rightClickPaste))}
      ${row('Panel SFTP otomatis', 'Buka file browser di samping terminal tiap tab SSH', chk('s_sftp', st.sftpPanelDefault))}
      ${row('Keepalive (detik)', '0 = mati. Mencegah koneksi idle diputus firewall', `<input class="input" type="number" id="s_ka" min="0" max="600" value="${st.keepaliveSec}">`)}
      ${row('Catat log semua sesi', 'Bila mati, hanya session yang dicentang “Logging”', chk('s_log', st.logAll))}
      ${row('Konfirmasi tutup', 'Tanya dulu saat menutup tab yang masih terhubung', chk('s_cc', st.confirmClose))}
      ${row('Batas history', 'Jumlah entri history yang disimpan', `<input class="input" type="number" id="s_hl" min="10" max="5000" value="${st.historyLimit}">`)}
      ${row('Folder log', `<span class="mono">${esc(S.data.logDir)}</span>`, '<button type="button" class="btn btn-sm" id="s_openlog">Buka</button>')}
      ${row('Host key tersimpan', `${S.data.knownHostsCount} host dikenal`, '<button type="button" class="btn btn-sm" id="s_clearkh">Hapus semua</button>')}
      ${HAS_GUAC() ? `<div class="section-title" style="margin-top:14px">Remote Desktop</div>
      ${row('Mesin RDP di dalam tab', 'IronRDP jalan langsung di app. Guacamole butuh Docker; pakai bila ada masalah dengan IronRDP', `<select class="input" id="s_re"><option value="iron" ${st.rdpEngine !== 'guac' ? 'selected' : ''}>IronRDP (tanpa Docker)</option><option value="guac" ${st.rdpEngine === 'guac' ? 'selected' : ''}>Guacamole (Docker)</option></select>`)}
      ${row('Alamat guacd', 'Default 127.0.0.1:4822 (container Docker lokal). Lalu lintas ke guacd tidak terenkripsi — pakai loopback.', `<div class="input-row" style="width:260px"><input class="input mono grow" id="s_gh" value="${esc(st.guacdHost)}" spellcheck="false"><input class="input mono" id="s_gp" type="number" min="1" max="65535" value="${st.guacdPort}" style="width:80px"></div>`)}
      ${row('guacd di Docker', 'Target localhost/127.0.0.1 (mis. tunnel SSH) diarahkan ke host.docker.internal', chk('s_gd', st.guacdDocker))}
      ${row('Resolusi Retina', 'Desktop remote lebih tajam di layar Retina; matikan bila koneksi lambat (VPN)', chk('s_hd', st.rdpHiDpi))}
      ${row('Status guacd', '<span id="s_gstat">mengecek…</span>', '<button type="button" class="btn btn-sm" id="s_gstart">Jalankan via Docker</button>')}` : ''}`;
    let theme = st.theme;
    const r = await modal({
      title: 'Settings', icon: 'sliders', wide: true, body,
      buttons: [{ id: 'c', label: 'Tutup', cancel: true }, { id: 'ok', label: 'Simpan', primary: true }],
      onMount: (el) => {
        const setT = (v) => { theme = v; $$('#s_theme button', el).forEach((b) => b.classList.toggle('active', b.dataset.v === v)); };
        setT(theme);
        $('#s_theme', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { setT(b.dataset.v); saveSettings({ theme: b.dataset.v }); } };
        $('#s_openlog', el).onclick = () => api.openLogDir();
        if (HAS_GUAC()) {
          const gstat = async () => {
            const c = await api.guacdCheck().catch(() => ({ ok: false }));
            const e = $('#s_gstat', el);
            if (e) e.innerHTML = c.ok ? `<span style="color:var(--ok)">● jalan</span> di <span class="mono">${esc(c.host)}:${c.port}</span>` : `<span style="color:var(--err)">● tidak jalan</span> di <span class="mono">${esc(c.host)}:${c.port}</span>`;
          };
          gstat();
          $('#s_gstart', el).onclick = async (ev) => {
            const b = ev.currentTarget;
            b.disabled = true;
            const off = api.onGuacdProgress((m) => { const e = $('#s_gstat', el); if (e) e.textContent = m; });
            const r = await api.guacdStart().catch((e) => ({ ok: false, error: e.message }));
            off();
            b.disabled = false;
            if (r && r.ok) toast('guacd jalan', 'ok'); else toast(`guacd: ${(r && r.error) || 'gagal'}`, 'err');
            gstat();
          };
        }
        $('#s_clearkh', el).onclick = async () => {
          if (await confirmBox('Hapus host key', 'Semua host akan ditanya ulang fingerprint-nya saat connect berikutnya.', 'Hapus', true)) {
            await api.clearKnownHosts(); S.data = await api.getState(); toast('Host key dihapus', 'ok');
          }
        };
      },
      validate: (el) => ({
        theme,
        fontSize: +$('#s_fs', el).value,
        fontFamily: $('#s_ff', el).value.trim() || DEFAULT_MONO(),
        scrollback: +$('#s_sb', el).value,
        copyOnSelect: $('#s_cos', el).checked,
        rightClickPaste: $('#s_rcp', el).checked,
        sftpPanelDefault: $('#s_sftp', el).checked,
        keepaliveSec: +$('#s_ka', el).value,
        logAll: $('#s_log', el).checked,
        confirmClose: $('#s_cc', el).checked,
        historyLimit: +$('#s_hl', el).value,
        ...(HAS_GUAC() ? {
          rdpEngine: $('#s_re', el).value,
          guacdHost: $('#s_gh', el).value.trim(),
          guacdPort: +$('#s_gp', el).value,
          guacdDocker: $('#s_gd', el).checked,
          rdpHiDpi: $('#s_hd', el).checked,
        } : {}),
      }),
    });
    if (r) { await saveSettings(r.value); toast('Settings disimpan', 'ok'); }
  }

  // ================================================================ prompts dari main (host key, password, …)
  let promptChain = Promise.resolve();
  api.onPrompt((req) => {
    promptChain = promptChain.then(() => handlePrompt(req)).catch(() => {});
  });

  async function handlePrompt(req) {
    let res = null;
    try {
      if (req.kind === 'hostkey') res = await promptHostKey(req);
      else if (req.kind === 'serialPick') res = await promptSerialPick(req);
      else if (req.kind === 'confirmStartup') res = await promptStartup(req);
      else if (req.kind === 'password' || req.kind === 'passphrase') res = await promptSecret(req);
      else if (req.kind === 'rdpLogin') res = await promptRdpLogin(req);
      else if (req.kind === 'kbdint') res = await promptKbd(req);
    } finally {
      api.respondPrompt(req.reqId, res || { cancelled: true, accept: false });
    }
  }

  async function promptStartup(req) {
    const r = await modal({
      title: 'Jalankan startup command?', icon: 'alert', iconKind: 'warn', wide: true,
      body: `<p>Session <b>${esc(req.name)}</b> berasal dari file import dan punya startup command yang akan dijalankan di server:</p>
        <div class="fp-box">${esc(req.cmd)}</div><p class="hint">Jalankan hanya bila Anda mengenali perintah ini. Pertanyaan ini muncul sekali saja.</p>`,
      buttons: [{ id: 'c', label: 'Jangan jalankan', cancel: true }, { id: 'ok', label: 'Jalankan', primary: true }],
    });
    return { accept: !!r };
  }

  async function promptSerialPick(req) {
    const ports = req.ports || [];
    const body = ports.length
      ? `${req.missing ? `<div class="warn-box">Port <b class="mono">${esc(req.missing)}</b> tidak ditemukan. Pilih port lain:</div>` : ''}
        <div class="port-list">${ports.map((p, i) => `<label class="port-item"><input type="radio" name="sp" value="${esc(p.portId)}" ${i === 0 ? 'checked' : ''}>
          <div><div class="port-name mono">${esc(p.portName)}</div><div class="hint">${esc(p.displayName || 'Serial port')}${p.vendorId ? ` · VID ${esc(p.vendorId)} PID ${esc(p.productId)}` : ''}${p.serialNumber ? ` · S/N ${esc(p.serialNumber)}` : ''}</div></div></label>`).join('')}</div>`
      : `<div class="empty">${icon('plug')}Tidak ada port serial terdeteksi.<br>Pastikan kabel USB-console tercolok. Adaptor Prolific / Silicon Labs (CP210x) kadang perlu driver dari vendor.</div>`;
    const r = await modal({
      title: 'Pilih port serial', icon: 'plug', body,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, ...(ports.length ? [{ id: 'ok', label: 'Connect', primary: true }] : [])],
      validate: (el) => { const x = $('input[name=sp]:checked', el); if (!x) throw new Error('Pilih port'); return x.value; },
    });
    return r ? { portId: r.value } : { cancelled: true };
  }

  async function promptHostKey(req) {
    const hp = `${req.host}:${req.port}`;
    if (req.changed) {
      const r = await modal({
        title: req.rdp ? 'SERTIFIKAT SERVER BERUBAH!' : 'HOST KEY BERUBAH!', icon: 'alert', iconKind: 'danger', wide: true,
        body: `<div class="warn-box">${req.rdp ? 'Sertifikat Remote Desktop' : 'Host key'} untuk <b>${esc(hp)}</b> berbeda dari yang tersimpan. Ini bisa terjadi bila server diinstal ulang — tapi juga bisa tanda <b>serangan man-in-the-middle</b>. Jangan lanjutkan kecuali Anda yakin perubahan ini sah.</div>
          <div class="label" style="margin-bottom:5px">Fingerprint lama</div><div class="fp-box">${esc(req.oldFingerprint)}</div>
          <div class="label" style="margin-bottom:5px">Fingerprint baru</div><div class="fp-box"><span class="k">${esc(req.keyType)}</span><br>${esc(req.fingerprint)}</div>`,
        buttons: [
          { id: 'accept', label: req.rdp ? 'Percayai yang baru & lanjutkan' : 'Ganti key & lanjutkan', danger: true, left: true },
          { id: 'c', label: 'Batalkan koneksi', cancel: true, primary: true },
        ],
      });
      return { accept: !!r && r.id === 'accept' };
    }
    const r = await modal({
      title: 'Verifikasi host baru', icon: 'shield', wide: true,
      body: `<p>Pertama kali terhubung ke <b class="mono">${esc(hp)}</b>. Cocokkan fingerprint ini dengan server sebelum melanjutkan.</p>
        <div class="fp-box"><span class="k">${esc(req.keyType)}</span><br>${esc(req.fingerprint)}</div>
        <p class="hint">Cek di server: <span class="mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</span></p>`,
      buttons: [{ id: 'c', label: 'Tolak', cancel: true }, { id: 'accept', label: 'Percaya & lanjutkan', primary: true }],
    });
    return { accept: !!r && r.id === 'accept' };
  }

  async function promptSecret(req) {
    const isPP = req.kind === 'passphrase';
    const r = await modal({
      title: req.title || (isPP ? 'Passphrase' : 'Password'), icon: isPP ? 'key' : 'lock',
      body: `<div class="field"><label>${isPP ? 'Passphrase private key' : 'Password'}</label><input class="input" type="password" id="pr_v" autocomplete="off"></div>
        ${req.canSave ? `<label class="check"><input type="checkbox" id="pr_save"> ${SAVE_SECRET()}</label>` : ''}`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'ok', label: 'Login', primary: true }],
      validate: (el) => ({ value: $('#pr_v', el).value, save: !!($('#pr_save', el) || {}).checked }),
    });
    return r ? r.value : { cancelled: true };
  }

  async function promptRdpLogin(req) {
    const r = await modal({
      title: req.retry ? 'Login ditolak — coba lagi' : 'Login Remote Desktop', icon: 'lock', iconKind: req.retry ? 'danger' : '',
      body: `<p class="hint" style="margin:0 0 12px">Windows: <b class="mono">${esc(req.host)}</b></p>
        <div class="grid2">
          <div class="field"><label>Username</label><input class="input mono" id="rl_user" value="${esc(req.username)}" placeholder="administrator" spellcheck="false" autocomplete="off"></div>
          <div class="field"><label>Domain (opsional)</label><input class="input mono" id="rl_dom" value="${esc(req.domain)}" placeholder="CORP" spellcheck="false" autocomplete="off"></div>
        </div>
        <div class="field"><label>Password</label><input class="input" type="password" id="pr_v" autocomplete="off"></div>
        ${req.canSave ? `<label class="check"><input type="checkbox" id="pr_save"> ${SAVE_SECRET()}</label>` : ''}`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'ok', label: 'Login', primary: true }],
      onMount: (el) => setTimeout(() => $(req.username ? '#pr_v' : '#rl_user', el).focus(), 0),
      validate: (el) => {
        const username = $('#rl_user', el).value.trim();
        if (!username) throw new Error('Username wajib diisi');
        return { username, domain: $('#rl_dom', el).value.trim(), value: $('#pr_v', el).value, save: !!($('#pr_save', el) || {}).checked };
      },
    });
    return r ? r.value : { cancelled: true };
  }

  async function promptKbd(req) {
    const r = await modal({
      title: req.title || 'Autentikasi', icon: 'lock',
      body: `${req.instructions ? `<p>${esc(req.instructions)}</p>` : ''}${req.prompts.map((p, i) => `<div class="field"><label>${esc(p.prompt)}</label><input class="input" id="kb_${i}" type="${p.echo ? 'text' : 'password'}" autocomplete="off"></div>`).join('')}`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'ok', label: 'Kirim', primary: true }],
      validate: (el) => req.prompts.map((_p, i) => $(`#kb_${i}`, el).value),
    });
    return r ? { values: r.value } : { cancelled: true };
  }

  // ================================================================ quick connect
  function parseQuick(str) {
    let s = ` ${str.trim().replace(/^ssh\s+/, '')} `;
    let port;
    let keyPath = '';
    const pm = s.match(/\s-p\s*(\d+)\s/);
    if (pm) { port = +pm[1]; s = s.replace(pm[0], ' '); }
    const im = s.match(/\s-i\s+(\S+)\s/);
    if (im) { keyPath = im[1]; s = s.replace(im[0], ' '); }
    s = s.trim().split(/\s+/)[0] || '';
    let username = '';
    let host = s;
    const at = s.lastIndexOf('@');
    if (at > 0) { username = s.slice(0, at); host = s.slice(at + 1); }
    const hm = host.match(/^\[([^\]]+)\](?::(\d+))?$/) || host.match(/^([^:]+):(\d+)$/);
    if (hm) { host = hm[1]; if (hm[2] && !port) port = +hm[2]; }
    return { host, port: port || 22, username, keyPath };
  }

  async function quickConnect() {
    const input = $('#quickInput');
    const v = input.value.trim();
    if (!v) { input.focus(); return; }
    const rdpm = v.match(/^rdp(?::\/\/|\s+)(?:([^@\s]+)@)?([^\s:]+)(?::(\d+))?$/i);
    if (rdpm) {
      const [, u = '', hst, prt] = rdpm;
      const [domain, user] = u.includes('\\') ? u.split('\\') : ['', u];
      input.value = '';
      input.blur();
      openRdpQuick({ host: hst, port: +prt || 3389, username: user, domain }, hst);
      return;
    }
    const q = parseQuick(v);
    if (!q.host) { toast('Format tidak dikenali. Contoh: root@10.0.0.5:22', 'err'); return; }
    if (!q.username) {
      const u = await askText({ title: 'Username', label: `Login sebagai (ke ${q.host})`, placeholder: 'root', ic: 'terminal', mono: true });
      if (!u) return;
      q.username = u;
    }
    input.value = '';
    input.blur();
    openQuick(q, 'ssh');
  }

  // ================================================================ tabs
  function openSession(sessionId, kind = 'ssh', oncePassword = null) {
    const s = S.data.sessions.find((x) => x.id === sessionId);
    if (!s) { toast('Session tidak ditemukan', 'err'); return; }
    if (s.type === 'rdp') {
      if (rdpEngine(s) === 'external') { launchRdp({ sessionId }, s.name, oncePassword); return; }
      createTab({ target: { sessionId }, kind: 'rdp', title: s.name, color: safeColor(s.color), host: hostLabel(s), oncePassword });
      return;
    }
    if (s.type === 'serial') {
      createTab({ target: { sessionId }, kind: 'serial', title: s.name, color: safeColor(s.color), host: hostLabel(s), serial: serialCfg(s), logging: !!s.logging });
      return;
    }
    createTab({ target: { sessionId }, kind, title: s.name, color: safeColor(s.color), host: hostLabel(s), oncePassword });
  }

  async function launchRdp(target, name, oncePassword) {
    toast(`Membuka Remote Desktop ${name || ''}…`, 'info');
    const r = await api.rdpLaunch(target, oncePassword || undefined);
    refreshSoon();
    if (r && r.ok) {
      toast(`${r.app} dibuka${r.simulated ? ' (simulasi)' : ''}${r.copied ? ' · password ada di clipboard 30 dtk' : ''}`, 'ok');
      return;
    }
    if (r && r.needApp) {
      const go = await modal({
        title: `${RDP_APP()} belum terinstall`, icon: 'monitor',
        body: '<p>RDP dibuka memakai <b>Microsoft Windows App</b> (dulu bernama Microsoft Remote Desktop), gratis dari Mac App Store. Install sekali, lalu klik connect lagi.</p>',
        buttons: [{ id: 'c', label: 'Nanti', cancel: true }, { id: 'store', label: 'Buka App Store', primary: true }],
      });
      if (go) api.openExternal('https://apps.apple.com/app/windows-app/id1295203466');
      return;
    }
    toast(`RDP gagal: ${(r && r.error) || 'tidak diketahui'}`, 'err');
  }

  function openSerialQuick(cfg) {
    const c = serialCfg(cfg);
    createTab({ target: { serial: c }, kind: 'serial', title: c.portName ? `Console ${c.portName.replace(/^cu\./, '')}` : 'Console', color: '', host: serialLabel(c), serial: c, quick: true, logging: false });
  }

  function openQuick(q, kind = 'ssh') {
    const label = `${q.username}@${q.host}${Number(q.port) !== 22 ? `:${q.port}` : ''}`;
    createTab({ target: { quick: q }, kind, title: label, color: '', host: label, quick: true });
  }

  function openRdpQuick(spec, name) {
    const sp = { host: spec.host, port: +spec.port || 3389, username: spec.username || '', domain: spec.domain || '' };
    if (rdpEngine(sp) === 'external') { launchRdp({ spec: sp }, name || sp.host); return; }
    createTab({ target: { spec: sp }, kind: 'rdp', title: name || sp.host, color: '', host: rdpLabel(sp), quick: true });
  }

  function createTab(opts) {
    const tab = {
      id: newId(), ...opts, status: 'idle', msg: '',
      sftpVisible: opts.kind === 'sftp' || (opts.kind === 'ssh' && settings().sftpPanelDefault),
      logging: opts.logging || settings().logAll,
      sftpWidth: S.lastSftpWidth,
    };
    tab.btn = h(`<div class="tab" title="${esc(opts.host)}">
      ${opts.color ? `<span class="tab-color" style="background:${opts.color}"></span>` : ''}
      <span class="dot"></span><span class="tab-kind">${icon(opts.kind === 'sftp' ? 'folder' : opts.kind === 'serial' ? 'plug' : opts.kind === 'rdp' ? 'monitor' : 'terminal', 'ic-sm')}</span>
      <span class="tab-title">${esc(opts.title)}</span>
      <button class="icon-btn tab-close" title="${withKey('Tutup tab', 'closeTab')}">${icon('x', 'ic-sm')}</button></div>`);
    tab.btn.addEventListener('click', (e) => { if (e.target.closest('.tab-close')) closeTab(tab); else activateTab(tab); });
    tab.btn.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tab); });
    tab.btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        tab.kind !== 'serial' ? { label: 'Duplikat tab', icon: 'copy', fn: () => duplicateTab(tab) } : null,
        tab.recBtn ? { label: tab.rec ? 'Stop rekam…' : 'Mulai rekam', icon: tab.rec ? 'stop' : 'record', fn: () => toggleRecord(tab) } : null,
        tab.term ? { label: 'Export layar ke file…', icon: 'fileText', fn: () => exportScreen(tab) } : null,
        tab.kind === 'rdp' ? { label: `Buka di ${RDP_APP()}`, icon: 'external', fn: () => launchRdp(tab.target, tab.title) } : null,
        { label: 'Reconnect', icon: 'refresh', fn: () => reconnect(tab) },
        { label: 'Putuskan (tab tetap terbuka)', icon: 'power', fn: () => disconnectTab(tab), disabled: tab.status !== 'connected' },
        'sep',
        { label: 'Tutup tab', icon: 'x', fn: () => closeTab(tab) },
        { label: 'Tutup tab lain', icon: 'x', fn: () => S.tabs.filter((t) => t !== tab).forEach((t) => closeTab(t, true)), disabled: S.tabs.length < 2 },
      ]);
    });
    $('#tabs').append(tab.btn);

    tab.view = h(`<div class="view kind-${opts.kind}">
      <div class="view-toolbar">
        <span class="dot"></span><span class="vt-title">${esc(opts.title)}</span><span class="vt-host">${esc(opts.host)}</span>
        <span class="vt-msg"></span><div class="spacer"></div><div class="vt-actions"></div>
      </div>
      <div class="view-body">
        ${opts.kind === 'rdp' ? '<div class="rdp-wrap" tabindex="0"><div class="rdp-screen"></div></div>' : ''}
        <div class="term-wrap"><div class="term"></div></div>
        <div class="view-splitter"></div>
        <div class="sftp-pane"></div>
      </div>
      <div class="overlay hidden"><div class="overlay-card"></div></div>
    </div>`);
    $('#views').append(tab.view);
    for (const ev of ['mousedown', 'focusin']) tab.view.addEventListener(ev, () => { if (S.split && S.active !== tab && !tab.closed) activateTab(tab, false); }, true);

    // toolbar actions
    const acts = $('.vt-actions', tab.view);
    const btn = (id, ic, title, fn) => { const b = h(`<button class="icon-btn" data-a="${id}" title="${esc(title)}">${icon(ic)}</button>`); b.onclick = fn; acts.append(b); return b; };
    const addRecBtn = () => {
      tab.recLabel = h('<span class="vt-rec hidden"></span>');
      acts.append(tab.recLabel);
      tab.recBtn = btn('rec', 'record', withKey('Rekam layar', 'toggleRecord'), () => toggleRecord(tab));
    };
    if (opts.kind === 'ssh' || opts.kind === 'serial') {
      tab.multiChk = h('<label class="vt-multi hidden" title="Ikut menerima ketikan multi-execution"><input type="checkbox" checked> Ikut</label>');
      $('input', tab.multiChk).onchange = (e) => { tab.multiOff = !e.target.checked; renderMulti(); if (tab.term) tab.term.focus(); };
      acts.append(tab.multiChk);
    }
    if (opts.kind === 'ssh') {
      tab.sftpBtn = btn('sftp', 'columns', withKey('Panel SFTP', 'toggleSftp'), () => toggleSftp(tab));
      acts.append(h('<span class="vt-sep"></span>'));
      btn('dup', 'copy', withKey('Duplikat tab', 'duplicateTab'), () => duplicateTab(tab));
    }
    if (opts.kind === 'ssh' || opts.kind === 'serial') {
      addRecBtn();
      btn('exp', 'fileText', withKey('Export layar / scrollback ke file', 'exportScreen'), () => exportScreen(tab));
      acts.append(h('<span class="vt-sep"></span>'));
    }
    if (opts.kind === 'serial') {
      btn('brk', 'pause', 'Kirim Break', async () => {
        if (!tab.serialHandle) return;
        try { await tab.serialHandle.sendBreak(); toast('Break terkirim', 'ok'); } catch (e) { toast(`Break gagal: ${e.message}`, 'err'); }
      });
      btn('clr', 'trash', 'Clear layar', () => tab.term && tab.term.clear());
      acts.append(h('<span class="vt-sep"></span>'));
    }
    if (opts.kind === 'rdp') {
      acts.append(h('<span class="vt-res"></span>'));
      addRecBtn();
      btn('cad', 'keyboard', 'Kirim Ctrl+Alt+Del', () => rdpCtrlAltDel(tab));
      tab.fsBtn = btn('fs', 'maximize', 'Fullscreen', () => rdpToggleFullscreen(tab));
      btn('ext', 'external', `Buka di ${MAC() ? 'Microsoft Windows App' : 'Remote Desktop Connection'}`, () => launchRdp(tab.target, tab.title));
      acts.append(h('<span class="vt-sep"></span>'));
    }
    if (opts.quick && opts.kind === 'rdp') btn('save', 'save', 'Simpan sebagai session', () => openSessionDialog(null, { type: 'rdp', ...opts.target.spec }));
    else if (opts.quick && opts.kind === 'serial') btn('save', 'save', 'Simpan sebagai session', () => openSessionDialog(null, { type: 'serial', ...tab.serial }));
    else if (opts.quick) btn('save', 'save', 'Simpan sebagai session', () => {
      const q = opts.target.quick;
      openSessionDialog(null, { host: q.host, port: q.port, username: q.username, authType: q.keyPath ? 'key' : 'password', keyPath: q.keyPath });
    });
    btn('re', 'refresh', withKey('Reconnect', 'reconnect'), () => reconnect(tab));
    // Tombol power: putuskan sekaligus tutup tab, tanpa konfirmasi (rekaman yang belum disimpan tetap ditanyakan).
    btn('disc', 'power', 'Putuskan & tutup', () => closeTab(tab, true));

    // terminal
    if (opts.kind === 'ssh' || opts.kind === 'serial') setupTerminal(tab);
    if (opts.kind === 'rdp') setupRdpView(tab);
    // splitter
    const pane = $('.sftp-pane', tab.view);
    pane.style.width = `${tab.sftpWidth}px`;
    dragResize($('.view-splitter', tab.view), (dx, start) => {
      const max = tab.view.getBoundingClientRect().width - 260;
      const w = Math.max(260, Math.min(max, start - dx));
      pane.style.width = `${w}px`;
      tab.sftpWidth = w;
      fitTab(tab);
      return w;
    }, () => pane.getBoundingClientRect().width, (w) => { S.lastSftpWidth = w; });
    applySftpVisibility(tab);

    S.tabs.push(tab);
    activateTab(tab);
    connectTab(tab);
    return tab;
  }

  function setupTerminal(tab) {
    const st = settings();
    const term = new Terminal({
      fontFamily: st.fontFamily, fontSize: st.fontSize, scrollback: st.scrollback,
      cursorBlink: true, macOptionIsMeta: true, rightClickSelectsWord: false,
      theme: TERM_THEMES[resolvedTheme()], allowProposedApi: false,
      // Link OSC 8 dari server: hanya http/https, dibuka di browser (main process juga membatasi)
      linkHandler: { activate: (ev, uri) => { if (ev) ev.preventDefault(); if (/^https?:\/\//i.test(uri)) api.openExternal(uri); } },
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon.WebLinksAddon((ev, uri) => { if (ev) ev.preventDefault(); api.openExternal(uri); }));
    const host = $('.term', tab.view);
    term.open(host);
    tab.term = term;
    tab.fit = fit;

    term.onData((d) => {
      if (tab.status === 'connected') typeInput(tab, d);
      else if (['closed', 'failed', 'auth-failed'].includes(tab.status) && d === '\r') reconnect(tab);
    });
    term.onResize(({ cols, rows }) => { if (tab.status === 'connected' && tab.kind === 'ssh') api.resize(tab.id, cols, rows); });
    // Windows/Linux (gaya Windows Terminal): Ctrl+C menyalin bila ada seleksi, selain itu tetap ^C (SIGINT);
    // Ctrl+V / Ctrl+Shift+V / Shift+Insert menempel; Ctrl+Shift+C selalu menyalin. Mac memakai ⌘C/⌘V dari menu Edit.
    if (!MAC()) {
      const pasteClip = async () => { pasteInput(tab, await api.clipboardRead()); };
      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown' || e.altKey || e.metaKey) return true;
        const k = e.code;
        if (e.shiftKey && !e.ctrlKey && k === 'Insert') { e.preventDefault(); pasteClip(); return false; }
        if (!e.ctrlKey) return true;
        if (k === 'KeyC' && (e.shiftKey || term.hasSelection())) {
          e.preventDefault();
          if (term.hasSelection()) { api.clipboardWrite(term.getSelection()); if (!e.shiftKey) term.clearSelection(); }
          return false;
        }
        if (k === 'KeyV' || (k === 'Insert' && !e.shiftKey && term.hasSelection())) {
          e.preventDefault();
          if (k === 'KeyV') pasteClip(); else api.clipboardWrite(term.getSelection());
          return false;
        }
        return true;
      });
    }
    term.onSelectionChange(() => {
      if (!settings().copyOnSelect || !term.hasSelection()) return;
      const sel = term.getSelection();
      if (sel) api.clipboardWrite(sel);
    });
    // Paste bawaan (⌘V / menu Edit) saat multi-execution
    host.addEventListener('paste', (e) => {
      if (!inMulti(tab)) return;
      e.preventDefault(); e.stopPropagation();
      pasteInput(tab, e.clipboardData.getData('text/plain'));
    }, true);
    host.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      if (settings().rightClickPaste) {
        pasteInput(tab, await api.clipboardRead());
        return;
      }
      showMenu(e.clientX, e.clientY, [
        { label: 'Copy', icon: 'copy', disabled: !term.hasSelection(), fn: () => api.clipboardWrite(term.getSelection()) },
        { label: 'Paste', icon: 'download', fn: async () => { pasteInput(tab, await api.clipboardRead()); } },
        { label: 'Select all', icon: 'check', fn: () => term.selectAll() },
        'sep',
        { label: 'Clear terminal', icon: 'trash', fn: () => term.clear() },
      ]);
    });
    new ResizeObserver(() => fitTab(tab)).observe($('.term-wrap', tab.view));
  }

  const isVisible = (tab) => (S.split ? S.panes.includes(tab) : S.active === tab);
  function fitTab(tab) {
    if (tab && tab.kind === 'rdp') { if (isVisible(tab)) requestAnimationFrame(() => rdpOnResize(tab)); return; }
    if (!tab || !tab.term || !isVisible(tab)) return;
    cancelAnimationFrame(tab.fitRaf);
    tab.fitRaf = requestAnimationFrame(() => { if (!tab.closed) try { tab.fit.fit(); } catch { /* view belum terukur */ } });
  }
  const fitActive = () => { for (const t of S.split ? S.panes : [S.active]) if (t) fitTab(t); };

  const sftpShown = (tab) => (S.split ? !!tab.sftpSplit : tab.sftpVisible);
  function applySftpVisibility(tab) {
    if (tab.kind === 'serial' || tab.kind === 'rdp') return;
    if (tab.kind !== 'ssh') {
      if (!tab.sftp) tab.sftp = new SftpPanel(tab, $('.sftp-pane', tab.view));
      return;
    }
    // Saat layar dibagi, panel SFTP tertutup dulu supaya terminal cukup lebar; bisa dibuka per session.
    const show = sftpShown(tab);
    $('.sftp-pane', tab.view).classList.toggle('hidden', !show);
    $('.view-splitter', tab.view).classList.toggle('hidden', !show);
    if (tab.sftpBtn) tab.sftpBtn.classList.toggle('active', show);
    if (show && !tab.sftp) tab.sftp = new SftpPanel(tab, $('.sftp-pane', tab.view));
    if (show && tab.status === 'connected' && tab.sftp && !tab.sftp.cwd) tab.sftp.load('.');
    fitTab(tab);
  }

  function toggleSftp(tab) {
    if (!tab || tab.kind !== 'ssh') return;
    if (S.split) tab.sftpSplit = !tab.sftpSplit; else tab.sftpVisible = !tab.sftpVisible;
    applySftpVisibility(tab);
  }

  function activateTab(tab, focus = true) {
    const prev = S.active;
    S.active = tab;
    if (S.split && tab && !S.panes.includes(tab)) {
      let i = S.wantSlot != null && !S.panes[S.wantSlot] ? S.wantSlot : S.panes.indexOf(null);
      if (i < 0) i = Math.max(0, S.panes.indexOf(prev));
      S.panes[i] = tab;
    }
    renderLayout();
    if (tab) {
      tab.btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      fitTab(tab);
      if (focus) setTimeout(() => { if (S.active === tab && modalDepth === 0) (tab.term || tab.rdpWrap || $('.sftp-list', tab.view))?.focus(); }, 30);
    }
    renderStatus();
  }

  // ================================================================ beberapa session dalam satu layar
  const LAYOUTS = { c2: [2, '2 kolom'], r2: [2, '2 baris'], g4: [4, '4 session (2×2)'], g6: [6, '6 session (3×2)'], g9: [9, '9 session (3×3)'] };

  function renderLayout() {
    const views = $('#views');
    views.classList.toggle('split', !!S.split);
    views.dataset.layout = S.split || '';
    for (const t of S.tabs) {
      const vis = isVisible(t);
      const was = !t.view.classList.contains('inactive');
      t.btn.classList.toggle('active', t === S.active);
      t.btn.classList.toggle('shown', !!S.split && vis);
      t.view.classList.toggle('inactive', !vis);
      t.view.classList.toggle('focus', !!S.split && t === S.active);
      t.view.style.order = S.split ? S.panes.indexOf(t) : '';
      if (vis && !was) fitTab(t);
    }
    $$('.pane-empty', views).forEach((e) => e.remove());
    if (S.split) S.panes.forEach((p, i) => { if (!p) views.append(emptyPane(i)); });
    $('#welcome').classList.toggle('hidden', !!S.split || !!S.active);
    renderMulti();
  }

  function emptyPane(i) {
    const el = h(`<div class="pane-empty" style="order:${i}"><div>Slot kosong. Pilih session untuk dibuka di sini:</div><div class="pane-list">
      ${S.active && S.active.kind !== 'serial' ? `<button class="pane-sess" data-dup="1">${icon('copy', 'ic-sm')}<span>Duplikat “${esc(S.active.title)}”</span></button>` : ''}
      ${S.data.sessions.map((x) => `<button class="pane-sess" data-sid="${esc(x.id)}">${icon(x.type === 'rdp' ? 'monitor' : x.type === 'serial' ? 'plug' : 'server', 'ic-sm')}<span>${esc(x.name)}</span></button>`).join('')}
    </div></div>`);
    el.onclick = (e) => {
      const b = e.target.closest('.pane-sess');
      if (!b) return;
      S.wantSlot = i;
      try { if (b.dataset.dup) duplicateTab(S.active); else openSession(b.dataset.sid); } finally { S.wantSlot = null; }
    };
    return el;
  }

  function setSplit(id) {
    if (id && !S.tabs.length) { toast('Buka session dulu, lalu bagi layarnya', 'info'); return; }
    if (id) {
      const n = LAYOUTS[id][0];
      const want = [...S.panes.filter(Boolean), ...S.tabs.filter((t) => !S.panes.includes(t))].slice(0, n);
      if (S.active && !want.includes(S.active)) want[want.length - 1] = S.active;
      S.panes = Array.from({ length: n }, (_, i) => want[i] || null);
      S.split = id;
    } else {
      S.split = null;
      S.panes = [];
      S.multi = false;
    }
    renderLayout();
    for (const t of S.tabs) applySftpVisibility(t);
    fitActive();
    if (S.active) activateTab(S.active);
  }

  const autoLayout = (n) => (n <= 2 ? 'c2' : n <= 4 ? 'g4' : n <= 6 ? 'g6' : 'g9');
  const toggleSplit = () => setSplit(S.split ? null : autoLayout(S.tabs.length));
  function splitMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, [{ header: 'Bagi layar' },
      { label: '1 session', icon: S.split ? 'terminal' : 'check', fn: () => setSplit(null) },
      ...Object.entries(LAYOUTS).map(([id, [, l]]) => ({ label: l, icon: S.split === id ? 'check' : 'grid', fn: () => setSplit(id) }))]);
  }

  // ---- multi-execution: hanya ke terminal yang TERLIHAT, supaya tidak ada perintah yang terkirim diam-diam
  const multiTargets = () => S.panes.filter((t) => t && t.term && !t.multiOff && t.status === 'connected');
  function toggleMulti() {
    if (!S.multi) {
      const terms = S.tabs.filter((t) => t.term);
      if (terms.length < 2) { toast('Multi-execution butuh minimal 2 terminal yang terbuka', 'info'); return; }
      if (!S.split) setSplit(autoLayout(S.tabs.length));
    }
    S.multi = !S.multi;
    for (const t of S.tabs) t.multiOff = false;
    renderMulti();
    if (S.active && S.active.term) S.active.term.focus();
  }

  function renderMulti() {
    const bar = $('#multiBar');
    const was = !bar.classList.contains('hidden');
    const n = S.multi ? multiTargets().length : 0;
    bar.classList.toggle('hidden', !S.multi);
    $('#btnMulti').classList.toggle('active', S.multi);
    $('#btnSplit').classList.toggle('active', !!S.split);
    if (S.multi) {
      bar.innerHTML = `${icon('broadcast')}<span>Multi-execution: yang kamu ketik dikirim ke ${n} terminal</span><div class="spacer"></div><button class="btn btn-sm">Keluar</button>`;
      $('button', bar).onclick = toggleMulti;
    }
    if (was !== S.multi) fitActive();
    for (const t of S.tabs) {
      if (!t.multiChk) continue;
      t.multiChk.classList.toggle('hidden', !S.multi);
      $('input', t.multiChk).checked = !t.multiOff;
      t.view.classList.toggle('multi-target', S.multi && multiTargets().includes(t));
    }
  }

  const inMulti = (tab) => S.multi && multiTargets().includes(tab);
  // Balasan otomatis xterm ke server (posisi kursor, tipe terminal, fokus, mouse, …) bukan ketikan: jangan disebar.
  const TERM_REPLY = /^\x1b(?:\[[?>=]?[\d;]*(?:[cnRt]|\$y)|\[[IO]|\[<|\[M|P|\])/;
  function sendInput(tab, d) {
    if (tab.kind === 'serial') serialWrite(tab, d); else api.write(tab.id, d);
  }
  function typeInput(tab, d) {
    const all = !S.pasting && inMulti(tab) && !TERM_REPLY.test(d);
    for (const t of all ? multiTargets() : [tab]) sendInput(t, d);
  }
  async function pasteInput(tab, text) {
    if (!text || tab.status !== 'connected') return;
    if (inMulti(tab)) {
      const n = multiTargets().length;
      const lines = text.replace(/\r?\n$/, '').split('\n').length;
      if (n > 1 && lines > 1 && !await confirmBox('Paste ke semua terminal?', `<b>${lines} baris</b> akan dikirim ke <b>${n} terminal</b> sekaligus.`, 'Paste')) return;
    }
    // Tiap terminal menempel sendiri, karena mode bracketed paste-nya bisa berbeda.
    S.pasting = true;
    try { for (const t of inMulti(tab) ? multiTargets() : [tab]) t.term.paste(text); } finally { S.pasting = false; }
  }

  async function closeTab(tab, force = false) {
    if (!tab || tab.recBusy) return;
    if (!tab.rec && !force && tab.status === 'connected' && settings().confirmClose) {
      if (!await confirmBox('Tutup tab?', `Koneksi ke <b class="mono">${esc(tab.host)}</b> masih aktif dan akan diputus.`, 'Tutup', true)) return;
    }
    if (tab.rec) {
      const keep = await modal({
        title: 'Rekaman masih berjalan', icon: 'record', iconKind: 'danger',
        body: `<p>Tab <b>${esc(tab.title)}</b> sedang merekam (${fmtDur(Date.now() - tab.rec.start)})${tab.status === 'connected' ? ' dan koneksinya masih aktif' : ''}. Export rekaman dulu sebelum tab ditutup?</p>`,
        buttons: [{ id: 'c', label: 'Batal', cancel: true, left: true }, { id: 'drop', label: 'Buang & tutup', danger: true }, { id: 'exp', label: 'Export…', primary: true }],
      });
      if (!keep) return;
      await stopRecord(tab, keep.id === 'drop');
    }
    tab.closed = true;
    if (tab.kind === 'serial') closeSerial(tab, 'Tab ditutup');
    else if (tab.kind === 'rdp') {
      rdpTeardown(tab);
      if (tab.rdpRo) tab.rdpRo.disconnect();
      if (document.fullscreenElement === tab.view) document.exitFullscreen().catch(() => {});
    } else api.disconnect(tab.id, true);
    if (tab.term) tab.term.dispose();
    tab.btn.remove();
    tab.view.remove();
    const idx = S.tabs.indexOf(tab);
    S.tabs.splice(idx, 1);
    const slot = S.panes.indexOf(tab);
    if (slot >= 0) S.panes[slot] = null;
    if (S.split && !S.tabs.length) { S.split = null; S.panes = []; S.multi = false; }
    if (S.active === tab) activateTab(S.panes.find(Boolean) || S.tabs[Math.min(idx, S.tabs.length - 1)] || null);
    else renderLayout();
    renderTree();
    renderStatus();
    refreshSoon();
  }

  function duplicateTab(tab) {
    if (!tab) return;
    if (tab.kind === 'serial') { toast('Satu port serial hanya bisa dipakai satu tab', 'err'); return; }
    createTab({ target: tab.target, kind: tab.kind, title: tab.title, color: tab.color, host: tab.host, quick: tab.quick });
  }

  async function connectTab(tab, extra = {}) {
    if (tab.kind === 'serial') { connectSerial(tab); return; }
    if (tab.kind === 'rdp') { connectRdp(tab, extra); return; }
    setTabStatus(tab, 'connecting', 'Menghubungkan…');
    let cols = 120;
    let rows = 32;
    if (tab.term) {
      try { tab.fit.fit(); } catch { /* ignore */ }
      cols = tab.term.cols; rows = tab.term.rows;
    }
    const target = { ...tab.target };
    const once = tab.oncePassword;
    tab.oncePassword = null; // password sekali-pakai dari form, tidak disimpan
    const r = await api.connect(tab.id, target, { kind: tab.kind, cols, rows, ...(once ? { oncePassword: once } : {}), ...extra });
    if (tab.closed) return;
    if (r && r.ok) {
      if (tab.term) api.resize(tab.id, tab.term.cols, tab.term.rows);
      return;
    }
    if (tab.status === 'connecting') setTabStatus(tab, 'failed', (r && r.error) || 'Gagal terhubung');
  }

  function reconnect(tab) {
    if (!tab) return;
    if (tab.term) tab.term.write('\r\n\x1b[90m── reconnect ──\x1b[0m\r\n');
    connectTab(tab, { forcePrompt: tab.status === 'auth-failed' });
  }

  function setTabStatus(tab, status, msg = '') {
    if (tab.closed) return;
    const prev = tab.status;
    tab.status = status;
    tab.msg = msg;
    for (const d of [$('.dot', tab.btn), $('.view-toolbar .dot', tab.view)]) d.className = `dot ${status}`;
    const m = $('.vt-msg', tab.view);
    m.textContent = status === 'connected' ? '' : msg;
    m.classList.toggle('err', status === 'failed' || status === 'auth-failed');

    // pesan di terminal
    if (tab.term && status !== prev) {
      const t = tab.term;
      if (status === 'connecting') t.write(`\x1b[90m› ${msg}\x1b[0m\r\n`);
      else if (status === 'failed' || status === 'auth-failed') t.write(`\r\n\x1b[31m✖ ${msg}\x1b[0m\r\n\x1b[90m  Tekan Enter untuk mencoba lagi, ${scLabel('closeTab')} untuk menutup tab.\x1b[0m\r\n`);
      else if (status === 'closed') t.write('\r\n\x1b[33m● Koneksi terputus.\x1b[0m \x1b[90mTekan Enter untuk reconnect.\x1b[0m\r\n');
    }

    // overlay untuk tab SFTP
    const ov = $('.overlay', tab.view);
    if (tab.kind === 'rdp') {
      if (status === 'connected' || status === 'idle') ov.classList.add('hidden');
      else { rdpOverlay(tab, status, msg); ov.classList.remove('hidden'); }
    } else if (tab.kind === 'sftp' && status !== 'connected') {
      const card = $('.overlay-card', ov);
      if (status === 'connecting') {
        card.innerHTML = `${icon('refresh')}<h3>Menghubungkan…</h3><p class="mono">${esc(tab.host)}</p>`;
      } else {
        card.innerHTML = `${icon(status === 'closed' ? 'power' : 'alert')}<h3>${status === 'closed' ? 'Koneksi terputus' : 'Gagal terhubung'}</h3><p>${esc(msg)}</p><button class="btn btn-primary">Reconnect</button>`;
        $('button', card).onclick = () => reconnect(tab);
      }
      ov.classList.remove('hidden');
    } else ov.classList.add('hidden');

    if (status === 'connected' && tab.sftp && (sftpShown(tab) || tab.kind === 'sftp')) tab.sftp.load(tab.sftp.cwd || '.');
    if (status === 'connected' && tab.term) setTimeout(() => fitTab(tab), 50);
    if (tab.sftp) tab.sftp.updateEnabled();
    if (status !== prev && ['connected', 'closed', 'failed', 'auth-failed'].includes(status)) { renderTree(); refreshSoon(); }
    if (S.multi) renderMulti();
    renderStatus();
  }

  api.onData((tabId, data) => {
    const tab = S.tabs.find((t) => t.id === tabId);
    if (tab && tab.term) tab.term.write(data);
    if (tab && tab.rec && tab.rec.feed) tab.rec.feed(data);
  });
  api.onStatus((tabId, status, msg) => {
    const tab = S.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (status === 'warn') { toast(msg, 'err'); return; }
    if (status === 'error') { if (tab.term) tab.term.write(`\r\n\x1b[31m✖ ${msg}\x1b[0m\r\n`); return; }
    setTabStatus(tab, status, msg);
  });

  // ================================================================ rekam & export console
  let recTimer = null;
  function updateRecUi() {
    for (const t of S.tabs) {
      if (!t.recBtn) continue;
      t.recBtn.classList.toggle('rec-on', !!t.rec);
      t.recBtn.innerHTML = icon(t.rec ? 'stop' : 'record');
      t.recBtn.title = withKey(t.rec ? 'Stop rekam & export' : 'Rekam layar', 'toggleRecord');
      t.recLabel.classList.toggle('hidden', !t.rec);
      if (t.rec) {
        const s = Math.floor((Date.now() - t.rec.start) / 1000);
        t.recLabel.textContent = `REC ${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
      }
      let dot = $('.rec-dot', t.btn);
      if (t.rec && !dot) { dot = h('<span class="rec-dot" title="Merekam"></span>'); $('.tab-title', t.btn).after(dot); }
      if (!t.rec && dot) dot.remove();
    }
    const any = S.tabs.some((t) => t.rec);
    if (any && !recTimer) recTimer = setInterval(updateRecUi, 1000);
    if (!any && recTimer) { clearInterval(recTimer); recTimer = null; }
  }

  async function toggleRecord(tab) {
    if (!tab || !tab.recBtn || tab.recBusy) return;
    if (tab.rec) { await stopRecord(tab); return; }
    const isRdp = tab.kind === 'rdp';
    if (isRdp && !(tab.rdp && tab.rdp.connected)) { toast('Sambungkan Remote Desktop dulu, baru rekam', 'info'); return; }
    const R = window.SshDeckRecorder;
    // Terminal: teks selalu direkam, video ikut bila encoder tersedia. RDP: video saja.
    const rec = isRdp ? { start: Date.now() } : new Recorder();
    const onError = (m) => { toast(`${m}. Yang sudah terekam tetap bisa disimpan.`, 'err'); };
    tab.recBusy = true;
    try {
      let o;
      if (isRdp) {
        const d = tab.rdp.client.getDisplay();
        const paint = R.desktopPainter(() => {
          const st = tab.rdp;
          if (!st || !st.connected) return null;
          return { canvas: st.client.getDisplay().getDefaultLayer().getCanvas(), cursor: st.cursor && st.cursor.canvas, hx: st.cursor ? st.cursor.x : 0, hy: st.cursor ? st.cursor.y : 0, x: st.mx || 0, y: st.my || 0 };
        });
        o = { paint, width: d.getWidth(), height: d.getHeight(), fps: 12, bitrate: 4_000_000, onError };
      } else {
        const p = R.terminalPainter(tab.term);
        rec.painter = p;
        o = { paint: p.paint, ...R.terminalSize(tab.term), fps: 8, bitrate: 1_500_000, onError };
      }
      const v = new R.VideoRecorder(o);
      await v.start();
      rec.video = v;
    } catch (e) {
      if (rec.painter) rec.painter.dispose();
      if (isRdp) { toast(`Gagal merekam: ${e.message}`, 'err'); return; }
      toast(`Video tidak bisa direkam (${e.message}), hanya teksnya`, 'err');
    } finally { tab.recBusy = false; }
    if (tab.closed) { if (rec.video) { const f = await rec.video.stop(); if (f) api.recDrop(f.id); } return; }
    rec.start = Date.now();
    tab.rec = rec;
    updateRecUi();
    toast(isRdp ? 'Mulai merekam desktop (tanpa suara)' : 'Mulai merekam terminal', 'info');
  }

  const baseOf = (p) => String(p).split(/[\\/]/).pop();
  const fileStamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`; };
  const safeName = (s) => String(s || 'console').replace(/[^\w.@-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'console';

  async function exportTextModal({ title, name, getText, meta, keepLabel }) {
    let stamps = false;
    const r = await modal({
      title, icon: 'fileText', wide: true,
      body: `<div class="rec-stats">${meta}</div>
        <div class="field"><label>Nama file</label><input class="input mono" id="x_name" value="${esc(name)}" spellcheck="false"></div>
        ${getText.length ? '<label class="check" style="margin-bottom:10px"><input type="checkbox" id="x_ts"> Tambah timestamp di setiap baris</label>' : ''}
        <textarea class="rec-preview" id="x_prev" readonly></textarea>`,
      buttons: [
        { id: 'drop', label: keepLabel || 'Tutup', left: true, noValidate: true },
        { id: 'copy', label: 'Copy semua' },
        { id: 'save', label: 'Simpan ke file…', primary: true },
      ],
      onMount: (el) => {
        const prev = $('#x_prev', el);
        const render = () => {
          const txt = getText(stamps);
          const lines = txt.split('\n');
          prev.value = lines.length > 400 ? `${lines.slice(0, 400).join('\n')}\n… (${lines.length - 400} baris lagi, ikut tersimpan)` : txt;
        };
        const ts = $('#x_ts', el);
        if (ts) ts.onchange = () => { stamps = ts.checked; render(); };
        render();
      },
      validate: (el, id) => ({ id, name: $('#x_name', el).value.trim() || name, stamps }),
    });
    if (!r) return 'cancel';
    if (r.id === 'drop') return 'drop';
    const text = getText(r.value.stamps);
    if (r.id === 'copy') {
      await api.clipboardWrite(text);
      toast(`${text.split('\n').length - 1} baris disalin ke clipboard`, 'ok');
      return 'copied';
    }
    const p = await api.saveText(r.value.name, text);
    if (!p) return 'cancel';
    toast(`Disimpan: ${baseOf(p)}`, 'ok', { label: 'Tampilkan', fn: () => api.showItem(p) });
    return 'saved';
  }

  async function stopRecord(tab, discard = false) {
    const rec = tab.rec;
    if (!rec) return;
    tab.rec = null;
    tab.recBusy = true; // tab tidak bisa ditutup / merekam lagi sampai hasilnya disimpan atau dibuang
    updateRecUi();
    const dur = fmtDur(Date.now() - rec.start);
    const name = `${safeName(tab.title)}_${fileStamp()}`;
    let vid = null;
    try {
      if (rec.video) vid = await rec.video.stop();
      if (rec.painter) rec.painter.dispose();
      if (discard) return;
      const hasText = !!rec.text;
      if (!vid && !hasText) { toast('Rekaman kosong', 'err'); return; }
      let saved = false;
      for (;;) {
        const r = await modal({
          title: 'Hasil rekaman', icon: 'record',
          body: `<div class="rec-stats"><span>Durasi <b>${dur}</b></span>${vid ? `<span>Video <b>${vid.ext.toUpperCase()}, ${fmtSize(vid.bytes)}</b></span>` : ''}${hasText ? `<span>Teks <b>${rec.all().length} baris</b></span>` : ''}<span class="mono">${esc(tab.host)}</span></div>
            <div class="field"><label>Nama file</label><input class="input mono" id="v_name" value="${esc(name)}" spellcheck="false"></div>
            <p class="hint" style="margin:0">Rekaman berisi semua yang tampil di layar. Cek dulu sebelum dibagikan.</p>`,
          buttons: [
            saved ? { id: 'done', label: 'Selesai', left: true, noValidate: true } : { id: 'drop', label: 'Buang rekaman', left: true, noValidate: true },
            ...(hasText ? [{ id: 'text', label: 'Export teks…', primary: !vid }] : []),
            ...(vid ? [{ id: 'video', label: 'Simpan video…', primary: true }] : []),
          ],
          validate: (el) => $('#v_name', el).value.trim() || name,
        });
        if (r && r.id === 'done') break;
        if (!r || r.id === 'drop') {
          if (saved || await confirmBox('Buang rekaman?', 'Rekaman ini belum disimpan dan akan hilang.', 'Buang', true)) break;
          continue;
        }
        if (r.id === 'video') {
          try {
            const p = await api.recSave(vid.id, `${r.value}.${vid.ext}`);
            if (p) { saved = true; toast(`Disimpan: ${baseOf(p)}`, 'ok', { label: 'Tampilkan', fn: () => api.showItem(p) }); }
          } catch (e) { toast(`Gagal menyimpan: ${e.message}`, 'err'); }
        } else {
          const res = await exportTextModal({
            title: 'Export teks rekaman', name: `${r.value}.txt`, getText: (st) => rec.text(st),
            meta: `<span>Durasi <b>${dur}</b></span><span><b>${rec.all().length}</b> baris</span>`, keepLabel: 'Kembali',
          });
          if (res === 'saved') saved = true;
        }
        if (saved && !(vid && hasText)) break;
      }
    } finally {
      if (vid) api.recDrop(vid.id);
      tab.recBusy = false;
      updateRecUi();
    }
  }

  function screenText(term) {
    const b = term.buffer.active;
    const out = [];
    for (let i = 0; i < b.length; i++) {
      const ln = b.getLine(i);
      if (!ln) continue;
      const s = ln.translateToString(true);
      if (ln.isWrapped && out.length) out[out.length - 1] += s; else out.push(s);
    }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return `${out.join('\n')}\n`;
  }

  async function exportScreen(tab) {
    if (!tab || !tab.term) return;
    const txt = screenText(tab.term);
    await exportTextModal({
      title: 'Export layar console',
      name: `${safeName(tab.title)}_screen_${fileStamp()}.txt`,
      getText: () => txt,
      meta: `<span><b>${txt.split('\n').length - 1}</b> baris dari scrollback</span><span class="mono">${esc(tab.host)}</span>`,
    });
  }

  // ================================================================ serial console
  // App asli memakai Web Serial API (port dipilih lewat dialog dari main process).
  // Preview browser memberikan api.serialBackend sendiri (simulasi perangkat).
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const webSerialBackend = {
    async open(cfg, { onData, onClose }) {
      if (!navigator.serial) throw new Error('Web Serial tidak tersedia di sistem ini');
      await api.serialPrefer(cfg.portName || '');
      let port;
      try { port = await navigator.serial.requestPort(); } catch (e) {
        throw new Error(/NotFound|No port selected/i.test(`${e.name} ${e.message}`) ? 'Tidak ada port dipilih' : e.message);
      }
      const picked = (await api.serialLastPicked()) || {};
      try {
        await port.open({
          baudRate: cfg.baudRate, dataBits: cfg.dataBits, stopBits: cfg.stopBits,
          parity: cfg.parity, flowControl: cfg.flowControl, bufferSize: 65536,
        });
      } catch (e) {
        throw new Error(/already open|Failed to open|InvalidState/i.test(`${e.name} ${e.message}`) ? 'Port sedang dipakai (aplikasi lain atau tab lain)' : e.message);
      }
      const writer = port.writable.getWriter();
      const reader = port.readable.getReader();
      const enc = new TextEncoder();
      let done = false;
      let onDisc = null;
      const cleanup = async () => {
        if (onDisc) navigator.serial.removeEventListener('disconnect', onDisc);
        try { await reader.cancel(); } catch { /* ignore */ }
        try { reader.releaseLock(); } catch { /* ignore */ }
        try { writer.releaseLock(); } catch { /* ignore */ }
        try { await port.close(); } catch { /* ignore */ }
      };
      const finish = (why) => { if (done) return; done = true; onClose(why); cleanup(); };
      (async () => {
        try {
          for (;;) {
            const { value, done: end } = await reader.read();
            if (end) break;
            if (value && value.length) onData(value);
          }
        } catch (e) { finish(`Port terputus: ${e.message}`); return; }
        finish('Port ditutup');
      })();
      onDisc = (e) => { if (e.target === port) finish('Kabel console dicabut'); };
      navigator.serial.addEventListener('disconnect', onDisc);
      return {
        label: picked.portName || cfg.portName || 'serial',
        write: (d) => writer.write(enc.encode(d)).catch(() => {}),
        async sendBreak() { await port.setSignals({ break: true }); await sleep(300); await port.setSignals({ break: false }); },
        async close() {
          done = true;
          await cleanup();
        },
      };
    },
  };
  const serialBackend = () => api.serialBackend || webSerialBackend;

  function endSerialLog(tab) {
    if (tab.logId) { api.logClose(tab.logId); tab.logId = null; }
  }

  async function closeSerial(tab, why) {
    const hnd = tab.serialHandle;
    tab.serialHandle = null;
    endSerialLog(tab);
    if (tab.histId && tab.status === 'connected') api.historyUpdate(tab.histId, { status: 'closed', end: Date.now() });
    if (hnd) { try { await hnd.close(); } catch { /* ignore */ } }
    if (!tab.closed && why) setTabStatus(tab, 'closed', why);
  }

  async function connectSerial(tab) {
    if (tab.serialHandle) await closeSerial(tab);
    const cfg = tab.serial;
    setTabStatus(tab, 'connecting', cfg.portName ? `Membuka ${cfg.portName}…` : 'Memilih port serial…');
    tab.histId = await api.historyAdd({
      sessionId: tab.target.sessionId || null, name: tab.title, kind: 'serial',
      host: cfg.portName || '', port: 0, username: '', serial: cfg,
    });
    let hnd;
    try {
      hnd = await serialBackend().open(cfg, {
        onData: (bytes) => {
          if (tab.closed || !tab.term) return;
          tab.term.write(bytes);
          if (tab.rec) tab.rec.feed(tab.recDec.decode(bytes, { stream: true }));
          if (tab.logId) api.logWrite(tab.logId, tab.dec.decode(bytes, { stream: true }));
        },
        onClose: (why) => {
          if (tab.closed) return;
          tab.serialHandle = null;
          endSerialLog(tab);
          api.historyUpdate(tab.histId, { status: 'closed', end: Date.now() });
          setTabStatus(tab, 'closed', why);
        },
      });
    } catch (e) {
      api.historyUpdate(tab.histId, { status: 'failed', end: Date.now(), error: e.message });
      setTabStatus(tab, 'failed', e.message);
      return;
    }
    if (tab.closed) { hnd.close(); return; }
    tab.serialHandle = hnd;
    tab.dec = new TextDecoder();
    if (!cfg.portName) cfg.portName = hnd.label; // reconnect berikutnya langsung ke port yang sama
    tab.host = `${hnd.label} · ${frame(cfg)}`;
    if (tab.quick && tab.title === 'Console') {
      tab.title = `Console ${hnd.label.replace(/^cu\./, '')}`;
      $('.tab-title', tab.btn).textContent = tab.title;
      $('.vt-title', tab.view).textContent = tab.title;
    }
    $('.vt-host', tab.view).textContent = tab.host;
    tab.btn.title = tab.host;
    api.historyUpdate(tab.histId, { status: 'connected', connectedAt: Date.now(), host: hnd.label });
    if (tab.logging) {
      const lg = await api.logOpen(tab.title);
      if (lg) { tab.logId = lg.id; api.historyUpdate(tab.histId, { logFile: lg.file }); }
    }
    setTabStatus(tab, 'connected', `Terhubung ke ${hnd.label}`);
    tab.term.write(`\x1b[90m› Terhubung ke ${hnd.label} (${frame(cfg)}). Tekan Enter bila layar masih kosong.\x1b[0m\r\n`);
    tab.term.focus();
  }

  // Tulis ke port serial. Paste panjang dikirim per potongan supaya buffer perangkat tidak overflow.
  function serialWrite(tab, d) {
    const hnd = tab.serialHandle;
    if (!hnd) return;
    const data = tab.serial.bsCtrlH ? d.replace(/\x7f/g, '\b') : d;
    if (data.length <= 32 && !tab.wq) { hnd.write(data); return; }
    const chunk = 32;
    const delay = Math.ceil(((chunk * 10) / tab.serial.baudRate) * 1000) + 4;
    const run = async () => {
      for (let i = 0; i < data.length; i += chunk) {
        if (!tab.serialHandle) return;
        await tab.serialHandle.write(data.slice(i, i + chunk));
        if (i + chunk < data.length) await sleep(delay);
      }
    };
    const job = (tab.wq || Promise.resolve()).then(run);
    tab.wq = job;
    job.finally(() => { if (tab.wq === job) tab.wq = null; });
  }

  function disconnectTab(tab) {
    if (!tab) return;
    if (tab.kind === 'serial') closeSerial(tab, 'Port ditutup');
    else if (tab.kind === 'rdp') { if (tab.rdp && tab.rdp.client) tab.rdp.client.disconnect(); }
    else api.disconnect(tab.id, false);
  }

  // ================================================================ Remote Desktop di dalam tab (Guacamole)
  // Alur: guacamole-common-js (di sini) ⇄ IPC ⇄ main ⇄ guacd ⇄ RDP. Password tidak pernah lewat renderer
  // kecuali diketik di sini saat guacd memintanya (instruksi `required`).
  const GUAC_MSG = {
    0x0201: 'Server sedang sibuk', 0x0202: 'Server RDP tidak merespons (timeout)', 0x0203: 'Server RDP mengembalikan error',
    0x0204: 'Resource tidak ditemukan', 0x0205: 'Resource sedang dipakai', 0x0206: 'Resource ditutup',
    0x0207: 'Server RDP tidak bisa dihubungi — cek host/port, firewall, VPN, atau layanan RDP',
    0x0208: 'Server RDP tidak tersedia', 0x0209: 'Sesi diambil alih oleh koneksi lain', 0x020A: 'Sesi timeout (idle terlalu lama)',
    0x020B: 'Sesi ditutup oleh server (logoff / diputus admin)', 0x0300: 'Permintaan tidak valid',
    0x0301: 'Username atau password salah', 0x0303: 'Akses ditolak', 0x0308: 'Client timeout', 0x031D: 'Terlalu banyak sesi',
  };
  const KS_CTRL_L = 0xffe3;
  const KS_CTRL_R = 0xffe4;
  const KS_ALT_L = 0xffe9;
  const KS_DEL = 0xffff;
  const KS_RETURN = 0xff0d;
  const KS_META = [0xffe7, 0xffe8, 0xffeb, 0xffec]; // Cmd kiri/kanan (Meta/Super)
  const RDP_APP_KEYS = new Set(['q', 'w', ',']);  // ⌘Q, ⌘W, ⌘, tetap milik SSH Deck
  const rdpConns = new Map(); // connId -> {feed, closed}
  let rdpSeq = 0;
  api.onGuacData((connId, data) => { const c = rdpConns.get(connId); if (c) c.feed(data); });
  api.onGuacClosed((connId) => { const c = rdpConns.get(connId); if (c) c.closed(); });
  const rdpSession = (tab) => (tab.target && tab.target.sessionId ? S.data.sessions.find((x) => x.id === tab.target.sessionId) : null);
  const rdpSpec = (tab) => rdpSession(tab) || (tab.target && tab.target.spec) || {};

  function setupRdpView(tab) {
    const G = window.Guacamole;
    tab.rdpWrap = $('.rdp-wrap', tab.view);
    for (const ev of ['keydown', 'keyup']) tab.view.addEventListener(ev, (e) => ironKey(tab, e), true);
    if (!G) return;
    // Satu Keyboard per tab (listener-nya menempel permanen di elemen), diarahkan ke koneksi yang sedang aktif.
    const kb = new G.Keyboard(tab.rdpWrap);
    tab.rdpKb = kb;
    kb.onkeydown = (k) => rdpKey(tab, true, k);
    kb.onkeyup = (k) => { rdpKey(tab, false, k); };
    // Guacamole.Mouse mencegah default mousedown, jadi fokus dipindah manual supaya keyboard jalan.
    tab.rdpWrap.addEventListener('mousedown', () => { if (document.activeElement !== tab.rdpWrap) tab.rdpWrap.focus(); }, true);
    tab.rdpWrap.addEventListener('blur', () => { try { kb.reset(); if (tab.rdp && tab.rdp.iron && tab.rdp.client) tab.rdp.client.releaseAll(); } catch { /* ignore */ } });
    tab.rdpWrap.addEventListener('focus', () => rdpPushClipboard(tab));
    // Cadangan bila menu Edit (⌘C/⌘V/⌘X di Mac, atau klik Copy/Paste di menu) memicu event clipboard.
    for (const [ev, ch] of [['paste', 'v'], ['copy', 'c'], ['cut', 'x']]) {
      tab.rdpWrap.addEventListener(ev, (e) => {
        const st = tab.rdp;
        if (!st || !st.connected) return;
        e.preventDefault();
        if (st.lastShortcut && st.lastShortcut.ch === ch && Date.now() - st.lastShortcut.t < 600) return;
        const sym = ch.charCodeAt(0);
        rdpSendKey(st, true, KS_CTRL_L); rdpSendKey(st, true, sym); rdpSendKey(st, false, sym); rdpSendKey(st, false, KS_CTRL_L);
      });
    }
    tab.rdpRo = new ResizeObserver(() => rdpOnResize(tab));
    tab.rdpRo.observe(tab.rdpWrap);
  }

  function rdpKey(tab, down, k) {
    const st = tab.rdp;
    if (!st || !st.connected) {
      if (down && k === KS_RETURN && ['closed', 'failed', 'auth-failed'].includes(tab.status) && !tab.rdpGuacdDown) { reconnect(tab); return false; }
      return true;
    }
    const isMeta = KS_META.includes(k);
    const isCtrl = k === KS_CTRL_L || k === KS_CTRL_R;
    const mods = tab.rdpKb.modifiers;
    if (MAC() && down && mods.meta && !isMeta) {
      const ch = k < 0x100 ? String.fromCharCode(k).toLowerCase() : '';
      if (RDP_APP_KEYS.has(ch) || /^[1-9]$/.test(ch)) return true; // biarkan menu SSH Deck yang menangani
      if (ch === 'v' || ch === 'c' || ch === 'x') st.lastShortcut = { ch, t: Date.now() };
    }
    if (!MAC() && down && mods.ctrl && !isCtrl && !mods.alt) {
      const ch = k < 0x100 ? String.fromCharCode(k).toLowerCase() : '';
      if (ch === 'v' || ch === 'c' || ch === 'x') st.lastShortcut = { ch, t: Date.now() };
    }
    if (down && (isMeta || isCtrl)) rdpPushClipboard(tab);
    // Mac: ⌘ = Ctrl di Windows (⌘C, ⌘V, ⌘A, ⌘Z …). Windows/Linux: tombol dikirim apa adanya.
    const sym = MAC() && isMeta ? (k === 0xffe8 || k === 0xffec ? KS_CTRL_R : KS_CTRL_L) : k;
    rdpSendKey(st, down, sym);
    return false;
  }

  function rdpSendKey(st, down, sym) {
    if (st.clipPending) { st.keyQueue.push([down, sym]); return; }
    st.client.sendKeyEvent(down ? 1 : 0, sym);
  }

  // Clipboard lokal → Windows remote: dikirim saat tab difokus / sebelum shortcut ⌘ / Ctrl, hanya bila berubah.
  function rdpPushClipboard(tab, force = false) {
    const st = tab.rdp;
    if (!st || !st.connected || st.noClip || st.clipPending) return;
    const flush = () => { const q = st.keyQueue.splice(0); if (st.connected) for (const [d, k] of q) st.client.sendKeyEvent(d ? 1 : 0, k); };
    st.clipPending = (async () => {
      try {
        const text = await api.clipboardRead();
        if (typeof text === 'string' && text.length <= 2_000_000 && (force || text !== st.lastClip) && st === tab.rdp && st.connected) {
          st.lastClip = text;
          if (st.iron) { await st.client.sendClipboard(text); st.clipPending = null; flush(); return; }
          const w = new window.Guacamole.StringWriter(st.client.createClipboardStream('text/plain'));
          w.sendText(text);
          w.sendEnd();
        }
      } catch { /* clipboard tidak bisa dibaca: abaikan */ }
      st.clipPending = null;
      flush();
    })();
  }

  function rdpTargetSize(tab) {
    let { width: w, height: hh } = tab.rdpWrap.getBoundingClientRect();
    if (w < 80 || hh < 80) {
      const v = $('#views').getBoundingClientRect();
      w = v.width; hh = v.height - 38;
    }
    const dpr = settings().rdpHiDpi ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 1;
    return { width: Math.max(640, Math.round(w * dpr)), height: Math.max(480, Math.round(hh * dpr)), dpi: Math.round(96 * dpr) };
  }

  function rdpScale(tab) {
    const st = tab.rdp;
    if (!st || !st.client) return;
    const d = st.client.getDisplay();
    const w = d.getWidth();
    const hh = d.getHeight();
    const r = tab.rdpWrap.getBoundingClientRect();
    if (!w || !hh || r.width < 10 || r.height < 10) return;
    d.scale(Math.min(r.width / w, r.height / hh));
    const res = $('.vt-res', tab.view);
    if (res) res.textContent = st.connected ? `${w}×${hh}` : '';
  }

  function rdpOnResize(tab) {
    rdpScale(tab);
    const st = tab.rdp;
    if (!st || !st.connected || st.fixed || !isVisible(tab)) return;
    clearTimeout(st.resizeTimer);
    st.resizeTimer = setTimeout(() => {
      if (tab.rdp !== st || !st.connected) return;
      const sz = rdpTargetSize(tab);
      if (Math.abs(sz.width - st.sentW) < 8 && Math.abs(sz.height - st.sentH) < 8) return;
      st.sentW = sz.width; st.sentH = sz.height;
      st.client.sendSize(sz.width, sz.height, sz.dpi);
    }, 400);
  }

  function rdpCtrlAltDel(tab) {
    const st = tab.rdp;
    if (!st || !st.connected) return;
    for (const k of [KS_CTRL_L, KS_ALT_L, KS_DEL]) st.client.sendKeyEvent(1, k);
    for (const k of [KS_DEL, KS_ALT_L, KS_CTRL_L]) st.client.sendKeyEvent(0, k);
    tab.rdpWrap.focus();
  }

  function rdpToggleFullscreen(tab) {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else tab.view.requestFullscreen().then(() => tab.rdpWrap.focus()).catch((e) => toast(`Fullscreen gagal: ${e.message}`, 'err'));
  }
  document.addEventListener('fullscreenchange', () => {
    for (const t of S.tabs) if (t.fsBtn) t.fsBtn.innerHTML = icon(document.fullscreenElement === t.view ? 'minimize' : 'maximize');
  });
  window.addEventListener('blur', () => { for (const t of S.tabs) if (t.rdpKb) try { t.rdpKb.reset(); } catch { /* ignore */ } });
  window.addEventListener('focus', () => { const t = S.active; if (t && t.kind === 'rdp' && document.activeElement === t.rdpWrap) rdpPushClipboard(t); });

  function rdpTeardown(tab) {
    const st = tab.rdp;
    if (!st) return;
    tab.rdp = null;
    st.ended = true;
    st.connected = false;
    clearTimeout(st.resizeTimer);
    rdpConns.delete(st.connId);
    if (st.iron) { if (st.client) st.client.disconnect(); setTimeout(() => api.guacClose(st.connId), 300); }
    try { if (tab.rdpKb) tab.rdpKb.reset(); } catch { /* ignore */ }
    if (!st.iron) { try { st.client.disconnect(); } catch { /* ignore */ } api.guacClose(st.connId); }
    const scr = $('.rdp-screen', tab.view);
    if (scr) scr.innerHTML = '';
    const res = $('.vt-res', tab.view);
    if (res) res.textContent = '';
  }

  async function connectRdp(tab, extra = {}) {
    const G = window.Guacamole;
    rdpTeardown(tab);
    tab.rdpGuacdDown = false;
    if (!G) { setTabStatus(tab, 'failed', 'Library Guacamole tidak termuat'); return; }
    setTabStatus(tab, 'connecting', 'Menghubungkan…');
    const spec = rdpSpec(tab);
    const engine = rdpEngine({ ...spec, rdpMode: 'embedded' }); // tab ini memang diminta di dalam app
    if (engine === 'external') { setTabStatus(tab, 'failed', `${ironCant(spec)} belum didukung di dalam tab. Pakai tombol “Buka di ${RDP_APP()}”.`); return; }
    const connId = `${tab.id}.${++rdpSeq}`;
    const st = {
      connId, client: null, tunnel: null, connected: false, ended: false, error: null, open: false, pending: [],
      keyQueue: [], clipPending: null, lastClip: null, noClip: spec.clipboard === false,
      fixed: /^\d+x\d+$/.test(spec.screen || ''), sentW: 0, sentH: 0,
    };
    tab.rdp = st;
    if (engine === 'iron') { await connectIron(tab, st, spec, extra); return; }

    // --- tunnel IPC (pengganti WebSocket/HTTP tunnel bawaan Guacamole)
    const TS = G.Tunnel.State;
    const tunnel = new G.Tunnel();
    const parser = new G.Parser();
    parser.oninstruction = (op, args) => { if (tunnel.oninstruction) tunnel.oninstruction(op, args); };
    let outBuf = '';
    let outQueued = false;
    tunnel.connect = () => {};
    tunnel.disconnect = () => {
      if (tunnel.state === TS.CLOSED) return;
      tunnel.setState(TS.CLOSED);
      api.guacClose(connId);
    };
    tunnel.sendMessage = (...elements) => {
      if (!elements.length || !tunnel.isConnected()) return;
      outBuf += G.Parser.toInstruction(elements);
      if (outQueued) return;
      outQueued = true;
      queueMicrotask(() => {
        outQueued = false;
        const d = outBuf;
        outBuf = '';
        if (d && tunnel.isConnected()) api.guacSend(connId, d);
      });
    };
    const feed = (data) => {
      if (!st.open) { st.pending.push(data); return; }
      try { parser.receive(data); } catch (e) {
        st.error = new G.Status(0x0303, `Data dari guacd tidak valid: ${e.message}`);
        try { client.disconnect(); } catch { /* ignore */ }
      }
    };
    rdpConns.set(connId, {
      feed,
      closed: () => {
        if (tunnel.state !== TS.CLOSED) tunnel.setState(TS.CLOSED);
        try { client.disconnect(); } catch { /* ignore */ }
        rdpEnded(tab, st);
      },
    });

    // --- client & tampilan
    const client = new G.Client(tunnel);
    st.client = client;
    st.tunnel = tunnel;
    const display = client.getDisplay();
    const el = display.getElement();
    const scr = $('.rdp-screen', tab.view);
    scr.innerHTML = '';
    scr.append(el);
    const mouse = new G.Mouse(el);
    st.mouse = mouse;
    mouse.onEach(['mousedown', 'mousemove', 'mouseup'], (e) => { st.mx = e.state.x / display.getScale(); st.my = e.state.y / display.getScale(); if (st.connected) client.sendMouseState(e.state, true); });
    display.oncursor = (canvas, x, y) => { st.cursor = { canvas, x, y }; if (mouse.setCursor(canvas, x, y)) display.showCursor(false); };
    display.onresize = () => rdpScale(tab);

    client.onerror = (status) => { st.error = status; };
    client.onstatechange = (s) => {
      if (tab.rdp !== st || tab.closed) return;
      if (s === G.Client.State.CONNECTED && !st.connected) {
        st.connected = true;
        setTabStatus(tab, 'connected', '');
        api.guacReport(connId, 'connected');
        rdpScale(tab);
        if (S.active === tab && modalDepth === 0) tab.rdpWrap.focus();
        rdpPushClipboard(tab, true);
        rdpOnResize(tab);
      } else if (s === G.Client.State.DISCONNECTED) rdpEnded(tab, st);
    };
    client.onclipboard = (stream, mimetype) => {
      const reader = new G.StringReader(stream);
      let data = '';
      reader.ontext = (t) => { if (data.length < 5_000_000) data += t; };
      reader.onend = () => {
        if (st.noClip || !/^text\//i.test(mimetype) || tab.rdp !== st) return;
        st.lastClip = data;
        api.clipboardWrite(data);
      };
    };
    client.onrequired = (params) => rdpRequired(tab, st, params);

    // --- buka koneksi lewat main (handshake + kredensial di sana)
    const size = rdpTargetSize(tab);
    st.sentW = size.width; st.sentH = size.height;
    client.connect();
    const once = tab.oncePassword;
    tab.oncePassword = null;
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* ignore */ }
    const r = await api.guacOpen(connId, tab.target, {
      ...size, tabId: tab.id, timezone: tz,
      audio: G.AudioPlayer.getSupportedTypes(), image: ['image/webp', 'image/png', 'image/jpeg'],
      ...(once ? { oncePassword: once } : {}), ...extra,
    });
    if (tab.rdp !== st || tab.closed) { api.guacClose(connId); return; }
    if (!r || !r.ok) {
      st.ended = true;
      rdpConns.delete(connId);
      tunnel.setState(TS.CLOSED);
      if (r && r.cancelled) { setTabStatus(tab, 'failed', 'Dibatalkan'); return; }
      tab.rdpGuacdDown = !!(r && r.code === 'GUACD_DOWN');
      setTabStatus(tab, 'failed', (r && r.error) || 'Gagal terhubung');
      return;
    }
    st.viaDocker = !!r.viaDocker;
    if (r.certFallback && !tab.certWarned) {
      tab.certWarned = true;
      toast('guacd versi lama tidak mendukung verifikasi sertifikat (TOFU) — sertifikat server tidak dicek. Pakai guacamole/guacd:1.6.0.', 'err');
    }
    setTabStatus(tab, 'connecting', `Login ke ${r.host}…`);
    st.open = true;
    tunnel.setState(TS.OPEN);
    for (const d of st.pending.splice(0)) feed(d);
  }

  // RDP di dalam tab tanpa Docker: protokolnya jalan di IronRDP (WASM), jaringan di main process.
  async function connectIron(tab, st, spec, extra) {
    const G = window.Guacamole;
    const I = window.SshDeckIron;
    const { connId } = st;
    const alive = () => tab.rdp === st && !tab.closed;
    const once = tab.oncePassword;
    tab.oncePassword = null;
    const fixed = /^(\d+)x(\d+)$/.exec(spec.screen || '');
    const t = rdpTargetSize(tab);
    const size = fixed ? { width: +fixed[1], height: +fixed[2], dpi: 96 } : { ...t, width: t.width & ~1, height: t.height & ~1 };
    st.sentW = size.width; st.sentH = size.height;
    st.iron = true;
    const r = await api.ironOpen(connId, tab.target, { tabId: tab.id, ...(once ? { oncePassword: once } : {}), ...extra });
    if (!alive()) { api.guacClose(connId); return; }
    if (!r || !r.ok) { st.ended = true; setTabStatus(tab, 'failed', r && r.cancelled ? 'Dibatalkan' : (r && r.error) || 'Gagal terhubung'); return; }
    setTabStatus(tab, 'connecting', `Login ke ${r.host}…`);
    const client = new I.IronClient({
      connId, info: r, size, fixed: !!fixed, clipboard: !st.noClip,
      onResize: () => rdpScale(tab),
      onCursor: (canvas, x, y) => { st.cursor = canvas ? { canvas, x, y } : null; },
      onClipboard: (text) => { if (alive() && !st.noClip && text !== st.lastClip) { st.lastClip = text; api.clipboardWrite(text); } },
      onClipboardRequest: () => rdpPushClipboard(tab, true),
    });
    st.client = client;
    const el = client.getDisplay().getElement();
    const scr = $('.rdp-screen', tab.view);
    scr.innerHTML = '';
    scr.append(el);
    st.mouse = new G.Mouse(el);
    st.mouse.onEach(['mousedown', 'mousemove', 'mouseup'], (e) => {
      st.mx = e.state.x / client.k; st.my = e.state.y / client.k;
      if (st.connected) client.sendMouseState(e.state);
    });
    try {
      await client.connect();
      if (!alive()) return;
      const run = client.run();
      st.connected = true;
      setTabStatus(tab, 'connected', '');
      api.guacReport(connId, 'connected');
      rdpScale(tab);
      if (S.active === tab && modalDepth === 0) tab.rdpWrap.focus();
      rdpPushClipboard(tab, true);
      rdpOnResize(tab);
      await run;
      const err = I.takeError(connId);
      if (err) st.error = { code: 0xffff, message: err };
    } catch (e) {
      // IronError: kind 1 = password salah, 2 = logon gagal, 3 = akses ditolak
      const kind = e && typeof e.kind === 'function' ? e.kind() : -1;
      const own = I.takeError(connId);
      const detail = String((e && typeof e.backtrace === 'function' ? e.backtrace() : e && e.message) || e).split('\n')[0].slice(0, 200);
      if (own) st.error = { code: 0xffff, message: own };
      else if (st.connected && /not enough bytes|unexpected eof/i.test(detail)) st.error = null; // server menutup koneksi tanpa pamit
      else if (kind === 1 || kind === 2) st.error = { code: 0x0301, message: '' };
      else if (kind === 3) st.error = { code: 0x0303, message: '' };
      else st.error = { code: 0xffff, message: st.connected ? `Sesi RDP terputus (${detail.slice(0, 90)}…). Coba reconnect${HAS_GUAC() ? ', atau ganti ke Guacamole di Settings' : ''}` : `Gagal membuka RDP: ${detail}` };
    }
    client.disconnect();
    rdpEnded(tab, st);
  }

  // Keyboard untuk IronRDP: tombol fisik (scancode), sebelum Guacamole.Keyboard melihatnya.
  function ironKey(tab, e) {
    const st = tab.rdp;
    if (!st || !st.iron || !st.connected || e.target !== tab.rdpWrap) return;
    const down = e.type === 'keydown';
    const I = window.SshDeckIron;
    const mac = MAC();
    const isMeta = e.code === 'MetaLeft' || e.code === 'MetaRight';
    if (mac && e.metaKey && !isMeta && (RDP_APP_KEYS.has(e.key.toLowerCase()) || /^[1-9]$/.test(e.key))) { e.stopImmediatePropagation(); return; } // menu SSH Deck
    if (e.code === 'CapsLock') { e.stopImmediatePropagation(); return; } // disamakan lewat syncLocks
    let sc = I.CODES[e.code];
    if (!sc) return;
    if (mac && isMeta) sc = e.code === 'MetaLeft' ? 0x1d : 0xe01d; // ⌘ = Ctrl
    e.preventDefault();
    e.stopImmediatePropagation();
    if (down) {
      st.client.syncLocks(e);
      const ch = e.key.toLowerCase();
      if ((mac ? e.metaKey : e.ctrlKey) && 'vcx'.includes(ch)) st.lastShortcut = { ch, t: Date.now() };
      if (isMeta || e.code.startsWith('Control')) rdpPushClipboard(tab);
    }
    rdpSendKey(st, down, { sc });
    // macOS tidak mengirim keyup untuk tombol lain selama ⌘ ditahan: lepas langsung supaya tidak tersangkut.
    if (mac && down && e.metaKey && !isMeta) rdpSendKey(st, false, { sc });
  }

  function rdpEnded(tab, st) {
    if (st.ended) return;
    st.ended = true;
    const wasConnected = st.connected;
    st.connected = false;
    rdpConns.delete(st.connId);
    if (tab.rdp !== st || tab.closed) return;
    const res = $('.vt-res', tab.view);
    if (res) res.textContent = '';
    const err = st.error;
    if (err && err.code) {
      const certErr = /certificate|SSL\/TLS/i.test(err.message || '');
      const msg = certErr ? 'Sertifikat server ditolak — tidak dipercaya, atau berubah sejak koneksi pertama'
        : GUAC_MSG[err.code] || err.message || `Error 0x${err.code.toString(16)}`;
      tab.rdpDetail = err.message && err.message !== msg ? err.message : '';
      if (certErr) tab.rdpDetail += `${tab.rdpDetail ? ' · ' : ''}Atur di Edit session → “Sertifikat server”.`;
      else if (st.viaDocker && [0x0207, 0x0208, 0x0202].includes(err.code)) {
        tab.rdpDetail += `${tab.rdpDetail ? ' · ' : ''}Alamat localhost diarahkan ke host.docker.internal karena guacd diset jalan di Docker (Settings → Remote Desktop).`;
      }
      api.guacReport(st.connId, 'failed', msg);
      setTabStatus(tab, err.code === 0x0301 ? 'auth-failed' : 'failed', msg);
    } else {
      tab.rdpDetail = '';
      setTabStatus(tab, wasConnected ? 'closed' : 'failed', wasConnected ? 'Koneksi terputus' : 'Koneksi ditutup sebelum desktop tampil');
    }
  }

  // guacd meminta kredensial yang belum diisi (mis. session tanpa username).
  async function rdpRequired(tab, st, params) {
    const want = params.filter((p) => ['username', 'password', 'domain'].includes(p));
    if (!want.length) return;
    const spec = rdpSpec(tab);
    const label = { username: 'Username', password: 'Password', domain: 'Domain' };
    const r = await modal({
      title: 'Login Remote Desktop', icon: 'lock',
      body: `<p>Server <b class="mono">${esc(spec.host || tab.host)}</b> meminta kredensial.</p>${want.map((p) => `<div class="field"><label>${label[p]}</label><input class="input ${p === 'password' ? '' : 'mono'}" id="rq_${p}" type="${p === 'password' ? 'password' : 'text'}" value="${p === 'username' ? esc(spec.username || '') : p === 'domain' ? esc(spec.domain || '') : ''}" spellcheck="false"></div>`).join('')}`,
      buttons: [{ id: 'c', label: 'Batal', cancel: true }, { id: 'ok', label: 'Login', primary: true }],
      onMount: (el) => setTimeout(() => $(`#rq_${want[0]}`, el).focus(), 0),
      validate: (el) => Object.fromEntries(want.map((p) => [p, $(`#rq_${p}`, el).value])),
    });
    if (tab.rdp !== st || st.ended) return;
    if (!r) { try { st.client.disconnect(); } catch { /* ignore */ } return; }
    for (const p of want) {
      const w = new window.Guacamole.StringWriter(st.client.createArgumentValueStream('text/plain', p));
      w.sendText(r.value[p] || '');
      w.sendEnd();
    }
  }

  function rdpOverlay(tab, status, msg) {
    const card = $('.overlay-card', $('.overlay', tab.view));
    card.classList.toggle('wide', !!tab.rdpGuacdDown);
    if (status === 'connecting') {
      card.innerHTML = `${icon('monitor')}<h3>${esc(msg || 'Menghubungkan…')}</h3><p class="mono">${esc(tab.host)}</p><div class="ov-actions"><button class="btn" data-a="cancel">Batal</button></div>`;
      $('[data-a=cancel]', card).onclick = () => { rdpTeardown(tab); setTabStatus(tab, 'failed', 'Dibatalkan'); };
      return;
    }
    if (tab.rdpGuacdDown) { rdpGuacdHelp(tab, card, msg); return; }
    const ext = `<button class="btn" data-a="ext">Buka di ${RDP_APP()}</button>`;
    card.innerHTML = `${icon(status === 'closed' ? 'power' : status === 'auth-failed' ? 'lock' : 'alert')}
      <h3>${status === 'closed' ? 'Koneksi terputus' : status === 'auth-failed' ? 'Login ditolak' : 'Gagal terhubung'}</h3>
      <p>${esc(msg)}</p>${tab.rdpDetail ? `<p class="hint mono ov-detail">${esc(tab.rdpDetail)}</p>` : ''}
      <div class="ov-actions">${status === 'auth-failed' ? '<button class="btn btn-primary" data-a="pw">Masukkan password…</button><button class="btn" data-a="re">Coba lagi</button>' : '<button class="btn btn-primary" data-a="re">Reconnect</button>'}${ext}</div>`;
    const b = (a, fn) => { const x = $(`[data-a=${a}]`, card); if (x) x.onclick = fn; };
    b('re', () => connectRdp(tab));
    b('pw', () => connectRdp(tab, { forcePrompt: true }));
    b('ext', () => launchRdp(tab.target, tab.title));
  }

  async function rdpGuacdHelp(tab, card, msg) {
    const info = await api.guacdInfo().catch(() => ({ command: '', docker: false }));
    if (tab.closed || !tab.rdpGuacdDown || tab.status === 'connected') return;
    card.innerHTML = `${icon('monitor')}<h3>guacd belum jalan</h3>
      <p>Remote Desktop di dalam SSH Deck memakai <b>guacd</b> (Apache Guacamole) yang berjalan di ${THIS_PC()} lewat Docker. Cukup sekali setup; container-nya ikut jalan otomatis setiap Docker menyala.</p>
      <div class="ov-cmd"><code>${esc(info.command)}</code><button class="btn btn-sm" data-a="copy" title="Salin perintah">${icon('copy', 'ic-sm')}</button></div>
      <div class="ov-actions">
        <button class="btn btn-primary" data-a="start" ${info.docker ? '' : 'disabled'}>${icon('play', 'ic-sm')} Jalankan guacd otomatis</button>
        <button class="btn" data-a="re">Coba lagi</button>
        <button class="btn" data-a="ext">Buka di ${RDP_APP()}</button>
      </div>
      <p class="hint ov-progress">${info.docker ? esc(msg) : `Docker tidak ditemukan — install <b>Docker Desktop</b>${MAC() ? ' atau <b>OrbStack</b>' : ''} dulu, lalu klik “Coba lagi”.`}</p>`;
    const b = (a) => $(`[data-a=${a}]`, card);
    b('copy').onclick = () => { api.clipboardWrite(info.command); toast(`Perintah disalin — jalankan di ${WIN() ? 'PowerShell' : 'Terminal'}`, 'ok'); };
    b('re').onclick = () => connectRdp(tab);
    b('ext').onclick = () => launchRdp(tab.target, tab.title);
    b('start').onclick = async () => {
      const prog = $('.ov-progress', card);
      b('start').disabled = true;
      b('re').disabled = true;
      const off = api.onGuacdProgress((m) => { prog.textContent = m; });
      prog.textContent = 'Menjalankan…';
      const r = await api.guacdStart().catch((e) => ({ ok: false, error: e.message }));
      off();
      if (tab.closed) return;
      if (r && r.ok) { toast('guacd jalan', 'ok'); connectRdp(tab); return; }
      prog.innerHTML = `<span style="color:var(--err)">${esc((r && r.error) || 'Gagal')}</span>${r && r.detail ? `<br><span class="mono">${esc(r.detail)}</span>` : ''}`;
      b('start').disabled = false;
      b('re').disabled = false;
    };
  }

  // ================================================================ SFTP panel
  const joinPath = (dir, name) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);
  const parentPath = (p) => { if (!p || p === '/') return '/'; const x = p.replace(/\/+$/, '').replace(/\/[^/]*$/, ''); return x || '/'; };
  const permsToOctal = (p) => { const s = (p || '').slice(1); let n = 0; for (let i = 0; i < 9; i++) if (s[i] && s[i] !== '-') n |= 1 << (8 - i); return n.toString(8).padStart(3, '0'); };
  const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

  class SftpPanel {
    constructor(tab, el) {
      this.tab = tab;
      this.el = el;
      this.cwd = null;
      this.items = [];
      this.sel = new Set();
      this.sort = { key: 'name', dir: 1 };
      this.showHidden = false;
      this.anchor = null;
      this.render();
    }

    render() {
      const b = (a, ic, title) => `<button class="icon-btn" data-a="${a}" title="${title}">${icon(ic)}</button>`;
      this.el.innerHTML = `
        <div class="sftp-toolbar">
          ${b('up', 'up', 'Naik satu folder')}${b('home', 'home', 'Home')}${b('refresh', 'refresh', 'Refresh')}
          <span class="vt-sep"></span>
          ${b('mkdir', 'folderPlus', 'Folder baru')}${b('upload', 'upload', 'Upload file/folder')}${b('download', 'download', 'Download yang dipilih')}
          <span class="vt-sep"></span>
          ${b('rename', 'edit', 'Rename')}${b('delete', 'trash', 'Hapus')}
          <div class="spacer"></div>
          ${this.tab.kind === 'ssh' ? b('cd', 'terminal', 'cd terminal ke folder ini') : ''}
          ${b('hidden', 'eyeOff', 'Tampilkan file tersembunyi')}
        </div>
        <form class="sftp-path"><input class="input" spellcheck="false" placeholder="/path"></form>
        <div class="sftp-list" tabindex="0"><div class="sftp-drop-hint">Lepas di sini untuk upload</div><div class="sftp-content"><div class="sftp-state">Belum terhubung</div></div></div>
        <div class="sftp-foot"><span class="sf-count"></span><span class="sf-sel"></span></div>`;
      this.list = $('.sftp-list', this.el);
      this.content = $('.sftp-content', this.el);
      this.pathInput = $('.sftp-path input', this.el);

      $('.sftp-toolbar', this.el).onclick = (e) => { const bt = e.target.closest('button[data-a]'); if (bt) this.action(bt.dataset.a); };
      $('.sftp-path', this.el).onsubmit = (e) => { e.preventDefault(); this.load(this.pathInput.value.trim() || '.'); };

      this.list.addEventListener('click', (e) => this.onClick(e));
      this.list.addEventListener('dblclick', (e) => {
        const r = e.target.closest('tr.row');
        if (r) this.openItem(r.dataset.name);
      });
      this.list.addEventListener('contextmenu', (e) => this.onContext(e));
      this.list.addEventListener('keydown', (e) => this.onKey(e));
      // drag & drop dari Finder / Explorer
      this.list.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes('Files') || !this.ready()) return;
        e.preventDefault();
        this.list.classList.add('drag-over');
      });
      this.list.addEventListener('dragleave', (e) => { if (!this.list.contains(e.relatedTarget)) this.list.classList.remove('drag-over'); });
      this.list.addEventListener('drop', (e) => {
        e.preventDefault();
        this.list.classList.remove('drag-over');
        const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
        if (paths.length) this.upload(paths);
      });
      this.updateEnabled();
    }

    ready() { return this.tab.status === 'connected' && !!this.cwd; }

    updateEnabled() {
      const on = this.tab.status === 'connected';
      $$('.sftp-toolbar button', this.el).forEach((b) => {
        const a = b.dataset.a;
        if (a === 'hidden') return;
        const needSel = ['download', 'rename', 'delete'].includes(a);
        b.disabled = !on || (needSel && !this.sel.size) || (a === 'rename' && this.sel.size !== 1);
      });
      const hb = $('[data-a="hidden"]', this.el);
      hb.classList.toggle('active', this.showHidden);
      hb.innerHTML = icon(this.showHidden ? 'eye' : 'eyeOff');
      if (!on && !this.items.length) this.setState(this.tab.status === 'connecting' ? 'Menghubungkan…' : 'Belum terhubung');
    }

    setState(text) { this.content.innerHTML = `<div class="sftp-state">${esc(text)}</div>`; }

    async load(p) {
      if (this.tab.status !== 'connected') return;
      if (!this.items.length) this.setState('Memuat…');
      const r = await api.sftp.list(this.tab.id, p);
      if (!r.ok) {
        toast(`SFTP: ${r.error}`, 'err');
        if (!this.items.length) this.setState(r.error);
        if (this.cwd) this.pathInput.value = this.cwd;
        return;
      }
      const changed = r.data.path !== this.cwd;
      this.cwd = r.data.path;
      this.items = r.data.items;
      if (changed) { this.sel.clear(); this.anchor = null; } else {
        const names = new Set(this.items.map((i) => i.name));
        [...this.sel].forEach((n) => { if (!names.has(n)) this.sel.delete(n); });
      }
      this.pathInput.value = this.cwd;
      this.renderList();
    }

    visible() {
      const k = this.sort.key;
      const d = this.sort.dir;
      return this.items
        .filter((i) => this.showHidden || !i.name.startsWith('.'))
        .sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          if (k === 'size') return (a.size - b.size) * d;
          if (k === 'mtime') return (a.mtime - b.mtime) * d;
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * d;
        });
    }

    renderList() {
      const rows = this.visible();
      const arrow = (k) => (this.sort.key === k ? `<span class="sort">${this.sort.dir > 0 ? '▲' : '▼'}</span>` : '');
      let html = `<table class="sftp-table"><colgroup><col><col style="width:72px"><col style="width:104px"><col style="width:86px"></colgroup>
        <thead><tr><th data-k="name">Nama${arrow('name')}</th><th data-k="size" style="text-align:right">Ukuran${arrow('size')}</th><th data-k="mtime">Diubah${arrow('mtime')}</th><th>Izin</th></tr></thead><tbody>`;
      if (this.cwd !== '/') html += `<tr class="row dir" data-name=".."><td><div class="c-name">${icon('folder', 'ic-sm')}<span>..</span></div></td><td></td><td></td><td></td></tr>`;
      for (const it of rows) {
        html += `<tr class="row ${it.isDir ? 'dir' : ''} ${this.sel.has(it.name) ? 'selected' : ''}" data-name="${esc(it.name)}">
          <td><div class="c-name">${icon(it.isDir ? 'folder' : 'file', 'ic-sm')}<span title="${esc(it.name)}">${esc(it.name)}${it.isLink ? ' <span class="muted">↪</span>' : ''}</span></div></td>
          <td class="num">${it.isDir ? '' : fmtSize(it.size)}</td><td class="date">${fmtDate(it.mtime)}</td><td class="perm">${esc(it.perms)}</td></tr>`;
      }
      html += '</tbody></table>';
      if (!rows.length) html += `<div class="sftp-state">${this.items.length ? 'Hanya ada file tersembunyi' : 'Folder kosong'} — tarik file ke sini untuk upload</div>`;
      this.content.innerHTML = html;
      $$('th[data-k]', this.content).forEach((th) => {
        th.onclick = () => {
          const k = th.dataset.k;
          this.sort = { key: k, dir: this.sort.key === k ? -this.sort.dir : 1 };
          this.renderList();
        };
      });
      this.updateFoot();
      this.updateEnabled();
    }

    updateFoot() {
      const vis = this.visible();
      const dirs = vis.filter((i) => i.isDir).length;
      $('.sf-count', this.el).textContent = `${dirs} folder, ${vis.length - dirs} file`;
      const selItems = this.items.filter((i) => this.sel.has(i.name));
      const bytes = selItems.filter((i) => !i.isDir).reduce((a, i) => a + i.size, 0);
      $('.sf-sel', this.el).textContent = selItems.length ? `· ${selItems.length} dipilih${bytes ? ` (${fmtSize(bytes)})` : ''}` : '';
    }

    paintSel() {
      $$('tr.row', this.content).forEach((r) => r.classList.toggle('selected', this.sel.has(r.dataset.name)));
      this.updateFoot();
      this.updateEnabled();
    }

    onClick(e) {
      const r = e.target.closest('tr.row');
      if (!r) { if (!e.target.closest('thead')) { this.sel.clear(); this.paintSel(); } return; }
      const name = r.dataset.name;
      if (name === '..') return;
      const names = this.visible().map((i) => i.name);
      if (e.shiftKey && this.anchor) {
        const a = names.indexOf(this.anchor);
        const b = names.indexOf(name);
        this.sel = new Set(names.slice(Math.min(a, b), Math.max(a, b) + 1));
      } else if (e.metaKey || e.ctrlKey) {
        if (this.sel.has(name)) this.sel.delete(name); else this.sel.add(name);
        this.anchor = name;
      } else {
        this.sel = new Set([name]);
        this.anchor = name;
      }
      this.paintSel();
    }

    onKey(e) {
      if (e.target.tagName === 'INPUT') return;
      const names = this.visible().map((i) => i.name);
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') { e.preventDefault(); this.sel = new Set(names); this.paintSel(); return; }
      if (e.key === 'Enter' && this.sel.size === 1) { e.preventDefault(); this.openItem([...this.sel][0]); return; }
      if ((e.key === 'Backspace' && e.metaKey) || e.key === 'Delete') { e.preventDefault(); this.action('delete'); return; }
      if (e.key === 'Backspace' && !e.metaKey) { e.preventDefault(); this.load(parentPath(this.cwd)); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const cur = this.anchor ? names.indexOf(this.anchor) : -1;
        const nx = Math.max(0, Math.min(names.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
        if (names[nx]) { this.sel = new Set([names[nx]]); this.anchor = names[nx]; this.paintSel(); $(`tr.row[data-name="${CSS.escape(names[nx])}"]`, this.content)?.scrollIntoView({ block: 'nearest' }); }
      }
    }

    onContext(e) {
      e.preventDefault();
      if (!this.ready()) return;
      const r = e.target.closest('tr.row');
      if (r && r.dataset.name !== '..' && !this.sel.has(r.dataset.name)) { this.sel = new Set([r.dataset.name]); this.anchor = r.dataset.name; this.paintSel(); }
      const one = this.sel.size === 1 ? this.items.find((i) => i.name === [...this.sel][0]) : null;
      const any = this.sel.size > 0;
      showMenu(e.clientX, e.clientY, [
        one && one.isDir ? { label: 'Buka folder', icon: 'folder', fn: () => this.openItem(one.name) } : null,
        any ? { label: this.sel.size > 1 ? `Download ${this.sel.size} item…` : 'Download…', icon: 'download', fn: () => this.action('download') } : null,
        one ? { label: 'Rename…', icon: 'edit', fn: () => this.action('rename') } : null,
        one ? { label: `Izin (chmod ${permsToOctal(one.perms)})…`, icon: 'lock', fn: () => this.chmod(one) } : null,
        one ? { label: 'Salin path', icon: 'copy', fn: () => { api.clipboardWrite(joinPath(this.cwd, one.name)); toast('Path disalin', 'ok'); } } : null,
        one && one.isDir && this.tab.kind === 'ssh' ? { label: 'cd terminal ke sini', icon: 'terminal', fn: () => this.cdTerminal(joinPath(this.cwd, one.name)) } : null,
        any ? 'sep' : null,
        { label: 'Upload ke folder ini…', icon: 'upload', fn: () => this.action('upload') },
        { label: 'Folder baru…', icon: 'folderPlus', fn: () => this.action('mkdir') },
        { label: 'Refresh', icon: 'refresh', fn: () => this.load(this.cwd) },
        any ? 'sep' : null,
        any ? { label: this.sel.size > 1 ? `Hapus ${this.sel.size} item` : 'Hapus', icon: 'trash', danger: true, fn: () => this.action('delete') } : null,
      ]);
    }

    openItem(name) {
      if (name === '..') return this.load(parentPath(this.cwd));
      const it = this.items.find((i) => i.name === name);
      if (!it) return undefined;
      if (it.isDir) return this.load(joinPath(this.cwd, name));
      return this.download([it], S.data.downloadsDir);
    }

    selected() { return this.items.filter((i) => this.sel.has(i.name)); }

    async action(a) {
      if (a === 'hidden') { this.showHidden = !this.showHidden; this.renderList(); return; }
      if (!this.ready() && a !== 'refresh') return;
      if (a === 'up') return void this.load(parentPath(this.cwd));
      if (a === 'home') return void this.load('.');
      if (a === 'refresh') return void this.load(this.cwd || '.');
      if (a === 'cd') return void this.cdTerminal(this.cwd);
      if (a === 'mkdir') {
        const n = await askText({ title: 'Folder baru', label: `Di ${this.cwd}`, placeholder: 'nama-folder', ic: 'folderPlus', okLabel: 'Buat', mono: true });
        if (!n) return;
        const r = await api.sftp.mkdir(this.tab.id, joinPath(this.cwd, n));
        if (!r.ok) toast(`Gagal membuat folder: ${r.error}`, 'err');
        this.load(this.cwd);
        return;
      }
      if (a === 'upload') {
        const paths = await api.pickFiles();
        if (paths && paths.length) this.upload(paths);
        return;
      }
      if (a === 'download') {
        const items = this.selected();
        if (!items.length) return;
        const dir = await api.pickFolder('Simpan ke folder…');
        if (dir) this.download(items, dir);
        return;
      }
      if (a === 'rename') {
        const it = this.selected()[0];
        if (!it) return;
        const n = await askText({ title: 'Rename', label: 'Nama baru', value: it.name, mono: true, okLabel: 'Rename' });
        if (!n || n === it.name) return;
        const r = await api.sftp.rename(this.tab.id, joinPath(this.cwd, it.name), n.startsWith('/') ? n : joinPath(this.cwd, n));
        if (!r.ok) toast(`Rename gagal: ${r.error}`, 'err');
        this.load(this.cwd);
        return;
      }
      if (a === 'delete') {
        const items = this.selected();
        if (!items.length) return;
        const dirs = items.filter((i) => i.isDir && !i.isLink).length;
        const list = items.slice(0, 6).map((i) => `<li class="mono">${esc(i.name)}${i.isDir ? '/' : ''}</li>`).join('') + (items.length > 6 ? `<li>… dan ${items.length - 6} lainnya</li>` : '');
        const ok = await confirmBox(`Hapus ${items.length} item?`, `Akan dihapus permanen dari server:<ul style="margin:8px 0 0;padding-left:18px">${list}</ul>${dirs ? `<br><b>${dirs} folder akan dihapus beserta seluruh isinya.</b>` : ''}`, 'Hapus permanen', true);
        if (!ok) return;
        const r = await api.sftp.remove(this.tab.id, items.map((i) => ({ path: joinPath(this.cwd, i.name), isDir: i.isDir, isLink: i.isLink })));
        if (!r.ok) toast(`Hapus gagal: ${r.error}`, 'err'); else toast(`${items.length} item dihapus`, 'ok');
        this.load(this.cwd);
      }
    }

    async chmod(it) {
      const v = await askText({ title: `Izin: ${it.name}`, label: 'Mode oktal (contoh 644, 755, 600)', value: permsToOctal(it.perms), mono: true, ic: 'lock', okLabel: 'Terapkan' });
      if (!v) return;
      if (!/^[0-7]{3,4}$/.test(v)) { toast('Mode harus 3–4 digit oktal', 'err'); return; }
      const r = await api.sftp.chmod(this.tab.id, joinPath(this.cwd, it.name), parseInt(v, 8));
      if (!r.ok) toast(`chmod gagal: ${r.error}`, 'err');
      this.load(this.cwd);
    }

    cdTerminal(p) {
      if (this.tab.status !== 'connected' || !this.tab.term) return;
      if (/[\x00-\x1f\x7f]/.test(p)) { toast('Nama folder mengandung karakter kontrol, tidak dikirim ke terminal', 'err'); return; }
      api.write(this.tab.id, `cd ${shq(p)}\r`);
      this.tab.term.focus();
    }

    async upload(paths) {
      const dir = this.cwd;
      toast(`Upload ${paths.length} item ke ${dir}…`, 'info');
      const r = await api.sftp.upload(this.tab.id, paths, dir);
      if (!r.ok) toast(`Upload gagal: ${r.error}`, 'err');
      else {
        const bad = r.data.filter((x) => !x.ok);
        if (bad.length) toast(`${bad.length} item gagal: ${bad[0].error}`, 'err');
        else toast(`Upload selesai: ${paths.length} item`, 'ok');
      }
      if (this.cwd === dir) this.load(dir);
    }

    async download(items, dir) {
      const r = await api.sftp.download(this.tab.id, items.map((i) => ({ path: joinPath(this.cwd, i.name), isDir: i.isDir })), dir);
      if (!r.ok) { toast(`Download gagal: ${r.error}`, 'err'); return; }
      const bad = r.data.filter((x) => !x.ok);
      const good = r.data.filter((x) => x.ok);
      if (bad.length) toast(`${bad.length} item gagal: ${bad[0].error}`, 'err');
      if (good.length) toast(`Download selesai: ${good.length === 1 ? good[0].name : `${good.length} item`}`, 'ok', { label: 'Tampilkan', fn: () => api.showItem(good[0].localPath) });
      const sk = good.reduce((a, x) => a + (x.skipped || 0), 0);
      if (sk) toast(`${sk} item dilewati (symlink / nama tidak aman / file khusus)`, 'info');
    }
  }

  // ================================================================ transfers & statusbar
  api.onTransfer((t) => {
    S.transfers.set(t.id, { ...S.transfers.get(t.id), ...t, at: Date.now() });
    if (S.transfers.size > 40) {
      const done = [...S.transfers.values()].filter((x) => x.state !== 'running').sort((a, b) => a.at - b.at);
      while (S.transfers.size > 40 && done.length) S.transfers.delete(done.shift().id);
    }
    renderTransfers();
  });

  function renderTransfers() {
    const btn = $('#sbTransfers');
    const all = [...S.transfers.values()];
    const run = all.filter((t) => t.state === 'running');
    if (run.length) {
      const t = run[run.length - 1];
      const pct = t.total ? Math.floor((t.transferred / t.total) * 100) : 0;
      btn.innerHTML = `${icon(t.direction === 'up' ? 'upload' : 'download', 'ic-sm')}<span>${esc(t.name)} ${pct}%</span><span class="mini-bar"><i style="width:${pct}%"></i></span>${run.length > 1 ? `<span>+${run.length - 1}</span>` : ''}`;
    } else if (all.length) {
      const err = all.filter((t) => t.state === 'error').length;
      btn.innerHTML = `${icon('swap', 'ic-sm')}<span>${all.length} transfer${err ? ` · ${err} gagal` : ''}</span>`;
    } else btn.innerHTML = '';
    if (!$('#transferPop').classList.contains('hidden')) renderTransferPop();
  }

  function renderTransferPop() {
    const pop = $('#transferPop');
    const all = [...S.transfers.values()].sort((a, b) => b.at - a.at);
    pop.innerHTML = `<div class="tp-head"><span>Transfer</span><button class="btn btn-sm" id="tpClear">Bersihkan</button></div>${all.length ? all.map((t) => {
      const pct = t.total ? Math.min(100, (t.transferred / t.total) * 100) : (t.state === 'done' ? 100 : 0);
      const stateTxt = t.state === 'running' ? `${pct.toFixed(0)}%` : t.state === 'done' ? 'Selesai' : `Gagal: ${t.error || ''}`;
      return `<div class="tp-item ${t.state}"><div class="tp-row">${icon(t.direction === 'up' ? 'upload' : 'download', 'ic-sm')}<span class="tp-name">${esc(t.name)}</span></div>
        <div class="tp-bar"><i style="width:${pct}%"></i></div>
        <div class="tp-meta"><span>${fmtSize(t.transferred)} / ${fmtSize(t.total)}${t.files > 1 ? ` · ${t.files} file` : ''}</span><span>${esc(stateTxt)}</span></div></div>`;
    }).join('') : '<div class="empty">Belum ada transfer</div>'}`;
    $('#tpClear').onclick = () => {
      for (const [k, t] of S.transfers) if (t.state !== 'running') S.transfers.delete(k);
      renderTransfers();
      renderTransferPop();
    };
  }

  function renderStatus() {
    const n = S.tabs.filter((t) => t.status === 'connected').length;
    $('#sbLeft').innerHTML = `<span class="dot ${n ? 'connected' : ''}"></span><span>${n ? `${n} koneksi aktif` : 'Tidak ada koneksi'}</span>`;
    const t = S.active;
    $('#sbCenter').textContent = t ? `${t.host}${t.kind === 'rdp' ? '' : ` — ${t.kind.toUpperCase()}`}${t.status === 'connected' ? '' : ` · ${t.msg || t.status}`}` : '';
  }

  // ================================================================ welcome
  function renderWelcome() {
    const el = $('#welcome');
    const recent = [...S.data.sessions].sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).slice(0, 6);
    const kb = (k, d) => { const a = scKeys(k); return a ? `<div><span>${d}</span><span>${a.map((x) => `<kbd>${x}</kbd>`).join(' ')}</span></div>` : ''; };
    el.innerHTML = `<div class="welcome-inner">
      <div class="big-logo">${icon('terminal')}</div>
      <h1>SSH Deck</h1>
      <p class="lead">Terminal SSH, file browser SFTP & session manager.</p>
      <div class="welcome-actions">
        <button class="btn btn-primary" id="wNew">${icon('plus', 'ic-sm')} Session baru</button>
        <button class="btn" id="wQuick">${icon('bolt', 'ic-sm')} Quick connect</button>
        <button class="btn" id="wConsole">${icon('plug', 'ic-sm')} Serial console</button>
        <button class="btn" id="wRdp">${icon('monitor', 'ic-sm')} Remote Desktop</button>
        <button class="btn" id="wImport">${icon('import', 'ic-sm')} Import sessions</button>
      </div>
      ${recent.length ? `<h2>${recent.some((s) => s.lastUsed) ? 'Terakhir dipakai' : 'Sessions'}</h2><div class="cards">${recent.map((s) => `
        <div class="card" data-sid="${s.id}">${icon(s.type === 'rdp' ? 'monitor' : s.type === 'serial' ? 'plug' : 'server', 'ic-lg')}<div style="min-width:0"><div class="card-name">${esc(s.name)}</div><div class="card-sub">${esc(hostLabel(s))}</div></div></div>`).join('')}</div>` : ''}
      <h2>Shortcut</h2>
      <div class="shortcuts">
        ${kb('newSession', 'Session baru')}${kb('quickConnect', 'Quick connect')}${kb('closeTab', 'Tutup tab')}${kb('duplicateTab', 'Duplikat tab')}
        ${kb('reconnect', 'Reconnect')}${kb('toggleSftp', 'Panel SFTP')}${kb('tabs', 'Pindah tab')}${kb('toggleTheme', 'Dark / Light')}
        ${kb('font', 'Ukuran font')}${kb('settings', 'Settings')}${kb('newConsole', 'Serial console')}${kb('toggleRecord', 'Rekam')}${kb('toggleSplit', 'Bagi layar')}${kb('toggleMulti', 'Multi-execution')}${kb('exportScreen', 'Export layar')}
        ${MAC() ? '' : '<div><span>Copy seleksi</span><span><kbd>Ctrl</kbd> <kbd>C</kbd></span></div><div><span>Paste</span><span><kbd>Ctrl</kbd> <kbd>V</kbd></span></div>'}
      </div></div>`;
    $('#wNew').onclick = () => openSessionDialog();
    $('#wQuick').onclick = () => $('#quickInput').focus();
    $('#wConsole').onclick = () => openConsoleDialog();
    $('#wRdp').onclick = () => openSessionDialog(null, { type: 'rdp' });
    $('#wImport').onclick = doImport;
    $$('.card', el).forEach((c) => { c.onclick = () => openSession(c.dataset.sid); });
  }

  // ================================================================ menu & keyboard
  async function openAbout() {
    const r = await modal({
      title: 'SSH Deck', icon: 'terminal',
      body: `<p style="margin:0 0 8px">Versi <span class="mono">${esc(S.data.appVersion || '')}</span></p>
        <p class="hint" style="margin:0">SSH, SFTP, serial console & Remote Desktop. Open source, lisensi MIT.</p>`,
      buttons: [{ id: 'gh', label: 'Buka GitHub' }, { id: 'ok', label: 'Tutup', primary: true, cancel: true }],
    });
    if (r && r.id === 'gh') api.openExternal('https://github.com/ykswar/ssh-deck');
  }

  const MENU = {
    about: openAbout,
    settings: openSettings,
    newSession: () => openSessionDialog(),
    newGroup: () => openGroupDialog(),
    newConsole: () => openConsoleDialog(),
    newRdp: () => openSessionDialog(null, { type: 'rdp' }),
    toggleRecord: () => toggleRecord(S.active),
    exportScreen: () => exportScreen(S.active),
    quickConnect: () => { $('#quickInput').focus(); $('#quickInput').select(); },
    duplicateTab: () => duplicateTab(S.active),
    reconnect: () => reconnect(S.active),
    toggleSftp: () => toggleSftp(S.active),
    closeTab: () => closeTab(S.active),
    import: doImport,
    export: doExport,
    clearTerm: () => S.active && S.active.term && S.active.term.clear(),
    toggleTheme,
    toggleSplit,
    toggleMulti,
    fontUp: () => saveSettings({ fontSize: settings().fontSize + 1 }),
    fontDown: () => saveSettings({ fontSize: settings().fontSize - 1 }),
    fontReset: () => saveSettings({ fontSize: 13 }),
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
  };
  api.onMenu((a) => { if (modalDepth && !['toggleTheme'].includes(a)) return; const [k, v] = a.split(':'); if (k === 'split' && LAYOUTS[v]) setSplit(v); else if (k === 'theme' && THEMES.some(([t]) => t === v)) saveSettings({ theme: v }); else if (MENU[a]) MENU[a](); });

  function cycleTab(d) {
    if (!S.tabs.length) return;
    const i = S.tabs.indexOf(S.active);
    activateTab(S.tabs[(i + d + S.tabs.length) % S.tabs.length]);
  }

  // Windows/Linux: shortcut app (Ctrl+Shift+huruf, Ctrl+, Ctrl+= / − / 0, Ctrl+Tab). Capture phase = sebelum xterm/Guacamole.
  function winShortcut(e) {
    if (MAC() || !e.ctrlKey || e.altKey || e.metaKey || (e.repeat && e.code !== 'Tab')) return null;
    const inRdp = S.active && S.active.kind === 'rdp' && S.active.rdp && S.active.rdp.connected && document.activeElement === S.active.rdpWrap;
    // Di tab RDP hampir semua kombinasi milik Windows remote; yang tetap milik SSH Deck hanya tutup tab & settings.
    if (e.shiftKey && WIN_SHIFT_KEYS[e.code]) return inRdp && e.code !== 'KeyW' ? null : WIN_SHIFT_KEYS[e.code];
    if (e.shiftKey) return e.code === 'Tab' && !inRdp ? 'prevTab' : null;
    if (e.code === 'Comma') return 'settings';
    if (inRdp) return null;
    if (e.code === 'Tab') return 'nextTab';
    if (e.code === 'Equal' || e.code === 'NumpadAdd') return 'fontUp';
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') return 'fontDown';
    if (e.code === 'Digit0' || e.code === 'Numpad0') return 'fontReset';
    return null;
  }

  document.addEventListener('keydown', (e) => {
    if (modalDepth) return;
    const act = winShortcut(e);
    if (act && MENU[act]) { e.preventDefault(); e.stopPropagation(); MENU[act](); return; }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
      if (!MAC() && S.active && S.active.kind === 'rdp' && document.activeElement === S.active.rdpWrap) return;
      const t = e.key === '9' ? S.tabs[S.tabs.length - 1] : S.tabs[+e.key - 1];
      if (t) { e.preventDefault(); e.stopPropagation(); activateTab(t); }
    }
    if (e.key === 'Escape') { hideMenu(); $('#transferPop').classList.add('hidden'); }
  }, true);

  window.addEventListener('resize', () => fitActive());

  // ================================================================ init
  async function init() {
    S.data = await api.getState();
    PLAT = ['darwin', 'win32', 'linux'].includes(S.data.platform) ? S.data.platform : 'darwin';
    $('#app').className = `platform-${PLAT}`;
    document.documentElement.dataset.platform = PLAT;
    S.lastSftpWidth = 440;
    applyTheme();
    setupChrome();
    applyTheme();
    bindTree();
    bindHistory();
    renderSidebar();
    renderWelcome();
    renderQuickList();
    renderStatus();
    renderTransfers();
    window.__sshdeckReady = true;
  }
  init();
})();
