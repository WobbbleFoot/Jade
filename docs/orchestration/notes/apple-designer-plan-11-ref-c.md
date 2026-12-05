# Plan 11: AW-REF-c (P19.04c) — Study and its end screen

**Approved:** PLAN-OK from the master, 2026-12-04, with the owner's answers relayed:
1. Focus layout: "Add it now". c1 builds the sidebar auto-collapse: collapsed while the route is Study, the saved setting untouched.
2. Hint words: "No hint line". Answer buttons show only the name and the interval, like Anki; no gloss and no gloss strings. (Item c1.1 below is amended accordingly.)
Master's conditions: name each D4 retarget in the report; if c1 passes ~600 lines without tests, split it (c1a bar and answer buttons; c1b stage, motion and Focus layout); helpers H1–H3 as planned; Playwright slots booked with the master.

Base: origin/main eb0cd0aa. Spec: DESIGN_SYSTEM §5.3, §3 (answer button, session bar, undo chip, progress ring), §2.5 (budget by frequency). Plan 4 §AW-REF-c and its test table stay the base; this plan makes it concrete.

**Order after the owner's choice ("Review earlier", relayed by the master 2026-12-04):** AW-REF-c → **gate P19.05 (owner)** → G6-GLOBAL-BUDGET and AW-MOTION-b/c → AW-READ / AW-WORK / AW-REST → AW-CLEAN. P19.05 needs P19.04a/b/c and CCR-STUDY-SUMMARY, no longer P19.06.

## What I read (origin/main)
`Reviewer.tsx` (727 lines), `StudyScreen.tsx`, `session.ts` (snapshot, answer, history), `actions.ts` (undo/redo, "Undid …" toast), `strings.ts` + `i18n/locales/en/study.json` (en only), `format.ts`, `scope.ts`, `TodayScreen.tsx` (ring, streak), `Progress.tsx`, `ipc/bindings.ts` (SessionMark, SessionSummary, StudyStreak, CongratsInfo), `ipc/mock/scenarios/study-summary.ts`, AppFrame's study route, DESIGN_SYSTEM §2.5, §3, §5.3; baselines `study-reviewer-answer-light`, `study-reviewer-done-light`.

## Where the code is today vs the spec
| Spec | Today |
|---|---|
| Bar: leave button · last two path parts "›" (tooltip: whole path) · session bar · undo chip · counts · More actions | `h2` with the raw `Spanish::Vocabulary`, timer, counts, menu. No leave button, no session bar, no undo chip |
| Card: flat tile, `--r-xl`, anchored at its top edge (near the middle of a tall window) | `rounded-xl bg-content p-6 shadow-raised` (a resting shadow), at the top |
| Next card: tile stays, content fades in 100 ms, no movement | Exit up 180 ms, entrance from 12 px on the smooth spring |
| Answer buttons: two lines, `--r-tall`, Good filled accent, others `--fill-3`; line 1 `reading` semibold dot + name + key hint; line 2 "in under 10 min" / "in 4 days" + gloss that yields first | Interval on top as `<10m`, name, key below; Good is a green ring; raised shadow |
| End screen: ring old→new, "6 cards done.", streak sentence, three fact tiles, Keep going · N cards left / Back to Today | `EmptyState` "All caught up" + Back to Decks |
| Data: mark at Study open, summary, streak, congrats info | Bindings and mock scenarios exist (CCR-STUDY-SUMMARY a+b); Study uses none of them |
| Focus layout: sidebar auto-collapses, slim toolbar | Not built. **Out of this step** (see Open question 1) |

## Two merges (each §12, each reviewed by the master)

