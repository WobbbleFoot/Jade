# CARDINFO-BROWSE report

## Summary
- Branch `agent/ui-study/CARDINFO-BROWSE` from `2ed76cc` (the dispatched worktree HEAD was `aa624ca`, an ancestor of the base; I branched from `2ed76cc` as told).
- Built as the approved plan. Card Info's Browse now opens Browse on `cid:<id>` wherever a host can do it, and is hidden everywhere else.
- **One blocker for the master (see Blocker):** an existing test I may not change, `StudyScreen.test.tsx` "key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind", now fails under load, because of my change. Quick gate G1: 1 failed of 151. Everything else is green.

## Changes (source, about 55 lines)
- `features/card-info/search.ts` (new): `cardSearch(id) = "cid:" + id`, the one place the search is built.
- `features/card-info/CardInfo.tsx`: `onBrowse?` only; the `openBrowse` bus fallback and the `useCommandBus` import are gone. Browse renders only with `onBrowse`; the "Card actions" group renders only if Browse or Edit does.
- `features/card-info/CardInfoSheet.tsx`: new `onBrowse?: (search) => void`; passes `(id) => onBrowse(cardSearch(id))`.
- `features/study/StudyScreen.tsx`: new `onBrowse?` prop, handed to its sheet.
- `app-frame/screens.tsx` (grant): `OverlayProps.onBrowse`, `FeatureProps.study.onBrowse`, the Study adapter forwards `ScreenContext.onBrowse`.
- `app-frame/CardInfoOverlay.tsx` (grant): forwards `onBrowse`.
- `app-frame/AppFrame.tsx` (grant): the overlay gets `onBrowse={(s) => { setOverlay(null); go("browse", s); }}`. It goes through `go`, as AW-MOTION needs.
- `platform/handlers-coverage.test.ts` (grant): the stale comment above the empty `DISPATCH_GAPS` only. `KNOWN_GAPS` untouched.
- `features/card-info/gallery.tsx`: a stub `onBrowse` on the three entries that show a card, so Browse stays visible. No new strings, no styling.
- The `cardInfo` window (`App.tsx`, `cardId={null}`) passes nothing: no Browse, as before.

## Tests (red on the base, then green)
Red first (9 failed on the base): search, sheet x3, overlay pass-through, frame wiring, Study adapter, StudyScreen x2, CardInfo "no onBrowse" and "neither handler". Run before any source change. The adapter test was re-checked red for the right reason (adapter edit reverted: "Unable to find role=button name=Browse"). Two new tests passed on the base because they pin behaviour that already held (loading/error states and no-card state have no Browse).

New:
- `card-info/search.test.ts`: `cardSearch`.
- `card-info/card-info.test.tsx`: "with no onBrowse there is no Browse button and nothing is dispatched"; "with neither handler there is no Actions group"; "the no-card state has no Browse"; "the loading and error states have no Browse".
- `card-info/card-info-sheet.test.tsx`, `describe("CardInfoSheet Browse")`: Browse calls `onBrowse("cid:<id>")` and dispatches nothing; without `onBrowse` Edit but no Browse; the frame's `CardInfoOverlay` passes it through.
- `app-frame/card-info-browse.test.tsx`: from a fake Insights screen, Card Info then Browse gives the browse route with param `cid:<id>` and the overlay closes; the Study adapter forwards `onBrowse` (real `StudyScreen`, press `i`, Browse, `onBrowse("cid:…")`).
- `study/StudyScreen.test.tsx`, `describe("StudyScreen Card Info Browse")`: `I` then Browse calls `onBrowse("cid:<id>")`; without the prop there is no Browse.

### The two tests changed (A-CARDINFO-BROWSE-TEST), before and after
1. In `card-info.test.tsx`
   - Before: `"Browse dispatches openBrowse; Edit calls onEdit with the note id"`: `setup({ onEdit })`; click Browse, click Edit; expect `dispatched` toEqual `["openBrowse"]` and `onEdit` called with `REVIEW_CARD - 1`.
   - After: `"Browse calls onBrowse with the card id; Edit calls onEdit with the note id"`: `setup({ onBrowse, onEdit })`; same clicks; expect `onBrowse` called with `REVIEW_CARD`, `onEdit` called with `REVIEW_CARD - 1`, and `dispatched` toEqual `[]`.
