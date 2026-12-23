# OLD-PACKAGES report (interop-parity)

Branch `agent/interop-parity/OLD-PACKAGES`, base `lane/base-core` 759db5ec. All seven findings hold and are fixed.

**Oracle.** `tools/parity/gen_old_packages.py` writes three packages in the layout of Anki 2.0 to 2.1.49 (`collection.anki2`, schema 11, no `meta`; the same for `.apkg` and `.colpkg`) and records what real Anki 26.09.4 makes of them in `packages/old_packages.json`. Tests: `import_export/old_packages_tests.rs`.

| Finding | Proof on the unfixed core (red) | Fix | Anki |
|---|---|---|---|
| 37 | FSRS on after restoring `latest.colpkg` / `legacy.colpkg`; real Anki reports it off for both | the restore writes `fsrs = false` when the package has no key | `config/bool.rs` `get_config_bool`, `config/schema11.rs:10-28` |
| 38 | 15 v1 cards and 16 answers imported raw | `ImportSet::upgrade_to_v2_scheduler`: `.apkg` when a card is outside the new queue, `.colpkg` always, plus `schedVer`, `creationOffset`, `scm` | `apkg/import/mod.rs:161-176`, `scheduler/upgrade.rs`, `v2_upgrade.sql` |
| 39 | restore stopped with a database error; the `.apkg` path merged "Foo"/"foo"/"FOO" into one deck | `make_names_unique` (`+`, `_`, "blank"); `INSERT OR IGNORE` for tags and graves | `storage/deck/mod.rs:377-401`, `storage/notetype/mod.rs:358-367`, `notetype/mod.rs:271-297`, `storage/tag/mod.rs:150-155`, `schema18_upgrade.sql` |
| 40 | "card 101 has an invalid due" | casts and 0 fallbacks for the columns Anki tolerates; each fixed value counted (new internal `OddValueReplaced`) | `get_card.sql`, `storage/card/mod.rs:84,90`, `revlog/get.sql`, `storage/revlog/mod.rs:43-44` |
| 41 | the JSON value was not an integer; real Anki keeps 90 and drops 90.0 | integer | `decks/schema11.rs:138-139,373`, `serde.rs:14-21` |
| 42 | the export succeeded without the file and said nothing; real Anki: "Please use the Check Media action" | r1: the export carries the rest and returns the names it left out; the sheet lists them and says to run Check Media | `package/media.rs:217-225,237-240` |
| C10 | no day could be computed after the restore | the reader moves the date to the nearest one the calendar holds; same day 0 as Anki where Anki has one | `scheduler/timing.rs` `days_elapsed` |

## Results
- Red: 15 tests, 10 failed (every finding), 5 passed (guards for behaviour that must stay).
- Green: 543 of 543 `jade-core` tests in import_export, backup, config and dbcheck (the 15 new ones and a unit test for name growth among them); clippy `--all-targets -D warnings` and `cargo fmt --check` clean. The run before it had two failures, both in my own new tests: the fixture's `curDeck` named a removed deck, and I had expected `.apkg` card times to match Anki's (see Follow-ups).
- Parity replay (`jade-testkit --test parity`): 30 of 30, on the same core sources.
- App: the new sheet test red then green; `src/features/import` + `src/i18n` 175 passed; tsc, eslint, prettier clean.
- No test or fixture from before this step was changed.

## Decisions
- **37:** `BoolKey::Fsrs` still defaults to on for a missing key. Flipping it would switch the scheduler under collections restored before this fix. Their own `.colpkg` now carries the key, so restoring one keeps FSRS on; one exported before this fix restores with FSRS off.
- **38 (r1):** packages Jade wrote are never converted; a `schedVer` that is no number counts as v1 in a package from Anki, as Anki reads it, and stays as stored in Jade's own (existing byte-for-byte backup test).
- **39:** Anki goes through decks and note types in random order, Jade by id. After 20 clashes on one name a number replaces the repeated mark, so names can't grow without bound. Names are not turned into NFC (Anki does); they never clash for that reason.
- **42 (r1):** Anki stops because its check renames every such file (`media/check.rs` `normalize_file`). Jade's check keeps some, so a stop could not always be cleared. Names that aren't text are now reported too; Jade's own temporary files are left out without a word.
- **Speed:** only import, restore and export code changed; nothing on the study or browse path. Not benchmarked.

## Fix round r1 (branch `agent/interop-parity/OLD-PACKAGES-r1`, from 3913b1980)
Both review findings hold.
- **38 ran on Jade's own backups.** The old restore copied `schedVer: 1` raw (759db5ec5 `colpkg.rs` `restore_extras`), so a later backup had its Hard and Good learning answers raised by one. Fix: a full export writes `schedVer` 2 (also when the key is missing), and backups that already exist are recognised by the table text in Jade's stand-in `collection.anki2`, unchanged since the first export code (799472eb5); Anki's text differs (`storage/schema11.sql:62`, `schema18_downgrade.sql:3`).
- **42 could block for good.** Fix as in the table. `export_colpkg` now returns `Vec<String>` (core, IPC, contracts, bindings).
- Red on the reviewed code: 5 of 19 `old_packages` tests (two for 38, three for 42); a sixth new test guards that packages with Anki's stand-in are still converted. Green: 543 of 543 in import_export, backup, config and media; parity replay 30 of 30; clippy for core and app, fmt clean.
- App: the new sheet test red, then 297 of 297 in `features/import`, `features/maintenance` and `i18n`; tsc, eslint and prettier clean (prettier only re-wrapped lines after that run).
- Corrected tests, all from this step: `a_full_export_with_a_badly_named_media_file_asks_for_a_media_check` and `files_the_media_check_leaves_alone_do_not_block_a_full_export` (now `a_full_export_names_the_badly_named_media_files_it_leaves_out`, `a_full_export_reports_names_that_are_not_text_but_not_its_own_temporaries`) and the sheet test. The first pinned Anki's stop (`package/media.rs:217-225`); that is now a documented difference (ANALYSIS §20).
- `bindings.ts` also picks up a doc comment the first round had not regenerated.

## Not run
Full Rust suite, whole-app Vitest, Playwright, macOS and Windows (the Apple name rule in 42 has a test that only runs there). Only the branch tip was compiled, not each commit.

## Follow-ups (not fixed here)
- **Owner's call, one question:** collections already restored from an SM-2 user still run with FSRS on, and a Jade backup such a collection made before this fix restores with FSRS off and no message (as Anki reads a missing key). Tell those users, switch it off, or keep it on? `PackageReader::written_by_jade` now makes "keep it on" for old Jade backups a one-line change.
- v1 cards and answers already restored raw into a live collection stay as they are.
- Needs its own step: `.apkg` export with media still skips badly named files silently; Anki stops there too (`package/media.rs:282-292`).
- `.apkg` import stamps cards with the import time; real Anki keeps the package's `mod` (seen in `old_odd.apkg`).
- `get_queued_cards` fails with NotFound when `curDeck` names a missing deck; Anki falls back to deck 1 (`decks/current.rs:17-24`).
