#!/usr/bin/env bash
# Renders the icon master to a 1024 px PNG and regenerates every platform size
# (PNG, .ico, .icns, Windows Store tiles) into app/src-tauri/icons via `tauri icon`.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
rsvg-convert -w 1024 -h 1024 "$here/athena-icon.svg" -o "$here/athena-icon-1024.png"
pnpm -C "$root/app" exec tauri icon "$here/athena-icon-1024.png" -o "$root/app/src-tauri/icons"
