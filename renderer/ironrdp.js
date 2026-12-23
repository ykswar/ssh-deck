'use strict';
// Adapter IronRDP → bentuk yang dipakai tab RDP (mirip Guacamole.Client), supaya resize, rekam, clipboard,
// fullscreen, dan layar terbagi memakai kode yang sama untuk kedua mesin.
(() => {
  const socks = new Map(); // connId → IpcSocket

  // WebSocket palsu: byte dari IronRDP dikirim ke main process lewat IPC.
  class IpcSocket extends EventTarget {
    constructor(url) {
      super();
      this.id = decodeURIComponent(new URL(url).pathname.slice(1));
      this.readyState = 0;
      this.binaryType = 'arraybuffer';
      this.protocol = ''; this.extensions = ''; this.bufferedAmount = 0; this.url = url;
      socks.set(this.id, this);
      setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this._fire(new Event('open')); } }, 0);
    }

    _fire(ev) { const h = this[`on${ev.type}`]; if (typeof h === 'function') h.call(this, ev); this.dispatchEvent(ev); }

    // IronRDP mengirim Blob, ArrayBuffer, atau view ke memori WASM (harus disalin saat itu juga). Urutan dijaga lewat antrean.
    send(d) {
      if (this.readyState !== 1) return;
      const part = d instanceof Blob ? d.arrayBuffer() : (ArrayBuffer.isView(d) ? d.slice().buffer : d.slice(0));
      this.queue = (this.queue || Promise.resolve()).then(async () => {
        const buf = await part;
        if (this.readyState < 3) window.api.ironSend(this.id, new Uint8Array(buf));
      });
    }

    _data(u8) { if (this.readyState === 1) this._fire(new MessageEvent('message', { data: new Uint8Array(u8).buffer })); }

    _closed() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      socks.delete(this.id);
      this._fire(new CloseEvent('close', { wasClean: true, code: 1000 }));
    }

    close() { if (this.readyState < 2) { window.api.guacClose(this.id); setTimeout(() => this._closed(), 0); } }
  }
  window.SshDeckIpcSocket = IpcSocket;

  const errors = new Map(); // connId → pesan error dari main (lebih jelas daripada error IronRDP)
  if (window.api.onIronData) {
    window.api.onIronData((id, d) => { const s = socks.get(id); if (s) s._data(d); });
    window.api.onIronClosed((id, err) => { if (err) errors.set(id, err); const s = socks.get(id); if (s) s._closed(); });
  }

  let loading = null;
  function load() {
    loading = loading || (async () => {
      window.IronRdp.setWasm(await window.api.ironWasm());
      await window.IronRdp.init('warn');
      window.IronRdp.setWasm(null);
    })().catch((e) => { loading = null; throw e; });
    return loading;
  }

  // KeyboardEvent.code → scancode PC (set 1). 0xE0xx = extended.
  const CODES = {};
  const row = (start, list) => list.split(' ').forEach((c, i) => { if (c !== '-') CODES[c] = start + i; });
  row(0x01, 'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space - F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 - ScrollLock Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal - - IntlBackslash F11 F12');
  Object.assign(CODES, {
    NumpadEqual: 0x59, F13: 0x64, F14: 0x65, F15: 0x66, F16: 0x67, F17: 0x68, F18: 0x69, F19: 0x6a, IntlRo: 0x73, IntlYen: 0x7d,
    NumpadEnter: 0xe01c, ControlRight: 0xe01d, NumpadDivide: 0xe035, PrintScreen: 0xe037, AltRight: 0xe038, Pause: 0xe046,
    Home: 0xe047, ArrowUp: 0xe048, PageUp: 0xe049, ArrowLeft: 0xe04b, ArrowRight: 0xe04d, End: 0xe04f, ArrowDown: 0xe050,
    PageDown: 0xe051, Insert: 0xe052, Delete: 0xe053, MetaLeft: 0xe05b, MetaRight: 0xe05c, ContextMenu: 0xe05d,
  });
  // keysym X11 yang dipakai tombol Ctrl+Alt+Del & menu Copy/Paste
  const KEYSYMS = { 0xffe3: 0x1d, 0xffe4: 0xe01d, 0xffe9: 0x38, 0xffff: 0xe053, 0x63: 0x2e, 0x76: 0x2f, 0x78: 0x2d };

  // PCM 16-bit dari server → speaker
  class Player {
    play(m) {
      if (m.type === 'close') { this.next = 0; return; }
      if (m.type !== 'wave' || !m.data.length) return;
      this.ac = this.ac || new AudioContext();
      const n = Math.floor(m.data.length / 2 / m.channels);
      if (!n) return;
      const pcm = new Int16Array(new Uint8Array(m.data).buffer, 0, n * m.channels);
      const buf = this.ac.createBuffer(m.channels, n, m.sampleRate);
      for (let c = 0; c < m.channels; c++) {
        const out = buf.getChannelData(c);
        for (let i = 0; i < n; i++) out[i] = pcm[i * m.channels + c] / 32768;
      }
      const now = this.ac.currentTime;
      if (!this.next || this.next < now) this.next = now + 0.08;
      if (this.next > now + 1) return; // tertinggal lebih dari 1 detik: buang supaya suara tidak makin telat
      const src = this.ac.createBufferSource();
      src.buffer = buf;
      src.connect(this.ac.destination);
      src.start(this.next);
      this.next += buf.duration;
    }

    stop() { if (this.ac) { this.ac.close().catch(() => {}); this.ac = null; } }
  }

  class IronClient {
    /** @param {{connId, info, size, clipboard, onResize, onCursor, onClipboard, onClipboardRequest}} o */
    constructor(o) {
      this.o = o;
      this.k = 1;
      this.canvas = document.createElement('canvas');
      this.canvas.width = o.size.width; this.canvas.height = o.size.height;
      this.canvas.style.display = 'block';
      this.el = document.createElement('div');
      this.el.append(this.canvas);
      this.btn = {};
      this.player = new Player();
      this.lock = null;
      const layer = { getCanvas: () => this.canvas };
      this.display = {
        getElement: () => this.el, getWidth: () => this.canvas.width, getHeight: () => this.canvas.height,
        getScale: () => this.k, getDefaultLayer: () => layer, showCursor() {},
        scale: (k) => { this.k = k; this.canvas.style.width = `${this.canvas.width * k}px`; this.canvas.style.height = `${this.canvas.height * k}px`; },
      };
    }

    getDisplay() { return this.display; }

    async connect() {
      const R = window.IronRdp;
      const { o } = this;
      await load();
      const B = R.Backend;
      const b = new B.SessionBuilder()
        .destination(`${o.info.host}:${o.info.port}`).proxyAddress(`wss://ipc.invalid/${encodeURIComponent(o.connId)}`).authToken('ipc')
        .desktopSize(new B.DesktopSize(o.size.width, o.size.height))
        .renderCanvas(this.canvas)
        .setCursorStyleCallbackContext(this).setCursorStyleCallback((kind, data, x, y) => this._cursor(kind, data, x || 0, y || 0))
        .canvasResizedCallback(() => o.onResize())
        .extension(R.credentialsCallback(() => {
          const c = { username: o.info.username || '', password: o.info.password || '', ...(o.info.domain ? { domain: o.info.domain } : {}) };
          o.info.password = '';
          return c;
        }))
        .extension(R.displayControl(!o.fixed)).extension(R.enableServerPointer(true)).extension(R.clientName('SSH Deck'));
      if (o.size.dpi > 96) b.extension(R.desktopScaleFactor(Math.min(500, Math.round((o.size.dpi / 96) * 100))));
      if (o.info.audio) b.extension(R.audioPlayback((m) => { try { this.player.play(m); } catch { /* audio opsional */ } }));
      if (o.clipboard) {
        b.remoteClipboardChangedCallback((data) => {
          const it = data.items().find((x) => /^text\/plain/i.test(x.mimeType()));
          if (it) o.onClipboard(String(it.value()));
        });
        b.forceClipboardUpdateCallback(() => o.onClipboardRequest());
      }
      this.session = await b.connect();
      if (this.dead) { this.disconnect(); throw new Error('Dibatalkan'); }
    }

    /** Selesai saat sesi berakhir. */
    async run() { const t = await this.session.run(); return t.reason(); }

    _cursor(kind, data, x, y) {
      this.el.style.cursor = kind === 'none' ? 'none' : kind === 'url' && data ? `url(${data}) ${x} ${y}, default` : 'default';
      if (kind === 'url' && data) {
        const img = new Image();
        img.onload = () => this.o.onCursor(img, x, y);
        img.src = data;
      } else this.o.onCursor(null, 0, 0);
    }

    _input(...events) {
      if (!this.session || this.dead) return;
      const t = new window.IronRdp.Backend.InputTransaction();
      for (const e of events) t.addEvent(e);
      this.session.applyInputs(t);
    }

    sendCode(down, sc) { const D = window.IronRdp.Backend.DeviceEvent; this._input(down ? D.keyPressed(sc) : D.keyReleased(sc)); }

    /** k: keysym (dari tombol UI) atau {sc} (dari keyboard) */
    sendKeyEvent(down, k) { const sc = typeof k === 'object' ? k.sc : KEYSYMS[k]; if (sc) this.sendCode(!!down, sc); }

    /** Caps/Num Lock disamakan dengan komputer lokal sebelum mengetik. */
    syncLocks(e) {
      const v = ['ScrollLock', 'NumLock', 'CapsLock'].map((n) => e.getModifierState(n));
      if (/Mac/.test(navigator.platform)) v[1] = true; // keyboard Mac tidak punya Num Lock: angka numpad harus tetap angka
      const key = v.join();
      if (key === this.lock || !this.session || this.dead) return;
      this.lock = key;
      this.session.synchronizeLockKeys(v[0], v[1], v[2], false);
    }

    releaseAll() { if (this.session && !this.dead) this.session.releaseAllInputs(); }

    sendMouseState(s) {
      const D = window.IronRdp.Backend.DeviceEvent;
      const x = Math.max(0, Math.min(this.canvas.width - 1, Math.round(s.x / this.k)));
      const y = Math.max(0, Math.min(this.canvas.height - 1, Math.round(s.y / this.k)));
      const ev = [D.mouseMove(x, y)];
      [['left', 0], ['middle', 1], ['right', 2]].forEach(([n, i]) => {
        if (!!s[n] !== !!this.btn[n]) { this.btn[n] = !!s[n]; ev.push(s[n] ? D.mouseButtonPressed(i) : D.mouseButtonReleased(i)); }
      });
      if (s.up) ev.push(D.wheelRotations(true, 100, 0));
      if (s.down) ev.push(D.wheelRotations(true, -100, 0));
      this._input(...ev);
    }

    async sendClipboard(text) {
      if (!this.session || this.dead) return;
      const d = new window.IronRdp.Backend.ClipboardData();
      d.addText('text/plain', text);
      await this.session.onClipboardPaste(d);
    }

    sendSize(w, h, dpi) { if (this.session && !this.dead) this.session.resize(w & ~1, h & ~1, Math.round(((dpi || 96) / 96) * 100)); }

    disconnect() {
      if (this.dead) return;
      this.dead = true;
      this.player.stop();
      try { if (this.session) this.session.shutdown(); } catch { /* sudah berakhir */ }
      const s = socks.get(this.o.connId);
      if (s) setTimeout(() => s.close(), 150); // beri waktu paket disconnect terkirim
    }
  }

  window.SshDeckIron = { load, IronClient, CODES, takeError: (id) => { const e = errors.get(id); errors.delete(id); return e; } };
})();
