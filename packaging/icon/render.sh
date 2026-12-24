#!/usr/bin/env bash
# Renders every platform size of the app icon into app/src-tauri/icons, with `tauri icon`.
#   jade-icon.svg        48 px and up
#   jade-icon-small.svg  16 to 32 px: the detailed drawing turns to mush there
# Windows icons fill their square, macOS and Linux ones keep a margin, so the .ico is cut to the tile.
# Needs rsvg-convert, python3 and the app's node_modules.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
icons="$root/app/src-tauri/icons"
tmp="$(mktemp -d)"
trap 'rm -r "$tmp"' EXIT

# render <svg> <viewBox> <output folder>
render() {
  mkdir -p "$3"
  sed "s/viewBox=\"0 0 1024 1024\"/viewBox=\"$2\"/" "$1" > "$3/source.svg"
  pnpm -C "$root/app" exec tauri icon "$3/source.svg" -o "$3/out"
}
render "$here/jade-icon.svg" "0 0 1024 1024" "$tmp/large"
render "$here/jade-icon-small.svg" "0 0 1024 1024" "$tmp/small"
render "$here/jade-icon.svg" "100 100 824 824" "$tmp/large-tile"
render "$here/jade-icon-small.svg" "64 64 896 896" "$tmp/small-tile"

rsvg-convert -w 1024 -h 1024 "$here/jade-icon.svg" -o "$here/jade-icon-1024.png"
cp -R "$tmp/large/out/." "$icons/"
cp "$tmp/small/out/32x32.png" "$tmp/small/out/Square30x30Logo.png" "$icons/"
python3 "$here/small_sizes.py" ico "$tmp/large-tile/out/icon.ico" "$tmp/small-tile/out/icon.ico" "$icons/icon.ico"
python3 "$here/small_sizes.py" icns "$tmp/large/out/icon.icns" "$tmp/small/out/icon.icns" "$icons/icon.icns"
