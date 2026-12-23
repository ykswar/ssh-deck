'use strict';
// Perekam video layar terminal & Remote Desktop.
// Tiap tick isi layar digambar ke satu canvas berukuran tetap, di-encode MediaRecorder, lalu potongannya
// langsung ditulis ke file sementara lewat main process (rekaman panjang tidak menumpuk di RAM).
(() => {
  // MP4/H.264 bisa langsung dibuka di QuickTime & Windows Media Player; WebM dipakai bila H.264 tidak tersedia.
  const TYPES = [
    ['video/mp4;codecs=avc1.640028', 'mp4'], ['video/mp4;codecs=avc1.42E01F', 'mp4'],
    ['video/webm;codecs=vp9', 'webm'], ['video/webm;codecs=vp8', 'webm'],
  ];
  const pickType = () => TYPES.find(([m]) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || null;
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);

  class VideoRecorder {
    /** @param {{paint:(ctx,w,h)=>void, width:number, height:number, fps:number, bitrate:number, onError:(m:string)=>void}} o */
    constructor(o) {
      this.o = o;
      const k = Math.min(1, 1920 / o.width, 1200 / o.height);
      this.canvas = document.createElement('canvas');
      this.canvas.width = even(o.width * k);
      this.canvas.height = even(o.height * k);
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.bytes = 0;
      this.queue = Promise.resolve();
      this.failed = null;
    }

    async start() {
      const type = pickType();
      if (!type) throw new Error('Encoder video tidak tersedia');
      this.ext = type[1];
      this.id = await window.api.recStart(this.ext);
      this.stream = this.canvas.captureStream(0);
      this.track = this.stream.getVideoTracks()[0];
      this.mr = new MediaRecorder(this.stream, { mimeType: type[0], videoBitsPerSecond: this.o.bitrate });
      this.mr.ondataavailable = (e) => {
        if (!e.data || !e.data.size || this.failed) return;
        this.bytes += e.data.size;
        this.queue = this.queue.then(async () => window.api.recWrite(this.id, new Uint8Array(await e.data.arrayBuffer())))
          .catch((err) => this.fail(`Gagal menulis rekaman: ${err.message}`));
      };
      this.mr.onerror = (e) => this.fail(`Encoder video error: ${(e.error && e.error.message) || 'tidak diketahui'}`);
      this.tick();
      this.mr.start(2000);
      this.timer = setInterval(() => this.tick(), 1000 / this.o.fps);
    }

    tick() {
      try { this.o.paint(this.ctx, this.canvas.width, this.canvas.height); } catch { /* frame ini dilewati */ }
      // Canvas yang tidak berubah tidak menghasilkan frame, sehingga durasi video terpotong saat layar diam:
      // salin 1 piksel ke dirinya sendiri supaya frame tetap terkirim.
      this.ctx.drawImage(this.canvas, 0, 0, 1, 1, 0, 0, 1, 1);
      if (this.track.requestFrame) this.track.requestFrame();
    }

    fail(msg) {
      if (this.failed) return;
      this.failed = msg;
      clearInterval(this.timer);
      this.o.onError(msg);
    }

    /** Selesaikan file. @returns {{id,ext,bytes}|null} */
    async stop() {
      clearInterval(this.timer);
      if (this.mr && this.mr.state !== 'inactive') {
        this.tick();
        await new Promise((res) => {
          const t = setTimeout(res, 8000);
          this.mr.onstop = () => { clearTimeout(t); res(); };
          this.mr.stop();
        });
      }
      await this.queue;
      if (this.track) this.track.stop();
      if (!this.id) return null;
      const r = await window.api.recStop(this.id).catch(() => null);
      return r && r.size ? { id: this.id, ext: this.ext, bytes: r.size } : null;
    }
  }

  // ---- pelukis terminal: xterm memakai renderer DOM, jadi buffer-nya digambar sendiri
  const CUBE = [0, 95, 135, 175, 215, 255];
  const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
  function palette(i, th) {
    if (i < 16) return th[NAMES[i]];
    if (i < 232) { const n = i - 16; return `rgb(${CUBE[Math.floor(n / 36)]},${CUBE[Math.floor(n / 6) % 6]},${CUBE[n % 6]})`; }
    const g = 8 + (i - 232) * 10;
    return `rgb(${g},${g},${g})`;
  }
  const rgb = (n) => `rgb(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255})`;

  function terminalSize(term) {
    const px = Math.max(14, term.options.fontSize) * 1.4;
    const c = document.createElement('canvas').getContext('2d');
    c.font = `${px}px ${term.options.fontFamily}`;
    return { width: Math.ceil(c.measureText('M').width * term.cols) + 24, height: Math.ceil(px * 1.25 * term.rows) + 24 };
  }

  function terminalPainter(term) {
    let dirty = true;
    const subs = [term.onWriteParsed(() => { dirty = true; }), term.onScroll(() => { dirty = true; }), term.onResize(() => { dirty = true; })];
    let lastTheme = null;
    let lastTop = -1;
    const paint = (ctx, W, H) => {
      const th = term.options.theme;
      const buf = term.buffer.active;
      if (!dirty && th === lastTheme && buf.viewportY === lastTop) return;
      dirty = false; lastTheme = th; lastTop = buf.viewportY;
      ctx.fillStyle = th.background;
      ctx.fillRect(0, 0, W, H);
      // Ukuran font dicari supaya seluruh grid muat; tetap pas walau terminal di-resize saat merekam.
      const fam = term.options.fontFamily;
      ctx.font = `100px ${fam}`;
      const ratio = ctx.measureText('M').width / 100;
      const px = Math.min((W - 24) / (term.cols * ratio), (H - 24) / (term.rows * 1.25));
      const cw = px * ratio;
      const ch = px * 1.25;
      ctx.textBaseline = 'middle';
      const cell = buf.getNullCell();
      for (let y = 0; y < term.rows; y++) {
        const ln = buf.getLine(buf.viewportY + y);
        if (!ln) continue;
        for (let x = 0; x < term.cols; x++) {
          if (!ln.getCell(x, cell)) break;
          const w = cell.getWidth();
          if (!w) continue;
          let fg = cell.isFgDefault() ? th.foreground : cell.isFgRGB() ? rgb(cell.getFgColor())
            : palette(cell.isBold() && cell.getFgColor() < 8 ? cell.getFgColor() + 8 : cell.getFgColor(), th);
          let bg = cell.isBgDefault() ? null : cell.isBgRGB() ? rgb(cell.getBgColor()) : palette(cell.getBgColor(), th);
          if (cell.isInverse()) { const f = fg; fg = bg || th.background; bg = f; }
          const X = 12 + x * cw;
          const Y = 12 + y * ch;
          if (bg) { ctx.fillStyle = bg; ctx.fillRect(X, Y, cw * w + 0.5, ch + 0.5); }
          const s = cell.getChars();
          if (!s || s === ' ' || cell.isInvisible()) continue;
          ctx.font = `${cell.isItalic() ? 'italic ' : ''}${cell.isBold() ? 'bold ' : ''}${px}px ${fam}`;
          ctx.globalAlpha = cell.isDim() ? 0.6 : 1;
          ctx.fillStyle = fg;
          ctx.fillText(s, X, Y + ch / 2);
          if (cell.isUnderline()) ctx.fillRect(X, Y + ch - 2, cw * w, 1);
          ctx.globalAlpha = 1;
        }
      }
      const cy = buf.baseY + buf.cursorY - buf.viewportY;
      if (cy >= 0 && cy < term.rows) {
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = th.cursor;
        ctx.fillRect(12 + buf.cursorX * cw, 12 + cy * ch, cw, ch);
        ctx.globalAlpha = 1;
      }
    };
    return { paint, dispose: () => subs.forEach((d) => d.dispose()) };
  }

  // ---- pelukis desktop remote. getState() → {canvas, cursor, hx, hy, x, y} atau null bila sedang terputus
  function desktopPainter(getState) {
    return (ctx, W, H) => {
      ctx.fillStyle = '#0b0d12';
      ctx.fillRect(0, 0, W, H);
      const s = getState();
      if (!s || !s.canvas.width || !s.canvas.height) {
        ctx.fillStyle = '#7b8796';
        ctx.font = '24px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Koneksi terputus', W / 2, H / 2);
        ctx.textAlign = 'start';
        return;
      }
      const k = Math.min(W / s.canvas.width, H / s.canvas.height);
      const ox = (W - s.canvas.width * k) / 2;
      const oy = (H - s.canvas.height * k) / 2;
      ctx.drawImage(s.canvas, ox, oy, s.canvas.width * k, s.canvas.height * k);
      if (s.cursor && s.cursor.width) ctx.drawImage(s.cursor, ox + (s.x - s.hx) * k, oy + (s.y - s.hy) * k, s.cursor.width * k, s.cursor.height * k);
    };
  }

  window.SshDeckRecorder = { VideoRecorder, terminalPainter, terminalSize, desktopPainter, pickType };
})();
