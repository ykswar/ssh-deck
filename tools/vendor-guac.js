'use strict';
// Salin guacamole-common-js (Apache-2.0) ke renderer/vendor sebagai script biasa.
// Build CJS-nya diakhiri `module.exports = Guacamole;` yang error di <script> browser.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgDir = path.join(root, 'node_modules', 'guacamole-common-js');
const src = path.join(pkgDir, 'dist', 'cjs', 'guacamole-common.min.js');
const outDir = path.join(root, 'renderer', 'vendor');
const version = require(path.join(pkgDir, 'package.json')).version;

let code = fs.readFileSync(src, 'utf8');
const tail = 'module.exports=Guacamole;';
if (!code.trimEnd().endsWith(tail)) throw new Error('Format guacamole-common-js berubah — cek manual');
code = code.trimEnd().slice(0, -tail.length);
if (/\brequire\(|\bmodule\.|\bexports\b/.test(code)) throw new Error('guacamole-common-js memakai CommonJS di tempat lain');

// Patch bug upstream (1.6.0) di Display.drawStream: VideoFrame hasil ImageDecoder tidak pernah di-close()
// (memori GPU bocor & decoder bisa tersendat di sesi panjang) dan decode yang gagal tidak pernah
// membuka blokir antrean gambar (layar membeku). Gagal keras bila pola berubah, supaya dicek ulang.
const BUG = 'M=C(function(){f.drawImage(h,v,A)},!0);_.decode({completeFramesOnly:!0}).then(function(n){A=n.image,M.unblock()})';
const FIX = 'M=C(function(){A&&(f.drawImage(h,v,A),A.close());try{_.close()}catch(e){}},!0);_.decode({completeFramesOnly:!0}).then(function(n){A=n.image,M.unblock()},function(){M.unblock()})';
if (code.split(BUG).length !== 2) throw new Error('Pola drawStream guacamole-common-js berubah — cek patch VideoFrame manual');
code = code.replace(BUG, FIX);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'guacamole-common.js'),
  `/*! guacamole-common-js ${version} — Apache License 2.0 — https://guacamole.apache.org */\n${code}\nwindow.Guacamole=Guacamole;\n`);
fs.copyFileSync(path.join(pkgDir, 'LICENSE'), path.join(outDir, 'LICENSE.guacamole-common-js.txt'));
console.log(`vendor: guacamole-common-js ${version} → renderer/vendor/guacamole-common.js`);