### AW-REF-c1: the reviewer (about 700 lines with tests)
1. **Answer button** (`AnswerBar` in Reviewer.tsx). Two lines; `--r-tall`; equal width, at most 220 px each; Good `bg-accent text-accent-fg` with no dot, the others `--fill-3`; line 1 `reading` semibold: dot, name, key hint at the end (on Good the hint takes the text colour with a ring of it); line 2 `ui`: the long interval only (owner: no hint line); the interval never truncates. Accessible name keeps "Good, next in …" (spec'd by existing tests). No shadow.
2. **Long formatter** `formatAnswerIntervalLong(secs, collapseSecs)` beside the short one in `format.ts`: same units and the same "under" rule; "in under 10 min", "in 4 days", "in 3 months", "in 1.2 years". New i18n keys in `study.json`. → **helper H1**.
3. **Card stage.** The tile becomes the `Tile` primitive's look (flat, `--r-xl`, `--bg-content`, padding 24) anchored at its top edge: the scroller is a size container and the stage's top padding is `max(32px, 50cqh − 240px)`, so in a tall window the tile starts near the middle and grows down, and in a short one it starts at the top. Showing the answer never moves the question (already true; now pinned by e2e).
4. **Next-card motion.** `slotMotion`: the outgoing slot hides at once (opacity 0, no transition), the active one fades in over `dur.card` (100 ms) on `ease.fade`, no transform; the next slot waits at opacity 0, no offset. Reduce Motion: the same fade (it is already a fade). `EXIT_MS`, `ENTER_OFFSET` go.
5. **Bar.** Start to end: an `IconButton` (round, "End Session", Esc stays as today) → `onExit`; the path (`deckPath(name)`: last two parts joined by " › ", whole path in a `Tooltip`, `bdi`, truncates first); in the middle the **SessionBar**; then the **undo chip**, the counts (semibold, tabular, current underlined, each with a tooltip "4 new"…), the timer when on, and More actions. The bar never reflows: the chip's slot is reserved and only its opacity changes.
6. **SessionBar primitive** (`design/primitives/Progress.tsx`, §3): 6 px track, a full-length fill moved by `scaleX` (transform), the leading-end cap a separate 6 px element translated to the fill's end, coloured with the last answer's data colour, landing in `dur.land` (160 ms); Reduce Motion: no travel, the value jumps and the cap crossfades. Fraction = answered this session / (answered + remaining counts), computed from `snap.history.length` and `snap.counts` (display only; plan 4). Gallery entry. → **helper H2** (primitive, its tests and gallery entry).
7. **Undo chip.** After each answer, a secondary `sm` pill "Undo" with its key hint Z, for 5 s; then it fades out (120 ms) and is `inert`. Click = the same `undo` action as Z (the existing "Undid Good" toast with Redo confirms). It only fades, never moves.
8. **Tests first** (Vitest): formatter table; AnswerBar (two lines, Good filled, names unchanged, no gloss); path helper; undo chip with fake timers (shows after an answer, undoes on click, gone and unclickable after 5 s, a second answer restarts the 5 s); SessionBar (fraction, cap colour = last answer, transform only); next-card motion (no transform on any slot; `motion-rules.test` still green). Playwright, new `e2e/study/reviewer.spec.ts`: question position unchanged across reveal and across next card (to 0.5 px, row 12); ten answers in one second lose none and leave no slot half-faded (row 6); layout-shift 0 while the undo chip comes and goes (row 15); answer → next card still under 50 ms (the existing perf mark). → **helper H3** writes this spec from my brief once 1–7 are in.
9. **Focus layout** (owner: "Add it now"): while the route is Study the sidebar is collapsed by AppFrame (a derived state, never written to `ui.showSidebar` or the device memory); leaving Study shows it as it was; the toggle still opens it during Study for that visit. Test first in `AppFrame.test.tsx`: collapsed on Study, restored on leave, setting unchanged.
10. Pictures: the study-reviewer* baselines (×3 themes) and new Deep Jade light/dark Study pictures (plan change 1). Before/after list in the report.

### AW-REF-c2: the end screen (about 600 lines with tests)
1. **Data**, all from the core, none computed in React:
   - `StudyScreen` asks `studySessionMark()` once at open, without holding up the first card; "Keep going" keeps the mark. A failed mark means no summary (its parts are absent).
   - On `done`: `studySessionSummary(sinceMs)`, `statsStudyStreak()`, `studyCongratsInfo(deckId)`, and today's progress and due counts the way Today reads them (`study_deck_tree` + `stats_graphs`, tallied by `home/model.ts` as Today does).
   - The ring's old value is Today's last data in the query client (SCREEN-DATA-WARM); without it the ring shows the new value with no sweep.
2. **`StudyEnd.tsx`**, centred on the page: the ring (Today's size) sweeping old → new, the `display` headline "6 cards done." (cards, each once), the `lead` streak sentence ("That makes a 13-day streak." / "Day 1 of a new streak."; absent with no value; the number ticks once), three fact tiles (`--r-tall`; `section-title` numeral over a `ui` label): time studying, "6 of 7 answers remembered", time until the next card (a live countdown while learning cards are pending, else "tomorrow"/the next day). Then **Keep going · 8 cards left** (primary) with Back to Today as a link when other decks still have cards due today; otherwise **Back to Today** primary with Custom study as a link. A filtered deck gets the same choices; Rebuild stays on the deck page.
3. **Keep going**: restarts the session in place with the collection scope (the same `queuedCards(limit, "collection")` Study All makes, inside today's limits), keeping the mark; no navigation.
4. **Ring sweep** in `ProgressRing`: two half rings turned by transform under fixed clips, sequenced across 50 %, at most 400 ms (`dur.moment`), no start delay over 100 ms; Reduce Motion: a 150 ms crossfade to the new value. Today's ring keeps jumping (it shows once per visit).
5. **States**: loading (the end screen's shape as skeleton after 150 ms), summary missing, streak missing, congrats error, all-again (0 remembered), empty (nothing answered: the old "All caught up" sentence, Back to Today), long (999+ cards, 10 h).
6. **Tests first**: one per mock scenario (default, missed-day, day-one, all-again, empty, long); Keep going calls the same scope and limit as Study All (mock asserts the call) and keeps the mark; the countdown with fake timers; the ring sweep is transform only and ≤ 400 ms; Reviewer.test "shows the done state with a way back" retargeted (D4 list below).
7. Pictures: new `study-end-*` gallery entries (default, day-one, all-again, empty, long) ×3 themes, and Deep Jade light/dark of the default; `study-reviewer-done*` replaced.

### Docs (in each merge)
DESIGN_SYSTEM §5.3 and §3 corrected to what was built (ring sweep, session bar cap, anchor rule); Progress.tsx's "until AW-REF-c" comment goes; `study*` into `MIGRATED` (gallery walker); my handoff refreshed to the new order.

## Tests that change (D4: the master approves as second reviewer)
| Test | Before | After |
|---|---|---|
| `Reviewer.test.tsx` "shows the done state with a way back" | "All caught up", Back to Decks | The end screen; Keep going or Back to Today |
| Any AnswerBar test on order/classes (`ring-good`, `order-first`) | interval first, green ring | name line first, interval on line 2, Good filled |
| Tests or e2e reading the 180 ms exit (`waitForCardFrameAnimations` callers) | waits for the exit | waits for the 100 ms fade |
Kept green untouched: `ReviewerAnswerMenu.test.tsx`, `actions.test.ts`, `StudyScreen.test.tsx`, `StudyScreen.pending-sheet.test.tsx`, `StudyScreen.custom-script.test.tsx`, `card-info*.test.tsx`, `image-occlusion-review.spec.ts`, `card-frame-reveal.spec.ts`.

## Who does what
Me: the answer bar, the card stage and its motion, the bar layout, the undo chip, StudyEnd, the ring sweep, Keep going, integration, every picture. Helpers (Opus medium, own worktrees, check-fast only, no Playwright unless I book a slot): H1 long formatter + i18n; H2 SessionBar primitive + gallery entry; H3 the reviewer e2e spec. I read every diff before it enters a report.

## Checks per merge
check-fast; quick gate; G7 (study is a lazy route; startup bundle must not grow); Playwright slots from the master for: the named specs ×3 (Chromium), gallery.visual study* + Deep Jade, gallery.a11y study*; `just dev` on the T480: Today → deck tile → Study → answers → end → Keep going → Back.

## Risks (beyond handoff §11)
1. Anchoring the tile mid-window moves every card picture and may move image-occlusion's click targets: that spec runs in c1.
2. Dropping the exit motion changes what `waitForCardFrameAnimations` waits for; specs that read text after a reveal may need it.
3. The bar gets crowded at 700 px wide: the path truncates first, the session bar has a minimum of 64 px, there is no gloss. Checked in the narrow picture.
4. The ring's old value depends on the query cache: entering Study from a cold start shows no sweep. Acceptable; said in §5.3.
5. Keep going restarting in place must not lose the custom-scheduling script or the time-limit timer: covered by keeping `StudyScreen`'s customizer and recreating only the session.
6. The end screen fetches five things at once; each is best-effort and its part is absent on failure, never a spinner.

## Where I disagree with the spec or plan 4
- §5.3's "Focus layout" (sidebar auto-collapses, slim toolbar) is in the spec but not in plan 4's AW-REF-c line, and it changes the frame for every screen change into Study. I leave it out of AW-REF-c (Open question 1).

## Open questions (the master or the owner)
1. Answered: "Add it now". (Was: build the sidebar auto-collapse in AW-REF-c (c1, about 80 lines in AppFrame: collapsed while the route is Study, the saved setting untouched), or after the gate? My recommendation: in c1, because the owner judges Study at the gate and the sidebar beside a card is the biggest visual difference from the spec.)
2. Answered: "No hint line" (the gloss is dropped; DESIGN_SYSTEM §3 is corrected in c1).

## Estimate
c1: about 1 session; c2: about 1 session; with reviews and CI, 2 sessions to the gate.
