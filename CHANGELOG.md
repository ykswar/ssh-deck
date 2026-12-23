# Changelog

## v1.5.1

- Tombol power di toolbar sekarang memutuskan koneksi dan langsung menutup tab. Untuk memutuskan tanpa menutup tab, klik kanan tab lalu pilih "Putuskan (tab tetap terbuka)".
- Logo SSH Deck pindah ke ujung kanan title bar.

## v1.5.0

### Remote Desktop

- **Remote Desktop di dalam tab tanpa Docker**, di Mac dan Windows. Memakai IronRDP yang sudah ada di dalam app: login NLA, clipboard teks dua arah, suara, resolusi mengikuti tab, layar terbagi, dan rekam video.
- Di Windows, RDP sekarang terbuka di dalam tab. Remote Desktop Connection (mstsc) tetap bisa dipilih per session.
- Di Mac, Guacamole (Docker) masih ada sebagai cadangan: Settings → Mesin RDP di dalam tab.
- Sertifikat server RDP diingat saat koneksi pertama. Bila berubah, app bertanya dulu.
- Belum didukung mesin baru: RD Gateway, admin session, dan RDP standar tanpa TLS. Session seperti itu otomatis memakai Guacamole (Mac) atau mstsc (Windows).
- Mesin RDP ini masih baru dan belum banyak diuji di berbagai versi Windows Server. Bila ada masalah, pakai cadangannya dan laporkan di GitHub Issues.

### Fitur lain

- **5 tema baru:** Samudra, Hutan, Senja, Fosfor, dan Kertas. Ganti dari ikon palet di title bar atau Settings; warna terminal ikut berubah.
- **Beberapa session dalam satu layar:** bagi layar jadi 2, 4, 6, atau 9 slot (⌘⇧G / Ctrl+Shift+G).
- **Multi-execution:** ketik sekali ke semua terminal yang tampil (⌘⇧X / Ctrl+Shift+X). Terminal bisa dikecualikan satu per satu, dan paste multi-baris minta konfirmasi.
- **Tombol + di sebelah tab** sekarang membuka dialog session baru (SSH, serial console, Remote Desktop), sama seperti + di sidebar.
- **Rekam jadi video:** SSH dan serial (Mac & Windows), serta Remote Desktop di dalam tab. Export teks untuk SSH dan serial tetap ada.

## v1.3.0

**SSH Deck sekarang tersedia untuk Windows 10/11** (x64 dan ARM64), dengan fitur dan tampilan yang sama seperti versi Mac.

- Remote Desktop di Windows memakai Remote Desktop Connection (mstsc) bawaan. Tidak perlu Docker atau Guacamole.
- Shortcut Windows memakai Ctrl+Shift supaya tidak bentrok dengan shell. Di terminal, Ctrl+C menyalin bila ada seleksi (selain itu tetap mengirim ^C) dan Ctrl+V menempel.
- Serial console mendeteksi port COM, dan ssh-agent memakai OpenSSH Authentication Agent bawaan Windows.
- Password dienkripsi dengan Windows DPAPI.
- Download SFTP: nama file yang tidak valid di Windows disesuaikan. Di Mac dan Windows, dua file yang namanya hanya beda huruf besar/kecil tidak lagi saling menimpa.

## v1.2.0

Rilis open source pertama.

- **Remote Desktop di dalam tab** lewat Apache Guacamole (guacd di Docker): resolusi otomatis ikut ukuran tab (tajam di Retina) atau resolusi tetap, ⌘C/⌘V → Ctrl+C/Ctrl+V, clipboard teks dua arah, Ctrl+Alt+Del, fullscreen, NLA/TLS, RD Gateway. Tombol “Jalankan guacd otomatis” bila Docker Desktop / OrbStack terpasang. Opsi per session untuk membuka di Microsoft Windows App.
- Sertifikat server RDP diverifikasi gaya SSH (dipercaya saat pertama connect, ditolak bila berubah).
- SSH dengan verifikasi host key, SFTP panel (drag & drop upload/download), session & group, history, quick connect.
- Serial console (Web Serial) untuk kabel console perangkat jaringan, rekam & export console ke teks.
- Tema dark / light.
- Password & passphrase dienkripsi dengan kunci di Keychain macOS.
