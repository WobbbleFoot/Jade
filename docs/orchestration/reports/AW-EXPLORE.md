# Report AW-EXPLORE (P19.11) — Three versions of Today, a deck page and Study to choose from
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-EXPLORE · **Head:** see `git log` · **Base:** main@b9a74e9
**Status:** PARTIAL — the three versions are built and checked; the step is done when wobbblefoot's choice is logged as a DECISION (A-APPLE-WEB-2). One re-check is still owed (see "Not verified yet").

## Summary
- Three clickable prototypes, **A Calm**, **B Focus**, **C Alive**, each with Today, a deck page, Study (question, answer, four answers, undo) and the end of a session, in light and dark, on the same sample data. One index page links them.
- They are stand-alone pages under `docs/orchestration/reports/assets/AW-EXPLORE/`. **No file under `app/` changed**: no baseline, bundle, test or gate is touched.
- They keep the floor of A-APPLE-WEB (17 px text, 12 px minimum, flat tiles, pills, black dark page, the app's Inter font and token values) and differ in what the app is about, and in how the screens work.
- A friction list of the three real screens (14 items) drove the flow ideas; it is below.
- My recommendation is at the end: **B for Today and Study, C's end of session, A's labelled deck table for the Decks page.**

**How to open:** `docs/orchestration/reports/assets/AW-EXPLORE/index.html` in a browser (from this branch's worktree: `.claude/worktrees/apple-designer/docs/orchestration/reports/assets/AW-EXPLORE/index.html`). In GNOME Web, the engine Athena uses on this laptop: `epiphany <that path>`.

## "Ends with" (from the approved plan)
| Check | Result |
|---|---|
| The index and every version open with no console error | ✔ Chromium and WebKit (Playwright's builds): `shoot.cjs` printed "no console errors, no page errors, no failed requests" for 31 pages in each engine |
| Each version clicks through Today → Study → answers → end → back, in light and dark | ✔ `click.cjs`: **189 checks, 0 failed** in Chromium and **189 checks, 0 failed** in WebKit. Per version and per mode (light, dark, Reduce Motion): one click from Today reaches the first card; click and Space show the answer; click and keys 1–4 answer; undo is on screen after an answer and Z takes it back; six answers end the session with the answers given in order; Today then shows 6 done; the deck page opens; Escape returns; no text under 12 px on any screen |
| Screenshots of each on a contact sheet | Taken (30 states + index, both engines) and looked at: the three sheets, and five screens at full size. **Not committed yet**: see "Not verified yet" |
| Report with the friction list, what each costs, my recommendation | This file |

### Not verified yet (said plainly)
- **The font in WebKit.** In the WebKit pictures the pages fell back to the system font: WebKit does not load a font from another folder on a `file://` page, and the font was referenced from `app/node_modules`. I copied the app's two Inter files and the OFL text into the prototype folder and pointed the pages at them. **That fix has not been run in any browser**: the master asked for a quiet machine at 21:36Z and I hold all browser runs until its "done". After that I re-run both scripts in both engines, look at the pictures again, and commit the contact sheets.
- **GNOME Web itself.** The plan named GNOME Web (WebKitGTK). I used Playwright's WebKit build, the same engine family, because it can be driven and read by a script. I have not opened the pages in `epiphany`, and I cannot read its console from here. wobbblefoot opening the index in GNOME Web is the real check.
- **Smoothness.** No frame times were measured. The pages are far lighter than the app, so they can feel smoother than the real thing will.
- **Screen readers, RTL, 125 % text, long translations:** not checked. These are sketches.

## The friction list (what is slow or confusing today)
From five baselines and the handlers in `TodayScreen.tsx`, `DeckList.tsx`, `DeckOverview.tsx`, `Reviewer.tsx`; the app was not run for this. Each item is a finding to confirm when wobbblefoot tries the versions.

| # | Screen | Finding |
|---|---|---|
| 1 | Today | The first action is hard to find: "Study All" is a small button at the end of a row; a shadowed "New Deck" sits higher. |
| 2 | Today | What matters most is smallest: "0 cards studied today" is the tiniest text; the deck counts are three unlabelled numbers. |
| 3 | Today | Narrow column (about 608 px); the 12-week map is a 190 px stamp. |
| 4 | Today | Clicking a deck opens its page; studying it is a second click. Direct Study exists only as a hover icon and in the ••• menu. |
| 5 | Today | Greeting, summary, map and decks are four blocks with no order of importance. |
| 6 | Deck | Four buttons of nearly equal weight. |
| 7 | Deck | Three stacked cards; the numbers are the loudest thing, their labels the quietest. |
| 8 | Deck | The time estimate is footnote-sized although it answers the question a person has before starting. |
| 9 | Study | The card sits at the top of an empty area and the actions at the very bottom. |
| 10 | Study | Interval above the label in the smallest size; the recommended answer marked only by an outline. |
| 11 | Study | No sense of progress through the session beyond three small counts. |
| 12 | Study | Nothing confirms an answer; undo is reachable by shortcut and menu only. |
| 13 | Study | The deck name shows the raw separator ("Spanish::Vocabulary"). |
| 14 | End | One line and a small button. It does not say what was done or when the next card is due. |

## The three versions
| | A · Calm | B · Focus | C · Alive |
|---|---|---|---|
| Idea | The agreed look, done purely | The app is your next card | The app is your progress |
| Today | Greeting, one sentence, one button; a progress tile with the 12 weeks across the full width; a deck table where every number has a column heading | One invitation: "14 cards today. About 3 minutes." and Start; a thin line for today; decks below in plain words ("4 due") | A hero tile: today's ring, greeting, Study All, streak and the 12-week map; decks as tiles with a new/learning/review bar and a legend |
| Deck page | Title, description, Study Now plus three links; three large numbers with dot labels; Coming up | The same invitation for one deck; everything else under "More" | A hero tile with the three numbers; Coming up with today marked |
| Study | Card tile centred; four pills with the interval above and the key below; Good is the filled one | No sidebar or toolbar; the card is the screen; a 3 px progress line; the interval sits inside each pill; key hints on hover | Card tile; a track of six segments coloured by the answers given; two-line answer buttons in plain words ("I knew it · in 10 min") |
| End | "All caught up", three numbers, next due, Back | "Done here.", one sentence with the next due time, Keep going | The ring fills from 0 to 6 of 14, the streak ticks 12 → 13, three facts, Keep going |
| Flow changes | **None.** Clicking a deck opens its page, as today | Clicking a deck **starts it**; a chevron opens its page. Enter starts from Today, the deck page and the end. Undo offers itself for 5 s after each answer | Clicking a deck tile opens it; each tile has its own Study. Undo offers itself for 5 s. The end offers the rest of today |
| Motion | Staggered 12 px rise on entering a screen; 120 ms fades in Study | A fade on entering a screen; **nothing** on reveal or card change | Rise on entering; card fades in 160 ms; the answer turns in 220 ms; the answered segment lands; ring and streak at the end |
| Friction items it answers | 1, 2, 3, 5, 6, 7, 8, 10, 13, 14 | 1, 2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14 | 1, 2, 3, 6, 7, 8, 10, 11, 12, 13, 14 |
| Cost to build for real | The approved plan as it stands | More: Today and Study are rebuilt, and three flows change, so their tests change (owner approves each flow; the master reviews each test) | Most: deck tiles, the track, the end screen, and values the screens do not get today (below) |

### What each would need that the screens do not have today
I have not checked the IPC contracts for these; each is a question for the master, and a CCR if the value is missing.
- **B and C:** when the next card is due, on the Study end screen (the deck page's done view already shows it).
- **C:** the streak in days. React may not compute it (all such logic lives in `crates/core`).
- **C:** time spent and cards remembered in the session, if the end screen should not count them in the UI.
- **All three:** nothing new for intervals, counts, the 12-week map or Coming up; they exist.

### Where a version collides with a rule or an owner answer
| Version | Collision | What I would do |
|---|---|---|
| B | Today's deck list says "4 due" in words; **A-Q19** says deck-list counts are plain coloured numbers | Needs wobbblefoot's word if B's Today is chosen. The coloured counts stay on the deck page and the Decks page |
| B | The card has no tile behind it. Card HTML lives in the iframe and note types may paint their own background, which would show as a box | Keep the iframe transparent as today and accept a box for such note types; or keep a tile in B. To be tried in the real app before deciding |
| C | The answer "turns" on every reveal, hundreds of times a day. The rule I set is that what is used most moves least | I built it because the approved plan named it. **I recommend dropping it** for a plain fade |
| A, C | The ring animates its stroke; the Hard rule allows motion on transform and opacity only | Another technique in the real build (the existing Progress primitive), or no ring animation |
| B, C | Intervals read "10 min", "4 days". Today's "<10m" carries a meaning (learn-ahead) that the sketch drops | The real wording must keep it, e.g. "under 10 min"; the text comes from the core's formatter, not from React |
| C | Two-line answer buttons are not pills | A deliberate step past the floor; they need a radius token of their own |
| All | New strings (B's sentences, C's plain words) in every locale; pills must not truncate in German or at 125 % | The usual i18n and reflow gates on the real build |

## My recommendation
**B for Today and Study, C's end of session, A's deck table for the Decks page.** Reasons:
1. **Study is where the hours go.** B removes everything that is not the card and adds the two things the walk found missing: a sense of progress and a visible undo. It also has no motion on the two actions repeated hundreds of times a day, which keeps the 50 ms budget safe.
2. **Today has one job on most days: start.** B says how many and how long in a sentence and puts one button under it. That answers friction 1, 2, 4 and 5 at once. A answers them partly; C adds more to look at before starting.
3. **The end of a session is rare enough to be a moment.** C's end tells you what you did, when the next card comes, and offers the rest of today. It is the one place where more motion is earned.
4. **A's deck table is the best place to manage decks**, with every number under a heading. It fits the sidebar's Decks page, so B's Today can stay quiet.
5. I would **leave out** C's turning answer, and C's hero on Today (the streak and the map can live on the end screen and in Statistics).

Two things only wobbblefoot can judge by feel: whether B's Today is calm or too empty, and whether C's plain-word answer buttons help or slow the eye.

## Tests added
None: no app code. The checks are two scripts kept with the prototypes, `assets/AW-EXPLORE/check/click.cjs` (the 189 checks) and `check/shoot.cjs` (pictures and console errors). Run: `node docs/orchestration/reports/assets/AW-EXPLORE/check/click.cjs docs/orchestration/reports/assets/AW-EXPLORE chromium` (or `webkit`).

## Decisions & assumptions
Owner answers applied: A-APPLE-WEB (the floor), A-APPLE-WEB-2 (go beyond the floor, rethink flows, three versions first), A-Q19 (kept in A and C; B's Today departs from it and says so). A-P16.01 and A-ANKI-REF read; nothing to apply.
Skills loaded: `apple-design`, `impeccable` (with its `craft-floor` reference; its context launcher and hooks not run, by the project rule), `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`, `micro-interaction`, `break-ui`.
1. Prototypes are outside the app on purpose (approved plan): nothing to gate, nothing to delete from `main`'s code later.
2. The demo session is six cards of "Spanish › Vocabulary" while Today says 14; finishing it shows "6 of 14" on Today, so progress carries over.
3. The copies of the Inter font (two files, 153 KB, OFL text beside them) are in the prototype folder so WebKit loads them. They are not in the app bundle.
4. B has no greeting: a line above the big sentence would be a label on a heading, which reads as decoration.
5. Key hints: A shows them under each answer, B on hover, C inside each button. Space or Enter answers Good in all three, as today.
6. `break-ui` was loaded but its worst-case pass (long deck names, 1,000 decks, zero decks) was **not** run on the sketches; it belongs to the real screens in AW-REF.
7. The prototype bar at the bottom is not part of any design.

## Requests to master
- Dependencies: none. CCRs: none yet; the list under "What each would need" becomes CCRs after the choice.
- Cross-path edits: none.
- When this branch is reviewed: it adds only `docs/orchestration/reports/AW-EXPLORE.md`, `docs/orchestration/reports/assets/AW-EXPLORE/**` and my notes and log.

## Risks noticed
- A choice made on a light sketch can disappoint in the real app; the AW-REF owner gate on the laptop stays the real judgement.
- B and C change flows that e2e and unit tests describe today. Under A-APPLE-WEB-2 those tests may change once wobbblefoot has approved the flow, each listed before and after and reviewed by the master.
- Mixing versions (my own recommendation does) must end as one language, not three; the spec amendment after the choice has to settle it.

## Screenshots
To be added after the master's quiet window: `assets/AW-EXPLORE/sheet-a.png`, `sheet-b.png`, `sheet-c.png` (five states by light and dark each).
