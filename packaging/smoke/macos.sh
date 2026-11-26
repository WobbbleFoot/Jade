#!/usr/bin/env bash
# macOS packaging smoke test (P16.02): the .app's Info.plist declares the .apkg/.colpkg
# document types and the athena:// URL scheme, the icon and legal files are inside the
# bundle, and the .dmg verifies.
#
#   packaging/smoke/macos.sh [bundle dir, default ${CARGO_TARGET_DIR:-target}/release/bundle]
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
bundle="${1:-${CARGO_TARGET_DIR:-$root/target}/release/bundle}"
fails=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }

app="$(find "$bundle/macos" -maxdepth 1 -name '*.app' -print -quit 2>/dev/null)"
if [ -z "$app" ]; then echo "macos smoke: no .app in $bundle/macos"; exit 1; fi
plist="$app/Contents/Info.plist"
echo "app: $app"

json() { plutil -extract "$1" json -o - "$plist" 2>/dev/null; }

doc_types="$(json CFBundleDocumentTypes)"
for ext in apkg colpkg; do
  if python3 -c 'import json,sys; t=json.loads(sys.argv[1] or "[]"); sys.exit(0 if any(sys.argv[2] in d.get("CFBundleTypeExtensions",[]) for d in t) else 1)' "$doc_types" "$ext"; then
    pass "document type .$ext"
  else
    fail "CFBundleDocumentTypes lacks .$ext"
  fi
done

url_types="$(json CFBundleURLTypes)"
if python3 -c 'import json,sys; t=json.loads(sys.argv[1] or "[]"); sys.exit(0 if any("athena" in d.get("CFBundleURLSchemes",[]) for d in t) else 1)' "$url_types"; then
  pass "URL scheme athena://"
else
  fail "CFBundleURLTypes lacks athena"
fi

icon="$(plutil -extract CFBundleIconFile raw -o - "$plist" 2>/dev/null)"
case "$icon" in *.icns) ;; *) icon="$icon.icns" ;; esac
if [ -s "$app/Contents/Resources/$icon" ]; then pass "icon $icon"; else fail "icon $icon missing"; fi

name="$(plutil -extract CFBundleName raw -o - "$plist" 2>/dev/null)"
if [[ "$(echo "$name" | tr '[:upper:]' '[:lower:]')" == *anki* ]]; then fail "'Anki' in CFBundleName"; else pass "CFBundleName '$name'"; fi

for f in LICENSE THIRD_PARTY_NOTICES.md; do
  if [ -s "$app/Contents/Resources/legal/$f" ]; then pass "legal/$f bundled"; else fail "legal/$f missing"; fi
done

dmg="$(find "$bundle/dmg" -maxdepth 1 -name '*.dmg' -print -quit 2>/dev/null)"
if [ -n "$dmg" ] && hdiutil verify "$dmg" >/dev/null 2>&1; then pass "dmg verifies ($(basename "$dmg"))"; else fail "no verifiable .dmg"; fi

echo
if [ "$fails" -gt 0 ]; then echo "macos smoke: $fails failure(s)"; exit 1; fi
echo "macos smoke: ok"
