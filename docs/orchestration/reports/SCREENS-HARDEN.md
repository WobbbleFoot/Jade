# Report SCREENS-HARDEN — Statistics and the Tag Manager with very large data
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/SCREENS-HARDEN · **Base:** master/BATCH-315 (2d6ed0827)
**Status:** DONE

## What changed
- **Statistics, All** (`features/stats/model.ts`, `StatsScreen.tsx`): days further than 100 years (`MAX_DAYS`, 36,500, the longest interval a preset allows) no longer set how far Coming up, Reviews and Added reach. They are counted in the chart's last or first bar, and a line under the chart says so. Nothing beyond: the same data, bars and texts as before. `design/charts/adapters.ts` is unchanged: its callers now pass a bounded span.
- **Tag Manager** (`features/maintenance/TagManagerPanel.tsx`, `logic.ts`): only the rows on screen are drawn, through the app's `useVirtualRows`. The places to move a tag to are looked up when its menu is open, not for every row at every draw.
  - Keyboard: the rows are now one Tab stop, and the arrow keys, Page Up/Down, Home and End move between them. Tab then goes to that row's actions. Before, every row and every actions button was a Tab stop. Left and Right still fold and unfold.
  - Drag: the row being dragged stays drawn while the list scrolls under it, and so does the focused one.
  - Screen readers: each row carries its level, its place and the number of its siblings.
  - The Tag Manager has no selection, so there was none to keep.

## New words (for the designer)
| Where | Text |
|---|---|
| Under Coming up | The last bar also counts cards due later. |
| Under Reviews | The first bar also counts older reviews. |
| Under Added | The first bar also counts cards added earlier. |

## Decisions & assumptions
Owner answers applied: A-SHIP-FAST. Skills loaded earlier in this session: tdd, accessibility-compliance.
1. With a day just inside 100 years the charts still build one entry per day (36,500 at most) before grouping into 60 bars, as they did before.
2. No picture should move: rows keep their height, padding and look. Not compared with the committed pictures here.

## Tests
Red on the unchanged code: 7 new tests failed, 72 others passed. The four with 8,000 tags ran into the 15 s limit (47 to 89 s each) and the Statistics one too (20 s for a day of one million): that is the fault itself, so they did not get as far as their own checks. The two model tests failed on their values.
Green: `tsc` 0, `eslint` 0 and `prettier` clean on the touched files; vitest 26 files, 355 tests (stats, maintenance, charts, i18n and more), then stats and maintenance again after a last type clean-up: 12 files, 173 tests.

| File | What it proves |
|---|---|
| `stats/model.test.ts` | far days don't set the span; 100 years still shows in full; what lies beyond is added to the edge day |
| `stats/stats.test.tsx` | the three lines show for far data, and not for a day 400 away |
| `maintenance/maintenance.test.tsx` | 8,000 tags: under 60 rows drawn, places given, every tag reached by keyboard, focus and drag kept while scrolling, a far drop, 50 places in the menu |

No existing test changed. Not run: Playwright, the full suites, the quick gate script, the real app (a real drag with scrolling is worth one try there).
