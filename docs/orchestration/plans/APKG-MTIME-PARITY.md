# APKG-MTIME-PARITY: plan (agent ab941bc9b0c022489 phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN APKG-MTIME-PARITY
(Read-only phase. Nothing was created, edited, built or run. Anki was not run, so the expected outcomes below come from reading its source and are to be confirmed by the real-Anki fixture in the build phase.)

## 1. Anki's rule, and where we differ

**Anki's rule.** All quotes are from `tools/parity/anki-ref/rslib/src/import_export/package/apkg/import/notes.rs`, unless another path is given.

- The match is by guid, against the map built once before the loop (`:338,347`).
- `maybe_update_existing_note` (`:416-428`) takes three branches in order:
  1. `!merge_notetypes && incoming.notetype_id != existing.notetype_id` goes to `log_conflicting` (`:417-420`).
  2. `should_update(self.update_notes, existing.mtime, incoming.mtime)` goes to `update_note` (`:421-422`).
  3. Otherwise `log_duplicate` (`:423-426`).
- `should_update` (`:521-531`) compares mtimes only. It never compares content.

| Mode | Write happens when |
|---|---|
| IfNewer | `existing < incoming` |
| Always | `existing != incoming` |
| Never | never |

- `Always` does NOT write when the mtimes are equal. It DOES write when the incoming note is older, and it then lowers the stored mtime to the incoming one.
- `update_note` (`:461-482`) takes the incoming note and sets `id = target_id`. It rewrites media refs (`munge_media`) and reads the original and the notetype. It then calls `update_note_inner_without_cards` with `mark_note_modified: true`, `update_tags: true`, `normalize_text: <config>` and `mtime: Some(incoming.mtime)`. The comment at `:467` says "Preserve the incoming note's mtime to allow imports of successive exports".
- `update_note_inner_without_cards` (`rslib/src/notes/mod.rs:481-506`) runs these steps:
  1. `canonify_note_tags`.
  2. `prepare_for_update`, which normalizes to NFC, recomputes sfld and csum, and checks the field count.
  3. `set_modified_with_mtime(usn, mtime)`, which sets `mtime = incoming` and `usn = import usn`. The import usn is `col.usn()`, which is -1 for a non-sync collection (`notes/mod.rs:225-228`).
  4. `update_note_undoable`, which saves an undo row and calls `storage.update_note`.
- That last call writes the guid, mid, mod, usn, tags, flds, sfld and csum (`storage/note/mod.rs:55-70`). It has no content-equality guard.
- No card is generated, changed or removed. Cards of existing notes are skipped later when their ord already exists.
- The log gets `log_updated(note)`, so the summary category for an identical-content bump is **updated**. That is Anki's own category. It is not "duplicate".

**Our code.** `crates/core/src/import_export/apkg/mod.rs`, in `Merger::import_notes`:

- Lines 446-459:
  ```
  let differs = existing.fields != note.fields || existing.tags != note.tags;   // :447
  if differs && is_newer(self.options.update_notes, note.mtime, existing_mtime) {   // :448
      ... update_note_only(&note) ...   // :449-453  (writes mtime = foreign, usn = PENDING)
  } else { duplicate }   // :454-458
  ```
- The write itself is already right: our `note` is a clone of the foreign note, so `update_note_only` stores the incoming mtime, and `usn = Usn::PENDING` (-1) matches Anki.
- `is_newer` is at lines 95-101.

