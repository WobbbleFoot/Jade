# Report AW-REF-a — Today and a real Decks page (P19.04a)
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-REF-a · **Head:** see "Head and spec" at the end · **Base:** main@3be3e771 (the branch starts at my AW-PRIM head `d86e8603`, whose code is identical to `3be3e771`; only my `docs/orchestration` files differ)
**Status:** DONE, for the master's review. Merge by the AW merge procedure (code-only `--no-ff`) under A-SHIP-FAST and A-OWNER-0205 (the owner looks afterwards).

## Summary
- **Today** (DESIGN_SYSTEM §5.1): a hero tile with the day's ring (`xl`, the number inside), the greeting, one plain sentence ("14 cards are waiting. About 3 minutes." / "8 cards to go." / "Everything due is studied."), **Study All**, and the long view (the streak from `stats_study_streak`, hidden at 0; the 12-week map with a quiet caption). Under it, one **deck tile** per top-level deck with cards due, at most eight (owner 2026-11-30), each with a split bar, labelled counts, its subdecks on one line and an always-visible **Study** pill; the name opens the deck. One line says what is not shown and links to Decks ("All N decks ›"). New Deck is a plain link beside "Decks".
- **Decks** (§5.1a, new screen, was a placeholder): title, one sentence with the totals, New Deck, and the deck tree moved from Today unchanged in behaviour (keyboard model, disclosure, inline rename, drag into another deck, delete with undo, menus) in one tile, with 44 px rows (`Sidebar size="list"`), labelled count columns and a Study pill on hover/focus.
- **Primitives:** ProgressRing `xl` (70 px, thinner stroke, centre slot hidden from assistive tech; the track takes the control border under Increase contrast, so an empty ring stays visible); Button `chevron` (plain navigation link, mirrors in RTL); ChartFrame/HeatmapCalendar `titleStyle="caption"`; `--motion-lift` (2 px) and a `lift` utility for the tile's hover (translate + a shadow layer by opacity, in at once, out in 120 ms, none under Reduce Motion).
- **Nothing jumps when data lands:** the hero is drawn from the first frame with fixed slots; the long view has a reserved 16rem column; the Decks lead line is reserved (finding F1 of the smoothness helper, fixed before its build).
- **Kept contracts:** `data-app-frame`, `data-narrow`; the gallery hooks; one visible h1 in `main` per screen (`decks` joins `SCREENS_WITH_OWN_H1`); `preloadScreen`'s call shape; the names "Study All", "Decks" (tree), "Deck actions", "Deck name", "Study <deck>".

**Owner decisions applied:** A-APPLE-WEB (D1–D10), A-APPLE-WEB-2/-3 (prototype D, whisper, Glaukos; "Due decks, max eight"; Study on every deck tile), A-NAME-JADE, A-SHIP-FAST, A-OWNER-0205; plan 4 §5 and its changes; **plan 5** (approved 2026-12-02 ~14:5xZ) with its answer "No page-wide Return (Recommended)" and its **build-time box** (approved 15:07Z: "Yes, keep going (Recommended)"): the `--motion-lift` token, a quiet chart title, `deck-actions.ts` + `layout.ts`, the hero drawn from the first frame, "Try a Sample Deck" as a link.
**Skills loaded:** tdd, apple-design (helper: tdd, ponytail, verification-before-completion).

