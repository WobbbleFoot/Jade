# Report APKG-MTIME-PARITY — an .apkg update decides on mtimes only and writes the incoming mtime and usn, as Anki does
**Agent:** interop-parity · **Branch:** agent/interop-parity/APKG-MTIME-PARITY · **Head:** the commit that adds this report (code head `492ca21a`) · **Base:** main@d96fe704
**Status:** DONE

## Summary
- Fix in `crates/core/src/import_export/apkg/mod.rs`: the `differs &&` guard is gone (D1) and notes use a new `should_update_note` with Anki's three-mode rule (D2): IfNewer `existing < incoming`, Always `existing != incoming`, Never never (`anki-ref/rslib/src/import_export/package/apkg/import/notes.rs:416-428, 461-482, 521-531`). `is_newer` stays for notetypes and presets (N1, follow-up).
- Real-Anki generator `tools/parity/gen_apkg_mtime.py` (anki 26.09.4) and fixture `crates/testkit/fixtures/parity/apkg_mtime.json` + `packages/apkg_mtime.apkg`: 21 scenarios (3 modes x target older/equal/newer x identical/differs = 18, tags-only, import twice for IfNewer and Always).
- Two tests, both written first and red on the unfixed code (4 scenarios each): core `crates/core/src/import_export/apkg/mtime_tests.rs` (reads and sets `mod` and `usn` by SQL, compares log counts, row, card count and every `OpChanges` flag) and the testkit replay `crates/testkit/tests/parity/apkg_mtime.rs` (public API only; G2 kind `apkg_mtime`).
- Also in `mtime_tests.rs`: an undo test (an mtime-only import is one `Op::Import` entry, flags `notes, note_text, mtime, browser_table`, no `cards`/`study_queues`; undo restores mod 5 and usn 7) and the A-Q6 test (a matching guid with an out-of-range mtime aborts with `idOutOfRange` and writes nothing).
- "Done when": D1 and D2 together ✔ (`apkg_mtime_matches_real_anki` 21/21, replay `apkg_mtime REPLAYED 21/21`); fixture is Anki's output ✔; `importing_twice_is_idempotent` and `update_if_newer_always_never` unchanged and green ✔; revert-red ✔ (below).
- Quick gates: `G0 PASS — rust (339s)` · `G1 PASS — rust 1068 (28s)` · `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)` · `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (369s)`.
- Merge-level G2 (`--only G2`): `G2 PASS — parity: 13 kinds replayed, 0 pending; export check OK (latest+legacy, scratch deck) (15s)` (was 12 kinds); `apkg_mtime REPLAYED 21/21` is in the per-kind list (`target/parity/summary/apkg_mtime.txt`, printed by `tools/gates/g02-parity.sh`). `just parity`: 14/14 passed. `just check-fast`: OK, 1068 passed, 2 skipped.

## Red-green-revert proof (Proven, with output)
- Red on the unfixed code (commit `a9c6a9c0`, tests only), `cargo nextest run -p athena-core mtime_tests`: 3 run, 1 passed, 2 failed. `apkg_mtime_matches_real_anki`: `4 scenario(s) differ from Anki 26.09.4`: `IfNewer/identical/target-older` (ours duplicate 1, updated 0, mod 1795599900, usn 7; Anki updated 1, mod 1795600000, usn -1, flags `note, note_text, mtime, browser_table`), `Always/identical/target-older` (same), `Always/identical/target-newer` (ours keeps mod 1795600100; Anki lowers it to 1795600000), `Always/differs/target-equal` (ours updated 1 and overwrote "target back"; Anki duplicate 1, field untouched, usn 7). `an_mtime_only_import_is_one_undo_entry_...`: `assertion left == right failed, left: 0, right: 1` (`mtime_tests.rs:144`, updated count). The A-Q6 test passed on base: it pins the guard that already exists (a pin, not a red test).
- Same four scenarios red in the testkit replay: `apkg_mtime: 4 of 21 scenarios differ from Anki 26.09.4` (`$.updated: ours 0, anki 1`, `$.note.mod: ours 1795599900, anki 1795600000`, ...).
- Green with the fix (`492ca21a`): core `import_export` 124/124, parity binary 14/14.
- Revert: `git checkout HEAD -- apkg/mod.rs` while the fix was still uncommitted (HEAD was the red commit, so the unfixed file came back): the same 2 core tests and the replay failed again with the same 4 scenarios (`4 scenario(s) differ`, `4 of 21 scenarios differ`). Fix restored (`cmp` of the saved copy), `cargo fmt --check` clean, then committed.

