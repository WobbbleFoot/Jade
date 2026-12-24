# Report BROWSE-SEAMS — three seams in Browse (JOIN-REVIEW-312: J1, J2, J3)
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/BROWSE-SEAMS, on master/BATCH-313
**Status:** DONE

- **J1:** "was this note changed elsewhere" compares notes as core stores them: tags as a set, without case, each level trimmed as `normalize_tag_name` does; field text in composed letters (NFC). Whether something needs saving still compares the exact text. What the comparison doesn't know (a too long tag that core shortens, control characters core drops from a field) looks changed, as before: the form reloads, nothing is lost.
- **J2:** a note that leaves the results of a quiet refresh stays open. Cursor and selection are dropped, so no bulk action reaches it. It closes when the user picks another row or searches, or when core no longer has the row (`browserRows` leaves it out). If that can't be asked, it stays. A sort or one of Browse's own refreshes leaves it open too.
- **J3:** the preview is drawn again after another window changed notes or note types; while the window is hidden, once when it shows again. An answer draws nothing.

The mock's merge (`ipc/mock/note-base.ts`, not mine this time) still doesn't sort tags; the test has its own core-like store.

## Evidence
- Red: the four new tests (J1 twice, for a change from Add and from this window; J2; J3) fail on BATCH-313. Six things broken one at a time each turn one of them red.
- Green, on the final code: the browser folder twice in a row (317 tests each, the second at load 27), `tsc`, ESLint on the touched files.
- Before that, five runs of the folder on a busy machine (load 12 to 27 on 8 cores): two green, three with 2, 2 and 4 red. Mostly other tests each time; every error looked at was a lookup that ended after the default second. `refresh`, `host`, `masks` and `paged` now wait up to 5 s, as `filtered.test.tsx` and `onboarding.test.tsx` do. No assertion changed. The folder was not run without this branch's changes for comparison.

## Not run
The full suites, Playwright, the real app.
