# IO-ROUNDTRIP report

## Summary
Image Occlusion notes survive `.apkg` export and re-import in both formats and both occlusion modes. No bug found in any lane; the work is tests, one real-Anki fixture and one Anki cross-check script.

## What changed
- `crates/core/src/import_export/export/io_tests.rs`: 4 round trips (latest/legacy x "hide all, guess one"/"hide one"). Each asserts `get_image_occlusion_note` is identical (rect, ellipse and polygon masks, image, header, back extra, tags, `oi` mode), media bytes are equal, the note type matches the source (name, css, field names and tags, templates, `original_stock_kind = ImageOcclusion`) and 3 cards exist. A fifth test imports a real Anki 26.09.4 IO package, then re-exports and re-imports it (second hop).
- `tools/parity/gen_io_package.py` generates `crates/testkit/fixtures/parity/packages/io.apkg` + `io.json` with the real `anki` package (fixed 1x1 PNG, 2 cloze ordinals, `oi=1`). Real-Anki fixture exists now, so no gap.
- `tools/parity/check_io_import.py`: real Anki imports our four exported IO packages (`ATHENA_EXPORT_DIR` hook in the test). Ran: 4/4 ok (note type, media, 3 cards).

## Findings
None in other lanes. Notes: the IO notetype is created lazily on first `add_image_occlusion_note`; import into a fresh collection brings it in as the stock kind with no `+` copy.

## Gates
Quick gate not run via run.sh (see below); targeted: `cargo nextest run -p athena-core io_tests` 5/5 pass, `cargo fmt` applied.