## Where real Anki differs from the plan's table
The table in the plan (section 3) held in every row: identical + older target updates (IfNewer, Always) with mod = S, usn -1; equal is a duplicate in every mode and usn stays 7; identical + newer target is a duplicate under IfNewer and an update under Always that lowers mod back to S; differs + equal under Always is a duplicate (D2); Never never writes. Differences found (all about the fixture, none about the rule):
1. **Config flags.** Anki saves the import options in the collection config (`apkg/import/mod.rs:62-66`), so the first import with Always or Never reports `config`, `browser_sidebar`, `browser_table`, `mtime` even when no note is written. The generator runs the setup import with the same mode, so the compared import shows only the note writes. Athena does not persist import options through `set_config` in this path; if the owner wants the options remembered, that is its own step.
2. **`browser_sidebar`** has no counterpart in our `OpChanges`; compared as false (Anki leaves it false in every scenario of the fixture).
3. **Anki's flags for an mtime-only bump** are `note, note_text, mtime, browser_table`, no `card`, `tag`, `deck`, `study_queues`: exactly what ours reports now, no departure.
4. **The `.apkg` is not byte-reproducible**, the JSON is (two runs, `cmp` identical). The package differs in zip entry timestamps, the wall-clock notetype id and `col.mod/scm`, and the dummy `collection.anki2` Anki writes carries a random guid and time-based ids. This holds for every package fixture. I did not post-process the zip (would mean re-writing the dummy collection); the JSON does not depend on the volatile bytes. So: regenerate the `.apkg` and the JSON together, never one alone. The load was above 3 (4 to 28) throughout; it did not cause a differing or timed-out run.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| core `mtime_tests::apkg_mtime_matches_real_anki` | 21 scenarios equal Anki 26.09.4: log counts, fields, tags, mod, usn, card count, all 12 flags | ANALYSIS §20.2, A-APKG-MTIME |
| testkit `parity apkg_mtime` (G2) | the same file through the public API, summary line `apkg_mtime REPLAYED 21/21` | G2 |
| core `an_mtime_only_import_is_one_undo_entry_that_restores_mtime_and_usn` | one `Op::Import`, no card/queue change, undo restores mod and usn | ARCH undo |
| core `a_matching_note_with_an_out_of_range_mtime_aborts_and_writes_nothing` | A-Q6 for a guid that matches (a pin: green before and after) | A-Q6 |

Existing tests re-pinned: none. No existing test pinned the skip: `importing_twice_is_idempotent` (equal mtimes: new 0, updated 0, duplicate 5), `update_if_newer_always_never`, the dup_guid tests and the export round-trips all stayed green unchanged (check-fast 1068 passed).

## Decisions & assumptions
Owner answers applied: A-APKG-MTIME (2) (the skip removed; update writes the incoming mtime and usn, in `should_update_note`); A-NEXTPOS-IMPORT ("as close as possible", D2 included; imports still never touch `nextPos`); A-Q6 (test above); A-ANKI-REF (every quote from `tools/parity/anki-ref/`, no network); A-NAME-JADE (no new `athena-*` names; files are `apkg_mtime`, `mtime_tests`).
Skills loaded: test-scenarios, domain-modeling, ponytail, verification-before-completion, tdd, coding-guidelines, m06-error-handling, m13-domain-error, codebase-design, red-green-proof, ponytail-review.
1. The replay compares everything except `usn` (the public API cannot set it); the core test pins it. Candidate for OPEN_QUESTIONS: none.
2. The replay's "identical content, mtime T" is built with two `update_note` edits at a `FixedClock` set to T (an unchanged save writes nothing).
3. `packages.rs`: `Scratch`, `package_path`, `SOURCE_CRT` are `pub(super)` and `fresh` now calls the new `fresh_at(dir, clock)` (as the master allowed).
4. `main.rs`: `mod apkg_mtime;` is above `mod content;` and `#[test] fn apkg_mtime` is above `fn packages`, so CSV-GUID-PARITY's hunks (after `mod content;`, end of file) should not collide. Not merge-tested, since that branch is not on main.
5. Sandbox: a heredoc append to a file in the worktree was refused ("too complex"); I used the Write tool instead (not a bypass). The shared scratchpad is shared with other agents: a file of mine (`edit1.py`) was overwritten by another agent's script; I never ran theirs.