Differences, each to be fixed:
- **D1 (the defect).** The `differs &&` guard at `:447-448`. Identical content with a newer incoming mtime (IfNewer, Always) is a duplicate for us and an update for Anki. Anki also lowers the mtime under `Always` when the target is newer.
- **D2.** `is_newer` has `Always => true` (`:97`). Anki has `Always => existing != incoming` for notes, and `IfNewer => existing < incoming`, which we already match. So under Always with an equal mtime and differing content, we write and call it "updated". Anki writes nothing and calls it "duplicate". This follows from D1: once the content guard goes, the mtime comparison must be exactly Anki's. Fix: a note-specific `should_update_note(cond, existing_mtime, incoming_mtime)` as in `notes.rs:521-531`.
- Two things I saw and will not change in this step:
  - **N1.** Notetype (`:241`) and preset (`:276`) updates use the same `is_newer`, so `Always` with equal mtimes differs from Anki there too (Anki: `notes.rs:174-178`, same `should_update`). I propose to record this in OPEN_QUESTIONS as a new difference and fix it in a small follow-up. It needs its own fixture, and the notetype write also replaces the add-on blob. Master decides.
  - **N2.** The NFC normalisation and the log preview. Anki's `update_note` normalises fields to NFC when the collection config says so. Our `update_note_only` does not, and our `duplicate` preview shows the target's fields where Anki's `log_duplicate` shows the incoming note's. Both are presentation or edge differences, outside the mtime defect. They go into the report as follow-ups.

## 2. What the write means for us

- The write already sits inside `col.transact(Op::Import, …)` (`apkg/mod.rs:51`). One import is one undo entry.
- `update_note_only` → `put_note` → `put_row` records a `RowChange` (`storage/rows.rs:194-207`). `record` skips only when before equals after (`:275-277`). An mtime bump always changes the row, so it is always recorded.
- An import that only bumps note mtimes therefore gives `OpOutput { op: Op::Import, changes: { notes, browser_table, note_text, mtime } }`:
  - `cards`, `study_queues`, `tags`, `decks` and `notetypes` are all false (`undo/mod.rs:278-318`).
  - Undo restores each note's old mtime and usn, because the before-images are replayed.
  - If nothing is written (all duplicates), the change set is empty and `transact` pushes no undo entry (`undo/mod.rs:69-77`). That matches "nothing changed".
- Summary: ImportLog `updated` counts those notes (`found_notes` is unchanged). They are no longer in `duplicate`. This is Anki's category, which the fixture records and the replay compares.
- Sync consequence, the same as Anki's: the bumped note has `usn = -1` and a new mtime, so the next sync uploads it. The owner chose this ("imports match Anki fully"), and the earlier "no sync churn" argument is overruled.
- The fixture also captures Anki's `ImportResponse.changes` (note, card, tag, deck, notetype flags) for the mtime-bump case. I will compare the flags that have a counterpart in `OpChanges`. A flag that Anki sets and we don't (or the reverse) is recorded as a departure in the report, not hidden.

## 3. Red test first and the real-Anki fixture

**Generator.** `tools/parity/gen_apkg_mtime.py <out_dir>` uses the real `anki` package, like `gen_dup_guid.py`.
- Source: one Basic note with a fixed guid, one tag, mod fixed by SQL to S = 1_795_600_000, exported as an `.apkg`.
- For each case:
  1. A fresh target collection (stock notetypes stripped, as in `gen_dup_guid.py`).
  2. Import the package so the note exists with identical content.
  3. Set the target note's `mod` to T by SQL, and its usn to 7. The usn is there to prove a write rewrites it to -1, and that no write leaves it at 7.
  4. For the "differs" cases, also edit a field.
  5. Re-import the package with `update_notes` set to the mode.
  6. Record the log counts, the note row (guid, flds, tags, mod, usn), the card count and `resp.changes`.
- Matrix of 18 cases: target T in {older: S-100, equal: S, newer: S+100} × mode in {IfNewer, Always, Never} × content in {identical, differs}.
- Extra cases:
  - `twice`: import the same package twice with defaults, and with Always. This is the G3 idempotence case.
  - `tagsOnly`: only the tags differ, with an older target.
- Expected outcomes from Anki's source. The build confirms them, and the fixture is the truth.

