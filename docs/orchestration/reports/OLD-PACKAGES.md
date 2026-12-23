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
| 42 | the export succeeded without the file; real Anki: "Please use the Check Media action" | `InvalidInput`, `reason: "mediaCheckRequired"`, before any work; the export sheet says to run Check Media | `package/media.rs:217-225,237-240` |
| C10 | no day could be computed after the restore | the reader moves the date to the nearest one the calendar holds; same day 0 as Anki where Anki has one | `scheduler/timing.rs` `days_elapsed` |

## Results
- Red: 15 tests, 10 failed (every finding), 5 passed (guards for behaviour that must stay).
- Green: 543 of 543 `jade-core` tests in import_export, backup, config and dbcheck (the 15 new ones and a unit test for name growth among them); clippy `--all-targets -D warnings` and `cargo fmt --check` clean. The run before it had two failures, both in my own new tests: the fixture's `curDeck` named a removed deck, and I had expected `.apkg` card times to match Anki's (see Follow-ups).
- Parity replay (`jade-testkit --test parity`): 30 of 30, on the same core sources.
- App: the new sheet test red then green; `src/features/import` + `src/i18n` 175 passed; tsc, eslint, prettier clean.
- No existing test or fixture was changed.

## Decisions
- **37:** `BoolKey::Fsrs` still defaults to on for a missing key. Flipping it would switch the scheduler under collections restored before this fix. Their own `.colpkg` now carries the key, so restoring one keeps FSRS on; one exported before this fix restores with FSRS off.
- **38:** a `schedVer` that is not a number is kept and not converted on a `.colpkg` restore (existing byte-for-byte backup test).
- **39:** Anki goes through decks and note types in random order, Jade by id. After 20 clashes on one name a number replaces the repeated mark, so names can't grow without bound. Names are not turned into NFC (Anki does); they never clash for that reason.
- **42:** names that aren't text and Jade's own temporary files are left out as before, because Check Media doesn't touch them.
- **Speed:** only import, restore and export code changed; nothing on the study or browse path. Not benchmarked.

## Not run
Full Rust suite, whole-app Vitest, Playwright, macOS and Windows (the Apple name rule in 42 has a test that only runs there). Only the branch tip was compiled, not each commit.

## Follow-ups (not fixed here)
- Collections already restored from an SM-2 user still run with FSRS on. Whether to tell those users or switch it off is the owner's call.
- 42: Check Media keeps a badly named file when it declines the note rewrite (ANALYSIS §15). Such a file now blocks a full export with media until it is renamed by hand.
- `.apkg` export with media still skips badly named files silently; Anki stops there too (`package/media.rs:282-292`).
- `.apkg` import stamps cards with the import time; real Anki keeps the package's `mod` (seen in `old_odd.apkg`).
- `get_queued_cards` fails with NotFound when `curDeck` names a missing deck; Anki falls back to deck 1 (`decks/current.rs:17-24`).
