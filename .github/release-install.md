
## Cara install

| Komputer kamu | File |
|---|---|
| Mac Apple Silicon (M1/M2/M3/M4) | `SSH-Deck-mac-arm64.dmg` |
| Mac Intel | `SSH-Deck-mac-x64.dmg` |
| Windows 10/11 (Intel/AMD) | `SSH-Deck-win-x64-setup.exe` |
| Windows ARM64 (Snapdragon) | `SSH-Deck-win-arm64-setup.exe` |

### Windows

Jalankan installer. App belum punya sertifikat code signing, jadi bila SmartScreen muncul klik **More info → Run anyway**. Tidak perlu hak administrator. Versi portable: file `.zip`.

### Mac

1. Buka DMG, seret **SSH Deck** ke folder **Applications**.
2. App ini belum dinotarisasi Apple (tanpa Apple Developer ID), jadi buka Terminal dan jalankan sekali:
   ```
   xattr -cr "/Applications/SSH Deck.app"
   ```
   Atau buka app sekali, lalu **System Settings → Privacy & Security → Open Anyway**.

Remote Desktop langsung bisa dipakai di Mac dan Windows, tanpa Docker.

Butuh macOS 13 Ventura atau lebih baru. Cek integritas file dengan `SHA256SUMS.txt`.
