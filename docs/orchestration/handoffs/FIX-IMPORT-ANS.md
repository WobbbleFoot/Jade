# Handoff: FIX-IMPORT-ANS + P08.07

## Done (part 1)
- Branch: P08.05 head with P08.06 merged in. Resolved the duplicate note_id_by_guid.
- A-Q6: `foreign/validate.rs` adds `prescan` (raw SQL) and `check_ranges` (model). CSV numeric ids are checked too. Error details are `{reason: idOutOfRange, object: "<kind> <id>", field, value}`.
- A-Q20: deck names are normalised and the cleanup is counted (apkg and CSV).
- A-P08.02 / CCR-17: ImportLog gains `fixed_values`, `dropped_other` and `backup_path`. `export_note_csv` takes `job: &JobContext`, and the Tauri command takes `job_id: Option<u32>`.
- Tests: apkg/answers_tests.rs and the text tests. import_export has 98 tests, all passing.

## NEXT
1. P08.07: keep the `other` blobs (notetype config, deck common, preset config; tag 255), stored opaque; 64 KiB cap; export writes them back; add a real-Anki add-on key cross-check.
2. Regenerate public-api.txt and update core-api.md and ipc.md.
3. Run the gates, write the reports, delete this handoff and commit.

## Note
- The disk is nearly full (about 2.7 GB free). Build with CARGO_INCREMENTAL=0.
