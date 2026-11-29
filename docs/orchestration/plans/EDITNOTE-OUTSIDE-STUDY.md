# EDITNOTE-OUTSIDE-STUDY — approved plan (ui-authoring ada7e178dd693c53a phase 1; master PLAN-OK 2026-11-29)

## Cause
- `CardInfo.tsx:163-166` falls back to `bus.dispatch("editNote")` when it gets no `onEdit` prop.
- The bus carries no payload, and only the Reviewer handles `editNote`. So in the frame's `CardInfoOverlay`, Edit does nothing.

## Choice
Edit opens an **edit sheet over the frame** (the existing `EditNoteSheet` / `useEditNoteSheet`, P11.08). It does not jump to Browse with `nid:`, because the Browser inspector is read-only and Browse would change the route. Anki's Card Info has no Edit button, so there is no parity source; the choice follows Athena's own pattern.

## Files and grants (ui-authoring; grants approved)
- `features/editor/useEditNoteSheet.tsx` (its own file): also return `noteId`. This is additive.
- `features/card-info/CardInfoSheet.tsx` (**grant**; ui-study's new file from WIRE-STUDY-ACTIONS), about 25 lines:
  - It hosts `useEditNoteSheet` and passes `onEdit={(id) => open(id)}` to `CardInfo`.
  - The Card Info Sheet uses `open={open && noteId === null}`, so only one modal is open at a time.
  - Closing the edit sheet returns to Card Info.
  - It gains an optional `onNoteSaved` prop.
- `features/card-info/CardInfo.tsx` (**grant**), about 6 lines: drop the `editNote` fallback, and render Edit only when `onEdit` is given. Browse keeps its fallback (see CARDINFO-BROWSE below).
- `features/study/StudyScreen.tsx` plus its test (**grant**, 1 line): pass `onNoteSaved={() => void session.refreshCurrent()}`.
- `platform/handlers-coverage.test.ts` (**grant**, platform's file): delete the `"editNote"` allowlist entry. If it is not listed there, say so.
- No new strings and no new classes. No styling.

## Tests (red first)
1. `card-info.test.tsx`: **the change to the existing test is OWNER-APPROVED** (wobbblefoot, 2026-11-29: "Approve the test change (Recommended)").
   - "quick actions dispatch Browse and Edit" becomes: Browse dispatches `openBrowse`; Edit calls `onEdit` with the note id.
   - New: with no `onEdit`, there is no Edit button and no `editNote` dispatch.
2. `card-info-sheet.test.tsx` (new):
   - Edit opens the "Edit Note" dialog with the fields loaded, and Card Info is hidden.
   - Save calls `notesUpdate`, fires `onNoteSaved`, and Card Info returns with focus inside it.
   - Cancel returns to Card Info.
   - A dirty Esc asks to discard.
   - A missing note shows the load-failed alert and Retry.
3. `CardInfoOverlay` with a bus and a `cardId`: Edit opens the edit sheet. This is red today.
4. `StudyScreen.test.tsx`:
   - "I", then Edit, then Save re-fetches the current card.
   - The Reviewer keys are inert behind both sheets.
   - "E" with no Card Info open still opens the Reviewer's edit sheet; `ReviewerActions.test.tsx:167` stays green.
5. The ratchet passes with the entry removed, and fails if the `CardInfo` dispatch comes back.

## Break-ui
Long field names, 40+ fields, a deleted note, RTL and en-XA through the gallery, and Esc closes only the topmost sheet.

## Master decisions
- **Build order:** dispatch only after WIRE-STUDY-ACTIONS and WIRE-DECKOPTIONS are on main, because this step edits their files.
- **Browse in Card Info** (the same flaw) is a separate step, **CARDINFO-BROWSE**, not folded in here.
- The native menu "Edit Note" and "E" outside study stay out of scope; they belong to MENU-UNHANDLED-FEEDBACK.
- Merge before AW-READ's Card info step. Name the tests in the report.

Size about 250 lines (about 55 source, about 190 tests).
