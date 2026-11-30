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

## Gate
See the final message for G-lines.

## Divergences found, not changed
- Anki's CSV does no first-field match for a non-empty unknown guid; Athena falls through to it.
- Anki rewrites mtime on an update with identical content; Athena skips it (`differs`).

QUIET SLOT NEEDED: 30k-note import before/after, ~5 minutes
