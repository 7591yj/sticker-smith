#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
pnpm exec electron-builder --mac dir --publish never
app="release/mac/Sticker Smith.app"
if [[ "$(node -p process.arch)" == arm64 ]]; then
  app="release/mac-arm64/Sticker Smith.app"
fi
# Unsigned builds can keep a stale Electron signature. Preserve a valid signing identity.
if ! codesign --verify --deep --strict "$app" 2>/dev/null; then
  if codesign -dvv "$app" 2>&1 | grep -q '^Authority='; then
    echo "Invalid signed application. Refusing to replace its signing identity." >&2
    exit 1
  fi
  codesign --force --deep --sign - "$app"
fi
codesign --verify --deep --strict "$app"
pnpm exec electron-builder --mac dmg zip --prepackaged "$app" --publish never
