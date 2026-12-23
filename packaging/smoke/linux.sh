#!/usr/bin/env bash
# Linux packaging smoke test (P16.02). Inspects built .deb/.rpm/.AppImage without installing:
# .desktop entry (file associations + jade:// scheme), the file types, icons and legal files.
#
#   packaging/smoke/linux.sh [bundle dir, default ${CARGO_TARGET_DIR:-target}/release/bundle]
#
# Uses dpkg-deb or ar+tar for .deb, rpm2cpio+cpio or bsdtar for .rpm, and the AppImage's own
# --appimage-extract. Every artifact type that exists is checked; at least one must exist.
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
packages="$root/crates/testkit/fixtures/parity/packages" # real files, exported by Anki
bundle="${1:-${CARGO_TARGET_DIR:-$root/target}/release/bundle}"
fails=0
checked=0
# Extract next to the bundle, not in /tmp (often a small tmpfs; a full extract is ~100 MB).
if [ ! -d "$bundle" ]; then echo "linux smoke: bundle dir $bundle does not exist (build first)"; exit 1; fi
work="$(mktemp -d "$(dirname "$bundle")/smoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT

pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }

# The .desktop entry only names the two file types; this file ties *.apkg and *.colpkg to them. The
# question is asked of a private database (the stock types plus ours), so an installed Anki, which
# defines the same types, can't hide a gap and nobody's own settings are touched.
check_mime() {
  local label="$1" tree="$2" ext got
  local xml="$tree/usr/share/mime/packages/jade-flashcards.xml"
  if [ ! -f "$xml" ]; then fail "$label: no ${xml#"$tree"}, so the system takes a package for a zip file"; return; fi
  pass "file type definitions are shipped"
  if ! command -v update-mime-database >/dev/null || ! command -v gio >/dev/null; then
    echo "  note  no update-mime-database or gio here: the file types are not looked up"; return
  fi
  local data; data="$(mktemp -d "$work/mime.XXXXXX")"
  mkdir -p "$data/mime/packages"
  cp /usr/share/mime/packages/freedesktop.org.xml "$xml" "$data/mime/packages/"
  PKGSYSTEM_ENABLE_FSYNC=0 XDG_DATA_HOME="$data" update-mime-database "$data/mime" || fail "$label: update-mime-database refused $(basename "$xml")"
  for ext in apkg colpkg; do
    got="$(XDG_DATA_HOME="$data" XDG_DATA_DIRS="$data" gio info -a standard::content-type "$packages/latest.$ext" | sed -n 's/.*standard::content-type: //p')"
    if [ "$got" = "application/x-$ext" ]; then pass "a real .$ext is $got"; else fail "$label: a real .$ext is '$got', not application/x-$ext"; fi
  done
}

