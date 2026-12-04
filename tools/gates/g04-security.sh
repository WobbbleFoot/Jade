#!/usr/bin/env bash
# G4 Security: cargo deny (advisories, bans, licences, sources), pnpm audit, gitleaks, security
# test suite (`security` module / e2e tag @security), CSP present (after P09.04), capability diff
# flagged for review.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
notes=()
# CI lanes (lib.sh in_lane, TEST-OPT A1): the policy job runs deny, audit, gitleaks and the
# CSP/capability checks; the rust-test job runs the security tests next to G1's nextest. Locally
# (no GATES_LANE) both run, as before.
if in_lane policy; then
  run_logged g4-deny cargo deny check || fail "cargo deny"
  notes+=("deny")
  [ -n "$RUN_ID" ] && touch "$LOGDIR/g4-deny-ok-$RUN_ID"   # G8 skips its licence-only deny run
  if run_logged g4-pnpm-audit pnpm -C app audit --prod --audit-level high; then notes+=("pnpm-audit");
  elif audit_offline "$LOGDIR/g4-pnpm-audit.log"; then
    [ -n "${CI:-}" ] && fail "pnpm audit could not reach the registry (CI must not skip it)"
    notes+=("pnpm-audit SKIP(offline)");
  else fail "pnpm audit found high/critical advisories"; fi
  command -v gitleaks >/dev/null || fail "gitleaks not installed (see README)"
  run_logged g4-gitleaks gitleaks git --no-banner --redact --config .gitleaks.toml . || fail "gitleaks found secrets"
  notes+=("gitleaks")
fi
if in_lane rust-test; then
  # G1 ran a -p subset (lib.sh g1_subset): at merge level an input-only change, at quick level the
  # touched crates and their dependents. The security tests are then checked in that run, without
  # building the rest of the workspace (TEST-OPT-1ab-FOLLOW 3).
  sub=$(g1_subset) || sub=""
  n=$(nextest_count "${sub:---workspace}" 'test(/security/)') || fail "cargo nextest list (security tests) failed"
  if [ "$n" -gt 0 ]; then
    if [ -n "$sub" ] || g1_ran nextest; then
      out=$(junit_passed 'test(/security/)' "$sub") || { echo "$out"; fail "security tests (in G1's ${sub:+-p }run)"; }
      notes+=("$out security tests (G1's ${sub:+-p }run)")
    else
      run_logged g4-security-tests cargo nextest run --workspace -E 'test(/security/)' || fail "security tests"
      notes+=("$n security tests")
    fi
  fi
fi
if in_lane policy; then
  if step_merged P09.04; then
    python3 -I -c 'import json,sys;c=json.load(open(sys.argv[1]));csp=c["app"]["security"].get("csp");sys.exit(0 if csp else 1)' app/src-tauri/tauri.conf.json || fail "app CSP missing (ADR-0006)"
    notes+=("csp")
  fi
  # Compare with origin/main when there is one: a local `main` ref in a shared repo can be far
  # behind and report capability changes that main already has (GATE-G4-BASE, 2026-12-04).
  ref=main
  git rev-parse -q --verify origin/main >/dev/null && ref=origin/main
  base=$(git merge-base HEAD "$ref" 2>/dev/null || echo HEAD)
  if ! git diff --quiet "$base" -- app/src-tauri/capabilities 2>/dev/null; then
    echo "REVIEW: Tauri capabilities changed — master must review the diff (ORCHESTRATION §7.7)"
    notes+=("capabilities CHANGED→review")
  fi
fi
pass "${notes[*]}"
