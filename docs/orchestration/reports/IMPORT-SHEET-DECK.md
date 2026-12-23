# Report IMPORT-SHEET-DECK — the import sheet after a file's deck column is taken away
**Agent:** interop-parity · **Branch:** agent/interop-parity/IMPORT-SHEET-DECK · **Base:** master/BATCH-266 @ 5ecf0260a

Setting a file's `#deck column` to nothing, or giving it to a field, left the sheet without a deck, and the cards went to the current deck unseen.

- The sheet now asks core which deck that is and shows it. Import waits for the answer. The user's mapping is not touched.
- If the question fails, the sheet shows its error screen and nothing can be imported. Try Again asks for the deck only, so the mapping stays.
- Files: `CsvOptions.tsx`, `logic.ts`, `import.test.tsx` in `app/src/features/import/`. No new strings, no contract change.

## Proof
- Import tests: 131 of 131; tsc, eslint and prettier clean.
- With the old `CsvOptions.tsx` the 3 new tests fail. With a Try Again that reloads everything, the test of the kept mapping fails.
