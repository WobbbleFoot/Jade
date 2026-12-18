# AW-READ-a (P19.07a): Stats + Insights in the new look: report

**Status:** PARTIAL: built, gated and slotted. Held for the owner's look in jade-latest before MERGE-LOCK (master, 2026-12-06), including the full-width call below.
**Branch:** `agent/apple-designer/AW-READ-a`, from origin/main with notes carried. Plan 18, PLAN-OK with 7 conditions.

## Parts (each one red → green → revert-red, lines in the helpers' commit bodies)
| Part | Who | Commit | What |
|---|---|---|---|
| a1 Stats | helper | 2b58d003 | home `SCREEN`/`COLUMN` (no fill, 980 px), h1 `screen-title`, sections are Tiles, 7 `footnote` captions → `ui`, the retention row `nowrap` ("Last month" on one line), `data-enter` 1/2/3 (3 on a stable body wrapper, so a scope or period change doesn't replay the rise); stats 28 → 29 |
| a2 Insights shell + dashboard | helper | 05a59db9, aefe4d77 | no fill and no toolbar band, h1 `screen-title`, the tree in one Tile, rows `reading` names / `ui` figures, inset hairlines, header `ui` semibold; marks dropped after a deck visit; **full width** (see below); insights 92 → 99 |
| a3 Insights deck screen | helper | ef2b4967 | `px-8 gap-3`, h1 `screen-title`, breadcrumb and links `ui`, skeleton tiles shaped like the real ones, TroublePanel → Tile; no marks (it's a sub-view) |
| a4 Card map | helper | 58a826b1 | the section is one Tile, boxes gone, chips `fill-3` pills, labels `ui`; 200 → 205 |
| a5 Card detail | helper | 5a079fee | the card in a Tile, stats in one Tile with hairline rows, counts `display`, h1 `screen-title`; 8 new tests |
| a6 walker + charts | me | 40d4c769, eccfa7b3 | Stats ×4, insights-dashboard and insights-deck in `SCREEN_SECTIONS`; card map and card detail in `MIGRATED`. Chart leftovers need no change: the tooltip is a floating surface, and the table lines are row hairlines |
| gallery | me | aca3d978 | the Insights gallery boxes paint `bg-window` (on `bg-content` the tiles were invisible); the deck box goes 60 → 64 rem (`card-map-height.spec` red at 969.28 ≤ 961, then green) |
| card detail buttons | me | eccfa7b3 | `aria-disabled:shadow-none` removed. In Tailwind 4 it computes to transparent shadows, which the walker counted (red listed Previous/Show answer/Next, then green) |

Old-token grep in every touched source file: **0**.

## Design call (mine): Insights keeps the full window width
With the 980 px cap, the tree measured about 892 px, so Time total (76 rem) and Active days (68 rem) never showed at any window size. The tree is a table, not a tile grid, so the Insights screen keeps its full width (`px-8`, no cap), as before. I added a line to DESIGN_SYSTEM §5.8a. The master is putting this to the owner.

## Conditions (PLAN-OK)
1. Built after NAV-RACES merged: yes.
2. Stats at 980 px vs STATS-UI-POLISH: compared stats-light before/after. Tiles go from 3 to 2 columns; "Last month" no longer wraps (it did before); the Answer buttons axis labels no longer collide; nothing clips. STATS-RETENTION-NOWRAP is taken in (a1).
5. G7 startup: unchanged or lower (see Gates).
6. The owner's look: pending.
7. Slot: granted and used (below).

## Gates
- vitest stats + insights + dev-gallery + design/insights: 265/265; insights alone 119/119 after the last fix; typecheck clean.
- quick: PASS G0 G1 G8.
- G7: total 2,451,846, startup 545,676 (lower than the NAV-RACES merge's 546,025). Headroom: total 536,308, startup 39,978.

## Slot (master's, 2026-12-06 ~02:00–02:30Z, load < 4.5)
- e2e insights/* + axe.insights + axe.screens + nav/screen-error + reflow: 118/119. The one red, `card-map-height`, was fixed in the gallery box (above) and is green.
- walker + gallery.a11y on the stats/insights sections: 105/110, then fixed (card detail shadow; insights-card moved to MIGRATED). insights-card walker 7/7.
- Pictures: 40 rewritten with `--update-snapshots=all` and the key ones viewed (stats, insights-dashboard, -deck, -card light/dark); frame-light.png restored. The 3 `retention-table-*` rewrites were render noise (no-update green twice), so they are restored.
- Contact sheet: `reports/assets/AW-READ-a/sheet-stats-insights.png` (before/after, light/dark, the 4 screens).

## Named follow-ups
- The Insights calendar and heatmap are small with the mock month (pre-existing).
- The card-map table keeps the shared Table primitive's zebra rows (AW-WORK decides for Table).
