#!/usr/bin/env bash
# G3 Data safety: undo/redo round-trips, migrations, import idempotence, backup/restore,
# profile-dir confinement, kill-during-write. Convention: such tests live in a `data_safety`
# module (`mod data_safety` / file `data_safety.rs`); this gate runs exactly that set.
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
core_changed || [ "$LEVEL" = checkpoint ] || skip "no core paths changed"
n=$(cargo nextest list --workspace -E 'test(/data_safety/)' --message-format oneline 2>/dev/null | grep -c . || true)
[ "$n" -eq 0 ] && skip "not yet available — data_safety suites arrive with P01.02/P01.10 (kill-during-write P15.02)"
run_logged g3-data-safety cargo nextest run --workspace -E 'test(/data_safety/)' || fail "data_safety tests"
pass "$n data_safety tests"
