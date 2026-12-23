'use strict';
// Build SSH Deck untuk Windows: installer NSIS + zip portable.
//   node tools/build-win.js x64          (Intel/AMD 64-bit)
//   node tools/build-win.js x64 arm64    (tambah Windows on ARM)
// Tiap arsitektur dibuild terpisah supaya installer-nya juga terpisah. App tidak ditandatangani (tanpa sertifikat code signing).
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const archs = process.argv.slice(2);
if (!archs.length) archs.push('x64');
for (const a of archs) if (!['x64', 'arm64'].includes(a)) { console.error(`arch tidak dikenal: ${a}`); process.exit(1); }

const run = (file, args) => execFileSync(process.execPath, [file, ...args], { cwd: root, stdio: 'inherit' });
run(path.join('tools', 'vendor-guac.js'), []);
run(path.join('tools', 'vendor-iron.js'), []);
const builder = path.join('node_modules', 'electron-builder', 'cli.js');
for (const a of archs) run(builder, ['--win', 'nsis', 'zip', `--${a}`, '--publish', 'never']);
