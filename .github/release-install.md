
## Cara install

| Mac kamu | File |
|---|---|
| Apple Silicon (M1/M2/M3/M4) | `SSH-Deck-mac-arm64.dmg` |
| Intel | `SSH-Deck-mac-x64.dmg` |

1. Buka DMG, seret **SSH Deck** ke folder **Applications**.
2. App ini belum dinotarisasi Apple (tanpa Apple Developer ID), jadi buka Terminal dan jalankan sekali:
   ```
   xattr -cr "/Applications/SSH Deck.app"
   ```
   Atau buka app sekali, lalu **System Settings → Privacy & Security → Open Anyway**.
3. Untuk Remote Desktop di dalam tab: pasang Docker Desktop atau OrbStack, lalu klik **Jalankan guacd otomatis** saat pertama membuka session RDP.

Butuh macOS 13 Ventura atau lebih baru. Cek integritas file dengan `SHA256SUMS.txt`.
