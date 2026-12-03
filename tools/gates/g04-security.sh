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
if in_lane rust-test && sub=$(g1_subset); then
  # An input-only merge: G1 ran only the crates the change can reach; their security tests are
  # checked in that run, without building the rest of the workspace (TEST-OPT-1ab-FOLLOW 3).
  # shellcheck disable=SC2086
  n=$(cargo nextest list $sub -E 'test(/security/)' --message-format oneline 2>/dev/null | grep -c . || true)
  if [ "$n" -gt 0 ]; then
    out=$(junit_passed 'test(/security/)' "$sub") || { echo "$out"; fail "security tests (in G1's -p run)"; }
    notes+=("$out security tests (G1's -p run)")
  fi
elif in_lane rust-test; then
  n=$(cargo nextest list --workspace -E 'test(/security/)' --message-format oneline 2>/dev/null | grep -c . || true)
  if [ "$n" -gt 0 ]; then
    if g1_ran nextest; then
      out=$(junit_passed 'test(/security/)') || { echo "$out"; fail "security tests (in G1's run)"; }
      notes+=("$out security tests (G1's run)")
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
  base=$(git merge-base HEAD main 2>/dev/null || echo HEAD)
  if ! git diff --quiet "$base" -- app/src-tauri/capabilities 2>/dev/null; then
    echo "REVIEW: Tauri capabilities changed — master must review the diff (ORCHESTRATION §7.7)"
    notes+=("capabilities CHANGED→review")
  fi
fi
pass "${notes[*]}"
