#!/usr/bin/env bash
# Release build that never needs a secret (P16.08, docs/BUILDING.md).
#
#   tools/build-release.sh [extra `tauri build` args, e.g. --bundles deb,appimage]
#
# Signing, notarisation and updater artifacts are enabled only when their env vars are all
# present (tools/release-config.mjs); otherwise they are skipped with a log line. Partial sets
# are unset for this build so they can't make Tauri fail halfway.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

mkdir -p target
overlay="target/release-overlay.json"
node tools/release-config.mjs > "$overlay"
while IFS= read -r var; do
  [ -n "$var" ] && unset "$var"
done < <(node tools/release-config.mjs --unset 2>/dev/null)

args=(build)
if [ "$(cat "$overlay")" != "{}" ]; then
  args+=(--config "$root/$overlay")
fi
pnpm -C app tauri "${args[@]}" "$@"

echo
bundle_dir="${CARGO_TARGET_DIR:-target}/release/bundle"
echo "[release] installers are in: $bundle_dir/"
find "$bundle_dir" -maxdepth 2 -type f \
  \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' -o -name '*.dmg' -o -name '*.msi' -o -name '*-setup.exe' \) \
  -print 2>/dev/null || true