| Case | Anki |
|---|---|
| identical, target older, IfNewer or Always | updated; mod = S, usn = -1 |
| identical, target equal, any mode | duplicate; row untouched (usn stays 7) |
| identical, target newer, IfNewer | duplicate |
| identical, target newer, Always | updated; mod goes back to S |
| differs, target equal, Always | **duplicate** (D2) |
| Never, any | duplicate |

**Fixture files.**
- `crates/testkit/fixtures/parity/apkg_mtime.json`, at top level with `"kind": "apkg_mtime"`, because G2 enumerates top-level `*.json` and needs a `target/parity/summary/apkg_mtime.txt` line for each.
- `crates/testkit/fixtures/parity/packages/apkg_mtime.apkg`.

**Replay in the testkit.** `crates/testkit/tests/parity/apkg_mtime.rs`, using only the public API.
- Per case: a file-backed collection (media needs a folder), with a `FixedClock` set to T.
- Import the package, then reach "identical content, mtime T" with two `update_note` edits (away and back) at that clock. Public `update_note` stamps the clock time. For "differs" cases, edit once.
- Re-import with the mode.
- Compare the counts, the note snapshot (mod, tags, fields) and the comparable `OpChanges` flags with `diff`, via `Report`. `finish("apkg_mtime")` writes the G2 summary line. The usn column cannot be set through the public API, so it is covered by the core test below.
- Registration, written to avoid the conflict with CSV-GUID-PARITY (`f17731d1`), which adds `mod csv_guid;` after `mod content;` and appends its `#[test]` at the end of `main.rs`:
  - I put `mod apkg_mtime;` above `mod content;`.
  - I insert my `#[test] fn apkg_mtime()` above `fn packages` (not at end of file).
  - Both hunks are separated from CSV's by unchanged lines, so git should merge them cleanly.
  - `main.rs` is the only shared file. The CSV branch also touches `import_export/text/` and `docs/orchestration/notes/interop-parity.md`. If a conflict does appear, I resolve it by keeping both sides.
  - The notes file is the likelier conflict (both append). The master resolves it by keeping both.
  - If the CSV branch merges first, I rebase onto main. If mine merges first, nothing changes for them.
- To reuse the file-backed collection builder in `packages.rs` I make it `pub(super)` (1 line). If that is unwelcome, I copy the 10 lines.

**Core unit test.** `apkg_mtime_matches_real_anki` in `crates/core/src/import_export/apkg/tests.rs`, over the same `apkg_mtime.json`. It sets mod and usn by SQL (`col.storage.db()`, as the existing `set_note` helper does) and covers the usn assertions.

**Red-green-revert proof.**
1. The two new tests are red on base: identical+older (IfNewer, Always), identical+newer-target (Always), and differs+equal (Always).
2. Apply the fix and see them green.
3. Revert the fix and see them red again.
4. Restore the fix.

Also checked: A-Q6. `foreign/validate.rs:126-127` already rejects note mtime and usn outside ±(2⁵³−1) at read time, before the merger sees them. I add one test that an out-of-range mtime on a matching guid still aborts the import with `idOutOfRange`, with nothing written.

## 4. Existing tests that pin the skip

- By reading, I found **no test that pins the skip**. All the existing re-import tests use equal mtimes, which stay "duplicate" in every mode under Anki's rule:
  - `importing_twice_is_idempotent` (`apkg/tests.rs:141-160`): equal mtimes, expects (new 0, updated 0, duplicate 5). Unchanged, and the comment "Anki: new 0, updated 0, duplicate 5" stays true.
  - `update_if_newer_always_never` (`:200-235`): its Always step has differing content and an older package mtime. `existing != incoming` holds, so it is still updated. Unchanged.
  - The `dup_guid` tests (`:455` onward and neighbours): differing content, older target, so still updated. Unchanged.
  - The re-import checks in `other_tests.rs:148`, `export/io_tests.rs:227` and the data-safety tests import our own export back, with equal mtimes. Unchanged.