## Gates and checks (at 03d90dd3 unless said; the final numbers after the helper's merge are in "Head and spec")
- `just check-fast`: exit 0, 164 files, **2,264 tests**.
- `tools/gates/run.sh --level quick --paths <74 paths>`: G1 PASS (vitest 2,264), G8 PASS; **G0 FAIL on my own notes** (`handoffs/APPLE_DESIGNER_HANDOFF.md:56` held the old name; docs only, never on main), fixed; `jade_rename --check` clean. Re-run at the head: see below.
- `--only G7`: **PASS**: total 2,333,315 B; **startup 513,752 B** (+1,293 B against AW-PRIM's 512,459; 9,307 B of room under 523,059).
- Gallery walker on `today*`, `decks*`, `progress`, `button` × Jade/Deep Jade light/dark + Extra Large, plus the new one-primary control: **92 passed**.
- Pictures: targeted re-shoot (`PW_VISUAL=1`, 2 workers, `--update-snapshots=all`, `--grep-invert "gate itself"`): **25 changed, 16 new**, every one viewed on contact sheets; no-update pass **44 passed**; after 03d90dd3 Today's 20 pictures unchanged (no-update pass).
- **Real window (WebKitGTK, real IPC):** `just smoke-dev` **2/2** (imports a deck, clicks Study All on the new Today, a card draws in the sandboxed frame; the Add window). A WebDriver walk on the same harness: Today → a tile's name → deck page ("Cram") → Back → Today → "All 3 decks" → Decks, all working; screenshots in `assets/AW-REF-a/`.

## Done-when (APPLE_WEB_HANDOFF §9) for this step
| Check | State | Evidence |
|---|---|---|
| 3 walker: text ≥ 12 px, flat at rest, no tile in a tile, sideways scroll at XL | ✔ on today*, decks* | 92 passed |
| 3 walker: at most one filled primary per reading screen | ✔, new check | its control (a second pill injected) counts +1 |
| 6 layout stability on these screens | see the Smoothness table (helper) | `e2e/smooth/` |
| 9 gates | ✔ G1, G7, G8; G0 after the notes fix | above |
| 10 before/after contact sheet | ✔ | `assets/AW-REF-a/before-after-1.png`, `-2.png` |

## Tests added
| Test / suite | What it proves | Spec § |
|---|---|---|
| `model.test.ts` (7 new) | only due top-level decks, core's order, at most 8, the rest counted; learning-only and filtered decks count; subdeck names; the lead's three forms; minutes then h/min with a number kept to its unit; grouped counts | §5.1 |
| `home.test.tsx` (rewritten, 15) | hero (ring, sentence, Study All); tiles with spoken counts and Study; name opens; Study makes current then studyNow; Study All's collection scope; at most eight + the rest line; the Decks link dispatches `goDecks`; streak shown / hidden at 0; done state; ⌘⇧N; New Deck link; welcome; error; grouped counts | §5.1 |
| `decks.test.tsx` (13) | the tree tests moved from Today (assertions unchanged) + title and labelled columns, the row's Study pill, ⌘⇧N, error | §5.1a |
| `pills.test.tsx`, `feedback.test.tsx`, `charts.test.tsx`, `motion.test.ts` | chevron and its RTL mirror; ring `xl` and the contrast track; caption title; `--motion-lift` = 2 px | §3, §2.5 |
| `e2e/gallery-walker.spec.ts` | today*/decks* migrated; one filled primary per screen + control | §1 rule 2 |
| `e2e/gallery.visual.spec.ts` | Deep Jade pictures of today and decks (light, dark) | plan change 1 |
| `e2e/smooth/*` (helper, `7219965f`; 733 lines written, 2 row-17 tests held back) | 19 tests incl. 8 permanent `control:` tests, each control seen red by the helper (e.g. "Expected: >= 0.05, Received: 0"); **19 passed ×3** on my branch, 33 s each with 2 workers | plan change 2 |

**Tests seen red first:** all of the above except the `--motion-lift` line (the token was written before its test) and the walker's new sections against the old screens (never run there). Said plainly.

## Tests that describe a changed flow (owner-approved plan 5; the master is second approver; nothing skipped or weakened)
| Test | Before | After |
|---|---|---|
| `home.test.tsx` "greets, summarises … lists decks with spoken counts" | Study All in the summary card; the tree | Study All in the hero; tiles with spoken counts and a Study button |
| `home.test.tsx` tree keyboard, collapse, rename ×2, delete ×3, failed delete, row menu Add cards (9) | on `TodayScreen` | the same assertions on `DecksScreen` (`decks.test.tsx`) |
| `home.test.tsx` "studies a deck" | a tree row click | the tile's Study pill (and the row's Study pill in `decks.test.tsx`) |
| `home.test.tsx` "Study All … collection scope" | second half clicked a tree row | clicks a tile's Study pill; same scope assertions |
| `src/platform/deck-options-wire.test.tsx` "Today row menu: Options …" (**the master's grant**) | rendered `TodayScreen` | renders `DecksScreen`, renamed "Decks row menu: …"; assertions unchanged |
| `features/settings/settings.test.tsx` colour theme picker (mine, AW-PRIM) | read the lazy popup's options at once | waits for them (`findAllByRole`); assertions unchanged. It failed once at load average 26 |

## Decisions & assumptions
1. The Decks page lives in `features/home/` (plan 5 change 1). 2. Tiles follow core's name order; a drag only reparents; virtualise the Decks list only if measured slow (spec corrected). 3. No page-wide Return for Study All (owner). 4. The streak line shows whatever core returns, hidden at 0; the `missed-day`/`day-one` mock cases are not signed off until STREAK-JOIN merges (STREAK-JOIN changes values, not the shape). 5. The hover lift leaves in 120 ms (§2.5), not the 160 ms §3 said (spec corrected). 6. The gallery box for Today/Decks paints the page colour (`bg-window`), so tiles read as they do in the window. 7. Dead strings removed: `summary.allDone`, `allDoneBody`, `progress.caption`; `summary.aboutMinutes` kept (the deck page uses it).

## Requests to master
- Dependencies: none. CCRs: none. Cross-path: `src/platform/deck-options-wire.test.tsx` (granted).
- **Observation, not mine:** Base UI's Progress renders a visually hidden `<span role="presentation">x</span>` inside every ring; WebKit's `innerText` reads it ("0 | of 7 | x"). Older than this step; worth a look in the Progress primitive's next step or upstream.
- PAGED-TEST-SORT: my 5th sighting (sent).

## Risks noticed
- G7 room is 9,307 B; AW-REF-b and -c add to the startup chunk only if they touch Today's imports.
- The streak's values change with STREAK-JOIN (orphan rows), not its shape.
- Base UI's hidden "x" (above).

## Smoothness (plan change 2)
| # | Parameter | Measured | Where |
|---|---|---|---|
| 3 | layout shift with data delayed 300 ms; none when warm | Today: sum **0.0000586** (only the toolbar's Search button, once); Decks: **0** (after fix F1, `dbacb76c`); warm: **no entries** in `main` on both | test browser (Chromium), 3 runs |
| 7 | no finite animation left after the screen settles | **none** within 1 s on Today and Decks | test browser |
| 16 | hover: a transform, in at once, out ≤ 120 ms; none under Reduce Motion | in: **no transition** (instant); out: `translate` **120 ms** and `::before` opacity **120 ms**; the `li` box unchanged; under Reduce Motion translate stays `none` | test browser |
| 17 | width 600 → 1600 px: no shifts beyond the resize | **FINDING, not merged:** every step 1 entry except 1280/1100 → **600 px: 2 entries** on Today (0.504 + 0.394) and Decks (0.466 + 0.518): the sidebar folds one `matchMedia` change event (~46 ms) after the first layout at the new width. Every screen has it; the fix is in the app frame. **Owner (2026-12-02): "Merge now, fix next"**: the two tests stay on `AW-REF-a-h1` @ `5ef2054a` and land with the fix (next step, before AW-MOTION). Seen in Chromium's emulated resize; the real WebKitGTK window not measured | test browser |
| 21 | right to left mirrors | first tile on the right, lift `0px -2px` with x unchanged; Decks: names right of the counts (controls: left in `en`); also by eye in `ar-XB` (hero, tiles, chevrons, bars mirrored) | test browser |
| 22 | start-up: nothing swaps in the first second | sum **0.0000586** (the same Search button); the data lands 313 / 350 / 325 ms after the h1, inside the window | test browser |
| — | long tasks (recorded, never asserted) | Today with data delayed: 3 tasks, 227–251 ms in total; Decks 0–1, ≤ 67 ms (dev build) | test browser |
| 1, 9 | frames in the real window | **not measured** (AW-MOTION's probe) | — |
| 4, 5 | only transform/opacity; durations from tokens | `motion-rules.test.ts` green with the `lift` utility | Vitest |

## Screenshots
`docs/orchestration/reports/assets/AW-REF-a/before-after-1.png` (Today before/after, light, dark, worst case; the mock app at 951 px; Deep Jade dark; Decks) and `before-after-2.png` (done state, Decks dark, Deep Jade light, the real WebKitGTK window: Today and Decks). Every gallery picture before and after is in git.

## Head and spec
- **Code head:** `7219965f31aef2e7e39af9ba518fcd0fb4835f4c` (the last commit touching anything outside `docs/orchestration`). The branch head is the docs commit that adds this report on top (its SHA is in my message). The code-only merge takes `app/` and `docs/DESIGN_SYSTEM.md` as at `7219965f`.
- **Code commits** (oldest first): `0f148fc2` model and words · `2a2ef1e5` settings test wait · `74d71cda` primitives · `8d29c92c` Today, Decks, gallery, walker, platform test · `dbacb76c` reserved lead line and long-view column · `5be9190b` grouped counts, units, count columns · `64a8fb9a` walker control · `a5b00643` ring skeleton, gallery page colour · `7152fa33` reference pictures · `03d90dd3` ring beside the greeting at 951 px · `7219965f` smoothness specs.
- **Built against:** plan 5 (`notes/apple-designer-plan-5-ref-a.md`, approved by the owner 2026-12-02, plus its 15:07Z box of five build-time changes, approved "Yes, keep going (Recommended)", and the row-17 answer "Merge now, fix next (Recommended)"), plan 4 §5 and plan changes 1–3, `docs/DESIGN_SYSTEM.md` §1, §2.5, §3, §5.1, §5.1a as amended in `8d29c92c`. Answers: A-APPLE-WEB (D1–D10), A-APPLE-WEB-2, A-APPLE-WEB-3, A-NAME-JADE, A-DEEP-JADE-MOODIER, A-SHIP-FAST, A-OWNER-0205, A-STREAK-ORPHANS (values only).
- **Final checks at `7219965f`:** `just check-fast` exit 0 (164 files, 2,264 tests); quick gate **G0 PASS, G8 PASS, G1 FAIL only on "new .skip (2 > baseline 0)"**: the two `test.skip(browserName !== "chromium", CHROMIUM_ONLY)` lines in `e2e/smooth/today.spec.ts` and `decks.spec.ts`. **Reason, for your approval:** layout-shift and long-task entries exist only in Chromium; in another engine the observers report nothing and the checks would pass without measuring. Only the `chromium` project exists today, so nothing is skipped in practice; WebKit comes with row 23 (AW-MOTION). G7 PASS; walker 92; pictures no-update 44 (+20 after `03d90dd3`); smooth 19 ×3; smoke-dev 2/2.
- **Follow-ups, each with its step:** SIDEBAR-FOLD (new, next, before AW-MOTION): fold the sidebar in the same layout as the resize (a CSS media query on the pane, JS state following; keep `data-narrow`, the peek and `sidebar-narrow.spec.ts`), then land the two row-17 tests from `5ef2054a` · Base UI's hidden "x" in every ring (Progress primitive, AW-CLEAN or upstream) · the Decks list's `CountPill` caps at "9999+" ungrouped (A-Q19 primitive; AW-READ/AW-CLEAN) · `missed-day`/`day-one` sign-off after STREAK-JOIN.
