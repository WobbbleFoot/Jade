# Report AW-EXPLORE (P19.11) — Three versions of Today, a deck page and Study to choose from
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-EXPLORE · **Head:** see `git log` · **Base:** main@b9a74e9
**Status:** DONE — wobbblefoot chose (2026-11-30; on `main` as A-APPLE-WEB-3), the mix is built and checked as a fourth page, and `docs/DESIGN_SYSTEM.md` is amended. Second session of this step: `apple-designer-f7`, plan `notes/apple-designer-plan-3-mix.md`.

**The owner on the finished mix (2026-11-30, between 10:25Z and 10:33Z, verbatim):** "Leave them. Also keep whisper and owl color. remove the config bar at the bottom of the app. after the changes, D is perfect and good to go to be implemented into the main app with You and master working together". ("Leave them" answers my question about two old commits; see Revision 1.)

## Revision 1 (2026-11-30): the master's review, round 1, and the owner's last change

| Finding | What I did |
|---|---|
| **F1.** The spec's rule "Today shows a tile only for a deck with cards due, at most eight; the tree moves to Decks" is a flow change the owner has not approved, and the spec binds every agent | `DESIGN_SYSTEM.md` §5.1: the tile rule now reads "one for each top-level deck, in the user's own order". The cap is its own item, opening "Proposed; pending the owner's approval in the AW re-plan. Do not build it before that approval:". The sketch's last line is labelled "(proposed)". §5.1a opens with the same mark. I agree with the finding |
| **F2.** `d.html`'s worst-case data used the name of a real published deck, with its authors' handles, three times; the repo is public | Replaced by an invented name of the same length and shape, in `d.html` and in this report. Also replaced, though not listed: a real textbook series title inside the Japanese deck name. A search for the old names over this branch's files finds none. **My mistake:** realistic test data does not need real names |
| The old names remain in two earlier commits of this branch (never pushed) | Put to the owner as a question, because a first push to a public repo cannot be taken back. Answer: "Leave them." The master advised the same. History is untouched |
| **Owner:** "remove the config bar at the bottom of the app" | `d.html` shows no prototype bar. The bar and its switches (glow, button colour, data) remain for the checks behind `?bar=1`; the space it needed is given back to the page. `index.html` says so. `sheet-d.png` is retaken without the bar |
| **Owner:** "keep whisper and owl color" | No change: they are the page's defaults and the spec's values |

Checks after these changes, on the committed files: `chromium: 367 checks, 0 failed`; `webkit: 367 checks, 0 failed`; `shoot.cjs chromium`: "no console errors, no page errors, no failed requests"; `colors.cjs`: "every required value is over its line". The five new checks are the page as the owner opens it: no bar; a deck's name opens its page; Escape returns; six cards by keyboard reach the end; back to Today with no error. I looked at the retaken `sheet-d.png`: no bar on any of the ten pictures, the layouts as before.

**What the owner's sentence does and does not settle.** It confirms the two picks and the mix as the design to build. It does not replace the build plan: the re-plan of P19.03–P19.10 still comes to the owner in plan mode before any file under `app/` changes (plan 3, step 4), and it names the Today cap in one plain line for a yes or no. The owner saw D, which shows that rule with the demo data ("1 deck has nothing due today. All 4 decks ›"); I do not read "D is perfect" as their word on the cap of eight, which only the 200-deck data shows.

## The choice and the mix (2026-11-30)

**wobbblefoot's words, in order:** "I really love the fast animation speeds in focus and I love the overall feel of Alive the best so try to incorporate the mixture of the two and if possible, try to use some very light Gradient Diffusion in the bg (Should be barely visible) and make it according to lore accurate colour for Athena the Greek Goddess" · "Appendation to previous prompt: Keep animations fast and yet still feel fluid" · "Make sure the buttons are in a colour that eases viewing pleasure with athena's own colour and black" · on the glow: "build it, default to "whisper" … Pick one strength from the page, then move on. Another round of looks would stall the work."

**So:** C's look, layout and flows; B's speeds, kept fluid; a barely visible page background in Athena's colours; an action colour that fits them and black. My own recommendation (B for Today and Study) was not taken. The mix is **`assets/AW-EXPLORE/d.html`** ("D · The mix"), linked first on `index.html`.

