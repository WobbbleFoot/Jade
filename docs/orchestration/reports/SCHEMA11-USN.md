# SCHEMA11-USN

## Summary
- Schema-11 JSON reader (`crates/core/src/import_export/foreign/schema11.rs`) now reports `ImportFailed` / `idOutOfRange` (object "note type|deck|preset <id>", field "usn", value) for a usn outside i32, exactly as schema 18 (A-FIX-IMPORT-2). Valid range matches schema 18: i32::MIN..=i32::MAX (-1 stays valid). A missing or non-integer usn stays tolerated as 0.
- Notes, cards and revlog rows share the SQL tables with schema 18; the prescan already covered them. Test added to pin that for schema 11.
- Tests (foreign/tests.rs): `schema_11_usn_matches_the_schema_18_range_rule` (models/decks/dconf; ok: -1, 0, i32::MAX, i32::MIN; refused: i32::MAX+1, i32::MIN-1, 2^53-1, 2^60), `schema_11_row_usn_out_of_range_is_reported`. The JSON test was red before the change.
- `tools/parity/check_io_import.py`: stock kind now asserted exactly (`originalStockKind == 6`).
- No public contract changes, no CCR.
