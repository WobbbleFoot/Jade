# Plan 18: AW-READ (P19.07): the reading screens in the new look

**Source:** plan 4 §3 (AW-READ row), the owner's table (2026-12-06), and handoff §0 "How to run AW-READ" (one helper per screen or sub-area, 2–3 at a time, one report with a section per part). Surveyed 2026-12-06 ~02:45Z by two read-only Explore helpers. Facts below have paths; the numbers are from the survey.
**Waits on:** AW-NAV-RACES merged (it touches `AppFrame.tsx`; nothing here does).
**Design source:** `docs/DESIGN_SYSTEM.md` §2.2 (type, old → new mapping at l.147, 12 px floor), §2.3, §2.5 (entry steps `data-enter`, title screens), §3 (Tile, grouped form, dialog), §5.8, §5.8a, §5.10, §5.11.

## Split: two sub-steps, one merge each (each < ~500 non-test lines)
- **P19.07a: Stats + Insights** (title screens, 49 baselines + chart baselines).
- **P19.07b: Card info, Custom study, Onboarding + CARDINFO-EDIT-REDO** (sheets and a dialog, ~33 baselines + 15 `filtered-*`).

Each sub-step: branch `agent/apple-designer/AW-READ-a|b` from origin/main, notes carried and committed first; helpers branch from the step head into the free helper worktrees (`c1-frame`, `c1-bar`, `c1-head`); I review and merge every diff, then gates, a slot, report, the master's review, §12.

## The shared rules every helper follows (the brief quotes them)
- **Page frame:** title screens use `SCREEN` and a `COLUMN` like `features/home/layout.ts` (no page fill, `max-w-page` 980 px, `px-8 py-8`); import `SCREEN` from `home/layout` as the deck page does (`DeckOverview.tsx:34`). Drop each screen's own `bg-window` / `bg-content` fill so the page tint shows.
- **Title:** `<h1 class="text-screen-title text-label">`, controls (scope, period) beside it, as `DeckOverview.tsx:515`.
- **Tiles:** the `Tile` primitive (or `TILE` / `TILE_SURFACE`), no shadow at rest, no tile in a tile, 24 px padding, 12 px apart (`gap-3`). Outlined boxes (`border border-separator bg-grouped-row`) become tiles or plain groups.
- **Type:** old tokens out, by the §2.2 mapping; nothing under 12 px (`footnote`/`subheadline` → `ui` if needed to operate, else `fine`); numerals `tabular-nums`; KPI values `display`.
- **Entry:** title screens mark up to three steps `data-enter="1|2|3"` from first render (opening block, next heading, all tiles), per §2.5. No mark is added later.
- **Not touched:** scheduling, data, queries, string text (no new strings unless named here), the sandboxed card frame, the card map's own `--insights-*` cell tokens.
- **Tests:** a test that pins an old class may move, listed before → after (D4); behaviour tests stay. New: each helper adds a red-first test for its screen's structure where it can (e.g. the h1 is `text-screen-title`, the tiles carry `data-tile` and no shadow class, the `data-enter` marks).
- **Never update baselines** (I do it in the slot). Never Playwright. vitest only when fewer than 2 runs are live. eslint, prettier, typecheck.
- **Skills (≤ 3 per helper):** `apple-design`, `impeccable`, plus `test-driven-development`.

## P19.07a: Stats + Insights (5 helpers, 2–3 at a time)
| Part | Helper task | Files | Gap it closes |
|---|---|---|---|
| a1 Stats | Frame, title, tiles, type, `data-enter` | `features/stats/StatsScreen.tsx`, `stats/gallery.tsx:114`, `stats.test.tsx` | `text-large-title` → screen-title; `max-w-6xl` → page; `CARD` with `shadow-raised` + `p-4` → Tile; 7× `text-footnote`; `bg-window` fill |
| a2 Insights shell + dashboard | Frame, title, header (no bordered toolbar band), tree rows and column headers | `insights/InsightsScreen.tsx`, `Dashboard.tsx`, `columns.tsx`, `LoadError.tsx` | `text-title-2` → screen-title; no width cap → page; `bg-content` fill; 10 px column header |
| a3 Insights deck screen | Breadcrumb + title, links, TroublePanel as a tile | `DeckScreen.tsx`, `DeckTiles.tsx`, `TroublePanel.tsx` | `text-title-1`/`callout`/`footnote`; outlined TroublePanel; column `gap-4` → `gap-3` |
| a4 Card map | The map section and table box as tiles; chips and legend type | `CardMap.tsx` (+ `design/insights/TileGrid.tsx` only if needed), `card-map.ui.test.tsx` | outlined boxes; `text-headline`/`subheadline`/`footnote` |
| a5 Card detail | Counts, rows, the CardFrame box | `CardDetail.tsx`, `card-detail.test.tsx` | `text-title-1` counts → display; outlined CardFrame box; `callout`/`subheadline` |
| a6 (me, tiny) | Charts leftovers (`bg-elevated` ×1, `border-separator` ×2 in `design/charts`) and `SCREEN_SECTIONS` + walker ids for every Stats/Insights screen section | `design/charts/*`, `e2e/gallery-walker.spec.ts` | the walker's checks on these screens (one filled pill, no shadow at rest, no tile in tile) |

Order: a2 first (its frame constants are what a3–a5 sit in), with a1 alongside; then a3, a4, a5 (three at once if load allows, else two). a6 last, by me.