### What I picked on the page, and why
| Pick | Value | Why (numbers from `check/colors.cjs`) |
|---|---|---|
| Glow strength | **whisper** | The owner's default. Light: the furthest colour the tint reaches is `#f3f8e6`, 2.7 from the page in OKLab×100 (about 2 is the smallest step a careful eye sees side by side). Dark: the brightest point is `#151107`. No check forced weaker |
| Glow colours, light | `#dcfcf4`, `#f0fad4`, `#fff5d6` at 0.5 | **A tint that darkens the light page fails the contrast tests**: the coloured count text passes at only 4.70–4.77:1 on today's plain page, and my first tint (7 % of the full colours) took it to 4.41. So in light the three colours are as bright as the page: luminance 0.9131–0.9148 against 0.9143, worst contrast 4.69 |
| Glow colours, dark | `#6fa39b`, `#8c9a4e`, `#d2ac47` at 0.10 | The colours themselves, thin. Lowest text contrast on the tinted black: 6.20 (the blue count) |
| Button colour | **the grey-green ("glaukos")**: light `#2a797d` with white writing, link `#1d676a`; dark `#6bb6ba` with `#071f20` writing, link `#89cfd3` | Writing on the pill 5.09 and 7.36; link on the page 6.03 and 11.93, on a tile 6.56 and 9.56. Against the answer and count colours it sits 0.95 to 4.05 times as far as those colours sit from each other, in normal, protan and deutan vision |
| Not gold | fill `#ddb84c` / `#d8b45c` | It reads well (8.99, 9.03) but sits on the data colours: the pill is 0.52× from orange in normal vision, **0.18× from green for protanopia** (1.3 against 7.1), and the bronze link 0.54× from the red count. In dark 0.40–0.58×. Gold stays in the glow |

The reference is measured, not chosen: "×" means the distance to the nearest of blue, red, orange and green, divided by the smallest distance between any two of those four in the same kind of vision. Both colours are weak for tritanopia (the grey-green 0.41–0.91×), where blue and green are close for every colour; that kind is rare and every action has a text label. The colour-blind figures come from a simulation whose matrices I wrote from memory (the script says so): an indication, not a test with people. A hue scan from green to blue (165–235) changed the result little; hue 200 sits between the two.

### What the mix changes in C, and why
| C | D | Reason |
|---|---|---|
| A track of six segments | One continuous bar; its leading end keeps the last answer's colour | A real session has no fixed length (Again cards return) and runs to hundreds |
| No remaining counts, no ••• menu in Study | Both are there | The counts are what Anki users steer by; "More actions" is a test contract |
| Second button line "I knew it · in 10 min" | Line 2 is "in under 10 min"; the gloss sits beside it only while there is room | With the core's wording or German it wrapped unevenly |
| The question moves up when the answer shows | The card is anchored at its top edge | Nothing the eye is on should jump |
| The whole card tile blinks on each card; the answer "turns" in 220 ms | The tile stays; content fades in 100 ms; the answer fades in 120 ms and rises 4 px | "Fast and yet still feel fluid"; nothing done all day moves |
| Entering a screen: 460 ms, 50 ms steps | 240 ms, at most three 30 ms steps: done by 300 ms | The same |
| Ring animates its stroke, 600 ms | Two half rings turned by transform, at most 400 ms | The Hard rule: transform and opacity only |
| Streak tick 420 ms after 900 ms | 240 ms after 100 ms | No long start delay |
| Key hint on the filled pill: white on a lightened chip (under 4.5:1) | The pill's own text colour with a thin ring | Contrast |
| A tile for every deck | A tile for each top-level deck with cards due, at most eight; one line names the rest and links to Decks | See the worst-case pass |
| A soft shadow under the study card | Flat | The floor: no resting shadow |

### Worst-case pass (`break-ui`; the page's Data switch: Worst case, Empty, 200 decks, One card)
**What broke**
| # | Severity | Field | Worst-case value | What happened | Fix (in `d.html`) |
|---|---|---|---|---|---|
| 1 | Broken | deck name, subdecks | "MedLab Overhaul for Part 1 & 2 (v12, tagged) — Tarni/Brellowick/Quelmar <merged>" with 14 subdecks | The name and the subdeck line ran out of the tile, across its neighbour and off the page (284..1498 in a tile of 260..744; the page scrolled sideways to 1,580 px of 1,280) | The tile's one column may shrink (`grid-template-columns: minmax(0, 1fr)`); name clamps at two lines; subdeck line ends in an ellipsis; both keep a tooltip |
| 2 | Broken | deck page title | the same name, window 700 px | The title made the page 777 px wide in a 700 px window | Same rule on the title's column, plus `max-width: 100%`; a word too long for a line breaks inside itself |
| 3 | Broken | session length | 120 cards; unknown total | C's six fixed segments cannot show it | The continuous bar |
| 4 | Ugly | "Coming up" | 340 due in one day | C sets the bar height at 10 px per card: 3,400 px | Bars scale to the largest day; a zero day keeps a 4 px stub |
| 5 | Fragile | the three numbers on the deck page | 1,284 · 12 · 9,999 at 700 px | By my arithmetic within a few pixels of the tile's inner width | The row wraps |
| 6 | Ugly | end-screen facts | "2 h 5 min", "120 of 135" | C's three boxes are a fixed 172 px | Boxes take their content's width |
| 7 | Fragile | every string from data | `<merged>`, `&` | The sketch wrote data straight into HTML | Escaped in one place; the app never injects such text as HTML anyway |

