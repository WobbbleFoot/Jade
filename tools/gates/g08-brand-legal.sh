#!/usr/bin/env bash
# G8 Brand & legal: no "Anki" in user-visible strings, bundle ids, icons or site, except the
# allowlisted compatibility phrases; no SF Pro / SF Symbols files; dependency licences
# AGPL-compatible (cargo deny licenses + JS licence check).
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ALLOW="tools/gates/brand-allowlist.txt"
targets=(app/index.html app/src-tauri/tauri.conf.json app/src-tauri/tauri.macos.conf.json app/src-tauri/capabilities app/src app/public website)
hits=$(grep -rniE '\banki' "${targets[@]}" 2>/dev/null \
  --include='*.ts' --include='*.tsx' --include='*.json' --include='*.html' --include='*.css' --include='*.md' --include='*.svg' --include='*.ftl' \
  | grep -vE '^app/src/ipc/bindings\.ts:' | grep -vE '\.test\.tsx?:' || true)
if [ -n "$hits" ]; then
  bad=$(printf '%s\n' "$hits" | grep -viFf <(grep -vE '^\s*(#|$)' "$ALLOW") || true)
  [ -n "$bad" ] && { printf '%s\n' "$bad" | head -20; fail "'Anki' in user-visible files (not allowlisted)"; }
fi
id=$(python3 -I -c 'import json;print(json.load(open("app/src-tauri/tauri.conf.json"))["identifier"])')
[[ "${id,,}" == *anki* ]] && fail "bundle identifier mentions Anki: $id"
icons=$(find app/src-tauri/icons app/public website -type f -iname '*anki*' 2>/dev/null || true)
[ -n "$icons" ] && fail "icon/asset files named after Anki: $icons"
sf=$(find . -path ./node_modules -prune -o -path ./target -prune -o -path ./app/node_modules -prune -o -type f \
  \( -iname 'SF-Pro*' -o -iname 'SFPro*' -o -iname 'SF-Compact*' -o -iname 'SFCompact*' -o -iname 'SF-Mono*' -o -iname '*.sfsymbols*' -o -iname 'SFSymbols*' \) -print 2>/dev/null || true)
[ -n "$sf" ] && fail "SF Pro / SF Symbols files present: $sf"
if [ -n "${GATE_RUN_ID:-}" ] && [ -f "$LOGDIR/g4-deny-ok-$GATE_RUN_ID" ]; then
  : # G4 ran the full `cargo deny check` (licences included) in this invocation (CI-SPEED)
else
  run_logged g8-deny-licenses cargo deny check licenses || fail "Rust dependency licences (deny.toml)"
fi
if [ "$LEVEL" != quick ] || paths_match '^app/package\.json$' '^app/pnpm-lock\.yaml$'; then
  [ -d app/node_modules ] || fail "app/node_modules missing — run \`pnpm -C app install --frozen-lockfile\` first (licences read as Unknown otherwise)"
  pnpm -C app licenses list --json --prod >"$LOGDIR/js-licenses.json" 2>"$LOGDIR/g8-js-licenses.err" || fail "pnpm licenses list"
  python3 -I tools/gates/js_licenses.py "$LOGDIR/js-licenses.json" || fail "JS dependency licences"
  pass "brand clean · licences ok"
fi
pass "brand clean · Rust licences ok (JS licences checked when app manifests change)"
