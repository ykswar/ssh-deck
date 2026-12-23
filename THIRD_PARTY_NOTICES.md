# Third-party notices

SSH Deck dibangun di atas proyek open source berikut. Lisensi lengkapnya ikut terpasang di `node_modules/<paket>/LICENSE` saat `npm install`, dan untuk guacamole-common-js di `renderer/vendor/`.

| Komponen | Lisensi | Dipakai untuk |
|---|---|---|
| [Electron](https://www.electronjs.org/) | MIT | Runtime aplikasi desktop |
| [xterm.js](https://xtermjs.org/) (`@xterm/xterm`, addon fit & web-links) | MIT | Terminal |
| [ssh2](https://github.com/mscdex/ssh2) | MIT | SSH & SFTP |
| [guacamole-common-js](https://guacamole.apache.org/) 1.6.0 | Apache License 2.0 | Tampilan Remote Desktop |
| [Apache Guacamole guacd](https://guacamole.apache.org/) (container `guacamole/guacd`, tidak dibundel) | Apache License 2.0 | Jembatan protokol RDP |
| [electron-builder](https://www.electron.build/) (build saja) | MIT | Packaging |

## Perubahan pada guacamole-common-js

Salinan di `renderer/vendor/guacamole-common.js` dibuat dari `dist/cjs/guacamole-common.min.js` versi 1.6.0 oleh `tools/vendor-guac.js`, dengan perubahan:

1. Baris `module.exports` diganti `window.Guacamole = Guacamole` agar bisa dimuat sebagai `<script>`.
2. Perbaikan di `Guacamole.Display.drawStream`: `VideoFrame` hasil `ImageDecoder` ditutup (`close()`) setelah digambar, dan decode yang gagal tetap membuka antrean gambar (sebelumnya memori GPU bocor dan layar bisa membeku).

Apache Guacamole, Guacamole, the Guacamole logo, Apache, and the Apache feather logo are trademarks of The Apache Software Foundation. Microsoft, Windows and Remote Desktop are trademarks of Microsoft. macOS is a trademark of Apple Inc. SSH Deck tidak berafiliasi dengan pihak-pihak tersebut maupun dengan MobaXterm.

## IronRDP

`@devolutions/iron-remote-desktop-rdp` 0.9.0, © Devolutions Inc. dan kontributor, lisensi MIT atau Apache-2.0. https://github.com/Devolutions/IronRDP

`renderer/vendor/ironrdp.js` dan `ironrdp.wasm` dibuat saat build oleh `tools/vendor-iron.js` dari paket npm itu, dengan perubahan: WASM dipisah dari JavaScript, format module diganti script biasa, dan `WebSocket` diganti soket IPC internal.