Seen and measured: 1 (in the pictures, and by the check with the fix removed) and 2 (by the check). Reasoned from C's code and fixed before D first ran: 3 to 7.

The pixel figures in rows 1 and 2 were measured with the first version of the worst-case data. After the master's review (finding F2) its long deck name, which was a real published deck's name with its authors' handles, was replaced by an invented one of the same length and shape (the unbreakable part is still 24 characters), and one real textbook title by a plain phrase. The checks were run again on the new data (see Revision 1); the figures were not re-measured.

**Decisions made**
- Deck names wrap to two lines, then clamp; the whole name is in a tooltip. A single word too long for the line (German "Rechtsschutzversicherungsgesellschaften") breaks before its last letter: ugly, and left as it is. Shrinking the type or hyphenating a name in an unknown language would be worse.
- **Tiles do not hold a deep tree.** With 200 decks, tiles for all of them would be a wall of 100 rows. Today shows up to eight top-level decks that have cards due, in the user's order; the tree, drag-and-drop and rename live on the Decks page as the labelled list the spec already had. This keeps one piece of my first recommendation (A's table), for a reason of function.

**What held up:** counts in the thousands (separators), a count of 1 ("1 card is waiting"), zero decks (an empty state with one next step), one card ("1 card done.", "Day 1 of a new streak."), a streak of 365, a CJK name, a right-to-left name, an emoji-first name, a one-letter name, a 190-character question, intervals such as "3.9 months", a 400-character deck description.

### Checks (the runs before the review, 2026-11-30, between 10:05Z and 10:18Z; Revision 1 has the final ones: 367 checks)
| Check | Result |
|---|---|
| `node …/check/click.cjs <dir> chromium` | `chromium: 362 checks, 0 failed` |
| `node …/check/click.cjs <dir> webkit` | `webkit: 362 checks, 0 failed` |
| `node …/check/shoot.cjs <dir> <out> chromium` and `webkit` | "no console errors, no page errors, no failed requests", 65 pages each |
| `node …/check/colors.cjs <dir>` | "every required value is over its line" |
| Red proof of the tile check | With the tile fix removed: `362 checks, 4 failed` (the name and the subdeck line outside the tile). Restored: 0 failed |

The 362 checks are A, B, C and D in light, dark and Reduce Motion, and D alone for: the default glow and button colour; both switches; "More actions", the "Card area" and the labelled counts in Study; the question's position before and after reveal (equal to half a pixel); the end ring's label; and, with each worst data set at 1280 and 700 px, nothing wider than the window, nothing outside its tile, no text under 12 px, no error. A first run of the switch checks failed because they read a colour while it was still easing; they now wait for the state they expect.

Looked at by me. From the first run, before the fixes: D's Today light, answer light and end dark at full size; the choices sheet (both button colours, and the glow off and soft, in light and dark) and the worst-case sheet at sheet size. From the final run: the committed `sheet-d.png` (Chromium) and WebKit's `sheet-d` at sheet size, and the worst-case Today in light at full size. The first run showed two faults that the final pictures no longer have: a green hairline on the ring at zero and at the bottom, and the switch bar wrapping to three rows. The choices and worst-case sheets are not committed (0.5 MB and 1.3 MB); `shoot.cjs` makes them again.

### Not verified (said plainly)
- **Banding on this laptop's panel.** The plan asked for a look at the panel. I see screenshots, not the panel, and I saw no rings in them. By calculation the dark tint's brightest channel climbs to level 21 of 255 over about 680 px, so it rises one level about every 30 px, the smallest step eight bits allow; whether that shows as rings on the T480's panel is for the owner's eyes at the gate. If it does: weaker, or no tint in dark. Never a blur.
- **GNOME Web itself**, smoothness, screen readers, RTL layout, 125 % text, long translations: as before, not checked on the sketches.
- **How the motion feels.** The durations are set from the rules and checked for function; no frame times were measured, and a picture does not show motion.
- The tritanopia weakness above; and the simulation itself.

