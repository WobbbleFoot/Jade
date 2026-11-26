# Notes — interop-parity

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Package reader: `crates/core/src/import_export/package/` (`PackageReader::open` → `version()`, `extract_collection()` → `TempFile` deleted on drop, `media_entries()`, `read_media()`/`copy_media()`). Errors are `ImportFailed` with `details.reason`.
- Protos are hand-written prost structs (`package/proto.rs`); `crates/core/proto/anki_interop.proto` is the reference copy. No prost-build (would need build.rs + protoc + manifest change).
- Test package writer lives in `package/test_writer.rs` (cfg(test)); move to testkit when P08.04 needs a real writer.

## Gotchas
- Media map name check in the reader is safety-only (no separators, `.`, `..`, NUL). P08.03 must still run `media::files::normalize_filename` (NFD names from macOS exports) and rewrite references for renamed files.
- `legacy_zip_filename` (tag 255) overrides the zip entry index for Latest media.

## Ideas for later steps
- P08.02: add Notetype.Config / Field.Config / Template.Config / Deck.Common / KindContainer / DeckConfig.Config to proto.rs + reference proto, golden bytes from the P05.06a harness.
- P05.06 fixtures should include real Anki-exported .apkg of all 3 versions to replace hand-crafted test packages.

## P08.06 (CSV/TSV)
- Code: `import_export/text/` (`parse.rs` = header/records/writer, `mod.rs` = metadata/import/export). Hand-written CSV parser (no `csv` crate; manifest edit not allowed).
- CsvMetadata column numbers are 1-based (Anki directives). `field_columns` is ignored when a notetype column is set (positional over non-special columns per row).
- `#match scope` and header `#deck` name for a missing deck are not in CsvMetadata; import re-reads the header for them (CCR candidate: add `match_scope`, `deck_name`).
- Anki log semantics (checked with anki 26.09.4): first-field Update changed → first_field_match, unchanged → duplicate; Preserve → first_field_match (existing id); Duplicate → added + first_field_match; GUID Update → updated/duplicate; GUID other notetype → conflicting. Rows only match notes that existed before the import.
- Export quoting: fields containing delimiter, `"`, CR, LF or `#` are quoted.
- Probe scripts for anki behaviour: run `python -I probe.py file.txt` with `from anki.collection import Collection` (system site-packages has anki 26.09.4).
