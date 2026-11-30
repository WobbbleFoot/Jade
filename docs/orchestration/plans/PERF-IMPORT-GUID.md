# PERF-IMPORT-GUID — plan (interop-parity, a7305e5c637eb2e56, 2026-11-30) — PLAN-OK with changes

## Finding
- **.apkg:** `import_export/apkg/mod.rs:427` calls `note_id_by_guid` (`:572-581`, `SELECT id FROM notes WHERE guid = ?1`) for every incoming note.
- **CSV:** `text/mod.rs:618` has the same pattern.
- **Anki** (`tools/parity/anki-ref/`):
  - apkg: `rslib/src/import_export/package/apkg/import/notes.rs:338` builds `note_guid_map()` once, from `rslib/src/storage/note/mod.rs:358-363` (`SELECT guid, id, mod, mid FROM notes` into a HashMap). Lookups happen at `:347`; the map is never updated during the import.
  - CSV: `rslib/src/import_export/text/import.rs:205` builds `all_notes_by_guid()` once; the lookup is at `:331`.

## Design
- A private `note_guid_map()` in import_export, built once per import (apkg and CSV) and kept in the job state; each lookup becomes `map.get(guid)`.
- The update logic is identical: fetch the note when its fields must be compared. Keep the `existing.notetype_id != notetype_id` merge check.
- `note_id_by_guid` stays for tests (cfg(test) if clippy allows).

## Behaviour changes, toward Anki (RULE area)
- Two notes with the same new guid in one package: both are added, as Anki does with its frozen map. Today the second merges into the first. The same applies to CSV.
- A guid duplicated in the target collection: the last row in id order wins (`ORDER BY id`), matching Anki's rowid scan into a HashMap.

## Tests first
- **apkg:** duplicate guid in one package; the same with that guid already in the target collection.
- **CSV:** duplicate guid.
- **Lookup-count pin:** a cfg(test) thread-local counter. Importing 200 notes builds the map once and calls the old per-note helper 0 times. No rusqlite `trace` and no manifest change.
- **Unchanged:** G2 parity fixtures replay as before; the import data_safety tests pass; `just parity` shows no difference before and after.

## Proof
- Before/after times for the 3 import fuzz tests.
- 30k-note import before and after (audit: 52.2 s → 9.4 s, budget 20 s), on a QUIET SLOT, ~5 min.

## Size
- About 120 lines plus tests.
- Paths: `crates/core/src/import_export/{apkg,text}/` and tests.

## Master's answers and changes (PLAN-OK)
1. **"Last wins" for duplicate guids in the target: confirmed,** with `ORDER BY id` making Anki's rowid order explicit. Put a comment there that quotes Anki's lines.
2. **The thread-local counter pin is accepted.** No `trace` feature, no CCR.
3. **Real-Anki check for the behaviour change**, because it's a RULE area:
   - If `python3 -I -c "import anki"` works locally (it is pinned in `tools/parity/requirements.txt`; CI installs it for G2), generate the expected outcome once with real Anki: a package with two notes sharing a guid, imported into a fresh collection and into one that already has the guid. Commit it as a parity fixture through the existing generator pattern.
   - If anki isn't importable, use Rust-side tests checked against Anki's notes.rs tests (`:716-800`), and say so in the report.
4. **Update docs/ANKI_ANALYSIS.md** (import section) with the duplicate-guid behaviour you confirmed, quoting Anki's paths and lines, in the same commit (CLAUDE.md hard rule).
5. **Machine:** the build waits until the WARMUP-SCREENS proof slot ends (07:45Z). Don't start compiling before the build dispatch says so.
