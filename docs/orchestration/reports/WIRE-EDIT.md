# WIRE-EDIT report

Owner answers applied: A-Q18, A-P11.04, A-P16.01 (no conflicts; no scheduling logic in React).

## Summary
- `StudyScreen.tsx` mounts `useEditNoteSheet({ onSaved: refreshCurrent })`, passes `onEditNote={open}` to `Reviewer`, renders `{sheet}`.
- New `StudySession.refreshCurrent()`: re-renders the shown card (and the prefetched one if still the same card) in place. Phase, queue, counts, shownSeq and answer timer untouched, so the answer side stays showing. Undo calls `onSaved` too, so it refreshes the same way.
- Test (`session.test.ts`): edit on the answer side keeps `answer` phase with refreshed content in `current` and the active slot; undo refresh restores it. `fakeApi` gained an `edited` map to simulate edits.
- Not done: no StudyScreen-level component test (the sheet's api is not injectable through StudyScreen); the sheet+reviewer path remains covered by `edit-note.test.tsx`.

Gate: `GATES quick: PASS G0 G1 G8` (vitest 609).
