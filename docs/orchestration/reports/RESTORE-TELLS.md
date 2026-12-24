# Report RESTORE-TELLS — a restore says what it corrected, and an id that is too large names its object
**Agent:** interop-parity · **Branch:** agent/interop-parity/RESTORE-TELLS · **Base:** master/BATCH-316 @ 29f0a8112 · **Answers:** A-P08.02, A-P08.04, A-Q6

## 1. A `.colpkg` restore
- Core's `import_colpkg` returns `RestoredPackage { media_files, fixed_values, dropped_other }`, and `RestoreResult` has `fixedValues` and `droppedOther`.
- The counts are the reader's (`set.fixes`), plus the decks whose name a restore stores otherwise than the package has it (too many levels, empty parts). An `.apkg` import counts those too.
- When the collection was replaced but doesn't open, the answer is an error; its details have the counts.
- Shown with the two sentences of the `.apkg` import in all three places that restore: the import sheet, Profiles › Backups, and the recovery screen (not in the dispatch, but it is the same restore). The last two show them in the notification, which then stays until it is closed.
- The two sentences are in `profiles.json` as well: those screens don't load the texts of the import sheet.

## 2. An id that is too large
- The sheet goes by how core's text starts, "note type" before "note". A text file's rows give a second form, `note type "123" in the CSV`; both work.
- `crates/testkit/fixtures/id_out_of_range.json` has the details of real failed imports, written and checked by core's test. `id-contract.test.tsx` expects the sheet to name each of them, and the mock to send the same.

## Contract
`RestoreResult` in `bindings.ts` (generated) and `ipc.md`. For the master, `public-api.txt`: `RestoredPackage` is new, `import_colpkg` returns it, `RestoreResult` has two more fields.

## Not done
- Tags with too many levels are flattened without being counted, in a restore as in an `.apkg` import.
- A too large id in a text file's header (`#deck:`, `#notetype:`) fails while the file is read, where the sheet has only its general sentence.

## Proof
- Touched tests of jade-core, jade-app and jade-testkit: 772 of 772. Clippy on the three: clean.
- Vitest on import, profiles, i18n and ipc: 400 of 401; the last one had a pattern that matched twice, and passes since (profiles again: 74 of 74). tsc, eslint, prettier: clean.
- Core without the counts: 2 tests fail. Without the deck names: `a_restored_collection_is_within_the_limit` fails.
- The sheet with the old lookup and without the counts: 14 tests fail.
