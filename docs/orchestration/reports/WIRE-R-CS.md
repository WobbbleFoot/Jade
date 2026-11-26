# Report WIRE-R-CS — register extract_fsrs_retrievability on open
**Agent:** core-storage · **Branch:** agent/core-storage/WIRE-R-CS · **Base:** agent/scheduler/P04.04 @ 0ac5171
**Status:** DONE

## Summary
- `SqliteStorage::prepare` (storage/sqlite.rs) now calls `crate::scheduler::fsrs::retrievability::register_sql_functions(&db)` right after the search functions are registered. Every connection gets it: file and in-memory, new and existing collections.
- Removed the `#[allow(dead_code)]` and its "unused until" comment from `register_sql_functions`. The master granted this edit in scheduler's file.
- Done when "`extract_fsrs_retrievability` works on a freshly opened collection": ✔ `storage::sqlite::tests::retrievability_function_is_registered_on_open`. On a new collection the function returns R between 0 and 1 for a card with `s`/`d`/`lrt` set, and NULL when `data` is NULL.
- Quick gates (whole workspace): fmt PASS · clippy `--all-targets -D warnings` PASS · nextest: see the final message for the count. Logs: `target/wire-r-cs-{fmt,clippy,test}.log`.

## Tests added
| Test | What it proves | Doc § |
|---|---|---|
| storage::sqlite::tests::retrievability_function_is_registered_on_open | The SQL function exists on every connection opened through storage and handles NULL data | ANALYSIS §8.2 |

## Requests to master
- None.

## Risks noticed
- None. The function is deterministic and only reads its arguments.
