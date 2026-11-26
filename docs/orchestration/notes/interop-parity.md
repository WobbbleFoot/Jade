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

## P05.06a (parity generator)
- `tools/parity/generate.py <out> [kinds...]` writes `crates/testkit/fixtures/parity/*.json` + `packages/`. Fixed GUIDs, note ids 1001.., card ids nid*100+ord. Relative dues (`*DaysFromToday`, `*SecsFromNow`, `*Raw`).
- anki 26.09.4 is installed system-wide (`/usr/lib/python3.14/site-packages`); run with `python3 -I` from outside a dir containing `types.py`.
- `ANKI_TEST_MODE` is not read by 26.09.4: fixtures include fuzz (seeded by fixed card id).
- `export_collection_package` closes the collection: `col.reopen()` after.
- P08.02 branch's `tools/parity/import_fixtures.py` + `fixtures/apkg/` overlap with `packages` kind; consolidate when both are merged.
