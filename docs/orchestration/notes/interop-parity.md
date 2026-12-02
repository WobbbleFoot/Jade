# Notes — interop-parity

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Package reader: `crates/core/src/import_export/package/` (`PackageReader::open` → `version()`, `extract_collection()` → `TempFile` deleted on drop, `media_entries()`, `read_media()`/`copy_media()`). Errors are `ImportFailed` with `details.reason`.
- Protos are hand-written prost structs (`package/proto.rs`); `crates/core/proto/anki_interop.proto` is the reference copy. No prost-build (would need build.rs + protoc + manifest change).
- Test package writer lives in `package/test_writer.rs` (cfg(test)); move to testkit when P08.04 needs a real writer.

- Foreign collection reader: `import_export/foreign/` → `ImportSet::read_package(&mut reader)` (foreign ids, foreign crt). Enum int mappers shared in `foreign/mod.rs` (schema-11 ints == proto numbers, except legacy `new.order`).
- Real Anki is installed system-wide: `python3 -I` can import `anki` (26.09.4). Dump descriptors for field numbers instead of guessing (P08.02 used `target/p0802/dump.py`, recreate if needed). Fixtures: now `tools/parity/generate.py` + `crates/testkit/fixtures/parity/packages/` (import_fixtures.py retired in PARITY-PKG).
- Gates: write the log to `target/`, read the WHOLE file; never pipe through tail (P08.01 miss).

## Gotchas
- Anki's exporter omits note types without notes; whole-collection export still includes all decks/presets.
- The worktree sandbox rejects `cd /tmp/... && python` compound commands; keep scripts under `target/`.
- Media map name check in the reader is safety-only (no separators, `.`, `..`, NUL). P08.03 must still run `media::files::normalize_filename` (NFD names from macOS exports) and rewrite references for renamed files.
- `legacy_zip_filename` (tag 255) overrides the zip entry index for Latest media.

## Ideas for later steps
- P08.02: add Notetype.Config / Field.Config / Template.Config / Deck.Common / KindContainer / DeckConfig.Config to proto.rs + reference proto, golden bytes from the P05.06a harness.
- P05.06 fixtures should include real Anki-exported .apkg of all 3 versions to replace hand-crafted test packages.

## P08.03 (apkg merge)
- Code: `import_export/apkg/` (Merger: notetypes → presets → decks → notes → cards → revlog in one Import op; media copied before the transaction).
- Anki 26.09.4 facts (probe: target/p0803/probe.py): new-card dues kept as-is with scheduling; without scheduling due = note's 1-based index, filtered deck → normal deck keeping cards; filtered review dues are rebased too.
- Pending: backup before import (P08.05), merge_notetypes (needs P02.08), CCR-6 fields for P08.06 fix round.

## P08.04 (apkg export)
- Code: `import_export/export/` (`encode.rs` = model → proto blobs / schema-11 JSON via inverted P08.02 enum tables).
- Must write config `schedVer=2` (+sched2021 etc.) or Anki treats the package as v1 and resets filtered learning cards.
- Anki cross-check: `tools/parity/check_export.py` (see the P08.04 report for the commands).
- `other` protobuf bytes are not round-tripped (decision in the report).

## P08.05 (colpkg, backups)
- `export_colpkg` = gather_export + full-collection extras + `write_package`; restore = `import_export/colpkg.rs` (temp collection beside target, rename over).
- Backups: `backup/mod.rs`, UTC file names, thinning 12/10/9 with today kept; `maybe_backup_with(limits)`.
- Pending: Tauri colpkg/backup commands + pre-import backup call (need P09.02 helper), close(downgrade) body in collection/ (not my path).
- Gates: never wrap run.sh in `timeout 600` — the quick level takes ~400–500 s and got killed once (exit 124).
## P08.06 (CSV/TSV)
- Code: `import_export/text/` (`parse.rs` = header/records/writer, `mod.rs` = metadata/import/export). Hand-written CSV parser (no `csv` crate; manifest edit not allowed).
- CsvMetadata column numbers are 1-based (Anki directives). `field_columns` is ignored when a notetype column is set (positional over non-special columns per row).
- `#match scope` and header `#deck` name for a missing deck are not in CsvMetadata; import re-reads the header for them (CCR candidate: add `match_scope`, `deck_name`).
- Anki log semantics (checked with anki 26.09.4): first-field Update changed → first_field_match, unchanged → duplicate; Preserve → first_field_match (existing id); Duplicate → added + first_field_match; GUID Update → updated/duplicate; GUID other notetype → conflicting. Rows only match notes that existed before the import.
- Export quoting: fields containing delimiter, `"`, CR, LF or `#` are quoted.
- Probe scripts for anki behaviour: run `python -I probe.py file.txt` with `from anki.collection import Collection` (system site-packages has anki 26.09.4).

