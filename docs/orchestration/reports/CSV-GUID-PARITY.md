# CSV-GUID-PARITY report (interop-parity)

Status: DONE. Branch `agent/interop-parity/CSV-GUID-PARITY`, base main 4368144a (no fast-forward needed).

## What changed
- `crates/core/src/import_export/text/mod.rs` `import_record`: a row with a non-empty guid is looked up by guid only (Anki `text/import.rs:318-335`). Unknown guid: added as new with that guid, whatever the duplicate option and even if another note has the same first field. First-field matching now runs only for rows without a guid.
- Known-guid logs now follow Anki (`import_note` 354-370, `update_with_note` 401-428, `DuplicateUpdateResult::log` 486-499):
  - other note type: `conflicting` only for Update; Preserve logs `first_field_match`; Duplicate logs `duplicate`;
  - Preserve with a known guid: `first_field_match` (was `duplicate`);
  - every log entry now shows the existing note before the update (was the row's fields).
- `tools/parity/gen_csv_guid.py` (real Anki 26.09.4, `ANKI_TEST_MODE=1 python3 -I tools/parity/gen_csv_guid.py <out.json>`) -> `crates/testkit/fixtures/parity/csv_guid.json`: 6 rows x 3 options (known guid changed / identical / other note type, unknown guid with a first-field hit / new, empty guid with a first-field hit as control). Per option: log lists, final notes snapshot, `modChanged`.
- Test `csv_guid_matches_real_anki` (`text/tests.rs`): replays all 18 combinations, lists every difference at once.
- Docs: `docs/ANKI_ANALYSIS.md` 20.2 decision table with quotes; `docs/OPEN_QUESTIONS.md` entry reworded; notes in `docs/orchestration/notes/interop-parity.md`.

## mtime result (OPEN_QUESTIONS wording corrected)
The fixture shows Anki's CSV importer does NOT write an identical row (`modChanged: false`, all three options). So there is no CSV mtime difference; the old entry was wrong for CSV. The "rewrites mtime" behaviour is `.apkg` only (`update_note` with the incoming mtime, `apkg/import/notes.rs:416-428, 461-480`), where Athena logs `duplicate` and writes nothing. That is read from source, not fixture-verified; entry says so, interim decision (keep Athena) unchanged, owner to confirm.

## Red-green proof
Command: `cargo test -p athena-core --lib csv_guid_matches_real_anki`
- RED on base importer (test + fixture in place): FAILED, `8 differences from real Anki`: unknownGuidFirstFieldHit x3 options (Anki `new:["qff"]` + a second note with guid g_fresh; ours `firstFieldMatch:["qff"]`, no new note, or the existing note updated); knownGuidChanged/preserve and knownGuidIdentical/preserve (Anki `firstFieldMatch`, ours `duplicate`); knownGuidOtherNotetype x3 (update: preview "q2x" vs Anki "{{c1::q2}}"; preserve and duplicate: ours `conflicting`).
- GREEN with the fix: `test result: ok` (26/26 text tests, 122/122 in `import_export`; the duplicate-guid tests `duplicate_guids_follow_anki_frozen_map` and `guid_map_is_built_once_per_csv_import` stay green).
- REVERT-RED: base `mod.rs` restored: same command FAILED, `8 differences from real Anki`.
- Restored the fix: green again; `just check-fast` all green.
Type: behavioural, against real-Anki data.

## Gates
- `just parity`: 12 tests run, 12 passed.
- `just check-fast`: 1033 tests run, 1033 passed, 2 skipped; "check-fast: OK (7 changed files)".
- Quick gate (`tools/gates/run.sh --level quick --paths "<7 files>"`):
  - G0 PASS — rust (197s)
  - G1 PASS — rust 1033 (23s)
  - G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)
  - GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (222s)
  (First attempt exited 2 `unknown argument`: `--paths` takes ONE quoted argument.)

## Divergences recorded, NOT fixed (ANKI_ANALYSIS 20.2, OPEN_QUESTIONS)
- Several first-field matches: Anki updates all of them (`for dupe in ctx.dupes`) and logs the highest-priority result; Athena updates the first only.
- Anki's `identical` ignores the `#tags:` global tags (`gather_tags` only reads the tags column): a row identical in fields but missing the global tag is `duplicate` and the tag is not added in Anki; Athena adds the tag and logs `updated`.
- (apkg, see above) identical content with a newer mtime.

## Surprises / decisions
- `tools/agent-target.sh` (named in the TOOLING-2 preamble) is not on this base; I built with the default `target/` and never set CARGO_TARGET_DIR.
- The fixture was not regenerated with other kinds; `generate.py` is untouched. The fixture is 1055 lines (indent 1); readable, not compacted.
- Not touched: the `packages` parity kind, apkg code, CCRs (none needed).

## Review round 1 (G2: "no parity summary for: csv_guid")
Finding accepted: G2 requires a testkit replay per `fixtures/parity/*.json`.
- New `crates/testkit/tests/parity/csv_guid.rs`, registered in `main.rs` as test `csv_guid`; replays the same 18 combinations through the public API (`get_csv_metadata`, `import_csv`, `CsvDupeResolution`) with `support::{load, diff, Report}`; writes `target/parity/summary/csv_guid.txt` (`csv_guid REPLAYED 18/18`).
- The fixture got `"kind": "csv_guid"` (generator updated, fixture regenerated: one added line; `support::load` asserts the kind).
- Duplicate or shared? A small duplicate (target builder, snapshot): core unit tests cannot depend on testkit (testkit depends on core), and moving the helpers into testkit would only help the replay. The core test `csv_guid_matches_real_anki` is kept. Difference: the testkit replay proves "importer wrote the note" by advancing the FixedClock 1000 s after the target is built (mtime != time added); the core test sets `mod = 1` through SQL.
- Revert-red (base `text/mod.rs` restored): `csv_guid: 8 of 18 scenarios differ from Anki 26.09.4`, summary line `csv_guid MISMATCH 10/18 (unnoted)`. Fix restored: `csv_guid REPLAYED 18/18`.
- `just parity`: 13 tests run, 13 passed (csv_guid listed).
- `tools/gates/run.sh --level merge --only G2`: `G2 PASS — parity: 12 kinds replayed, 0 pending; export check OK (latest+legacy, scratch deck) (18s)`.
- `just check-fast`: 1034 passed, 2 skipped, OK (10 changed files).
- `tools/agent-target.sh` still absent on this branch (base 4368144a); default `target/` used, no CARGO_TARGET_DIR.
- Quick gate (`--paths` the 6 touched files): G0 PASS — rust (15s); G1 PASS — rust 13 (2s) (the testkit parity binary; the core text tests ran in `check-fast` and in round 0's G1 1033); G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s); `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (19s)`.
