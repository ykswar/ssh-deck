# SSH Deck

SSH client + SFTP file browser + serial console + Remote Desktop + session manager untuk **macOS dan Windows** (gaya MobaXterm). Gratis dan open source (MIT). Dibuat dengan Electron, xterm.js, ssh2 dan Apache Guacamole.

🌐 **Website & demo di browser:** https://ssh-deck.vercel.app

![SSH Deck](website/assets/shot-ssh-1x.webp)

## Download

**[⬇ Download versi terbaru](https://github.com/ykswar/ssh-deck/releases/latest)**

### Mac

Pilih `SSH-Deck-mac-arm64.dmg` (Apple Silicon M1–M4) atau `SSH-Deck-mac-x64.dmg` (Mac Intel). Butuh macOS 13 Ventura atau lebih baru.

1. Buka DMG, seret **SSH Deck** ke **Applications**.
2. App belum dinotarisasi Apple (proyek gratis tanpa Apple Developer ID), jadi jalankan sekali di Terminal:
   ```bash
   xattr -cr "/Applications/SSH Deck.app"
   ```
   Atau buka app sekali, lalu **System Settings → Privacy & Security → Open Anyway**.

### Windows

Pilih `SSH-Deck-win-x64-setup.exe` (Intel/AMD) atau `SSH-Deck-win-arm64-setup.exe` (Snapdragon). Versi portable ada di file `.zip`. Butuh Windows 10 atau 11.

Installer belum punya sertifikat code signing. Bila SmartScreen muncul, klik **More info → Run anyway**. Tidak perlu hak administrator, dan tidak perlu Docker.

Kode sumber yang dibuild ada di repo ini; build rilis dibuat otomatis oleh GitHub Actions dari tag (`.github/workflows/release.yml`), lengkap dengan `SHA256SUMS.txt`.

## Fitur

| Fitur | Keterangan |
|---|---|
| Terminal SSH ber-tab | xterm-256color, warna, resize otomatis, link bisa diklik, copy saat seleksi, klik kanan = paste |
| Panel SFTP di samping terminal | Browse, upload/download file **dan folder** (rekursif), drag & drop dari Finder/Explorer, rename, hapus, chmod, folder baru, "cd terminal ke folder ini" |
| Tab SFTP saja | Buka session hanya sebagai file browser |
| Session manager | Simpan session, **group** (drag & drop session antar group), cari, warna label, catatan, duplikat |
| Autentikasi | Password, private key (+ passphrase), ssh-agent, keyboard-interactive / 2FA |
| Password aman | Dienkripsi dengan Keychain (Mac) atau DPAPI (Windows) (Electron safeStorage), tidak pernah disimpan plaintext |
| Host key | Verifikasi fingerprint SHA256 saat pertama connect, peringatan keras bila host key berubah |
| History | Riwayat koneksi (waktu, durasi, gagal/berhasil + error), dobel-klik untuk buka lagi |
| Log sesi | Output terminal bisa dicatat ke file (per session atau semua) |
| Quick connect | `user@host:port`, `ssh user@host -p 2222`, `-i ~/.ssh/key`, `rdp://host` |
| Serial console | Kabel USB-console ke Palo Alto/Cisco/dll: pilih port, baud rate, data/parity/stop bits, flow control, Kirim Break, opsi Backspace ^H, paste panjang dikirim pelan-pelan supaya tidak hilang karakter, bisa disimpan sebagai session |
| Rekam layar | Tombol rekam di tab SSH, serial, dan Remote Desktop (di dalam tab, Mac). Hasilnya video MP4 (WebM bila encoder H.264 tidak ada). Untuk SSH/serial, teksnya juga bisa di-export ke .txt/.log, opsional timestamp per baris. Rekaman RDP tanpa suara |
| Beberapa session dalam 1 layar | Bagi layar jadi 2, 4, 6, atau 9 slot, bisa campur SSH, serial, SFTP, dan RDP |
| Multi-execution | Ketik sekali, terkirim ke semua terminal yang tampil. Tiap terminal bisa dikecualikan, dan paste multi-baris minta konfirmasi |
| Remote Desktop (RDP) | **Windows:** dibuka di Remote Desktop Connection (mstsc) bawaan, tanpa Docker. **Mac:** desktop Windows tampil **di dalam tab** SSH Deck lewat guacd (Apache Guacamole). Resolusi ikut ukuran tab (tajam di Retina), ⌘C/⌘V → Ctrl+C/Ctrl+V, clipboard teks tersinkron dua arah, Ctrl+Alt+Del, fullscreen, audio, admin session, RD Gateway, NLA/TLS. Sertifikat server diverifikasi gaya SSH (dipercaya saat pertama connect). Per session bisa dipilih buka di Microsoft Windows App sebagai gantinya |
| Import / Export | Session & group ke JSON (tanpa password) |
| Tema | Dark, Light, Samudra, Hutan, Senja, Fosfor, Kertas, atau ikut sistem |

> Catatan transfer: upload/download memakai protokol **SFTP**. `scp` modern (OpenSSH 9+) juga memakai SFTP di belakangnya, jadi server yang bisa di-scp hampir pasti bisa dipakai di sini.

## Jalankan dari source

**Prasyarat:** Node.js 20 atau lebih baru (`brew install node`, atau installer dari nodejs.org).

```bash
cd ssh-deck
npm install
npm start
```

## Build jadi aplikasi

```bash
npm run dist          # Apple Silicon (M1/M2/M3/M4)
npm run dist:intel    # Mac Intel
npm run dist:all      # keduanya
npm run dist:win      # Windows x64 (jalankan di Windows)
npm run dist:win:all  # Windows x64 + ARM64
```

Hasil Mac: `dist/SSH-Deck-mac-<arch>.dmg` dan `.zip`. App ditandatangani ad-hoc (`codesign --sign -`) setelah Electron fuses dipasang, jadi tetap perlu langkah `xattr -cr` di atas.

## Remote Desktop di dalam tab — khusus Mac (sekali setup)

RDP di dalam tab butuh **guacd** (Apache Guacamole) yang jalan di Mac lewat Docker Desktop atau OrbStack. Paling gampang: buka session RDP, lalu klik **Jalankan guacd otomatis** di panel yang muncul. Atau jalankan sendiri di Terminal:

```bash
docker run -d --name sshdeck-guacd --restart unless-stopped -p 127.0.0.1:4822:4822 guacamole/guacd:1.6.0
```

Port hanya dibuka di `127.0.0.1` (tidak bisa diakses dari jaringan), dan container ikut jalan setiap Docker menyala. Image 1.6.0 native Apple Silicon.

- **Target di localhost** (mis. tunnel SSH `-L 3389:…` di Mac): dari dalam Docker, `127.0.0.1` diarahkan otomatis ke `host.docker.internal`. Bisa dimatikan di Settings → Remote Desktop.
- **Sertifikat server**: default *percayai saat pertama connect, lalu verifikasi*. Sertifikat yang berubah akan ditolak. Bila sertifikat server memang diganti, ubah opsi “Sertifikat server” di Edit session, atau hapus lalu buat ulang container `sshdeck-guacd`.
- **Keyboard**: saat fokus di layar remote, ⌘ dikirim sebagai Ctrl ke Windows, kecuali ⌘W, ⌘Q, ⌘, dan ⌘1–9 yang tetap milik SSH Deck. Klik di luar layar remote untuk memakai shortcut lain.
- **Clipboard bersama**: teks clipboard Mac dikirim ke Windows saat tab RDP difokus. Matikan “Clipboard bersama” di session yang tidak boleh menerima isi clipboard.

## Shortcut

| Mac | Windows | Aksi |
|---|---|---|
| ⌘N / ⌘⇧N | Ctrl+Shift+N / – | Session baru / Group baru |
| ⌘K | Ctrl+Shift+K | Quick connect |
| ⌘⇧S | Ctrl+Shift+S | Serial console baru |
| ⌘⇧R | Ctrl+Shift+M | Mulai / stop rekam |
| ⌘⇧G | Ctrl+Shift+G | Bagi layar / kembali 1 layar |
| ⌘⇧X | Ctrl+Shift+X | Multi-execution |
| ⌘⇧E | Ctrl+Shift+E | Export layar ke file |
| ⌘W | Ctrl+Shift+W | Tutup tab |
| ⌘D | Ctrl+Shift+D | Duplikat tab |
| ⌘R | Ctrl+Shift+R | Reconnect (atau tekan Enter di terminal yang terputus) |
| ⌘B | Ctrl+Shift+B | Tampilkan/sembunyikan panel SFTP |
| ⌘1–9, Ctrl+Tab | Ctrl+1–9, Ctrl+Tab | Pindah tab |
| ⌘⇧L | – | Ganti Dark / Light |
| ⌘+ / ⌘− / ⌘0 | Ctrl+= / Ctrl+− / Ctrl+0 | Ukuran font |
| ⌘⇧K | Ctrl+Shift+L | Clear terminal |
| ⌘, | Ctrl+, | Settings |
| ⌘C / ⌘V | Ctrl+C (bila ada seleksi) / Ctrl+V | Copy / paste di terminal |

Di panel SFTP: dobel-klik folder untuk masuk, dobel-klik file untuk download ke `~/Downloads`, ⌘-klik / Shift-klik untuk pilih banyak, ⌘⌫ untuk hapus, ⌫ untuk naik folder.

## Lokasi data

Di Windows, folder datanya `%APPDATA%\SSH Deck` dan kunci enkripsinya dilindungi DPAPI. Lokasi di Mac:

| Data | Lokasi |
|---|---|
| Session, group, history, settings, host key | `~/Library/Application Support/SSH Deck/data.json` (permission 600) |
| Password / passphrase | Di `data.json` dalam bentuk terenkripsi. Kunci enkripsinya disimpan di Keychain macOS |
| Log sesi | `~/Library/Application Support/SSH Deck/logs/` |
| Sertifikat RDP yang sudah dipercaya | Di dalam container `sshdeck-guacd` |

Export session **tidak** menyertakan password.

## Struktur project

```
src/main.js         proses utama Electron: window, menu, IPC
src/preload.js      jembatan aman renderer <-> main (contextIsolation + sandbox)
src/store.js        penyimpanan session/group/history/settings + enkripsi secret
src/sshManager.js   koneksi SSH, shell, SFTP, transfer, verifikasi host key
src/guacManager.js  RDP: handshake & relay ke guacd (password tidak pernah ke renderer), jalankan guacd via Docker
renderer/           UI (HTML/CSS/JS + xterm.js)
renderer/vendor/    guacamole-common-js 1.6.0 (Apache-2.0), dibuat ulang dengan `npm run vendor`
test/               tes integrasi SSH/SFTP/RDP
preview/sim-api.js  API simulasi (data fiktif) untuk demo di browser — `npm run preview`
website/            landing page (Vercel), termasuk demo interaktif di website/demo/
tools/              build mac & Windows, vendor guacamole, build preview
```

Tes backend: `node test/sshManager.test.js` (butuh sshd di `127.0.0.1:2222` dengan user `tester`) dan `node test/guac.test.js` (butuh guacd di `127.0.0.1:4822` dan server RDP di `127.0.0.1:3389`, lihat isi file).

## Keamanan

- Renderer berjalan dengan `contextIsolation`, `sandbox`, tanpa `nodeIntegration`, CSP ketat tanpa `unsafe-eval`. Electron fuses: RunAsNode, NODE_OPTIONS dan `--inspect` dimatikan, app hanya memuat dari asar.
- Password/passphrase tidak pernah disimpan plaintext dan tidak dikirim ke renderer untuk koneksi SSH maupun RDP.
- Lalu lintas ke guacd memakai loopback (`127.0.0.1`).

Menemukan celah keamanan? Laporkan lewat [Security advisory](https://github.com/ykswar/ssh-deck/security/advisories/new), jangan lewat issue publik.

## Kontribusi

Issue dan pull request dipersilakan. Jalankan tes yang relevan sebelum mengirim PR.

## Lisensi

[MIT](LICENSE) © 2026 Yoga Koswara. Komponen pihak ketiga: lihat [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). SSH Deck tidak berafiliasi dengan MobaXterm, Microsoft, Apple, maupun Apache Software Foundation.

## Belum ada (ide pengembangan)

Port forwarding / tunnel (termasuk RDP lewat SSH tunnel sekali klik), jump host (ProxyJump), terminal lokal, X11 forwarding, split terminal, sinkronisasi folder SFTP dengan `cd` di terminal secara otomatis.