## FIX-IMPORT-ANS / P08.07
- A-Q6 guard: `foreign/validate.rs` (`prescan` + `check_ranges`, `in_range` for other readers). CCR-17 error shape: reason `idOutOfRange`, object `<kind> <id>`.
- `other` blobs: `foreign::OtherBlobs`; stored in config under `athena.interop.other.*` (`other_store.rs`); real-Anki check: tools/parity/check_other.py.
- The disk and /tmp quota can fill up: build with TMPDIR=$PWD/target/tmp CARGO_INCREMENTAL=0.

## P05.06a (parity generator)
- `tools/parity/generate.py <out> [kinds...]` writes `crates/testkit/fixtures/parity/*.json` + `packages/`. Fixed GUIDs, note ids 1001.., card ids nid*100+ord. Relative dues (`*DaysFromToday`, `*SecsFromNow`, `*Raw`).
- anki 26.09.4 is installed system-wide (`/usr/lib/python3.14/site-packages`); run with `python3 -I` from outside a dir containing `types.py`.
- `ANKI_TEST_MODE` is not read by 26.09.4: fixtures include fuzz (seeded by fixed card id).
- `export_collection_package` closes the collection: `col.reopen()` after.
- P08.02 branch's `tools/parity/import_fixtures.py` + `fixtures/apkg/` overlap with `packages` kind; consolidate when both are merged.

## P05.06b (parity replay)
- Harness: `crates/testkit/tests/parity/` (main.rs = one test per kind; support.rs = load/diff/summary; scheduler.rs; manual.rs). Summary lines go to `target/parity/summary/<kind>.txt`; G2 prints them.
- To enable a kind: replace its `support::pending(..)` with a replay fn ending in `report.finish(kind)`.
- Pending: renders/cardgen/search (P02.06 stock note types), queue_order (P05.04), deck_counts (P05.05), filtered (P12.01), packages (after P08.03 + import_fixtures retirement).
- G2 path gotcha: pass file paths (crates/testkit/...), not bare `crates/testkit`.

