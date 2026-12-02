#!/usr/bin/env bash
# Self-test for `audit_offline` (lib.sh): G4 may skip pnpm audit as offline only when the log
# shows a network failure and no advisory. An advisory whose text happens to say "network"
# must still fail the gate. Run: bash tools/gates/tests/audit_offline.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GATE_LOGDIR="$SCRATCH/logs"
# shellcheck source=../lib.sh
source "$HERE/../lib.sh"

expect() { # description, expect (yes|no), log text
  printf '%s\n' "$3" >"$SCRATCH/audit.log"
  local got=no
  audit_offline "$SCRATCH/audit.log" && got=yes
  [ "$got" = "$2" ] || { echo "FAIL: $1 (offline=$got, wanted $2)" >&2; exit 1; }
}

expect "real offline (DNS)" yes " ERR_PNPM_AUDIT_BAD_RESPONSE  request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org"
expect "real offline (refused)" yes "request to https://registry.npmjs.org/-/npm/v1/security/audits failed, reason: connect ECONNREFUSED 127.0.0.1:443"
expect "advisory mentioning network" no "│ high                │ Server-side request forgery via network redirect │
│ Package             │ some-lib                                          │
1 vulnerabilities found
Severity: 1 high"
expect "advisory plus a network word in a URL" no "│ critical │ fetch failed handling in undici │
Severity: 1 critical"
expect "plain failure, no network sign" no "Severity: 2 high"
echo "audit_offline self-test: ok"
