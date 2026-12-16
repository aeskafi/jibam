#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON_PATH="$ROOT_DIR/build/icon.png"
LOG_FILE="/tmp/jibam-launch.log"

export PATH="$HOME/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/bin:/bin:$PATH"
if [ -d "/home/linuxbrew/.linuxbrew/bin" ]; then
  export PATH="/home/linuxbrew/.linuxbrew/bin:$PATH"
fi

cd "$ROOT_DIR"

exec > >(tee "$LOG_FILE") 2>&1
echo "=========================================================="
echo "[Jibam] Launch started at $(date '+%Y-%m-%d %H:%M:%S')"
echo "=========================================================="

if command -v notify-send >/dev/null 2>&1; then
  notify-send -i "$ICON_PATH" -a "Jibam" -t 2500 \
    "Jibam" "Building latest version and launching..." || true
fi

echo "[Jibam] Building latest renderer and Electron bundles..."
if ! npm run build; then
  echo "[Jibam] ERROR: Build failed. Check $LOG_FILE"
  if command -v kdialog >/dev/null 2>&1; then
    kdialog --title "Jibam Build Error" --error "Failed to build Jibam.\nSee $LOG_FILE for details." || true
  fi
  exit 1
fi

if [[ "${1:-}" == "--package" ]]; then
  echo "[Jibam] Packaging latest Linux AppImage..."
  ./node_modules/.bin/electron-builder --linux AppImage --publish never -c.electronVersion=33.4.11 -c.npmRebuild=false
  APP_VERSION="$(node -p "require('./package.json').version")"
  echo "[Jibam] Launching Jibam-${APP_VERSION}.AppImage..."
  exec "$ROOT_DIR/release/Jibam-${APP_VERSION}.AppImage" --no-sandbox
else
  echo "[Jibam] Launching latest Jibam Desktop..."
  exec "$ROOT_DIR/node_modules/.bin/electron" "$ROOT_DIR" --no-sandbox
fi
