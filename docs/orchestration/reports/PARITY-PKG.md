# PARITY-PKG — `packages` parity kind replayed; import_fixtures retired

## Summary
- Status: DONE. Branch `agent/interop-parity/PARITY-PKG` (on FIX-IMPORT-ANS, PARITY-Q merged; the only conflict was the notes file, both sides kept).
- Owner answers applied: A-Q6 (range guard tests kept, now on the parity fixture), A-Q20 (deck-name cleanup test kept), A-P08.02 (fixed-value counts kept: 3 clamps + Easy Days + field count), A-P08.04 (other-blob tests kept), A-Q12 (no change: Anki's CSS `url()` unused-media behaviour untouched).
- `crates/testkit/tests/parity/packages.rs` replays all 5 package files through the public API (`import_apkg` for latest, legacy and no-scheduling; `import_colpkg` for latest and legacy colpkg) and diffs notes, cards (every scheduling column), note types, decks, presets, revlog and media against `packages.json`. Result: `packages REPLAYED 5/5`.
- No-scheduling expectation: no longer guessed. `generate.py packages-noscheduling` imports the committed `latest-noscheduling.apkg` into a fresh collection with real Anki 26.09.4 and stores the result as `outputNoScheduling` in `packages.json` (package files are not regenerated). Anki facts it records: every card new with due = note position (1,2,2,3,3,4,5), no revlog, no filtered decks, flags reset, only the Default preset. Stock note types are removed from the Anki target first, otherwise Anki renames the package's "Basic" to "Basic+" (our fresh collections have no stock note types).
- P08.02-P08.05 core tests (apkg, foreign, answers, export, backup, restore) now read `fixtures/parity/packages/` and `packages.json`; old guids mapped to guid0001-0004 and expected numbers re-derived for the new fixture. Deleted `tools/parity/import_fixtures.py` and `crates/testkit/fixtures/apkg/`. `tools/parity/check_export.py` reads `packages.json`.
- Mismatches found (all test-side, none in core): Anki lists tags case-insensitively (harness sorts that way); a colpkg carries every note type while the expectation lists used ones (harness filters by use count); a collection created by our builder has a crt 5 h off the source's (same day count, so dues agree; asserted < 1 day); fixture filtered-deck order 5 is Added, not Random; the update-if-newer test needs a clock after the package notes' mtime.

## Gates
- G2 (`--level merge --only G2`): `G2 PASS — parity: 6 kinds replayed, 4 pending (11s)`; `packages REPLAYED 5/5`. Evidence: `assets/PARITY-PKG/g2.log`, summary files alongside.
- `cargo nextest run -p athena-core import_export backup`: 110 passed. `-p athena-testkit`: all parity tests pass.
- Quick gate: see `assets/PARITY-PKG/gates-quick.log`.