## PARITY-PKG
- `packages` is REPLAYED (`crates/testkit/tests/parity/packages.rs`). Core P08 tests use guid0001-0004 and `packages.json`; source crt 1_795_597_200, source today = day 0.
- `generate.py <out> packages-noscheduling` patches `outputNoScheduling` from real Anki without regenerating package files (regenerating changes crt/mtimes and every test constant).
- Never use `git` inside a compound shell command in a worktree agent: the sandbox refuses; run it alone.
## PARITY-LB
- `load_balancer` kind: fuzz-on child processes (`--lb-child`, `PARITY_FUZZ_ON=1`), one per TZ. The balancer only acts after `get_queued_cards`.
## WIRE-CMD-IO + PARITY-EXPORT
- Scratch-deck export test: `crates/core/src/import_export/export/scratch_tests.rs`; checker: `check_scratch` in `tools/parity/check_export.py`. G2 runs both when python `anki` imports.
- Real anki 26.09.4 re-stamps revlog ids on import (unique, ascending); compare revlog by content and order, not id.
- `cd` into the main checkout from a worktree session writes into main: always use the worktree absolute path. `pkill -f` can kill your own shell.
- Command bodies use injected `State<AppState>` / `State<JobRegistry>` / `Window` (invisible to bindings, like `jobs_cancel`).
## P15.07 (regression sweep)
- ALL 11 kinds are replayed (no PENDING left). New replay files: `tests/parity/content.rs` (renders, cardgen, search), `filtered.rs`. `Report::departure(name, why, diffs)` records an intentional departure in the summary line (G2 counts it as REPLAYED); the departure itself is asserted in the test, only that field is dropped from the diff.
- Departures live in ANKI_ANALYSIS §18.1 (A-Q22 clamp, stock CSS, type-in widget, hint id, A-Q12, A-Q20, custom-study `available_new`/defaults). Add a row there for any new one.
- Reverse-engineering Anki's SQL: `strings -n 4 /usr/lib/python3.14/site-packages/anki/_rsbridge.so | grep ...` finds the exact ORDER BY / format fragments (that is how the DUE order was found), then confirm with a probe script on real anki.
- Regenerating one kind: `python3 -I tools/parity/generate.py crates/testkit/fixtures/parity <kind>`; a full regeneration differs only in `todayWeekday`, the default filtered deck name (HH:MM) and `packages.json` (crt/mtimes, outputNoScheduling).
- Sandbox: `cat > f <<EOF` or `python - <<EOF` followed by more commands is refused; use the Write tool for scripts and run them as one plain command. Never `sleep` in a foreground command; use `until ...; do sleep; done` with run_in_background.
## NEXTPOS-PARITY
- Anki's due validation (`fix_due_new.sql`, `fix_due_other.sql`, `fix_odue.sql`) runs over ALL cards incl. `odid != 0`; Jade matches for filtered cards (`fix_filtered_due`, `dbcheck/check.rs`). Home-deck cards keep Jade's older, broader rules (known divergence, see report).
- .apkg import never touches `nextPos`; import tests expect exactly one `dbcheck.nextPositionFixed` after a committed import. The kill-during-import test needs the 2000 ms round or it never sees a committed import.
- Anki source: fetch raw files at tag 26.09.4 with a Python script using urllib (the wheel has no SQL). Write the script with the Write tool; inline compound git/curl commands trip the sandbox.
- REAL values in `due`/`odue` used to make the nextPos query error (`Invalid column type Real`); it now CASTs.
- Gate: `TMPDIR=$PWD/.claude/tmp PW_PORT=1511 tools/gates/run.sh --level merge --paths "..."` takes a long time; redirect to target/ and wait with a background until-loop.
## PERF-IMPORT-GUID
- apkg and CSV importers read `Collection::note_guid_map()` (guid -> id/mtime/notetype, `ORDER BY id`, last row wins) once and never refresh it, like Anki (`notes.rs:338,347`, `text/import.rs:205,331`). The apkg update decision uses the map's frozen mtime/notetype, as Anki's `maybe_update_existing_note`.
- `note_id_by_guid` is now `#[cfg(test)]`; thread-local `apkg::probe` counters pin "1 map, 0 per-note lookups" (apkg and CSV, 200 notes).
- Real anki 26.09.4 is importable here (`python3 -I -c "import anki"`); `tools/parity/gen_dup_guid.py <out>` writes `packages/dup_guid.{apkg,json}` (apkg scenarios fresh/oneInTarget/twoInTarget, plus `csv`). The CSV Rust test hardcodes the json's csv values.
- Known divergence left alone: Anki's CSV does no first-field match for a non-empty unknown guid; Jade falls through to it. (The mtime rewrite on an identical-content update is fixed: APKG-MTIME-PARITY, below.)
- Clippy `items_after_test_module`: put `#[cfg(test)] mod` blocks at the end of the file.
- Under load the fuzz test timings are noisy (tiny inputs); the real proof is the 30k import in a quiet slot.
## CSV-GUID-PARITY
- Anki's CSV importer picks the key by the guid cell: non-empty guid = guid lookup only (unknown guid -> new with that guid); empty guid = first-field checksum (`text/import.rs:318-335`). Jade's `import_record` now does the same (early return in the `Some(guid)` branch).
- Log rules copied from Anki: known guid + other note type is `conflicting` only for Update (Preserve -> `first_field_match`, Duplicate -> `duplicate`); every log entry shows the EXISTING note (pre-update).
- Fixture: `tools/parity/gen_csv_guid.py <out.json>` (run with `ANKI_TEST_MODE=1 python3 -I`), 6 rows x 3 options, `modChanged` via target mtime = 1. Replay: `csv_guid_matches_real_anki` (`text/tests.rs`) reads it with `include_str!` and reports all differences at once.
- mtime result: Anki's CSV writes nothing for an identical row (`modChanged:false`), same as Jade. The "Anki rewrites mtime" claim only holds for `.apkg` (`update_note` with the incoming mtime, logged `updated`); fixture-verified since APKG-MTIME-PARITY (`apkg_mtime.json`).
- NOT fixed (recorded in ANKI_ANALYSIS §20.2 + OPEN_QUESTIONS): several first-field matches (Anki updates all); Anki's `identical` ignores global tags (no tag added, logged `duplicate`).
- `tools/agent-target.sh` did not exist on this base; built with the default `target/`.
- Review round 1: G2 needs a testkit replay for every fixture json (`target/parity/summary/<kind>.txt`, `Report::finish`). `crates/testkit/tests/parity/csv_guid.rs` replays the 18 combinations (fixture got `"kind":"csv_guid"`; `support::load` asserts it). Target builder + snapshot are duplicated from the core unit test (core cannot use testkit); mtime proof there is "advance the FixedClock, compare mtime" instead of SQL `mod = 1`. A new parity fixture json always needs its replay module registered in `main.rs`, or G2 prints "NO SUMMARY".

