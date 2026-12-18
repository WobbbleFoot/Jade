# AW-CLEAN-c (P19.10, part c): Study behaviour fixes

**Status:** built, gated, reviewed (round 1 fixed), slotted; the master reviews it as code (behaviour), then MERGE-LOCK and §12. P19.10 ticks after this merge.
**Branch:** `agent/apple-designer/AW-CLEAN-c` (worktree `apple-designer-c1-stage`), from main 4ed52f2a plus c1, with main 757c0fb2 (AW-CLEAN-b) merged in (a58debcd; no conflicts). **Plan:** `notes/apple-designer-plan-23-aw-clean.md` (PLAN-OK: c stays with me; toggleMark option (c) with an explicit write; the v1-hide grant).
**Helper plan:** `.claude/tmp/aw-clean/c1/PLAN.md` (PLAN-OK by me for fixes 1, 2, 4, 5; fix 3 after the master's two answers).

## The five fixes (one commit each, red → green → revert-red in each body)
1. **A window blur keeps the reviewer's focus hand-off** (8aa9c77b). `focusAway` armed a one-off blur listener that dropped the section's `tabindex`. A window switch blurs the element too, so the reviewer lost its focus target when the window came back. Now one module-level `dropHandOffTabIndex` re-arms itself while `!document.hasFocus()` (it can't stack), and a blur with the document focused (a click on empty bar space) still drops it. Red: `Expected the element to have attribute: tabindex=-1, Received: (none)` (ReviewerActions.test.tsx:361). That the WebView reports `hasFocus() == false` inside that blur is inferred, not proven in a real window.
2. **`answer()` reports a grade held off by an Undo** (2a7589bb). It returns a boolean, and `answerFromFrame` passes it on. Before, it said `true` while `this.reverting > 0` dropped the grade. The callers ignore it, so nothing the user sees changes. Red: `expected true to be false` (session.test.ts:210).
3. **The mark reads the note first, then adds or removes the tag** (bf611f2f; master's option (c) with the explicit write). This matches the reference reviewer (`tools/parity/anki-ref/qt/aqt/reviewer.py:1106-1121`: `has_tag(MARKED_TAG)`, then `remove_tags_from_notes` or `add_tags_to_notes`). The toast names the new state from the old one. A failed read now writes nothing and shows the error toast (before, the mark was written and the toast had no Undo). Study's undo labels for `addTags` / `removeTagsFromNotes` reuse the existing "Add Tags" / "Remove Tags" keys, so no new string. **Behaviour change:** actions.test.ts:137-147 now pins "a failed read rejects, `saved()` is not called, no tag op runs" (the write-failure half is unchanged). New: "Marked" when the note was unmarked and the other way round; "Undid Add Tags" / "Undid Remove Tags"; a failed read shows the error toast and writes nothing. Red: 6 failing → green 49 → revert-red the same 6.
4. **CardTimer restores real timers even when it throws** (fc477cd6). A describe-level `afterEach(vi.useRealTimers)`. Test-only. The leak was shown with a temporary throw and probe, which are not committed.
5. **The v1-hide palette check opens the palette for real** (9c189ad0; master's grant). v1-hide.test.tsx's "the palette lists no Sync" passed even with sync forced on, because the welcome flow covered the palette. It now sets `onboardingDone`, waits for the Command Palette dialog and its input's focus, checks a positive "check database" control, then expects no /sync/i option. Red under forced sync (features.json plus the file's hoisted flags mock, both temporary and restored): `expected [ 'SyncCtrl+Shift+Y' ] to deeply equal []`. The old body passes under the same forcing, which proves the old test was vacuous. Closes QUEUE V1-HIDE-PALETTE-TEST-FIX.

## Review round 1 (master, code-review medium; c2 156406af)
- Finding 1 (fixed): handleStudyKey ignored answer()'s new boolean. The master offered two options, return it or drop it, and I chose to drop it: handleStudyKey's `true` is what calls preventDefault (Reviewer.tsx window handler). If a refused grade returned false, Space (Good) would scroll the card area, and the frame path would run the key as an action key. So `answer()` is void again. `answerFromFrame()` keeps the boolean it had before this work (true = past the 250 ms gate; session-custom.test.ts:105-127 and session.test.ts:77 check it), and its doc says an Undo in flight may still take no grade. handleStudyKey has a comment saying why a refused grade still uses up the key.
  - session.test "…reports it was not taken" became "…is not sent" (no answer reaches the backend during whileReverting; after the Undo settles, a grade is sent). The count stays at 43.
  - New ReviewerActions test: Space and 3 while an Undo is in flight send no answer and are still consumed (`defaultPrevented`). Red with the grade branch returning false: `expected false to be true` (:608). The no-answer half comes from session.ts's reverting guard: with it removed, both tests fail (:607 "length of 1 but got 2"; session.test.ts:213).
  - ReviewerActions 34 → 35. Non-test +10 / −6.
- Finding 2 (accepted by the master): toggleMark's read-then-write isn't atomic, which is the reference's own race; the master logs it as a known parity race.
- After c2 (47e77483): vitest study + app-frame 836/836; quick PASS G0 G1 G8 (84 s); G7 total 2,457,047, startup 541,591.

## Read-only check (asked by the master)
The main window's Undo has no op label: the native menu (src-tauri/src/shell/menu.rs:167) and the ••• menu (windows-menu.ts:41) show a fixed "Undo", and `useCollectionUndoStatus` (ipc/queries.ts:160) is unused. Only Study's toast reads "Undid Add Tags". The master's UNDO-MENU-LABEL will label the same ops with the same words.

## Tests (before → after)
ReviewerActions.test.tsx 32 → 35 (with round 1) · session.test.ts 42 → 43 · actions.test.ts 11 → 13 · v1-hide.test.tsx 8 → 8 (one test rewritten, stronger). Non-test +40 / −18 (Reviewer.tsx 22, actions.ts 21, session.ts 9, strings.ts 4, ReviewerActions.tsx 2).

## Gates (c head a58debcd)
- tsc 0. Scoped vitest (study, app-frame, design): 1942/1942, 130 files.
- `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (106s)`.
- G7: PASS, total 2,457,054 B (+421 vs main 757c0fb2), startup 541,591 B (+40).

## Slot
Granted by the master ahead of P18.09 (critical path); load < 4, ≥ 6 G free; c head 47e77483.
- e2e/study/reviewer.spec + a11y/keyboard.flows + a11y/palette-opener + a11y/palette-type-ahead: **40/40 passed** (1.6 min, 2 workers, first run).
- Full visual, no update (`PW_VISUAL=1 e2e/gallery.visual.spec.ts`): **524/524 passed** (12.2 min, 2 workers), 0 rewritten, tree clean. **These are P19.10's final baselines** (main 757c0fb2's pictures plus c, which moves none).
- Contact sheet: none (no picture moved).

## For the owner (later look; not blocking)
1. Study: press the mark shortcut on a card; the toast says "Note marked" with Undo; press it again for "Mark removed".
2. Study: switch to another window and back mid-card; the keys still work without clicking.
