# Plan: AW-REF-a (P19.04a): Today and the new Decks page

> **Progress and small changes found while building (2026-12-02, about 15:10Z).**
> - Done: a0 (branch, log, master told; the security hold is lifted, confirmed by the master), a1 committed (`0f148fc2`, check-fast OK). Written, not yet run (the master's STREAK-JOIN quiet slot is on): the a2 tests (ring `xl`, the chevron), `decks.test.tsx`, the new `home.test.tsx`, `DeckTile.tsx`, the strings. `DecksScreen` and the new `TodayScreen` are drafts in the scratchpad until their tests have been seen red.
> - **Change 1: one new token, `--motion-lift: 2px`,** and a `lift` utility beside `press` in `theme.css` for the deck tile's hover. It moves by translate, and a shadow layer fades by opacity, in at once and out in 120 ms (`dur.micro`, §2.5), with no movement under Reduce Motion. The plan said "no new token"; 2 px can't be written outside `tokens.css`. Spec §3's "160 ms" for the tile becomes "in at once, out in 120 ms", as §2.5 says.
> - **Change 2: a quiet chart title.** `ChartFrame`/`HeatmapCalendar` gain `titleStyle="caption"` so "Last 12 weeks" reads as a small `ui` caption inside the hero (as in D), still a heading for screen readers.
> - **Change 3: how the shared code is split.** Instead of one `useDeckManagement` hook: `deck-actions.ts` (study one deck or all; the New Deck dialog), shared by both screens; rename, move and delete stay in `DecksScreen`, unchanged. `layout.ts` holds the two page classes, so the Decks chunk does not import Today.
> - **Change 4: the hero is drawn from the first frame** with fixed slots (ring, greeting, one reserved line, the pill's height), aligned to the top, so nothing moves when the data lands (smoothness row 3).
> - **Change 5:** "Try a Sample Deck" on the empty state becomes a plain link, as spec §5.1 already says.

## In plain words (for wobbblefoot)

- Today gets the look you approved in D: one big top tile with the ring, the greeting, one sentence, **Study All**, your streak and the 12-week map. Under it, a tile for each deck that has cards due, at most eight, each with its own **Study** button. One line under them says what isn't shown and links to Decks.
- The **Decks** page becomes real. The whole deck tree moves there from Today, with everything it does today: rename, drag into another deck, delete with undo, the right-click menu.
- Nothing about scheduling changes. Your answer today: **no page-wide Return key** for Study All.
- I check it in the real app on your laptop before I call it done. It merges after the master's review and the checks, and you look afterwards (your rule A-OWNER-0205).

## Context: where AW stands

1. Done and on `main`: the spec, the tokens, the prototypes (you chose D), and **AW-PRIM**, all the building blocks in the new look (`146324dc`, green on Linux, Windows and macOS, run `46574018635`).
2. `main` is `3be3e771` (AW-PRIM + the Jade rename). No AW step is open.
3. Approved: plan 4 (`notes/apple-designer-plan-4-build.md`) and its three changes (smoothness checks, Jade and Deep Jade, the moodier Deep Jade). D1–D10 and A-APPLE-WEB-2/-3 are answered.
4. **Next: AW-REF-a.** Then AW-REF-b (the deck page), AW-REF-c (Study and its end screen), AW-MOTION, the gate with you, then the other screens and the clean-up.
5. The security hold is lifted under A-SHIP-FAST (the master's handoff on `record`). I confirm that with the master before I branch.

This plan covers **only AW-REF-a**. It builds plan 4 §5 "Today" and "Decks". Where it differs from plan 4, the difference is listed under "Changes against plan 4" for your approval.

## What I read (this session)

`CLAUDE.md`; `handoffs/APPLE_DESIGNER_HANDOFF.md`; plan 4 in full; `reports/AW-PRIM.md`; `notes/apple-designer.md`; the log's last 200 lines and its Open items; `APPLE_WEB_HANDOFF.md` §7–§10; `DESIGN_SYSTEM.md` §1–§5.1a; `MASTER_HANDOFF.md` on `record` (A-SHIP-FAST, STREAK-JOIN not yet merged). Code: `features/home/` (`TodayScreen.tsx`, `DeckList.tsx`, `model.ts`, `strings.ts`, `api.ts`, `gallery.tsx`, `home.test.tsx`), `app-frame/screens.tsx`, the `StudyStreak`/`SessionSummary` bindings, `ipc/mock/scenarios/study-summary.ts`, `e2e/gallery-walker.spec.ts` (`MIGRATED`), the e2e specs that touch Today (`i18n/rtl.spec.ts`, `a11y/keyboard.flows.spec.ts`), and the props of the `Tile`, `ProgressRing`, `Button` and `Sidebar` primitives. Pictures: `today-light.png` (the current baseline) and `sheet-d.png` (the target).

**Where the sources no longer match the code**

| Source says | Code says | Effect |
|---|---|---|
| Plan 4: the streak is "absent until the core value exists" | `statsStudyStreak` is on `main` (`{days}`, 0 = hide the line) | Today shows the streak now. 0 hides it, as the spec says ("with no streak the line is absent"). The `missed-day`/`day-one` mock cases are not signed off until STREAK-JOIN lands (the master's word) |
| Spec §5.1: deck tiles "in the user's own order" | Core returns decks sorted by name (as Anki does); there is no manual order | Tiles follow core's order. The spec wording is corrected |
| Spec §5.1a: "Drag to reparent/reorder" | `parentForMove`: the backend sorts by name, so a drag only changes the parent | The spec says "drag to move into another deck" |
| Spec §5.1 hero: "Study All (↩)" | No such key exists | Your answer: no page-wide Return. The mark comes out of the spec |
| Spec §5.1a: "The list is virtualised when it is long" | The `Sidebar` tree is not virtualised | Measured with 200 decks in this step. Virtualisation only if the check fails (see Risks) |
| `ProgressRing` sizes | at most `lg` = 40 px, no number inside | The hero ring needs a larger size with its number inside (a primitive change) |
| `Button` `plain` | has no trailing chevron | The spec's navigation link ("All 4 decks ›") needs one that flips in right-to-left |
| AW-PRIM follow-ups for this step | `shadow-raised` on Today; `DeckList` → `Sidebar size="list"`; the empty ring's faint track | All three are fixed here |

## Changes against plan 4 (for approval)

1. **The Decks page lives in `features/home/DecksScreen.tsx`**, not a new `features/decks/`. It shares the deck list, strings, model and API with Today, and a new folder would need a new i18n namespace for no gain. Same behaviour, fewer moving parts.
2. **No page-wide Return** for Study All (your answer today).
3. **Spec corrections:** core's order (not "the user's own"), "move into another deck" (not "reorder"), virtualisation only when measured slow.

## Steps (one branch `agent/apple-designer/AW-REF-a` from `origin/main`, one report, about 1,200 changed lines in seven commits)

Skills loaded first: `apple-design`, `impeccable` (layout, typeset, distill), `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `break-ui`, `ponytail`, `verification-before-completion`, `tdd`. Before the report: `impeccable` critique, `design-review`.

| # | What | Who | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|---|
| a0 | Log; notice to the master and its security answer; branch with `--no-track`; `handoffs/AW-REF-a.md` | me | notes, log | — | branch exists |
| a1 | Model and words: `todayTiles(root, 8)` (top-level decks with cards due, core's order, the rest counted: more due / nothing due / total); the subdeck line; the bar's three parts; the lead sentence ("14 cards are waiting. About 3 minutes." / "8 cards to go." / "Everything due is studied."; "1 h 47 min" from an hour up) | me | `home/model.ts`, `strings.ts`, `i18n/locales/en/home.json` | `model.test.ts`: due-only, at most 8, counts of the rest, filtered decks, 0-due Default left out, plural and hour wording | `check-fast` green |
| a2 | Primitives: `ProgressRing size="xl"` (72 px, its number and "of N" inside, track stronger under Increase contrast); `Button` `chevron` for plain navigation links (flips in RTL) | me | `design/primitives/Progress.tsx`, `Button.tsx`, gallery sections `progress`, `button` | `feedback.test.tsx`, `pills.test.tsx`: the new size and its label, the chevron and its mirror | walker green on `progress`, `button` |
| a3 | **Decks page:** `DecksScreen` (title "Decks", one `lead` sentence with the totals, **New Deck**, the deck list in one tile). The management code moves out of `TodayScreen` into `useDeckManagement` (create, rename, move, delete with undo, Add cards, Options, Export) unchanged. `DeckList`: `Sidebar size="list"` (44 px), a column header (New · Learning · To review), a small **Study** pill and ••• on hover or focus. Registered in `screens.tsx` (literal glob path, `SCREENS_WITH_OWN_H1`), `e2e/lazy-modules.spec.ts` list. ⌘⇧N on both screens | me | `home/DecksScreen.tsx`, `useDeckManagement.ts`, `DeckList.tsx`, `app-frame/screens.tsx`, `e2e/lazy-modules.spec.ts` | `decks.test.tsx`: the nine tree tests moved from `home.test.tsx`, unchanged in their assertions, rendered on `DecksScreen` (red: the screen doesn't exist) | `check-fast` green |
| a4 | **Today:** the hero `Tile padding="lg"` (ring, greeting `screen-title`, `lead`, **Study All** `lg`, streak as a `display` numeral above the map; one column when narrow, by container query); "Decks" `section-title` with **New Deck** as a plain link; `DeckTile`s two across (`minmax(0,1fr)`; name `tile-title`, two lines, tooltip; the split bar; dot-number-label counts; subdecks on one line; a **Study** pill always visible; name opens the deck; hover lift); the rest line and its link (dispatches `goDecks`). Streak fetched with the tree so nothing jumps. States: empty, loading (skeleton shaped like hero + tiles), error, done, worst. No `shadow-raised` left | me | `TodayScreen.tsx`, new `DeckTile.tsx`, `api.ts` (+`statsStudyStreak`) | `home.test.tsx` rewritten (list below) | `check-fast` green |
| a5 | Gallery and walker: `today-worst` grows to 200 decks with CJK and right-to-left names; new sections `decks`, `decks-worst`, `decks-loading`, `decks-error`; Deep Jade pictures of `today` and `decks`, light and dark. `today*`, `decks*` join `MIGRATED` (red first). New walker check: **at most one filled primary pill** on a screen section, with a self-check seen red | me | `home/gallery.tsx`, `dev-gallery/section-ids.ts`, `e2e/gallery-walker.spec.ts`, `e2e/gallery.visual.spec.ts` | the walker on the new sections, red before a4 | walker green |
| a6 | **Smoothness spec** `e2e/smooth/today.spec.ts` + `decks.spec.ts` + a small `e2e/smooth/helpers.ts` (layout-shift and long-task counters, no sleeps) for rows 3, 7, 16, 17, 21, 22 | **helper** (Opus, medium), after a4's commit; I read every line | `app/e2e/smooth/` only | each check seen failing once (a forced shift, a held animation) | the specs green 3× in Chromium |
| a7 | Close: `break-ui` on the real screens; real app (`just dev`); baselines (quiet machine, 2 workers, `--update-snapshots=all` on `today*\|decks*\|progress\|button` + `--grep-invert "gate itself"`, every changed picture viewed, then a no-update pass); before/after contact sheet; G7; quick gate; report; the master's review; merge by the AW merge procedure (code-only `--no-ff`) | me | report, assets | — | §9 below |

**Helper brief (a6):** the one task; its own worktree and branch `agent/apple-designer/AW-REF-a-h1` from my head after a4 (`pnpm -C <wt>/app install --frozen-lockfile --offline` first); paths `app/e2e/smooth/` only; `DESIGN_SYSTEM.md` §2.5 and plan change 2's table; skills `tdd`, `ponytail`, `verification-before-completion` first; plan first, build after my OK; never touch a baseline; every Hard rule; the commit trailer; no Playwright run while the master runs G6 (it asks me first).

## Tests that change (before → after; the master is second approver; nothing skipped or weakened)

| Test | Before | After |
|---|---|---|
| `home.test.tsx` "greets, summarises … lists decks with spoken counts" | Study All inside the summary card; a tree | Study All in the hero tile; deck tiles, each with spoken counts and a Study button |
| `home.test.tsx` keyboard tree, collapse, rename ×2, delete ×3, failed delete, row menu Add cards | on `TodayScreen` | same assertions on `DecksScreen` (`decks.test.tsx`) |
| `home.test.tsx` "studies a deck" | the tree row | the tile's Study pill (and, in `decks.test.tsx`, the row's Study pill) |
| `home.test.tsx` "Study All … collection scope" | second half clicks a tree row | clicks a tile's Study pill; same scope assertions |
| new | — | only due top-level decks; at most eight; the rest line's numbers; its link dispatches `goDecks`; the streak shows for days > 0 and is absent at 0; ⌘⇧N on Decks |
| `e2e/i18n/rtl.spec.ts` "the Today summary keeps each count next to its label" | `section bdi` in the summary card | the same check on the lead sentence (selector kept if it still matches; listed if not) |
| `e2e/a11y/keyboard.flows.spec.ts` "every screen: Tab walks" | `decks` was a placeholder | unchanged assertion, now on the real page |

Kept contracts: `data-app-frame`, `data-narrow`; the gallery hooks; one visible h1 in `main` on each screen; `preloadScreen`'s call shape; the accessible names "Study All", "Decks" (tree), "Deck actions", "Deck name".

## Token, type and motion design for this step

No new token. Type: greeting `screen-title`; lead `lead`; "Decks" `section-title`; tile name `tile-title`; counts and rest line `ui`; streak numeral `display` in the label colour with its label in `ui`; map labels `fine`. Spacing: hero padding 32 px, tiles 24 px and 12 px apart, sections 48 px apart, page `max-w-page`. Colours: data colours only for the bar's three parts and the count dots (A-Q19); the ring's arc `--success-text`.

Motion in this step (the screen change itself is AW-MOTION): deck tile hover lifts 2 px by `transform` and a shadow **layer** fades in by opacity (in at once, out 120 ms; `--motion-dur-land`), off under Reduce Motion. Nothing else moves. The ring jumps to its value until AW-REF-c. `motion-rules.test.ts` must stay green.

## Smoothness (rows this step owns)

| # | Line | Check |
|---|---|---|
| 3 | layout shift < 0.05 with `?latency=300`; none after first paint when warm | `e2e/smooth/today.spec.ts`, `decks.spec.ts` |
| 7 | no finite animation still running after the screen settles | same |
| 16 | hover in at once, out 120 ms; the lift is a transform | same, on a deck tile |
| 17 | width swept 600 → 1600 px: no shifts beyond the resize itself | same |
| 21 | right-to-left: the layout and the hover mirror | same, `?lang` RTL pseudo-locale |
| 22 | start-up: nothing swaps after Today appears (streak and map arrive with the tree) | layout shift over the first second |
| 1, 9 | frames in the real window | **not measured** here (AW-MOTION's probe); I read the dev console in `just dev` and report what I see |

## Risks beyond the handoff's §11

1. **Start-up size (G7).** Today's chunk loads at start-up. It loses the tree, menus and dialogs to the new Decks chunk, and gains the tiles and the streak. I measure G7 after a4. If it grows past the limit, I stop and tell you.
2. **The streak's meaning is still moving (STREAK-JOIN).** Today shows whatever core returns. The `missed-day` and `day-one` cases are not signed off until STREAK-JOIN merges.
3. **200 decks on the Decks page without virtualisation.** If the 200-deck check shows layout or scroll trouble, virtualisation becomes its own step, shown to you first.
4. **`rtl.spec.ts` clicks "Biology" by its text** to reach the deck page. The tile's name still opens it, but I run that spec before reporting.
5. **The page is half-new** between steps: the deck page and Study keep their old layouts until AW-REF-b and -c.
6. **Deep Jade pictures** add 4–8 baselines to keep stable.

## Where I disagree with the spec or the handoff

- No page-wide Return (your answer). The other spec corrections are under "Changes against plan 4".
- Handoff §9 check 6 (layout stability) runs on Today and Decks now, not only at the gate, because the tiles and the streak are where things could jump.

## Open questions

None. Your Return-key answer is in.

## Verification (ends the step)

- `just check-fast` before every commit, exit code read, never behind a pipe.
- Walker: `today*`, `decks*`, `progress`, `button` in Jade and Deep Jade, light and dark, and Extra Large: text ≥ 12 px, flat at rest, no tile in a tile, one filled primary, no sideways scroll.
- `e2e/smooth/*` 3× in Chromium; `rtl.spec.ts`, `keyboard.flows.spec.ts`, `lazy-modules.spec.ts`, `a11y` on the new sections.
- Baselines remade only for the step's sections, every picture viewed; a no-update pass after.
- G7 and `tools/gates/run.sh --level quick --paths <changed>`.
- **Real app on the T480** (`just dev`, "quiet please" to the master first): Today → a deck tile's name → Back → a tile's Study → Back → "All N decks" → Decks → rename, drag, delete and undo → ⌘⇧N on both screens; light and dark, Jade and Deep Jade.
- `break-ui`: long, CJK and right-to-left names; a count of 1; counts in the thousands; a dozen subdecks; 200 decks; nothing due; empty collection.
- Report with the before/after contact sheet (1280 × 800, light and dark) and the Smoothness table.

## First actions after approval

1. Log this session in `notes/apple-designer-log.md` (`date -u` first; your answer verbatim); update the handoff's "Where things stand" line; copy this plan to `notes/apple-designer-plan-5-ref-a.md`.
2. ListAgents → tell the master: AW-REF-a starting, the branch, the security posture question, and that I will ask for quiet slots for the real-app and picture runs.
3. `git switch --no-track -c agent/apple-designer/AW-REF-a origin/main`; re-measure G7; then a1.
