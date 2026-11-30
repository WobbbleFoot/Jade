# PERF-IMPORT-GUID report (interop-parity)

Status: PARTIAL, waiting for the quiet slot (30k-note import timing). Commit 7350dc9 on `agent/interop-parity/PERF-IMPORT-GUID`.

## What changed
- `Collection::note_guid_map()` (`import_export/apkg/mod.rs`): guid -> {id, mtime, notetype} read once, `ORDER BY id` (comment quotes Anki `storage/note/mod.rs:358-363`). Used by `import_notes` (apkg) and `CsvImporter` (text). The map is frozen, as in Anki.
- apkg update decision uses the map's frozen mtime and notetype (Anki `maybe_update_existing_note`), so a second package note with the same guid is judged against the target as it was before the import.
- `note_id_by_guid` is `#[cfg(test)]` now.
- Behaviour, toward Anki: two package (or CSV) rows with one new guid are both added; a guid duplicated in the target resolves to the highest id.
- Real Anki 26.09.4 imports locally. `tools/parity/gen_dup_guid.py` generated `crates/testkit/fixtures/parity/packages/dup_guid.{apkg,json}`: fresh target (3 new), one target note (new 1, updated 2, final text "second"), two target notes (updated 2, duplicate 1, the highest id takes the text), and CSV. Rust tests replay and match.
- `docs/ANKI_ANALYSIS.md` section 20.2 updated with the quotes and the two divergences left alone.

## Tests (written alongside; I did not run a red phase on the old code)
- apkg: fresh / oneInTarget / twoInTarget against the real-Anki json; counter pin (200 notes: 1 map, 0 point lookups).
- CSV: duplicate guid (both added, then the last id updated); counter pin.
- `just check-fast`: 1012 passed. `just parity`: 12/12 passed. Data-safety import tests green. G2 fixtures unchanged (parity `packages` passes).
- 3 import fuzz tests (before, after), under load from other builds so noisy: csv 0.35 s / 0.17 s, corrupt-inner 3.39 s / 0.79 s, never-panics 4.59 s / 1.48 s; a rerun after gave 0.42 / 1.34 / 3.62 s. The inputs are tiny, so treat these as no measurable change.

## Red proof
Base importer files (`git checkout a49ec9b -- apkg/mod.rs text/mod.rs`) plus a small uncommitted shim (a cfg(test) `probe` module, and `note_id_by_guid` bumping the point-lookup counter), because the tests reference `probe`, which the base lacks. Result: 6 run, 0 passed, 6 failed:
- `two_package_notes_with_one_new_guid_are_both_added_like_anki`: `tests.rs:376` new count left 2, right 3 (the second note merged into the first).
- `one_target_note_with_the_guid_takes_both_package_notes_like_anki` and `guid_duplicated_in_the_target_resolves_to_the_highest_id_like_anki`: panic in setup, "index out of bounds: the len is 1 but the index is 1" (`tests.rs:442`, `:465`): the first import left one dup-guid note, not two.
- `duplicate_guids_follow_anki_frozen_map` (CSV): `text/tests.rs:340` new count left 1, right 2.
- `guid_map_is_built_once_per_csv_import`: `text/tests.rs:362` maps built left 0, right 1.
- `guid_map_is_built_once_and_notes_are_never_looked_up_one_by_one` (apkg): `tests.rs:509` maps built left 0, right 1 (the 200 point lookups would fail the next assert).

After `git checkout HEAD -- <the two files>`: the same 6 tests, 6 passed. `git status` clean (shim discarded, never committed).

## Generator
`tools/parity/gen_dup_guid.py` follows the existing pattern: the `anki` package pinned in `tools/parity/requirements.txt` (26.09.4, the installed version), run as `ANKI_TEST_MODE=1 python3 -I tools/parity/gen_dup_guid.py <out_dir>`. Reproducible: a second run into a scratch directory gave a `dup_guid.json` identical to the committed one (the `.apkg` embeds timestamps, as with the other packages).

## Gate
See the final message for G-lines.

## Divergences found, not changed
- Anki's CSV does no first-field match for a non-empty unknown guid; Athena falls through to it.
- Anki rewrites mtime on an update with identical content; Athena skips it (`differs`).

QUIET SLOT NEEDED: 30k-note import before/after, ~5 minutes