- The build phase runs `cargo nextest run -p athena-core import_export` and the testkit parity binary. If any test turns out to pin the skip, I list it (before and after) in the report and re-pin it to Anki's behaviour. I will not skip, delete or weaken any test.
- **G3 (import twice).** After the fix, importing the same package twice leaves the same note state and the log (new 0, updated 0, duplicate N). Anki does the same, because equal mtimes never satisfy `existing < incoming` or `existing != incoming`. The `twice` fixture case proves it for IfNewer and Always.
- The case that is no longer a no-op is a package that is newer than the target but identical in content (for example, the same deck re-exported after a sync-only mtime bump). Anki bumps the mtime there and we now do too. That is the intended parity.

## 5. Wording for the master to apply at integration

**ANKI_ANALYSIS §20.2.** Add after the GUID-map paragraph:

> **Update rule for a matched note (apkg; verified with real Anki 26.09.4, APKG-MTIME-PARITY).** The decision uses mtimes only, never content (`rslib/src/import_export/package/apkg/import/notes.rs:416-428`, `should_update` `:521-531`): IfNewer writes when `existing < incoming`, Always writes when `existing != incoming` (so an equal mtime is a duplicate, and an older incoming note lowers the stored mtime), Never never writes. A write calls `update_note_inner_without_cards` with `mtime: Some(incoming)` (`:461-482`, `notes/mod.rs:481-506`): tags canonified, derived columns recomputed, `mtime` = the incoming note's, `usn` = the import's (-1). It happens even when the content is identical, and the note is logged **updated**; no card is touched. Athena matches it (`apkg/mod.rs`, `should_update_note`); an import that only bumps mtimes reports `OpChanges{notes, browser_table, note_text, mtime}`, makes one `Op::Import` undo entry, and the bumped notes sync on the next sync. Fixture: `crates/testkit/fixtures/parity/apkg_mtime.json` (`tools/parity/gen_apkg_mtime.py`), replayed by `tests/parity/apkg_mtime.rs` and the core test `apkg_mtime_matches_real_anki`. Notetype and preset updates still use "Always = true" (see OPEN_QUESTIONS).

**OPEN_QUESTIONS line 121.** Replace item (2) with:

> (2) DONE in APKG-MTIME-PARITY (owner A-APKG-MTIME): an .apkg update with identical content writes the incoming note's mtime and usn as Anki does; Athena's skip is removed. **New, open:** `Always` for notetype and preset updates writes even when the mtimes are equal, where Anki writes only when they differ (`notes.rs:174-178`, `521-531`); Athena's note update also does not NFC-normalise fields and its `duplicate` preview shows the target's text where Anki shows the incoming one. **Decision taken (interim):** leave them; owner to say if a follow-up step is wanted.

Item (1) is already settled by CSV-GUID-PARITY, so the master should tick it there.

The interop-parity notes line "Anki rewrites mtime on an identical-content update; Athena skips (`differs`)" is replaced at integration (I update my notes file in the build, but both branches append there).

