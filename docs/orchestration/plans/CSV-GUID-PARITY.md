# CSV-GUID-PARITY: approved plan (interop-parity ad75fb6e962f4e1f1, 2026-11-30)

The full plan is in LOG.md (PLAN entry).
- **Fix:** in `text/mod.rs` `import_record`, run first-field matching only when the row has no guid. An unknown non-empty guid is added as new with that guid, as Anki `text/import.rs:317-335, 351-368` does.
- **Also matched (owner A-NEXTPOS-IMPORT, "as close as possible"):** two known-guid log differences:
  - an other-notetype row is `conflicting` only for Update;
  - Preserve logs `first_field_match`.
- **Real-Anki fixture:** `tools/parity/gen_csv_guid.py` → `crates/testkit/fixtures/parity/csv_guid.json` (path approved). It is a matrix per option, with counts, the final notes snapshot and `modChanged`.
- **Tests:** `csv_guid_matches_real_anki`; red on base, green, revert-red, restore.
- **Recorded as notes, not fixed:** multiple first-field matches (Anki updates all of them); Anki's `identical` ignores global tags.
- **mtime difference:** settled by the fixture; correct the OPEN_QUESTIONS wording if Anki's CSV path is a no-write.
- **Docs:** ANKI_ANALYSIS §20.2 decision table with quotes.
- Under ~350 lines. Effort high.