## Requests to master
- **ANKI_ANALYSIS §20.2**, add after the GUID-map paragraph:
  > **Update rule for a matched note (apkg; verified with real Anki 26.09.4, APKG-MTIME-PARITY).** The decision uses mtimes only, never content (`rslib/src/import_export/package/apkg/import/notes.rs:416-428`, `should_update` `:521-531`): IfNewer writes when `existing < incoming`, Always when `existing != incoming` (an equal mtime is a duplicate, and an older incoming note lowers the stored mtime), Never never. A write calls `update_note_inner_without_cards` with `mtime: Some(incoming)` (`:461-482`, `notes/mod.rs:481-506`): tags canonified, derived columns recomputed, `mtime` = the incoming note's, `usn` = the import's (-1). It happens even when the content is identical, and the note is logged **updated**; no card is touched. Importing the same package twice is a no-op (equal mtimes). Athena matches it (`apkg/mod.rs`, `should_update_note`); an import that only bumps mtimes reports `OpChanges{notes, browser_table, note_text, mtime}`, is one `Op::Import` undo entry, and the bumped notes sync on the next sync. Anki also stores the import options in the collection config (`apkg/import/mod.rs:62-66`); Athena does not (not a note-data difference). Fixture: `crates/testkit/fixtures/parity/apkg_mtime.json` (`tools/parity/gen_apkg_mtime.py`), replayed by `tests/parity/apkg_mtime.rs` and `mtime_tests::apkg_mtime_matches_real_anki`. Notetype and preset updates still use "Always = true" (see OPEN_QUESTIONS).
- **OPEN_QUESTIONS line 121**, replace item (2) with:
  > (2) DONE in APKG-MTIME-PARITY (owner A-APKG-MTIME): an .apkg update with identical content writes the incoming note's mtime and usn as Anki does; Athena's skip is removed. **New, open:** `Always` for notetype and preset updates writes even when the mtimes are equal, where Anki writes only when they differ (`notes.rs:174-178`, `521-531`) — follow-up APKG-ALWAYS-NOTETYPE. Also open (N2): Athena's note update does not NFC-normalise fields (Anki: `normalize_text: self.normalize_notes`, `notes.rs:461-482`), and its `duplicate` log preview shows the target's text where Anki's `log_duplicate(incoming, ...)` shows the incoming note's (`notes.rs:62-67`, `:423-426`). **Decision taken (interim):** leave them; owner to say if a follow-up is wanted. Item (1) is settled by CSV-GUID-PARITY; tick it there.
- Interop-parity notes: both branches append to `docs/orchestration/notes/interop-parity.md`; keep both sides on conflict.
- Follow-ups: APKG-ALWAYS-NOTETYPE (N1, already queued by the master); N2 (above) if the owner wants it; optionally a step to make package fixtures reproducible (post-process the zip) if "byte-identical packages" matters.
- Dependencies: none. CCRs: none. Cross-path edits: none.

## Risks noticed
- Sync churn, as decided by the owner: a package newer than the target but identical now rewrites the note (usn -1, new mtime) and it uploads on the next sync.
- Whoever merges CSV-GUID-PARITY second: `main.rs` and the notes file are the only shared files.

## Self-review (ponytail-review)
Nothing to fix. The fix is one function plus one removed guard. The only duplication, a few SQL helpers between the core test and the replay, is deliberate (core tests cannot use testkit).
Not checked: the merge with CSV-GUID-PARITY (not on main); a release-profile or large-import timing (the change adds no per-note work).
