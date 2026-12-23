#!/usr/bin/env bash
# Build SSH Deck untuk macOS: paket → ad-hoc sign → DMG + zip.
#   bash tools/build-mac.sh arm64        (Apple Silicon)
#   bash tools/build-mac.sh x64          (Intel)
#   bash tools/build-mac.sh arm64 x64    (keduanya)
#
# Tanpa Apple Developer ID, app ditandatangani ad-hoc. Ini wajib di Apple Silicon:
# binary yang sudah dimodifikasi (Electron fuses) tanpa signature valid ditolak macOS.
# Sign dilakukan SETELAH fuses dan SEBELUM DMG/zip dibuat, supaya isinya konsisten.
set -euo pipefail
cd "$(dirname "$0")/.."
ARCHS=("${@:-arm64}")
APP_NAME="SSH Deck.app"

sign() {
  local app="$1"
  if [[ "$(uname)" == "Darwin" ]]; then
    codesign --force --deep --sign - --timestamp=none "$app"
    codesign --verify --deep --strict --verbose=2 "$app"
  elif command -v rcodesign >/dev/null; then
    rcodesign sign "$app"
  else
    echo "!! Tidak ada codesign/rcodesign — app tidak ditandatangani" >&2
    exit 1
  fi
}

node tools/vendor-guac.js
node tools/vendor-iron.js
for arch in "${ARCHS[@]}"; do
  case "$arch" in
    arm64) out="dist/mac-arm64" ;;
    x64)   out="dist/mac" ;;
    *) echo "arch tidak dikenal: $arch" >&2; exit 1 ;;
  esac
  rm -rf "$out"
  npx electron-builder --mac dir "--$arch" --publish never
  sign "$out/$APP_NAME"
  targets="zip"
  [[ "$(uname)" == "Darwin" ]] && targets="dmg zip"   # DMG butuh hdiutil (macOS)
  npx electron-builder --mac $targets "--$arch" --prepackaged "$out/$APP_NAME" --publish never
done
ls -lh dist/SSH-Deck-mac-* 2>/dev/null