### What goes to the build plan
- The spec amendment is in this branch: `DESIGN_SYSTEM.md` §1 (principle 6 and the new principle 12), §2.1 (Glaukos accent, the page tint), §2.3 (`--r-tall`), §2.5 (budget by frequency), §3 (answer button, deck tile, session bar, ring, undo chip), §4, §5.1, new §5.1a (Decks), §5.2, §5.3, §9.
- **Flow changes, owner-approved in plan 3:** every deck tile has its own visible Study pill; undo offers itself for 5 s; the end of a session offers "Keep going" inside today's limits. New here, for the re-plan's approval: Today shows only decks with cards due, at most eight.
- **Data** (the master's answer, 2026-11-30): the next-card time exists (`studyCongratsInfo`); the collection streak, session time and remembered count need CCR-STUDY-SUMMARY, to be written when the re-plan names exactly what each screen shows.
- For AW-REF: `sheetOpen` in Study is a contract (CARDINFO-BROWSE); the session bar and tile shrink rules above; RTL needs the bar's direction mirrored.

## Summary (first session, 2026-11-29: the three versions)
- Three clickable prototypes, **A Calm**, **B Focus**, **C Alive**, each with Today, a deck page, Study (question, answer, four answers, undo) and the end of a session, in light and dark, on the same sample data. One index page links them.
- They are stand-alone pages under `docs/orchestration/reports/assets/AW-EXPLORE/`. **No file under `app/` changed**: no baseline, bundle, test or gate is touched.
- They keep the floor of A-APPLE-WEB (17 px text, 12 px minimum, flat tiles, pills, black dark page, the app's Inter font and token values) and differ in what the app is about, and in how the screens work.
- A friction list of the three real screens (14 items) drove the flow ideas; it is below.
- My recommendation is at the end: **B for Today and Study, C's end of session, A's labelled deck table for the Decks page.**

**How to open:** `docs/orchestration/reports/assets/AW-EXPLORE/index.html` in a browser (from this branch's worktree: `.claude/worktrees/apple-designer/docs/orchestration/reports/assets/AW-EXPLORE/index.html`). In GNOME Web, the engine Athena uses on this laptop: `epiphany <that path>`.

## "Ends with" (from the approved plan)
| Check | Result |
|---|---|
| The index and every version open with no console error | ✔ Chromium and WebKit (Playwright's builds), final run on the committed pages: `shoot.cjs` printed "no console errors, no page errors, no failed requests" for 31 pages in each engine |
| Each version clicks through Today → Study → answers → end → back, in light and dark | ✔ `click.cjs`, final run on the committed pages: **189 checks, 0 failed** in Chromium and **189 checks, 0 failed** in WebKit. Per version and per mode (light, dark, Reduce Motion): one click from Today reaches the first card; click and Space show the answer; click and keys 1–4 answer; undo is on screen after an answer and Z takes it back; six answers end the session with the answers given in order; Today then shows 6 done; the deck page opens; Escape returns; no text under 12 px on any screen |
| Screenshots of each on a contact sheet | ✔ 30 states and the index in both engines. Looked at: the three sheets (twice, before and after fixes), and `a-today`, `b-today`, `c-today` in light and `c-answer` in dark at full size, and WebKit's `b-today` three times while chasing the font. Committed: `sheet-a.png`, `sheet-b.png`, `sheet-c.png` (Chromium). The other 27 full-size pictures were seen only at sheet size |
| Report with the friction list, what each costs, my recommendation | This file |

### A finding on the way: the display cut of the font in WebKit
- In WebKit the large titles first came out wider and looser than in Chromium. I wrongly took that for a font that had not loaded, twice (first "another folder", then "any file on a `file://` page"), and changed the loading each time with no effect.
- Asking the engine settled it: the font **was** loaded (`document.fonts` showed it, and the text was narrower than in the fallback). What differs: **this WebKit build does not apply Inter's optical-size axis by size; Chromium does.** The same 72 px headline measured 500 px in WebKit against 460 px in Chromium. With the axis named by hand (`font-variation-settings: "opsz" 32`) it measures 461 px and 458 px.
- The prototypes now name the axis per type size, so they look the same in both engines. The font is built into `fonts.css` as data (generated by `check/embed-font.cjs`), which also makes the folder work on a checkout without `app/node_modules`.
- **This reaches the app** (told to the master): the app relies on `font-optical-sizing: auto`. If the real Tauri webview behaves like Playwright's WebKit, large titles are wider on Linux than in the Chromium baselines, and the tracking tuned in AW-TOKENS was tuned on the display cut. Not verified in the real webview. Plan: settle it with one measurement there, then name the axis per type token on the Inter platforms in AW-PRIM.
- **Settled on 2026-11-30 (measured by the master in the real app webview, WebKitGTK 2.54.2; I saw the numbers, not the run):** the same headline ("14 cards today.", Inter Variable 600, 72 px, −0.022em) is 502.453 px as drawn, 502.453 px with `"opsz" 14` and 461.125 px with `"opsz" 32`. As drawn equals `"opsz" 14`, so the real webview does not apply optical sizing by size. This is **R31** in RISKS, open, assigned to me. The fix (a unitless optical-size value per type token, applied on the Windows and Linux platform classes only) goes into the re-plan of P19.03–P19.10 for wobbblefoot's approval and is built in AW-PRIM. Until then the Linux app draws every title above 14 px with the small-text cut; the Chromium baselines do not show that.

### Not verified (said plainly)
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
Second session (2026-11-30). Owner answers applied: A-APPLE-WEB-3 (the choice: in D and in the spec amendment), A-APPLE-WEB and A-APPLE-WEB-2 (the floor; flows shown first), A-Q19 (D's tiles and the Study bar keep plain coloured counts, each with a label). Skills loaded with the Skill tool: `apple-design`, `impeccable` (launcher and hooks not run; `craft-floor` read), `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `micro-interaction`, `break-ui` (`CATALOG.md` read; the worst-case pass was run this time), `ponytail`, `verification-before-completion`. Decisions of the second session are in "The choice and the mix" above; the first session's follow.
1. Prototypes are outside the app on purpose (approved plan): nothing to gate, nothing to delete from `main`'s code later.
2. The demo session is six cards of "Spanish › Vocabulary" while Today says 14; finishing it shows "6 of 14" on Today, so progress carries over.
3. The Inter font is built into `assets/AW-EXPLORE/fonts.css` as data (204 KB, generated; the OFL text is beside it). It is not in the app bundle. Two copied font files were committed in `d81d306` and removed again in the next commit; they remain in this branch's history (153 KB).
4. B has no greeting: a line above the big sentence would be a label on a heading, which reads as decoration.
5. Key hints: A shows them under each answer, B on hover, C inside each button. Space or Enter answers Good in all three, as today.
6. `break-ui` was loaded but its worst-case pass (long deck names, 1,000 decks, zero decks) was **not** run on the sketches; it belongs to the real screens in AW-REF.
7. The prototype bar at the bottom is not part of any design.

## Requests to master
- **Review of this step, then the docs-only merge** the master decided on 2026-11-30 (no CI job starts for `docs/**`): APPROVE → MERGE-LOCK → merge `main` in → quick gate (G0, G8) and gitleaks over the branch's commits → no external URL, no large binary → a PR as the record, merged with the noreply author → MERGED, MERGE-UNLOCK.
- Dependencies: none. CCRs: CCR-STUDY-SUMMARY (collection streak, session time, cards remembered), to be written with the re-plan; the next-card time needs none (`studyCongratsInfo`).
- Cross-path edits: none.
- Files added in the second session: `assets/AW-EXPLORE/d.html` (43,962 B after Revision 1), `check/colors.cjs`, `sheet-d.png` (318,208 B after Revision 1); changed: `shared.js` (two hooks), `index.html`, `check/click.cjs`, `check/shoot.cjs`; `docs/DESIGN_SYSTEM.md`; notes, log, plan 3. **A departure from plan 3:** the role handoff `handoffs/APPLE_DESIGNER_HANDOFF.md` is kept and current, not deleted. The re-plan starts in a fresh session, and that file holds the standing rules, the contracts and what the re-plan must contain. It goes when the re-plan is approved.
- When this branch is reviewed: it adds only `docs/orchestration/reports/AW-EXPLORE.md`, `docs/orchestration/reports/assets/AW-EXPLORE/**` and my notes and log.

## Risks noticed
- A choice made on a light sketch can disappoint in the real app; the AW-REF owner gate on the laptop stays the real judgement.
- B and C change flows that e2e and unit tests describe today. Under A-APPLE-WEB-2 those tests may change once wobbblefoot has approved the flow, each listed before and after and reviewed by the master.
- Mixing versions (my own recommendation does) must end as one language, not three; the spec amendment after the choice has to settle it.

## Screenshots
`assets/AW-EXPLORE/sheet-d.png`: the mix (Today, deck, question, answer, end; light above, dark below; glow at whisper, grey-green buttons).
`assets/AW-EXPLORE/sheet-a.png`, `sheet-b.png`, `sheet-c.png`: each shows Today, deck, question, answer and end, light on the top row and dark below (Chromium, 1280 × 800 per screen). Re-make them with `check/shoot.cjs`.