2. In `card-info.test.tsx`
   - Before: `"with no onEdit there is no Edit button and no editNote dispatch"`: `setup()`; click Browse; expect no Edit button and `dispatched` not to contain `editNote`.
   - After: same name and same two assertions; only the setup is `setup({ onBrowse: vi.fn() })`, so Browse exists to click.
Nothing else was changed, skipped or weakened. "passes the card and note ids to handlers" is unchanged.

## Gates
- `just check-fast` (14 files): eslint, prettier, tsc pass; vitest related 175 of 176 pass; the one failure is the Blocker test (3 of 3 runs).
- Quick gate: `GATES quick: PASS G0 G8 · FAIL G1`. G0 PASS (app, 143 s); G1 FAIL (vitest, 151 tests, 1 failed: the Blocker test); G8 PASS (brand clean, licences ok). I passed `--paths` space-separated by mistake (it wants commas), and it still ran the touched-area tests. I did not re-run with commas, because the result would be the same failure.
- Alone, or with only the card-info files, the Blocker test passes (49 of 49, 3 runs).

## Blocker
`StudyScreen.test.tsx` "key guard: Space and 1 inside the Card Info sheet…" (about line 172) takes `findAllByRole("button")[0]` inside the sheet, focuses it and presses `1` and Space. Before, the first button was Browse, whose click was harmless (it dispatched `openBrowse`). The test's `StudyScreen` has no `onBrowse`, so Browse is now hidden and the first button is "Edit Note" (confirmed: the buttons are `Edit Note|Technical details`). Space on a focused Edit Note activates it, which opens the edit sheet. Whether the test survives is a race with that lazy sheet: it passes alone, and fails every time under the 15-file load. The test's intent (keys in the sheet don't reach the reviewer) is untouched; its choice of "the first button" is what broke.
- I did not touch it: A-CARDINFO-BROWSE-TEST allows two tests only.
- Proposed one-line change for the owner to approve (assertions unchanged): pick the "Technical details" button instead of `inner[0]`, i.e. `const target = within(dialog).getByRole("button", { name: "Technical details" })` after `findAllByRole`. The second test that uses `inner[0]` ("Space on a button inside the Card Info sheet is not defaultPrevented (test 11)") only dispatches a synthetic keydown, so it is not affected, but could take the same change.
- Alternative with no test change: have the test's `StudyScreen` always get an `onBrowse`. That is also a test edit, so it needs the same approval.

## Break-ui / design
- No new styling or strings, so nothing new to break. Hidden-where-unsupported covers: the no-card state, loading, error, and no handler. Worst-case data (long names, huge counts) is the existing Card Info surface, unchanged.
- Gallery: the three card entries pass a stub `onBrowse`, so their screenshots do not change. Loading, error and no-card entries never showed Browse. No gallery image should change; the master runs G6 visual at merge to confirm. I took no screenshots.

## Findings for the master
1. The Blocker above needs an owner answer before merge.
2. Browse from Study leaves the session (the route changes, `StudyScreen` unmounts). A-Q24: main window.
3. Out of scope, still open: `DeckOverview.tsx:315` and `StatsScreen.tsx:147` open Browse with no search; the `cardInfo` window has no search path if it ever gets a card.
4. Merge before AW-PRIM branches and AW-READ's Card Info (apple-designer): this touches `StudyScreen.tsx`, `screens.tsx`, `AppFrame.tsx`.
5. A fresh worktree has no `node_modules`: `pnpm -C app install --offline --frozen-lockfile` worked.

## What to click in `just dev`
1. Insights, "Full card info" on a card: click Browse. Browse opens with `cid:<id>` in its search and shows that card; the sheet is gone.
2. Study a deck, press `i`, click Browse: Browse opens on that card.
3. Menu, Card Info with no card selected: the "no card" state, no Browse.

Owner answers applied: A-P16.01, A-Q6, A-ANKI-REF (no names, no new text; `cid:` as the core parses it), A-APPLE-WEB, A-APPLE-WEB-2 (no styling, no strings, gallery stub), A-Q24 (Browse in the main window), A-CARDINFO-BROWSE-TEST (only the two named tests changed; the extra failing test is reported, not edited).

## Round 2: root cause of the key-guard failure (A: a real bug, fixed)
Method: the `check-fast` file set, 3 runs. Each run failed at `StudyScreen.test.tsx:196`: `TestingLibraryElementError: Unable to find an accessible element with the role "button" and name /^Good, next in/` (the assertion after the second Space). The earlier assertions (`answers` empty, Card Info gone, "Show Answer" present) all passed.
Probe (tagged `[DEBUG-b7]`, removed): at line 195 no dialog was in the DOM. Two seconds later the Edit Note dialog was open, "Show Answer" was gone and the "Good" button existed (hidden behind the modal). So Space on the focused "Edit Note" opened the edit sheet. While that lazy sheet was loading there was no dialog and focus was on `<body>`, so the Reviewer's `closest('[role=dialog]')` guard did not apply and the second Space revealed the card behind.
That is **(A)**, a real bug: a key pressed between Edit (click or `e`) and the edit dialog mounting reaches the Reviewer. Reproduced with no load: `features/study/StudyScreen.pending-sheet.test.tsx` holds the edit sheet's chunk pending (`vi.mock` returning a never-resolving promise). Both tests were red on the pre-fix code with `answers` holding one answer (`E` then Space and 1; Card Info, Edit Note, Space and 1).
Fix (12 source lines): `Reviewer` takes `sheetOpen`; the window key handler, the frame key path and the menu/palette `serve` all stop while it is true. `StudyScreen` passes `noteId !== null || info?.open === true`. Both new tests pass.

**The original test still fails, now every time and alone.** Its flow relied on that bug: it activates "Edit Note" with Space, then expects Card Info to be gone and the next Space to reveal the card. With the fix the edit sheet is rightly open, so the Space does nothing. So the selector change is still needed (assertions unchanged). Evidence: a throwaway probe of the same flow with `findByRole("button", { name: "Technical details" })` as the target passed with the fix (deleted afterwards). I could not edit the protected test (an edit by `sed` was refused, and I did not work around it).

Gates after the fix, `--paths` comma-separated: G0 PASS (132 s); G1 PASS (vitest 12 tests, 6 s: the gate picked only 12); G8 PASS. `GATES quick: PASS G0 G1 G8`. G1 did not include the key-guard test. The direct run of `src/features/{study,card-info}`, `src/app-frame` and `src/platform`: 325 passed, 1 failed (the key-guard test).

## Round 3: the selector change (A-CARDINFO-STUDY-TEST) and final results
Owner approved the selector change. All three owner-approved test edits, before and after:
1. `StudyScreen.test.tsx`, "key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind" (A-CARDINFO-STUDY-TEST)
   - Before: `const inner = await within(dialog).findAllByRole("button"); const target = inner[0]; if (!target) throw new Error("no button in the sheet");`
   - After: `const target = await within(dialog).findByRole("button", { name: "Technical details" });`
   - Every assertion and the rest of the flow are unchanged.
2. and 3. `card-info.test.tsx` (A-CARDINFO-BROWSE-TEST), as listed above:
   - "Browse dispatches openBrowse; Edit calls onEdit with the note id" became "Browse calls onBrowse with the card id; Edit calls onEdit with the note id" (`setup({ onBrowse, onEdit })`, expects `onBrowse(REVIEW_CARD)` and `dispatched` equal to `[]`).
   - "with no onEdit there is no Edit button and no editNote dispatch" uses `setup({ onBrowse: vi.fn() })`; assertions unchanged.

Results:
- `StudyScreen.test.tsx` and `StudyScreen.pending-sheet.test.tsx` alone: 20 passed.
- The `check-fast` file set under load, 3 runs of `vitest related`: 227 of 227 passed each time. `just check-fast`: pass (twice).
- Quick gate, comma-separated `--paths`: `GATES quick: PASS G0 G1 G8`. G0 PASS (147 s), G1 PASS (vitest 12 tests, 5 s), G8 PASS. **G1's path filter skipped `StudyScreen.test.tsx`** (its JSON report holds 12 tests and no StudyScreen file), so I also ran the directories directly: `pnpm -C app exec vitest run src/features/study src/features/card-info src/app-frame src/platform`.
  - First run: 325 of 326; one flake in my own new `app-frame/card-info-browse.test.tsx` "opens Browse on that card and closes the overlay" (the lazy overlay chunk raced under the full-directory load). I hardened that test: preload `./CardInfoOverlay`, 30 s timeout, 10 s on the Browse lookup. No assertion was changed.
  - After that: 3 runs, 39 files, **326 of 326 passed** each time.