## APKG-MTIME-PARITY
- apkg note update = `should_update_note` (`apkg/mod.rs`): IfNewer `existing < incoming`, Always `existing != incoming`, Never false; content is never compared; a write stores the incoming mtime and usn -1 and logs "updated". `is_newer` (Always = true) is still used for notetypes only (`import_notetypes`); presets never used it: `import_presets` compares `foreign.mtime > ours.mtime` and has no update option (corrected by the master at integration, 2026-11-30). Follow-up APKG-ALWAYS-NOTETYPE is about notetypes.
- Fixture `apkg_mtime.json` (top level, G2 kind) + `packages/apkg_mtime.apkg`, from `tools/parity/gen_apkg_mtime.py <fixtures_dir>` (21 scenarios). The JSON is byte-identical across runs; the .apkg is not (zip timestamps, wall-clock notetype id, col.mod/scm, and the dummy note's random guid/ids inside it), so never regenerate the .apkg without regenerating the json in the same commit.
- Real Anki saves the import options in the collection config (`apkg/import/mod.rs:62-66`): the first import with a non-default mode flips `config` (+ `browser_sidebar`, `browser_table`, `mtime`) in `OpChanges`. The generator runs the first import with the same mode so the second import's flags show only the note writes.
- Anki's `OpChanges.browser_sidebar` has no counterpart in ours (compared as false).
- Replay can't set `usn` (public API); the core test `mtime_tests.rs` sets/reads mod and usn by SQL. Replay edits the note twice (away and back) at a `FixedClock` set to T to get identical content with mtime T.
- The shared scratchpad dir is shared with other agents: use unique file names there, never run a script you did not write (an `edit1.py` of someone else appeared under my name).
- Sandbox: a `cat >> file <<EOF` heredoc and `python - <<EOF && git ...` compounds are refused in a worktree; use the Write tool and plain single commands.
## SEC-COLPKG-MEDIA-NAME
- `media::files` is a PRIVATE module of core-storage's `media/mod.rs`. Granted line (this step): `pub(crate) use files::{normalize_filename, validate_filename};` → use `crate::media::normalize_filename`. Check visibility of anything cross-module in the plan phase.
- .colpkg restore: `checked_media_names` (before the temp collection) + `media_target` (per write); collisions keep last-wins (pinned). Renamed count/collision notice = MEDIA-RENAME-NOTICE.
- Core has no `log`/`tracing` dependency: "log it" is impossible in core without a manifest change.
- Run `tools/agent-target.sh interop-parity` BEFORE the first cargo command (forgot it once: a cold build in the worktree's own target/).
- Test packages from real fixtures: copy every zip entry except `media` and the numbered ones, write a new map (zstd protobuf for Latest, JSON for legacy) with `test_writer::{write_zip, zstd, sha1}`; `ZipFile::name()` returns a `Result` in zip 9.
- Round 1: Jade's `normalize_filename` is NOT idempotent (device check before the stem trim, the 60-byte ext cut can end on a space, NFC before the filter). Never run `validate_filename` on a single-pass output; the restore uses `colpkg::restore_media_name` (normalise until stable, bounded, else refuse). `checked_media_targets` now returns `(entry, path)` pairs; `media_target` runs once per name. The files.rs fix is core-storage's (MEDIA-DEVICE-NAME-FIRST-DOT).
- The plan said `con .png` restores as `con.png`; that name fails `validate_filename` (it is a device name), so with the required property it restores as `con_.png`. When a plan example contradicts the master's "Required" property, follow the property and say so in the report.
- A `python3 - <<EOF` that edits a file AND then runs grep in the same command is refused by the worktree guard; use the Edit tool for multi-site edits.
- Anki for item 3: Latest `from_entry` refuses (Corrupt) any name `safe_normalized_file_name` would change; `"..."` passes `filename_is_safe` and normalises to `"..._"` (trailing-char rule), where Jade trims it to empty and refuses.
