# Notes — interop-parity

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Package reader: `crates/core/src/import_export/package/` (`PackageReader::open` → `version()`, `extract_collection()` → `TempFile` deleted on drop, `media_entries()`, `read_media()`/`copy_media()`). Errors are `ImportFailed` with `details.reason`.
- Protos are hand-written prost structs (`package/proto.rs`); `crates/core/proto/anki_interop.proto` is the reference copy. No prost-build (would need build.rs + protoc + manifest change).
- Test package writer lives in `package/test_writer.rs` (cfg(test)); move to testkit when P08.04 needs a real writer.

- Foreign collection reader: `import_export/foreign/` → `ImportSet::read_package(&mut reader)` (foreign ids, foreign crt). Enum int mappers shared in `foreign/mod.rs` (schema-11 ints == proto numbers, except legacy `new.order`).
- Real Anki is installed system-wide: `python3 -I` can import `anki` (26.09.4). Dump descriptors for field numbers instead of guessing (P08.02 used `target/p0802/dump.py`, recreate if needed). Fixtures: `python3 -I tools/parity/import_fixtures.py crates/testkit/fixtures/apkg` (regenerate all 3 files together).
- Gates: write the log to `target/`, read the WHOLE file; never pipe through tail (P08.01 miss).

## Gotchas
- Anki's exporter omits note types without notes; whole-collection export still includes all decks/presets.
- The worktree sandbox rejects `cd /tmp/... && python` compound commands; keep scripts under `target/`.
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

## P05.06b (parity replay)
- Harness: `crates/testkit/tests/parity/` (main.rs = one test per kind; support.rs = load/diff/summary; scheduler.rs; manual.rs). Summary lines go to `target/parity/summary/<kind>.txt`; G2 prints them.
- To enable a kind: replace its `support::pending(..)` with a replay fn ending in `report.finish(kind)`.
- Pending: renders/cardgen/search (P02.06 stock note types), queue_order (P05.04), deck_counts (P05.05), filtered (P12.01), packages (after P08.03 + import_fixtures retirement).
- G2 path gotcha: pass file paths (crates/testkit/...), not bare `crates/testkit`.

## PARITY-LB
- `load_balancer` kind: fuzz-on child processes (`--lb-child`, `PARITY_FUZZ_ON=1`), one per TZ. The balancer only acts after `get_queued_cards`.
