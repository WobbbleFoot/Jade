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