## P19.07b: Card info, Custom study, Onboarding, CARDINFO-EDIT-REDO (4 helpers)
| Part | Helper task | Files | Gap it closes |
|---|---|---|---|
| b1 Card info | `SECTION` (shadow-raised) → Tile; facts as `reading` values with `ui` labels; h1 `text-title-2` (clashes with the sheet's own title) → `tile-title`, or dropped in the sheet where the sheet title says it; review table `ui` header; skeleton radii | `features/card-info/CardInfo.tsx`, `CardInfoSheet.tsx:45` | §5.11 Card Info |
| b2 CARDINFO-EDIT-REDO | Optional `editApi` prop on `CardInfoSheet`, forwarded to its `useEditNoteSheet`; Study passes its `editApi` (`StudyScreen.tsx:233`); red-first test: an edit saved from Card Info's Edit inside Study ends the redo list | `CardInfoSheet.tsx:10-31`, `study/StudyScreen.tsx`, a test | the follow-up from AW-REF-c |
| b3 Custom study | The TagPicker fieldset (`border-separator`, `text-subheadline`, `text-callout`) into the grouped-form look; check the radio choices read as `reading` | `features/filtered/CustomStudyDialog.tsx:250-289` | §5.11 Custom study; also moves 15 `filtered-*` pictures (shared TagPicker) |
| b4 Onboarding | Each slide: `display` headline, one `lead` sentence; the three start choices as tiles (`CHOICE` with `shadow-raised` → Tile buttons); old type out; the gallery renders each slide and the choice step open (new sections registered in `dev-gallery/section-ids.ts`), so the slides enter the baselines (§5.10) | `features/onboarding/OnboardingFlow.tsx`, `onboarding/gallery.tsx`, `section-ids.ts`, `e2e/a11y/keyboard.flows.spec.ts:72-83` if the gallery button changes | §5.10; footer per the owner's answer: Next the one filled pill, Skip and Back plain |

b1 and b2 both touch `CardInfoSheet.tsx` (different lines): b2 runs after b1 is merged. b3 and b4 run alongside.

## Owner question (answered 2026-12-06)
1. **Onboarding buttons.** §5.10 says each slide has "one primary pill". Today each slide's footer has three: Skip, Back and Next. Options: (a) keep all three, with Next as the only filled pill and Skip/Back as plain text buttons (the rule counts filled pills, so this satisfies it; recommended); (b) only Next, with Back as a small chevron and no Skip. **Answer (owner, verbatim): "Keep all three (Recommended)"** → (a). This was the only flow question in AW-READ; everything else is visual.

## Baselines and slot (per sub-step)
- a: 49 Stats/Insights pictures + the chart pictures if a6 moves them. b: 18 card-info, 12 custom-study, 15 filtered, onboarding 3 → about 3 per new slide section.
- In the slot: `--update-snapshots=all` for the step's sections, `git checkout` of `frame-light.png` (gotcha 1), every changed picture viewed and diffed per picture (lesson 2), then two no-update passes; walker + a11y (axe) on the step's sections; the step's e2e (a: `e2e/insights/*`, `axe.insights`, `axe.screens`, `nav/screen-error`; b: `windows.spec`, `keyboard.flows`, `insights-flow`, `lazy-modules`). Contact sheet light/dark in `reports/assets/AW-READ-a|b/`.

## G7
Main `e391fb3d`: total 2,448,993 (headroom 539,161), startup 545,339 (headroom 40,315); AW-NAV-RACES adds +686. Every screen here is lazy, so startup should not move; class changes only. Stop if any helper's diff adds > 1 KB startup.

## Size
a: ~450 non-test lines over 5 helpers; b: ~400 over 4.

## Risks
- **`e2e/insights/insights-zoom-rtl.spec.ts`** checks overlap and clipping at zoom and RTL; padding 16 → 24 px and the 980 px cap may push narrow-width columns. a2 runs it in the slot first; the §5.8a drop order (Time total, Active days, Avg, mastery) must still hold.
- **Stats in 980 px** (was 1152): charts get narrower; check tick labels and the heatmap span in the pictures.
- **Card info in two hosts** (a sheet, and its own window via `App.tsx:31`): b1 checks both; the window has no sheet title, so its heading stays visible there.
- **TagPicker is shared** with the filtered-deck sheet: those 15 pictures move too, listed in the report.
- **Onboarding sections in the gallery** add pictures (+ walker coverage) but no runtime cost.
- **Machine:** Rust builds of other agents; ≤ 2 vitest helpers at once; Playwright only in the master's slot.

## Done when
Every part merged with red → green → revert-red where a test can show it; old tokens gone from these files (`grep` count 0 in the touched files, listed); walker green with the new `SCREEN_SECTIONS`; baselines rewritten and viewed; the step's e2e green ×1–3; quick gate + G7; the master's APPROVE; the owner's look (the contact sheet) before MERGE-LOCK.

## PLAN-OK (master, 2026-12-06) with conditions
1. Build only after AW-NAV-RACES merges.
2. Stats at 980 px: compare against the STATS-UI-POLISH baselines; any axis label or RetentionTable wrap/clip is fixed in 07a; take STATS-RETENTION-NOWRAP ("Last month" wrapping, queued for design-system) into 07a if it touches the same row.
3. Card info: picture both hosts (sheet and window) and cover both in the e2e.
4. TagPicker: diff each of the 15 `filtered-*` pictures and list them in the report.
5. G7: stop at > 1 KB startup.
6. Each sub-step gets the owner's look in jade-latest before MERGE-LOCK.
7. Slots on request; load and the 2-Rust-build rule apply.
