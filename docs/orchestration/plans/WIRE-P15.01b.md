# WIRE-P15.01b: approved plan (ui-authoring a74898e157bd17e4c, 2026-11-30)

The full plan is in LOG.md (PLAN entry, 12:3xZ).
- **What:** the Browser uses `browserSearchPage` (100-id pages, generation-keyed cache, in-flight dedupe; page 0's total drives rowCount). Row keys and selection are indices; the Table primitive is untouched.
- **Behaviour:** sort/mode refetch page 0; a column change re-runs rows only; keyboard is index-based with placeholders; select-all-then-act resolves with one unpaged `browserSearch` (master: OK, no CCR). The paged mock handles `cid:`/`nid:`.
- **Tests:** 13 red-first tests; bench re-run in a quiet slot.

## Answers (PLAN-OK, master + apple-designer)
1. Unpaged call at act time: OK, no CCR.
2. Unloaded rows keep the existing `TABLE_PLACEHOLDER` (apple-designer restyles it in AW-WORK).
3. **SAFETY (apple-designer, binding):** an index must never act on a different card than the one the user saw selected. Pin with tests:
   - (a) the selection belongs to one search generation and is cleared, or re-resolved by id, when the generation changes;
   - (b) a bulk action (delete, suspend, change deck, set due) resolves its ids against the generation the selection was made in; if the generation moved, it does nothing and says so, never acting on the new rows;
   - (c) select-all-then-act uses the unpaged ids of that same generation.
4. Row heights come only from `--table-row-regular`/`--table-row-compact`; nothing in `api.ts` or the page cache assumes pixel heights or rows per screen. Accessible names and `aria-rowindex` work for unloaded rows (tested).
5. Read the answers file at the start of the build and report the line. Merges before AW-WORK; doesn't block AW-PRIM. Effort medium.