## Files
- `crates/core/src/import_export/apkg/mod.rs`: remove the `differs` guard; add `should_update_note` (Anki's three-mode rule); `is_newer` stays for notetype/preset. Doc comment cites `notes.rs:416-428,461-482`.
- `crates/core/src/import_export/apkg/tests.rs`: `apkg_mtime_matches_real_anki` (fixture-driven, SQL for mod/usn), the A-Q6 test, and an undo test. The undo test checks that after an mtime-only import `changes.notes` is true, `cards` and `study_queues` are false, and `undo()` restores mod and usn.
- `tools/parity/gen_apkg_mtime.py`: new, the real-Anki fixture generator.
- `crates/testkit/fixtures/parity/apkg_mtime.json` and `packages/apkg_mtime.apkg`: generated.
- `crates/testkit/tests/parity/apkg_mtime.rs`: new, the replay and G2 summary.
- `crates/testkit/tests/parity/main.rs`: `mod` line plus `#[test]` (placed as above).
- `crates/testkit/tests/parity/packages.rs`: possibly one `pub(super)` for the collection builder.
- Report and `docs/orchestration/notes/interop-parity.md`. The docs wording above goes in the report for the master.

## Owner answers applied
- **A-APKG-MTIME (2):** this step. It overrules "keep Athena's skip".
- **A-NEXTPOS-IMPORT:** "as close as possible… seamless". It sets the bar that the whole update rule matches, including `Always` with an equal mtime (D2), and not only the headline defect. Imports still never touch `nextPos`.
- **A-Q6:** a test that mtime and usn out of range on a matching guid abort cleanly.
- **A-ANKI-REF:** all Anki quotes come from the local `tools/parity/anki-ref/`, with no network.
- **A-NAME-JADE:** the build adds no new `athena-*` names. New file and test names are neutral (`apkg_mtime`). Existing `athena-core` and `athena-testkit` paths stay until JADE-RENAME.

## Contracts, CCRs, dependencies
None. No public signature changes (`ImportLog`, `ImportAnkiPackageOptions` and `OpChanges` are unchanged), no manifest edits, no new dependency. The generator needs the `anki` Python package, which is already in `tools/parity/requirements.txt` and importable here.

## Risks and questions for the master
1. D2 (Always + equal mtime = duplicate) is a behaviour change beyond the headline defect. I include it because the owner asked for "match Anki fully" and the two share one comparison. Say if you want it split.
2. Should N1 (notetype and preset `Always`) be a follow-up step? I propose yes, and not in this one.
3. The fixture is the truth, and my table in §3 comes from reading the source. If real Anki surprises me (for example a flag in `resp.changes`), I record it as a departure or fix the plan, and say so in the report.
4. Registration conflict with CSV-GUID-PARITY: handled as above. If you merge CSV first I rebase. If you merge mine first the CSV branch needs the same one-line resolution.
5. Core unit test and testkit replay both read the same json. Core tests cannot use testkit, so a few helper lines are duplicated on purpose (the CSV-GUID-PARITY pattern, with the G2 line coming from the testkit replay this time).

## Size
About 420 changed lines, excluding generated fixtures (the .apkg and about 600 lines of json):
- Fix: about 30.
- Generator: about 150.
- Replay: about 150.
- Core tests: about 90.
No split needed.

Effort: medium-high. The change is small but parity-sensitive, and it needs the real-Anki run to confirm the table.

## Master's answers (PLAN-OK, 2026-11-30)
Checked myself: anki-ref `apkg/import/notes.rs:521-531` (`IfNewer: existing < incoming`, `Always: existing != incoming`, `Never: false`) against our `apkg/mod.rs:447-448` (the `differs &&` guard) and `:95-101` (`Always => true`).
1. D1 and D2 together: approved. The owner's answer is "imports match Anki fully", and both are one comparison.
2. N1 (notetype and preset `Always` with equal mtimes) is a follow-up step, APKG-ALWAYS-NOTETYPE (interop-parity), queued by the master. N2 (NFC on update; the duplicate preview) goes in the report as follow-ups with the anki-ref lines.
3. `pub(super)` on the collection builder in `packages.rs`: fine.
4. The fixture is the truth. If real Anki disagrees with the table in §3, follow Anki, and say so in the report.
5. Generating the fixture runs real Anki: do it in a quiet moment (if `uptime` shows a 1-minute load above 3, end the turn with "PARTIAL: QUIET SLOT NEEDED" and wait for "quiet slot: go"). Two runs must be byte-identical.
6. The docs wording comes in the report; the master applies ANKI_ANALYSIS §20.2 and OPEN_QUESTIONS at integration.
7. CSV-GUID-PARITY merges first (it is approved and goes into the next batch), so cut your branch from main after that batch if it has landed, or expect to merge main in.
8. Build: fresh agent, effort high, skills test-scenarios and domain-modeling.
