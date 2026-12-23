// Gabungkan renderer + simulasi API jadi satu file HTML (preview/index.html)
// untuk dicoba di browser tanpa Electron. Jalankan: node tools/build-preview.js
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const js = (s) => s.replace(/<\/script/gi, '<\\/script');
const css = (s) => s.replace(/<\/style/gi, '<\\/style');

let html = read('renderer/index.html');
// Viewer artifact juga memakai data-theme di <html>; app memakai atribut sendiri supaya tidak bentrok.
const appCss = read('renderer/styles.css').replace(/data-theme=/g, 'data-apptheme=');
const appJs = read('renderer/app.js').replace(/documentElement\.dataset\.theme/g, 'documentElement.dataset.apptheme');

const previewCss = `
/* --- khusus preview --- */
.titlebar { position: relative; }
.fake-lights { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); display: flex; gap: 8px; }
.fake-lights i { width: 12px; height: 12px; border-radius: 50%; display: block; }
.fake-lights i:nth-child(1) { background: #ff5f57; } .fake-lights i:nth-child(2) { background: #febc2e; } .fake-lights i:nth-child(3) { background: #28c840; }
.sim-pill { font-size: 11px; font-weight: 600; color: var(--warn); border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 12%, transparent); padding: 2px 8px; border-radius: 20px; white-space: nowrap; margin-right: 4px; }
@media (max-width: 1050px) { html, body { overflow: auto; } #app { min-width: 1050px; } }
`;

html = html
  .replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>\s*/, '')
  .replace('<html lang="id" data-theme="dark">', '<html lang="id" data-apptheme="dark">')
  .replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">')
  .replace('<title>SSH Deck</title>', '<title>SSH Deck — preview</title>\n  <meta name="claude:search" content="Preview interaktif aplikasi desktop SSH Deck: SSH client, file browser SFTP dan session manager bergaya MobaXterm. Koneksi disimulasikan dengan data contoh; pengguna bisa membuka session, mengetik perintah di terminal simulasi, menjelajah file, membuka Remote Desktop di dalam tab dengan desktop Windows simulasi, membuat session dan group, serta mengganti tema dark dan light.">')
  .replace('<link rel="stylesheet" href="../node_modules/@xterm/xterm/css/xterm.css">', `<style>\n${css(read('node_modules/@xterm/xterm/css/xterm.css'))}\n</style>`)
  .replace('<link rel="stylesheet" href="styles.css">', `<style>\n${css(appCss)}\n${previewCss}</style>`)
  .replace('<header class="titlebar">', '<header class="titlebar"><span class="fake-lights"><i></i><i></i><i></i></span>')
  .replace('<div class="title-actions" id="titleActions"></div>', '<span class="sim-pill" title="Koneksi SSH di preview ini disimulasikan dengan data contoh">Simulasi · data contoh</span>\n      <div class="title-actions" id="titleActions"></div>')
  .replace('<script src="../node_modules/@xterm/xterm/lib/xterm.js"></script>', () => `<script>\n${js(read('node_modules/@xterm/xterm/lib/xterm.js'))}\n</script>`)
  .replace('<script src="../node_modules/@xterm/addon-fit/lib/addon-fit.js"></script>', () => `<script>\n${js(read('node_modules/@xterm/addon-fit/lib/addon-fit.js'))}\n</script>`)
  .replace('<script src="../node_modules/@xterm/addon-web-links/lib/addon-web-links.js"></script>', () => `<script>\n${js(read('node_modules/@xterm/addon-web-links/lib/addon-web-links.js'))}\n</script>`)
  .replace('<script src="vendor/guacamole-common.js"></script>', () => `<script>\n${js(read('renderer/vendor/guacamole-common.js'))}\n</script>`)
  .replace('<script src="icons.js"></script>', () => `<script>\n${js(read('renderer/icons.js'))}\n</script>\n<script>\n${js(read('preview/sim-api.js'))}\n</script>`)
  // Demo memakai simulasi desktop, jadi IronRDP (WASM) tidak disertakan
  .replace('<script src="ironrdp.js"></script>', '').replace('<script src="vendor/ironrdp.js"></script>', '')
  .replace('<script src="recorder.js"></script>', () => `<script>\n${js(read('renderer/recorder.js'))}\n</script>`)
  .replace('<script src="app.js"></script>', () => `<script>\n${js(appJs)}\n</script>`);

if (/src="\.\.\/|href="\.\.\/|src="[a-z/-]+\.js"/.test(html)) throw new Error('Masih ada referensi file eksternal');
fs.writeFileSync(path.join(root, 'preview', 'index.html'), html);
console.log(`preview/index.html ${(html.length / 1024).toFixed(0)} KB`);
