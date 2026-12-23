'use strict';
// Siapkan IronRDP (@devolutions/iron-remote-desktop-rdp, MIT/Apache-2.0) untuk renderer:
//  - WASM dipisah dari JS (paketnya menyimpan base64) → renderer/vendor/ironrdp.wasm
//  - ES module → script biasa: window.IronRdp
//  - `WebSocket` di dalamnya diganti soket IPC (window.SshDeckIpcSocket), jadi tidak ada koneksi jaringan dari renderer
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgDir = path.join(root, 'node_modules', '@devolutions', 'iron-remote-desktop-rdp');
const { version } = require(path.join(pkgDir, 'package.json'));
const outDir = path.join(root, 'renderer', 'vendor');
let code = fs.readFileSync(path.join(pkgDir, 'iron-remote-desktop-rdp.js'), 'utf8');

const m = /const (\w+) = "data:application\/wasm;base64,([A-Za-z0-9+/=]+)"/.exec(code);
if (!m) throw new Error('Format iron-remote-desktop-rdp berubah: WASM tidak ditemukan — cek manual');
code = code.replace(m[0], () => `let ${m[1]} = null`);
const e = /export \{([\s\S]*?)\};?\s*$/.exec(code);
if (!e) throw new Error('Format iron-remote-desktop-rdp berubah: export tidak ditemukan — cek manual');
const names = e[1].split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.split(/\s+as\s+/));
code = code.slice(0, e.index);
if (/^\s*(import|export)\b/m.test(code)) throw new Error('Masih ada import/export di tempat lain');
if (!code.includes('new WebSocket(')) throw new Error('Pemakaian WebSocket berubah — cek manual');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'ironrdp.wasm'), Buffer.from(m[2], 'base64'));
fs.writeFileSync(path.join(outDir, 'ironrdp.js'), `/*! IronRDP iron-remote-desktop-rdp ${version} — MIT OR Apache-2.0 — https://github.com/Devolutions/IronRDP */
window.IronRdp = ((WebSocket) => {
'use strict';
${code}
return { ${names.map(([a, b]) => `${b || a}: ${a}`).join(', ')}, setWasm: (bytes) => { ${m[1]} = bytes; } };
})(window.SshDeckIpcSocket);
`);
console.log(`vendor: IronRDP ${version} → renderer/vendor/ironrdp.{js,wasm}`);
