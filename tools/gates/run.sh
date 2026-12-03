#!/usr/bin/env bash
# Safety gate runner (ORCHESTRATION §6, P00.06). Master-owned.
# Usage: tools/gates/run.sh --level quick|merge|checkpoint [--paths "<changed paths>"] [--ccr CCR-n] [--only G0,G5]
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

LEVEL=quick; PATHS=""; CCR=""; ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --level) LEVEL="$2"; shift 2 ;;
    --paths) PATHS="${2//,/ }"; shift 2 ;;  # accept comma- or space-separated lists
    --ccr) CCR="$2"; shift 2 ;;
    --only) ONLY="$2"; shift 2 ;;
    -h|--help) sed -n 2,3p "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
case "$LEVEL" in quick|merge|checkpoint) ;; *) echo "bad --level $LEVEL" >&2; exit 2 ;; esac

# Which gates run at which level (ORCHESTRATION §6 table).
declare -A AT=(
  [G0]="quick merge checkpoint" [G1]="quick merge checkpoint" [G2]="merge checkpoint"
  [G3]="merge checkpoint" [G4]="merge checkpoint" [G5]="merge checkpoint"
  [G6]="merge checkpoint" [G7]="merge checkpoint" [G8]="quick merge checkpoint" [GN]="checkpoint"
)
declare -A SCRIPT=(
  [G0]=g00-hygiene.sh [G1]=g01-tests.sh [G2]=g02-parity.sh [G3]=g03-data-safety.sh
  [G4]=g04-security.sh [G5]=g05-contracts.sh [G6]=g06-ui.sh [G7]=g07-performance.sh
  [G8]=g08-brand-legal.sh [GN]=gnn-nightly.sh
)

export GATE_LEVEL="$LEVEL" GATE_PATHS="$PATHS" GATE_CCR="$CCR"
# One id per invocation: G2–G6 and G8 reuse what G1 (and G4) already ran in it (CI-SPEED).
export GATE_RUN_ID="${GATE_RUN_ID:-$(date +%s)-$$}"
# Heavy property/fuzz loops run at full size only here and in the nightly CI job (owner, 2026-11-29).
[ "$LEVEL" = checkpoint ] && export JADE_HEAVY_CASES=full
start=$(date +%s); failed=(); passed=(); skipped=()
for id in G0 G1 G2 G3 G4 G5 G6 G7 G8 GN; do
  [[ " ${AT[$id]} " == *" $LEVEL "* ]] || continue
  [ -n "$ONLY" ] && [[ ",$ONLY," != *",$id,"* ]] && continue
  t0=$(date +%s)
  if out=$(GATE_ID="$id" bash "tools/gates/${SCRIPT[$id]}" 2>&1); then rc=0; else rc=1; fi
  summary=$(printf '%s\n' "$out" | grep -E "^$id (PASS|SKIP|FAIL)" | tail -n 1 || true)
  [ -z "$summary" ] && summary="$id FAIL — gate printed no summary (exit $rc)" && rc=1
  # 250 lines: run_logged's error excerpt (up to ~200 lines) must survive this cut too.
  if [ $rc -ne 0 ]; then printf '%s\n' "$out" | grep -vE "^$id (PASS|SKIP|FAIL)" | tail -n 250 >&2 || true; fi
  echo "$summary ($(( $(date +%s) - t0 ))s)"
  if [ $rc -ne 0 ] || [[ "$summary" =~ ^$id\ FAIL ]]; then failed+=("$id"); elif [[ "$summary" =~ ^$id\ SKIP ]]; then skipped+=("$id"); else passed+=("$id"); fi
done
total=$(( $(date +%s) - start ))
echo "GATES $LEVEL: PASS ${passed[*]:-—} · SKIP ${skipped[*]:-—} · FAIL ${failed[*]:-—} (${total}s)"
[ ${#failed[@]} -eq 0 ]