# Checks an extracted file tree.
check_tree() {
  local label="$1" tree="$2"
  echo "$label"
  local desktop
  desktop="$(find "$tree" -path '*/applications/*.desktop' -print -quit)"
  if [ -z "$desktop" ]; then
    desktop="$(find "$tree" -maxdepth 1 -name '*.desktop' -print -quit)" # AppImage root
  fi
  if [ -z "$desktop" ]; then fail "$label: no .desktop entry"; return; fi
  local mime
  mime="$(grep -m1 '^MimeType=' "$desktop" || true)"
  for type in application/x-apkg application/x-colpkg x-scheme-handler/jade; do
    if [[ "$mime" == *"$type"* ]]; then pass "MimeType has $type"; else fail "$label: MimeType lacks $type ($mime)"; fi
  done
  # Without a field code a launcher has to guess: GLib then starts the app without its jade:// link.
  if grep -qE '^Exec=.* %U$' "$desktop"; then pass "Exec takes files and links"; else fail "$label: no %U in $(grep -m1 '^Exec=' "$desktop")"; fi
  check_mime "$label" "$tree"
  if grep -qi '^Name=.*anki' "$desktop"; then fail "$label: 'Anki' in Name="; else pass "Name= has no 'Anki'"; fi
  local icon
  icon="$(sed -n 's/^Icon=//p' "$desktop" | head -1)"
  if [ -n "$icon" ] && [ -n "$(find "$tree" \( -path "*/icons/hicolor/*/apps/$icon.png" -o -name "$icon.png" \) -print -quit)" ]; then
    pass "icon '$icon' is shipped"
  else
    fail "$label: icon '$icon' not found"
  fi
  local sizes
  sizes="$(find "$tree" -path '*/icons/hicolor/*/apps/*.png' | wc -l)"
  if [ "$label" = AppImage ] || [ "$sizes" -ge 3 ]; then pass "hicolor icon sizes: $sizes"; else fail "$label: only $sizes hicolor icon sizes"; fi
  local extra
  extra="$(find "$tree" -path '*/usr/bin/*' -type f ! -name 'jade-app' -printf '%f ' 2>/dev/null)"
  if [ -z "$extra" ]; then pass "only the app binary in /usr/bin"; else fail "$label: developer binaries shipped: $extra"; fi
  for f in LICENSE THIRD_PARTY_NOTICES.md; do
    local found
    found="$(find "$tree" -path "*/legal/$f" -print -quit)"
    if [ -n "$found" ] && [ "$(wc -c < "$found")" -gt 1000 ]; then pass "legal/$f bundled"; else fail "$label: legal/$f missing"; fi
  done
  if [ -n "$(find "$tree" -path '*/legal/LICENSE' -exec grep -q "GNU AFFERO GENERAL PUBLIC LICENSE" {} \; -print)" ]; then
    pass "bundled LICENSE is the AGPL"
  else
    fail "$label: bundled LICENSE is not the AGPL"
  fi
  checked=$((checked + 1))
}

# LINUX-AUDIO-DEPS: the built package really carries the audio plugins.
check_depends() { # label, the package's dependency list, names...
  local label="$1" list="$2" name; shift 2
  for name in "$@"; do
    if [[ "$list" == *"$name"* ]]; then pass "$label depends on $name"; else fail "$label: no dependency on $name ($list)"; fi
  done
}

# A misspelt dependency makes the package impossible to install, so ask the distribution's own list.
check_apt_names() { # names...
  local name policy
  if ! command -v apt-cache >/dev/null; then echo "  note  no apt-cache here: the .deb's audio package names are not looked up"; return; fi
  for name in "$@"; do
    policy=$(apt-cache policy "$name" 2>/dev/null) # no pipe: grep -q ends it early, and pipefail calls that a failure
    if grep -qE '^ +Candidate: [^(]' <<<"$policy"; then pass "apt knows $name"
    else fail "deb: apt has no package named $name (a wrong name in tauri.conf.json bundle.linux.deb, or run 'apt-get update' first)"; fi
  done
}

for deb in "$bundle"/deb/*.deb; do
  [ -e "$deb" ] || continue
  t="$work/deb"; mkdir -p "$t"
  if command -v dpkg-deb >/dev/null; then dpkg-deb -x "$deb" "$t" || fail "could not extract $deb"
  else (cd "$t" && ar x "$deb" && tar xf data.tar.*) || fail "could not extract $deb"; fi
  check_tree "deb ($(basename "$deb"))" "$t"
  control="$(ar p "$deb" control.tar.gz | tar xzO --wildcards '*control')"
  check_depends "deb" "$(sed -n 's/^Depends: //p' <<<"$control")" gstreamer1.0-plugins-base gstreamer1.0-plugins-good
  # Every GStreamer package it names, the alternatives of a recommendation included.
  mapfile -t names < <(sed -nE 's/^(Depends|Recommends): //p' <<<"$control" | grep -oE 'gstreamer[a-z0-9.+-]+' | sort -u)
  check_apt_names "${names[@]}"
done

for rpm in "$bundle"/rpm/*.rpm; do
  [ -e "$rpm" ] || continue
  t="$work/rpm"; mkdir -p "$t"
  if command -v rpm2cpio >/dev/null; then
    # cpio can exit non-zero for harmless reasons (e.g. it cannot set ownership or times as a
    # non-root user). Show what it said, and let the content checks below decide: an empty or
    # incomplete tree still fails them.
    (cd "$t" && rpm2cpio "$rpm" | cpio -idm) || echo "  note  rpm2cpio|cpio exited non-zero for $rpm (output above)"
    [ -n "$(ls -A "$t")" ] || fail "could not extract $rpm"
  else bsdtar -xf "$rpm" -C "$t" || fail "could not extract $rpm"; fi
  check_tree "rpm ($(basename "$rpm"))" "$t"
  if command -v rpm >/dev/null; then
    check_depends "rpm" "$(rpm -qpR "$rpm" 2>/dev/null | tr '\n' ' ')" gstreamer1-plugins-base gstreamer1-plugins-good
    echo "  note  the .rpm's package names are Fedora's; only a Fedora system can look them up"
  else echo "  note  no rpm command: the .rpm's dependencies are not checked"; fi
done

for app in "$bundle"/appimage/*.AppImage; do
  [ -e "$app" ] || continue
  t="$work/appimage"; mkdir -p "$t"
  cp "$app" "$t/app.AppImage" && chmod +x "$t/app.AppImage"
  (cd "$t" && ./app.AppImage --appimage-extract >/dev/null 2>&1)
  check_tree AppImage "$t/squashfs-root"
  # Without them a card with a sound takes the page down (LINUX-AUDIO-DEPS).
  for plugin in autodetect wavparse mpg123 ogg vorbis opus; do
    if [ -n "$(find "$t/squashfs-root" -name "libgst$plugin.so" -print -quit)" ]; then pass "carries the GStreamer plugin $plugin"
    else fail "AppImage: no GStreamer plugin $plugin (install the plugins on the build machine, docs/BUILDING.md)"; fi
  done
done

echo
if [ "$checked" -eq 0 ]; then echo "linux smoke: no .deb/.rpm/.AppImage found in $bundle"; exit 1; fi
if [ "$fails" -gt 0 ]; then echo "linux smoke: $fails failure(s) in $checked artifact(s)"; exit 1; fi
echo "linux smoke: ok ($checked artifact(s))"
