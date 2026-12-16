# Changelog

## v1.2.0

Rilis open source pertama.

- **Remote Desktop di dalam tab** lewat Apache Guacamole (guacd di Docker): resolusi otomatis ikut ukuran tab (tajam di Retina) atau resolusi tetap, ⌘C/⌘V → Ctrl+C/Ctrl+V, clipboard teks dua arah, Ctrl+Alt+Del, fullscreen, NLA/TLS, RD Gateway. Tombol “Jalankan guacd otomatis” bila Docker Desktop / OrbStack terpasang. Opsi per session untuk membuka di Microsoft Windows App.
- Sertifikat server RDP diverifikasi gaya SSH (dipercaya saat pertama connect, ditolak bila berubah).
- SSH dengan verifikasi host key, SFTP panel (drag & drop upload/download), session & group, history, quick connect.
- Serial console (Web Serial) untuk kabel console perangkat jaringan, rekam & export console ke teks.
- Tema dark / light.
- Password & passphrase dienkripsi dengan kunci di Keychain macOS.
