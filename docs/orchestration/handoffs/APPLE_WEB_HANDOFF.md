# Handoff to Apple Designer: Apple-web redesign of Athena's UI (AW)

> **For:** Apple Designer (`.claude/agents/apple-designer.md`: Fable 5.2, high effort, may spawn sub-agents), run as its own main session with `claude --agent apple-designer`. The master should read §1 and §2 too, because they change who does what.
> **From:** wobbblefoot's side session (Claude Code, not the master), written 2026-11-29 (real clock) at wobbblefoot's request.
> **Status:** a proposal until wobbblefoot confirms §2 to you in your own session. The quotes in §2.1 are the only owner statements in this file; everything else is the side session's research and recommendation.
> **Checked against:** `main` at `625dd6a` (143/155, no agent running, main's push CI green).
> **What the side session changed in the repo:** this file and `.claude/agents/apple-designer.md`. Both are untracked; the master stages them by name if wobbblefoot wants them in history.

This file is long because wobbblefoot asked for every detail. §1 is the whole task. Everything after it is reference that §1 points into.

| You need | Read |
|---|---|
| What to do, in order | §1 |
| What wobbblefoot said, what still needs their word, the entry to transcribe | §2 |
| Why the UI reads clunky, with file and line evidence | §3 |
| The new visual language (the content for `DESIGN_SYSTEM.md`) | §4 |
| The target for each screen | §5 |
| Which sections of `DESIGN_SYSTEM.md` change | §6 |
| Your skills, and the briefs you give sub-agents | §7 |
| The AW steps and their order | §8 |
| Checks that decide "done" | §9 |
| What to show wobbblefoot at the owner gate | §10 |
| Risks and constraints | §11 |
| Measurements and research behind the numbers | Appendices A–C |

---

## 1. Prompt

You are Apple Designer. You own this redesign from the spec to the last screen. wobbblefoot finds Athena's UI clunky and wants it to look like Apple's website (apple.com) while staying smooth, seamless and readable. Do steps 1–8 in order.

**Plan first.** You start in plan mode. Step 1 and a deep plan for steps 2–8 come before any edit: read the code this file cites, check its evidence against the current `main`, ask wobbblefoot D1–D10, and present a plan that covers every AW step, the full token and motion design, the risks and where you disagree with this file. Your agent file lists what the plan must contain. Writing starts when wobbblefoot approves the plan.

**How you fit the team.** The master (`claude --agent master`) still owns `main`. It merges, runs the merge gates, keeps LOG, BOARD, PROGRESS and ASSIGNMENTS, and is the only one who writes `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`. You work in your own worktree on branches `agent/apple-designer/<STEP>`, follow `docs/orchestration/SUBAGENT_PROTOCOL.md` for commits and reports, and hand each finished step to the master for gates and merge. D10 (§2.2) is your path grant. wobbblefoot relays between your session and the master's, or points the master at your report in `docs/orchestration/reports/<STEP>.md`.

**Sub-agents.** Do the design-critical work yourself: the spec, tokens, primitives, the three reference screens and the motion. Spawn sub-agents for smaller, bounded tasks: moving one screen to the new type tokens, regenerating and listing baselines, writing one spec from §9, building a contact sheet. Give each one task, its own worktree, the paths it may touch, the check that says it is done, and two or three skills to load first (§7). Read its diff yourself before it enters your report. The machine is an 8-core T480 with 15 GB of RAM: run a few at a time, and none while the master runs G6.

1. **Confirm with wobbblefoot.** Put decisions D1–D10 (§2.2) to wobbblefoot in one message. Done when each decision has their own answer in your session.
2. **Have the answer recorded.** Give the master the confirmed text for `A-APPLE-WEB`, starting from §2.3 and changed to match what wobbblefoot actually said. Done when the entry is on `main`, indexed for the AW steps, P15.06, P16.06 and every later UI step, and logged as a `DECISION`.
3. **Rewrite the spec.** Carry §4 and §5 into `docs/DESIGN_SYSTEM.md` using the edit list in §6. Done when no line of `DESIGN_SYSTEM.md` contradicts `A-APPLE-WEB`. From then on your sub-agent briefs cite `DESIGN_SYSTEM.md`, which stays the only design source; this file is history.
4. **Rewire skills** as §7 lists, in the same branch as step 3. Done when `docs/orchestration/SKILLS.md` matches §7 and every skill named there is installed.
5. **Plan the AW steps** (§8) and give the plan to the master for ASSIGNMENTS, PROGRESS and BOARD. P15.06 gains a dependency on the last AW step.
6. **Do the steps.** Check each one against §9, by eye as well as by gate, before you report it. The master gates and merges.
7. **Hold the owner gate** (§10) after the three reference screens. The remaining screens start after wobbblefoot approves the look.
8. **Report** to wobbblefoot when the plan is agreed, at the owner gate, and when the last AW step has merged.

---

## 2. Owner decisions

### 2.1 What wobbblefoot said (verbatim, to the side session)

The request, 2026-11-28:

> "The UI for Athena is so clunky. can you do in depth research for any claude skills or how would you write for the master agent to make the UI look like Apple's websites? While also being smooth and seamless and readable"

The side session answered with a summary that listed three choices it had made (two kinds of screen; UI agents on Opus at high effort; an owner gate after three screens) and said the plan overrides part of A-Q17. wobbblefoot's reply, 2026-11-29:

> "Can you yourself write this long handoff to the master with evrey detailed thing mentioned by making an md in the project somewhere that the master can read"

That reply asks for this file. It does not answer the choices one by one, which is why step 1 exists.

After the first version of this file (addressed to the master), 2026-11-29:

> "Make a few changes, instead of master, the agent name is Apple Designer, make necessary changes, also apple designer is a Fable 5.2 running high and also allow it to make sub agents for smaller tasks"

That settles who does the work (D5). How Apple Designer shares the repo with the master (D10) is the side session's reading of it.

### 2.2 Decisions to confirm (step 1)

Ask for "agree" to take D1–D7 and D10 as written, and a yes or no each for D8 and D9.

| # | Decision | What it changes | If wobbblefoot says no |
|---|---|---|---|
| D1 | Athena takes its visual language from apple.com, app-wide. | Supersedes `DESIGN_SYSTEM.md` §2.2 (type table), §2.3 (radii, resting shadows), §3 Button shapes, §6 body sizes, and the "no strict Apple emulation" half of A-Q17 for visual language. | The work is a polish pass inside the present spec: do only the 12 px floor, the flat surfaces and the motion. |
| D2 | Two kinds of screen (§4.1): reading screens get the full look at 17 px; working screens (Browse, editors, options, Settings) keep their density at 14 px. | A 200k-row table stays dense. | One kind: every screen at 17 px. Expect Browse and the editors to lose about a third of their rows. |
| D3 | Dark mode uses a black page with `#1d1d1f` tiles (§4.3). | `--bg-window` and `--bg-content` in dark; the two built-in themes are retuned. | Keep today's dark surfaces (`#1c1c1e` / `#232325`). |
| D4 | Tests that pin superseded values are updated to the new spec: `tokens.test.ts` ("body text is 13/18 on macOS and 14/20 elsewhere", "the spacing, radius and type scales match the spec"), primitive snapshot tests, and the 400 visual baselines. No other test is changed to pass. | This is the owner approval the master's merge rule 7 asks for, limited to those tests. | Stop: the redesign cannot land without it. |
| D5 | Apple Designer does this work: a new agent on Fable 5.2 at high effort, run as its own session, allowed to spawn sub-agents for smaller tasks. | Already stated by wobbblefoot (§2.1). The ten existing sub-agents stay `sonnet`/`medium`. Fable costs more than Sonnet. | — |
| D6 | Owner gate: wobbblefoot approves Today, Deck overview and Study before any other screen is redone (§10). | One pause in the plan. | All screens fan out after the primitives land. |
| D7 | wobbblefoot's screen-reader walkthrough (P15.04b) waits until the AW screens have merged, so it is done once, on the final UI. | P15.04 closes later; P15.06 already depends on it. | The walkthrough happens now and is spot-checked again after AW. |
| D8 | Add a `webkit` Playwright project to hosted CI for the navigation and motion specs only (no second baseline set). | Tests the engine family users get; today every UI test runs in Chromium. Adds CI minutes. | Chromium only, plus wobbblefoot's check in `just dev`. |
| D9 | Install the `make-interfaces-feel-better` skill (Jakub Krehel, MIT), after you read its whole `SKILL.md`. | One more third-party skill in `~/.claude/skills/`. The side session did not install or read it. | Skip it; the installed skills cover the work. |

| D10 | Path grant. On its own branches Apple Designer and its sub-agents may edit `app/src/design/`, `app/src/app-frame/`, every folder under `app/src/features/`, `app/e2e/`, `docs/DESIGN_SYSTEM.md` and `docs/orchestration/SKILLS.md`. The master still merges to `main`, gates, logs and writes the answers file. While AW runs, the master tells Apple Designer before dispatching another agent onto those paths. | These paths belong to design-system, ui-study, ui-authoring and the master today. | Apple Designer writes the spec and reviews; the three UI agents build under the master, as the first version of this file had it. |

### 2.3 Entry for the master to transcribe (step 2)

> **A-APPLE-WEB — Athena takes its visual language from apple.com.** wobbblefoot found the UI clunky and asked a side session how to make it look like Apple's website. Owner's request, verbatim: "The UI for Athena is so clunky. […] make the UI look like Apple's websites? While also being smooth and seamless and readable". Confirmed to Apple Designer on *<date>*: "*<wobbblefoot's words>*".
> - **Supersedes:** `DESIGN_SYSTEM.md` §2.2 type table, §2.3 radii and resting shadows, §3 Button shapes, §6 body sizes (13/14 px), and the "no strict Apple emulation" part of A-Q17 as far as visual language goes.
> - **Unchanged:** no macOS private API (A-Q17); no SF Pro or SF Symbols files; no Apple logos, product imagery or copy; no faked macOS chrome on Windows or Linux; tokens only; Base UI; CSS-only motion with no animation library; bundle and startup budgets; WCAG 2.2 AA; i18n; RTL; the accent picker; the text-size preference; built-in and user themes; plain coloured count numbers (A-Q19); every Hard rule in `CLAUDE.md`. Card content inside the iframe keeps its note-type styling (parity).
> - **Contrast tests outrank Apple's values.** Where a measured value fails a test, take the nearest passing value.
> - **Tests:** the tests that pin superseded values (D4) are updated to the new spec. No other test is changed to pass.
> - **Agents:** the Apple Designer agent (Fable 5.2, high effort) does the AW steps and may spawn sub-agents for smaller tasks (D5), with the path grant of D10. The master keeps `main`, the gates, the log and this file.
> - **Action (Apple Designer; steps AW-…):** rewrite `DESIGN_SYSTEM.md`, then the AW steps in `ASSIGNMENTS.md`, with an owner gate after the three reference screens. The master merges each step.

Drop or reword every bullet wobbblefoot did not agree to.

---

## 3. Why the UI reads clunky (evidence, `main` at `625dd6a`)

Counts are of non-test `.ts`/`.tsx` under `app/src`. Screenshots named below are in `app/e2e/__screenshots__/gallery.visual.spec.ts/`.

**The agents built the spec faithfully. The spec describes a dense Mac utility.** `DESIGN_SYSTEM.md` §2.2 sets body text at 13/14 px, the largest title at 26 px, and three sizes below 13 px. Skills cannot fix that; the spec has to change.

| Symptom | Evidence |
|---|---|
| **Small text** | `text-footnote` (10 px): 141 uses in 70 files. `text-subheadline` (11 px): 38 uses in 30 files. Together 179 uses of text under 12 px, across 85 files. `text-callout` (12 px): 69. `text-body` (13 or 14 px): 114. `text-headline` (13 px): 48. `text-large-title` (26 px, the largest heading): 4. Nothing on any screen is larger than 26 px except the 44 px deck numerals. |
| Where the 10–11 px text is | Deck counts (`design/primitives/Badge.tsx:55`), answer-button intervals and key hints (`features/study/Reviewer.tsx:231`, `:236`), "0 cards studied today" (`features/home/TodayScreen.tsx:352`), "Estimated time" (`features/deck/DeckOverview.tsx:438`), every chart tick, legend and caption on Stats, field labels in the Add window, group headers in Browse. Most-affected files: `options/FsrsOptions.tsx` (9), `stats/StatsScreen.tsx` (7), `editor/occlusion/OcclusionEditor.tsx` (7), `notetypes/CardsTab.tsx` (6), `editor/FieldEditor.tsx` (6), `app-frame/AboutWindow.tsx` (6). |
| **Boxes inside boxes** | Screens wrap content in `CARD = "rounded-xl bg-content p-5 shadow-raised"` (`TodayScreen.tsx:74`, `DeckOverview.tsx:76`); Deck overview stacks three such cards for a description, three numbers and a sparkline. `shadow-raised`: 23 uses. `border-separator`: 74 uses. |
| **Heavy buttons** | `design/primitives/Button.tsx:39–42`: primary, secondary and destructive all carry `shadow-raised`; shapes are `rounded-sm` (6 px) and `rounded-md` (10 px). The answer buttons are four shadowed boxes, and Good is marked with a 2 px green ring (`Reviewer.tsx:213–216`). |
| **No clear first action** | Today shows a shadowed "New Deck" button beside the title and "Study All" inside a card. Deck overview puts "Study Now" in a row with three equal-weight shadowed buttons. |
| **Loud data colour** | Deck overview sets its 44 px numerals in the count colours: blue, brown-orange, green (`DeckOverview.tsx:423–432`). Sidebar icons are accent-tinted (`design/primitives/Sidebar.tsx:98`). |
| **Narrow, timid layout** | Today and Deck overview sit in a `max-w-3xl` column (`TodayScreen.tsx:73`), about 608 px of content in a 1280 px window. The 12-week heatmap is about 190 px wide. The "All caught up" state is a 17 px line and a small button in an empty screen (`study-reviewer-done-light.png`). |
| **Hard screen swaps** | `app-frame/AppFrame.tsx:517–518` remounts the screen by `key` on every navigation. `app-frame/screens.tsx:311` shows `<Loading />` (a centred spinner, `:288`) as the Suspense fallback. Nothing in `app/src` calls `startViewTransition` or sets `view-transition-name`. |
| **Screens do not move** | Of 104 feature component files (outside the gallery), 2 use a spring or presence utility (`study/Reviewer.tsx`, `insights/Dashboard.tsx`) and 7 contain any `transition-` or `animate-` class. Primitives animate; screens appear. |
| **Navigation loses place** | `app-frame` has no scroll handling: nothing restores the scroll position on Back. |
| **Gaps in what the gates see** | Visual and e2e tests run in Chromium only (`app/playwright.config.ts`: one project), while the app runs on WebKitGTK, WKWebView and WebView2. The `onboarding-*.png` baselines show an opener button, so the flow's own look is in no baseline. No frame-time probe exists in `app/src` (§2.4 of the spec describes one). |

The light palette is already Apple's: `--bg-window #f5f5f7`, `--bg-content #ffffff`, accent fill `#0071ec` (apple.com: `#0071e3`), accent text `#006add` (apple.com links: `#0066cc`). Colour values are not the problem. Size, shape, nesting, emphasis and movement are.

---

## 4. Target language

Values marked *measured* were read from the computed styles of apple.com, apple.com/macbook-air and apple.com/apple-intelligence on 2026-11-28 (Appendix A). Everything else is this handoff's proposal.

### 4.1 Two kinds of screen

| | Reading screens | Working screens |
|---|---|---|
| Which | Today, Deck overview, Study and its done state, Onboarding, Stats, Insights, Card info, Custom study, every empty, error and loading state | Browse, Add/Edit and the field editor, Image occlusion, Note types, Deck options, Settings, Import/Export, Maintenance, Profiles, command palette, menus, dialogs |
| The user | reads and decides | scans and operates |
| Body text | `reading`, 17 px | `ui`, 14 px |
| Rows | 44 px | tables 32 px regular, 28 px compact; sidebar and form rows 32–44 px |
| Primary button | large, 44 px | medium, 32 px |
| Opening | screen title, one lead sentence, one primary pill, then tiles | toolbar and content; no hero |

Both kinds share every token below. A working screen is the same language at lower volume, with its density kept.

### 4.2 Type

| Token | Size / line height / weight | Tracking *measured* (SF Pro) | Use |
|---|---|---|---|
| `display` | 48 / 52 / 600 | −0.003em | Large numerals (tabular); headline of onboarding and done states |
| `screen-title` | 40 / 44 / 600 | 0 | The one title of a reading screen |
| `section-title` | 28 / 32 / 600 | +0.007em | Section headings; the title of a working screen or window |
| `lead` | 21 / 29 / 400 | +0.011em | The sentence under the title. At weight 600 with a 25 px line height: tile titles |
| `reading` | 17 / 25 / 400 | −0.022em | Body of reading screens, list rows, large button labels |
| `ui` | 14 / 20 / 400 | −0.016em | Body of working screens; control labels, legends, secondary text |
| `fine` | 12 / 16 / 400 | −0.01em | Footnotes, hints, key hints, chart ticks, group overlines |

Sizes and line heights are *measured* and scale with `--text-scale` as today.

- **The floor is 12 px.** `fine` is the smallest text in the app at text scale 1. Anything a user must read to operate a screen (a control's label, a column header, a count, a button) is at least `ui`.
- **Names.** The names are your call under one rule: a new token never reuses an old token's name. `headline` and `body` exist today at 13 px and 13/14 px, so reusing them would silently resize 162 call sites. Old and new tokens coexist until the last screen has moved, then the old ones are deleted (§8, AW-CLEAN).
- **Weights** are 400 and 600. Today's titles use 700. Emphasis inside a size is `font-semibold` on the same token.
- **Tracking per font.** The measured column is SF Pro's when a site sets it by hand. On macOS the stack resolves to the system font, which applies its own size-specific tracking: start at 0 there and compare the result with the measured column. On Windows and Linux the font is Inter with its optical-size axis on (`design/fonts.css` bundles `opsz`; `global.css` sets `font-optical-sizing: auto`), so large sizes already use the tighter display cut. Starting values for Inter, the side session's estimates to tune by eye: 0 at `fine`, −0.006em at `ui`, −0.011em at `reading`, −0.014em at `lead`, 0 at `section-title` and above. The `.platform-*` classes in `tokens.css` already carry per-platform overrides.
- **One body size per kind on every platform.** The 13 px macOS / 14 px elsewhere split goes.
- **Narrow windows.** `screen-title` scales down to 28 px with `clamp()` and container units; `display` to 34 px.
- **Text behaviour.** Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`, every count, timer and table number `tabular-nums`. Prose columns are 45–75 characters wide.

**Old to new.** Each use is moved by hand, because the right target depends on the kind of screen.

| Old token | Reading screen | Working screen |
|---|---|---|
| `large-title` 26/700 | `screen-title` | `section-title` |
| `title-1` 22/700 | `section-title` | `section-title` |
| `title-2` 17/700 | `lead` semibold | `reading` semibold |
| `title-3` 15/600 | `reading` semibold | `ui` semibold |
| `headline` 13/600 | `reading` semibold | `ui` semibold |
| `body` 13–14 | `reading` | `ui` |
| `callout` 12 | `ui` | `ui`, or `fine` for a footnote |
| `subheadline` 11 | `ui` | `ui` for a label or header, `fine` for a hint or overline |
| `footnote` 10 | `ui` if it is needed to operate, else `fine` | same rule |
| `numeral-xl` 44/600 | `display` | — |

### 4.3 Colour and surfaces

| Token | Light | Dark today | Dark target |
|---|---|---|---|
| `--bg-window` (page) | `#f5f5f7` (unchanged, equals apple.com) | `#1c1c1e` | `#000000` *measured* |
| `--bg-content` (tile) | `#ffffff` (unchanged) | `#232325` | `#1d1d1f` *measured* |
| `--bg-grouped` / `--bg-grouped-row` | follow page / tile | `#1c1c1e` / `#2c2c2e` | `#000000` / `#1d1d1f` |
| `--bg-elevated` (popovers, sheets) | unchanged | `#2c2c2e` | unchanged |
| Opaque sidebar | takes the page colour | `#1e1e20` | takes the page colour |

- Each dark colour is *measured*; pairing them as page and tile is this handoff's mapping, and D3 asks wobbblefoot about it.
- Colour token **names stay as they are**, so user themes (P14.03) keep working. The built-in Graphite and Paper themes are retuned so the page is darker than the tile in dark and the tile is lighter than the page in light. The first-paint background at `tokens.css:746` follows the new page colour.
- **Text colours stay.** apple.com uses `#1d1d1f` for text, `#6e6e73` for secondary text (about 5.1:1 on white, 4.7:1 on `#f5f5f7`) and `#86868b` for tertiary text (about 3.6:1 on white, below AA). Athena's `--label`, `--label-2` and `--label-3` are already darker and pass the contrast tests; keep them.
- **The accent marks actions only:** the one filled primary pill, links, the focus ring and selection. It leaves sidebar icons, headings and decoration.
- **Data colours** (new, learning, to review; again, hard, good, easy; flags; chart series) appear as small dots, thin bars, chart marks, and numerals up to `ui` size. A-Q19 stands: deck-list counts are plain coloured numbers. Numerals at `lead` size and above take the label colour, with a data-colour dot beside their label.
- **Materials.** The toolbar and answer bar keep `--material-blur` (`saturate(180%) blur(20px)`) over a translucent surface, which already equals apple.com's navigation bar (*measured*: `saturate(1.8) blur(20px)` over an 80 % surface). Blur stays on those two bars and on popovers. Reduce Transparency and the Linux sidebar rules are unchanged.

### 4.4 Shape, elevation and lines

| Token | Today | Target | Used by |
|---|---|---|---|
| `--r-xs` | 4 | 4 | Badges, heatmap cells, `<kbd>` |
| `--r-sm` | 6 | 8 *measured* | Inputs, small controls, thumbnails, row highlights |
| `--r-md` | 10 | 10 | Menu items, toasts |
| `--r-lg` | 14 | 14 | Popovers, menus, sheets, dialogs |
| `--r-xl` | 20 | 28 *measured* | Tiles and the study card |
| `--r-full` | 9999 | 9999 | Every button and segmented control (apple.com: 980 px, *measured*) |

- **Resting surfaces are flat.** Tiles, buttons, cards and inputs carry no shadow. `--shadow-1` and the `shadow-raised` utility end with no uses and are removed.
- **Floating surfaces keep their shadows:** `--shadow-2` for popovers, menus, toasts and a row while it is dragged; `--shadow-3` for sheets and dialogs.
- **Hairlines mark structure, not boxes.** They stay between rows inside a tile (inset to the text edge), under the toolbar once content scrolls beneath it, under table headers and between split-view panes. Outlines around cards and panels go.
- **Accessibility outranks flatness.** Text inputs keep their `--control-border` outline (WCAG 1.4.11). A control whose state shows through a moving thumb (segmented control, switch) keeps the edge it needs. Under `contrast-more` a tile gains a hairline.
- Concentric rule as today: inner radius = outer radius − padding.

### 4.5 Components

- **Tile** (new primitive). The only container on reading screens. `--bg-content`, radius `--r-xl`, padding 24 or 32 px, no border and no shadow at rest. A tile holds content, never another tile; inside it, grouping comes from spacing and inset hairlines. Carries a `data-tile` attribute for the gallery walker (§9). The Insights card map already calls its 24 px squares "tiles" (`--insights-tile-size`); pick the primitive's name with that in mind.
- **Button.** Every variant is a pill with no resting shadow.

  | Variant | Look |
  |---|---|
  | `primary` | `--accent` fill, `--accent-fg` label. One per screen, sheet or dialog. |
  | `secondary` | `--fill-3` fill, `--label` text. |
  | `plain` | `--accent-text`, no fill. As a navigation link it takes a trailing chevron that flips in RTL. |
  | `destructive` | `--danger-fill`, `--danger-fg`. In dialogs. |

  | Size | Height | Label | Horizontal padding |
  |---|---|---|---|
  | `sm` | 28 px | `ui` | 12 px |
  | `md` | 32 px | `ui` | 16 px |
  | `lg` | 44 px | `reading` | 24 px |

  Hover and pressed are colour shifts through `color-mix`; press keeps the `press` utility (scale 0.97). Disabled, loading and focus-ring behaviour are unchanged; the ring follows the pill.
- **List row** (reading screens). 44 px, `reading` name, numeric columns in `ui` under a header row so a number never appears unlabelled. Hover is a `--fill-3` highlight with radius `--r-sm`, instant in and 120 ms out.
- **Count** (`Badge.tsx` `CountPill`). `ui`, tabular, plain coloured number (A-Q19), zero dimmed as today.
- **Toolbar.** Stays 48 px with the bar material. Its hairline and material appear once content scrolls beneath it (§4.7). Title in `ui` semibold.
- **Sidebar.** Rows 32 px, `ui` labels, icons in `--label-2`, the selected row a `--fill-3` row with radius `--r-sm`, group headers `fine` semibold in `--label-2`.
- **Segmented control.** A `--fill-3` pill track with a pill thumb; labels `ui`.
- **Table.** `--table-row-regular` 32 px and `--table-row-compact` 28 px (today 28 and 22), `ui` text, header `ui` semibold in `--label-2`. Virtualisation reads these tokens already.
- **Inputs.** `ui` text (`reading` in a reading-screen form), radius `--r-sm`, `--control-border` kept. Labels above a field are `ui` in `--label-2`.
- **Grouped form** (Settings-style rows). Rows at least 44 px, label `ui`, footnote `fine`, groups as tiles on the page colour.
- **Empty state.** `section-title`, one `reading` sentence in `--label-2`, one primary pill, centred in the free space.
- **Skeleton.** Mirrors the screen's tiles (same radius, same positions) so content arriving does not shift the layout. Shown only after 150 ms, as today.
- **Charts.** Tick labels `fine`, legends and captions `ui`, tile titles `lead` semibold. Series colours and their contrast tests are unchanged.
- **`<kbd>` hints.** `fine`.
- **Icons.** Lucide at 1.5 px stroke: 16 px beside `ui`, 20 px beside `reading`.
- **Links.** `--accent-text`; inside prose they are underlined, so colour is never the only cue.

### 4.6 Layout

- Tile grids are at most 980 px wide and prose at most 680 px (*measured*). Today's reading column is about 608 px.
- Tiles sit 12 px apart. Sections sit 48–64 px apart. A tile's padding is 24 px, or 32 px for a hero tile.
- A reading screen opens with a `screen-title`, one `lead` sentence and one primary pill, then tiles. Secondary actions are plain links beside the pill or live in the toolbar.
- Layout is fluid: `clamp()` and container queries, with no jump at a breakpoint. The existing narrow-window behaviour (`app-frame/useNarrowWindow.ts`) stays.
- At 125 % text scale nothing clips or overlaps, in English and in the longest shipped locale. Button groups wrap; a pill never truncates its own label.

### 4.7 Motion (CSS and platform APIs only)

**Budget by frequency.** Answering a card happens hundreds of times a day and keeps today's motion and its 50 ms budget. A screen change happens dozens of times and gets a short transition. Onboarding and the done state are rare and may be expressive.

- **Screen change.** `document.startViewTransition`, called directly on the DOM (the Preact migration rules out React's `<ViewTransition>`), feature-detected, with today's instant swap as the fallback. The state update must finish inside the callback (`flushSync` in React; `preact/compat` exports the same call).
  - Only `<main>` takes part: it carries a `view-transition-name` and the root is excluded, so the sidebar and toolbar stay live.
  - The outgoing screen fades out in `dur.micro` (120 ms). The incoming one fades in while rising 12 px on `spring-smooth`. On Back it settles from 12 px above. The whole change ends within 500 ms.
  - `::view-transition { pointer-events: none }`, so the new screen takes clicks from its first frame. A second navigation calls `skipTransition()` on the running one. Keyboard input reaches the new screen throughout.
  - Card-to-card inside Study stays on the existing in-screen spring. View transitions are for screen changes.
- **Shared elements.** A deck row's name becomes the Deck overview title: the activated row gets a `view-transition-name` at the moment of navigation, since names must be unique. Try the Study pill growing into the card tile in the motion lab and show it at the gate; drop it if it reads as decoration.
- **Hold, then swap.** `screens.tsx:132` already has `preloadScreen`. Preload a screen's code on hover and focus of whatever leads to it. On navigation the outgoing screen stays until the incoming one has its code and first data, for up to 150 ms; after that the transition goes to a skeleton that matches the screen. `<Loading />` remains the fallback for a cold failure path.
- **Entrance.** Title, lead, pill, then tiles, 40 ms apart, each a 12 px rise with a fade. At most six items stagger; the rest arrive with the sixth. It runs once per navigation: a data refresh changes values in place.
- **Scroll.** The toolbar gains its hairline and material once content scrolls beneath it. Tiles below the fold fade and rise 8 px as they first enter view. Both use `animation-timeline` behind `@supports`, with the static look as the fallback. The toolbar is outside the `<main>` scroller, so the CSS-only route needs a named timeline with `timeline-scope`, which was not probed (Appendix B); a small scroll listener that toggles a `data-scrolled` attribute is an accepted route.
- **Scroll position.** A forward navigation starts at the top. Back and Forward restore the position the screen had.
- **Hover.** Highlights appear at once and leave in 120 ms.
- **Curves.** Fades and colour changes use `cubic-bezier(0.4, 0, 0.6, 1)` (*measured*; apple.com runs it at 240–320 ms). Add it as a token and use it with `dur.medium`. Movement uses the existing springs.
- **Reduce Motion.** A screen change is the 150 ms crossfade with no shared elements, no rise and no stagger; scroll reveals are off.
- **Slow machines.** Degrade in this order when the frame-time check (§9) fails: drop the shared element, then the rise (fade only), then the transition (instant swap). §2.4 of the spec describes a frame-time probe for `backdrop-filter`; none exists in code, so the motion step builds one probe and uses it for both.
- **Reference machine:** wobbblefoot's ThinkPad T480 (Intel UHD 620), WebKitGTK 2.54.2 on Wayland. Appendix B lists what that engine supports.

### 4.8 Seamless and readable: the rules that are easy to miss

- Data that arrives after first paint changes values in place. Space is reserved, so nothing jumps.
- The spinner page never flashes between screens that are already loaded.
- Focus lands where the user expects after every navigation, and a key pressed straight after navigating acts on the new screen. This area has open risks (R12, R16, R17, R21, R26); the motion step runs the entire Playwright suite.
- Reading text has a line height of at least 1.4 and a measure of 45–75 characters. Headings are tight (1.08–1.14).
- Every count has a label, every icon-only button a tooltip and an accessible name, as today.
- Hit targets stay at least 28 × 28 px; on reading screens rows and the primary pill are 44 px.

---

## 5. Screen targets

### 5.1 Reference screens (built first, shown at the owner gate)

**Today** (`features/home/`). Today: `today-light.png`, `frame-light.png`.

```
Good morning                                         screen-title
9 to review · 5 new · about 3 min                    lead; numbers in the label colour, the rest secondary
( Study All )                                        the one primary pill, 44 px

┌──────────────────────────────────────────────────────────────┐
│ ◔ 0 of 14 done today      ▢▢▢▢▢▢▢▢▢▢▢▢  last 12 weeks        │  tile: ring + heatmap across the tile
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ Decks                           New    Learning   To review  │  lead semibold + ui column headers
│ ⌄ Biology                         1        0          3      │  44 px rows, reading names
│     Cells                         1        0          3      │
│   Default                         0        0          0      │
└──────────────────────────────────────────────────────────────┘
```

- "New Deck" moves to the toolbar as a plain button. Hovering or focusing a deck row reveals a small Study pill and the ••• menu.
- States: empty (new user), loading, error, done, worst case (`today-empty`, `today-loading`, `today-error`, `today-done`, `today-worst`).

**Deck overview** (`features/deck/`). Today: `deck-overview-light.png`.

```
‹ Decks                                              plain link
Japanese                                             screen-title (the deck name)
The N4 list from the textbook, plus anything…        reading, in the 680 px prose column
( Study Now )   Custom study ›   Options ›   Browse deck ›

┌──────────────────────────────────────────────────────────────┐
│     2               0               4                        │  display, label colour
│   ● New           ● Learning      ● To review                │  ui + data-colour dot
│   About 1 min                                                │  ui, secondary
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ Coming up                                                    │  tile
└──────────────────────────────────────────────────────────────┘
```

- States: done, done with learning cards pending, done by limits, empty, loading, error, worst case (`deck-done*`, `deck-empty`, `deck-loading`, `deck-error`, `deck-worst`).

**Study** (`features/study/`). Today: `study-reviewer-light.png`, `study-reviewer-answer-light.png`, `study-reviewer-done-light.png`.

```
Spanish › Vocabulary                              4 · 4 · 4   •••     ui; counts keep their colours
                 ┌────────────────────────────────┐
                 │            el perro            │   the card tile: radius 28, flat, centred
                 │            ─────────           │   in the free space; widths stay 560/720/960
                 │            the dog             │
                 └────────────────────────────────┘
          <1m          <6m          <10m          4d                  ui, secondary, tabular
      ( ● Again )  ( ● Hard )   (   Good   )  ( ● Easy )              four equal 44 px pills
           1            2            3            4                    fine
```

- Good is the screen's filled primary; the other three are `--fill-3` pills with their data-colour dot. In the question state, Show Answer is one wide filled pill. Two-button mode follows the same rule.
- The done state: `display` headline, the session's numbers as `display` numerals with `ui` labels, when the next card is due in `reading`, one primary pill (Back to Decks) and Custom study as a link.
- The card's own HTML and CSS inside the iframe are untouched.

### 5.2 Remaining reading screens (after the owner gate)

| Screen | Path | Target |
|---|---|---|
| Stats | `features/stats/` | `screen-title` with the scope and period controls beside it. Charts in tiles on the 980 px grid, 12 px apart. Tile titles `lead` semibold, legends and captions `ui`, ticks `fine`. The calendar heatmap spans its tile. The retention table uses `ui` with a labelled header. |
| Insights | `features/insights/` | Dashboard, deck, card and map views follow Stats. KPI numerals are `display` in the label colour. The card map keeps its own tile tokens. |
| Onboarding | `features/onboarding/` | Each slide: a `display` headline, one `lead` sentence, one primary pill. The three starting choices are tiles. Add gallery entries that render the slides themselves, so they are in the baselines. |
| Card info | `features/card-info/` | Plain-language facts as `reading` rows with `ui` labels; the timeline and review table in tiles. |
| Custom study and filtered decks | `features/filtered/` | A sheet in the same language: `section-title`, `reading` choices, one primary pill. |
| Empty, error and loading states everywhere | — | The Empty state primitive of §4.5. Errors say what happened and what to do next (§8 of the spec), in `reading`. |

### 5.3 Working screens (after the owner gate)

They keep their structure and density. Each one takes the new tokens, loses its sub-12 px text, its resting shadows and its box outlines, and gets pill buttons.

| Screen | Path | Notes |
|---|---|---|
| Browse | `features/browser/` | Table rows 32/28 px in `ui`. Sidebar group headers `fine` semibold. The footer count and the modifier hint move from 10 px to `fine`. Zebra striping stays if it still reads calm; a hover highlight may replace it. |
| Add and Edit | `features/add/`, `features/editor/` | Field labels `ui`. Field editors keep their outline. The format bar is a flat pill-shaped strip. Add is the one primary pill. |
| Image occlusion | `features/editor/occlusion/` | Tool labels and hints reach the floor; the canvas is untouched. |
| Note types | `features/notetypes/` | Master list rows 32 px; tabs and the template editor in `ui`; CodeMirror keeps its mono size. |
| Deck options | `features/options/` | Groups become tiles on the page colour; rows at least 44 px; footnotes `fine`; live previews `ui`. `FsrsOptions.tsx` has the most sub-12 px text in the app. |
| Settings | `features/settings/` | Same grouped form. |
| Import and export | `features/import/` | Result lists in `ui`; counts labelled. |
| Maintenance, profiles | `features/maintenance/`, `features/profiles/` | Same rules. |
| Frame chrome | `app-frame/` | Sidebar and toolbar per §4.5. Command palette results in `ui` with `fine` shortcut hints. About window, sync dialogs and the profiles sheet reach the floor. |
| Sync and plugin prompts | `features/sync/`, `features/plugins/` | Dialog rules: `section-title`, `reading` explanation, pills, destructive on the right. D10 covers these paths. |

---

## 6. `DESIGN_SYSTEM.md` edit list (step 3)

| Section | Change |
|---|---|
| Opening quote | Add: since A-APPLE-WEB the visual language (type scale, surfaces, shape, spacing, motion curves) follows apple.com; the app still behaves natively on each platform. |
| §1 Principles | Add a principle: large type, few flat surfaces, one filled action per screen; 12 px floor. Rule 2 (one obvious next action) now has a visible form: the one primary pill. |
| §2.1 Colour | Dark surfaces per §4.3. State the accent rule and the data-colour rule. |
| §2.2 Typography | Replace the table with §4.2, including the per-font tracking rule and the single body size per kind. |
| §2.3 Spacing, radius, elevation | Radii and elevation per §4.4; add the layout widths and gaps of §4.6. |
| §2.4 Materials | Unchanged. Add: blur on the two bars and popovers only. |
| §2.5 Motion | Add the frequency budget, the screen change, hold-then-swap, entrance, scroll, the new curve and the degrade ladder (§4.7). |
| §2.6 Iconography | Icon sizes per type token. |
| §3 Components | Button and the new Tile per §4.5; the other entries of §4.5. |
| §4 App structure | Sidebar and toolbar per §4.5; the two kinds of screen (§4.1). |
| §5.1–5.3 | The reference targets of §5.1. |
| §5.4–5.11 | The notes of §5.2 and §5.3. |
| §6 Platform adaptation | The "Body size" row becomes: reading 17 px, UI 14 px on every platform. |
| §7 Accessibility | Add: no text under 12 px at text scale 1; 44 px rows and primary pill on reading screens. |
| §9 Checklist | Add: no text under 12 px; one filled primary; no resting shadow on tiles, buttons, cards or inputs; no tile inside a tile; reading screens open with title, lead and pill; screen changes use the shared transition; Back restores scroll. |

---

## 7. Skills (step 4)

Every skill named in this section was found in `~/.claude/skills/` on 2026-11-29; `apple-hig:review` is listed in the session's skills beside `apple-hig`. Appendix C has the research behind the choices.

**Your own set.** Always: `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, plus the team-wide `ponytail` and `verification-before-completion`. Load the rest by step kind. The same lists are the first tool calls you name in a sub-agent's brief.

| Step kind | Skills |
|---|---|
| Tokens and type | `apple-design`, `impeccable` (typeset), `emil-design-eng` |
| Primitives and frame | `apple-design`, `impeccable`, `accessibility-compliance` |
| Reading screens | `apple-design`, `impeccable` (layout, typeset, distill), `break-ui` |
| Working screens | `apple-design`, `impeccable` (layout, typeset, quieter), `accessibility-compliance` |
| Motion | `page-transition-animation`, `choreograph`, `animation-performance`, `60fps-animation`; before planning it, `improve-animations` and `find-animation-opportunities` (read-only planners) |
| Reviewing a step before you report it | `impeccable critique`, `design-review`, `apple-hig:review` (app chrome: sidebar, toolbar, sheets, settings) |

**`SKILLS.md`, per-agent table.** Add an `apple-designer` row with the set above. The three UI agents keep building UI after AW, so their rows change too:

| Agent | Add to Always | Add to When | Remove |
|---|---|---|---|
| design-system | `apple-design`, `emil-design-eng` (moved up from When) | motion: `page-transition-animation`, `choreograph`, `animation-performance` | `taste-skill` from When |
| ui-study | `apple-design` | `impeccable layout`, `typeset`, `distill` | `react-view-transitions` (a React component; no code uses it and Preact rules it out) |
| ui-authoring | `apple-design` | `impeccable layout`, `typeset`, `quieter` | — |

The line under the table becomes: UI agents run `/impeccable audit` and `polish` on every UI step before reporting, paired with `frontend-design` and `apple-design`.

**`SKILLS.md`, Conflicts:**

- Replace the "Apple design skills" line with: `apple-design` is assigned to Apple Designer and the UI agents since A-APPLE-WEB. Its JavaScript spring examples translate to the CSS spring tokens, and its gesture sections apply only where Athena has a gesture. `apple-hig` is a review reference. A-Q17 still rules out macOS private API, SF Pro and SF Symbols.
- `page-transition-animation`: use its View Transitions API sections; its Framer Motion sections conflict with the no-library rule.
- `taste-skill` is scoped by its own description to company websites: it moves from the UI-step pairing to P16.06.
- `liquid-glass` (SwiftUI only), `glassmorphism` (large blurred surfaces on integrated graphics), `epic-design` and `gsap-*` (animation libraries) stay out of AW steps.
- `impeccable` runs in its Operate mode on app screens with `DESIGN_SYSTEM.md` as the brief. The existing rule stands: no second `DESIGN.md`, no hooks.

**Sub-agent briefs.** A brief names the one task, the worktree and branch, the paths, the `DESIGN_SYSTEM.md` sections to read, the two or three skills to load first, and the check from §9 that says it is done. Sub-agents follow every Hard rule in `CLAUDE.md` and end commits with the project's `Co-Authored-By` line.

---

## 8. The AW steps (step 5)

Split and rename as you see fit; steps over about 500 changed lines get sub-steps as usual. Each row is one branch and one report for the master.

| Step | Who | Scope | Needs |
|---|---|---|---|
| AW-SPEC | you; the master transcribes and merges | Steps 2–5 of §1. | D1–D10 answered |
| AW-TOKENS | you | New type tokens and utilities beside the old ones; radii; dark surfaces and theme retune; the fade curve; `tokens.test.ts` moved to the new spec; a gallery Type page showing every token in Inter and, on macOS, the system font. | AW-SPEC, P18.08 |
| AW-PRIM | you; sub-agents for single primitives | Tile; Button; Sidebar; Toolbar; SegmentedControl; Table row heights; inputs and Field; grouped form; EmptyState; Skeleton; Badge and CountPill; Kbd; chart text; frame chrome. Primitives use new type tokens only and no `shadow-raised`. | AW-TOKENS |
| AW-REF | you | Today, Deck overview, Study and all their states, to §5.1. | AW-PRIM merged |
| AW-GATE | you, wobbblefoot | §10. | AW-REF merged |
| AW-MOTION | you | §4.7: screen change, preload on intent, hold-then-swap, entrance, scroll, scroll restore, the frame-time probe, the motion-lab readout, the navigation specs. | AW-PRIM merged |
| AW-READ | you; one sub-agent per screen | Stats, Insights, Onboarding, Card info, Custom study, to §5.2. | AW-GATE approved |
| AW-WORK-1…n | sub-agents, one per screen; you review | Browse · Add, Edit and Image occlusion · Note types · Deck options · Settings and Profiles · Import, Export and Maintenance, to §5.3. | AW-GATE approved |
| AW-REST | sub-agents; you review | Command palette, About, sync dialogs, profiles sheet, `features/sync/`, `features/plugins/`. | AW-GATE approved |
| AW-CLEAN | you | Delete the old type tokens and utilities, `--shadow-1` and `shadow-raised`; add the retired-utility test and the gallery walker (§9); final baselines. | every step above |
| P15.06 | design-system, under the master | As planned. | AW-CLEAN, P15.04 |

### 8.1 Sequencing

- **P18.08 first.** It produces the final Insights baselines; AW-PRIM then regenerates almost every baseline once. P18.09 and WIRE-P15.01b can finish before the screen steps start.
- **Baselines.** AW-PRIM changes nearly all 400 images. Each later step regenerates only its own sections (`PW_VISUAL=1`, `--update-snapshots`, every changed image reviewed) and lists them in its report, so the review can see that nothing else moved. Local G6 is the master's and runs on a quiet machine: pause your sub-agents when the master asks.
- **Bases.** AW-PRIM merges before any screen step starts, so every screen branch and sub-agent starts from a base that has the primitives.
- **Preact.** `master/PREACT` and AW both touch `app/src/design/` and `app/src/app-frame/`. Settle the order with the master before starting AW-TOKENS. The motion step calls the DOM API, so it is the same work under React or Preact.
- **Bundle.** R19 has the total bundle at +10.7 % of a temporary +12 % limit. AW is CSS plus a small navigation wrapper and one primitive; every AW step runs `--only G7` before it reports.
- **Entire Playwright suite.** AW-PRIM and AW-MOTION change shared helpers and the frame: run the entire suite before reporting them (the master's lesson from PR #5).
- **P15.04b** follows D7.

---

## 9. Done when

Each line is a gate, a test, or a named owner check.

1. `tokens.test.ts`: every type token is at least 12 px at text scale 1 (in force from AW-CLEAN).
2. A retired-utility test in the style of `no-raw-values.test.ts`: `app/src` contains no `text-footnote`, `text-subheadline`, `text-callout`, `text-headline`, `text-body`, `text-title-1/2/3`, `text-large-title`, `text-numeral-xl` or `shadow-raised` (from AW-CLEAN).
3. A gallery walker spec, non-visual so hosted CI runs it on every OS, over every screen entry in light and dark:
   - the smallest computed font size of visible text outside card iframes is at least 12 px;
   - tiles and buttons compute `box-shadow: none` at rest outside `contrast-more`;
   - `[data-tile] [data-tile]` matches nothing;
   - a reading-screen entry shows at most one filled primary button.
4. Navigation spec under mock IPC, Today → Deck overview → Study → Back → Back: `startViewTransition` runs once per navigation, `<Loading />` never mounts, and Back restores the scroll position.
5. Key-after-navigation spec: Space pressed straight after opening Study acts on the card, and a click on the new screen during the transition lands.
6. Layout-stability spec: with mock IPC delayed 300 ms, the three reference screens record a cumulative layout shift under 0.05.
7. A reduced-motion snapshot of a screen change shows the crossfade only.
8. The motion lab shows the worst and median frame time of the last screen change and the last card change, and dev builds print the same line to the console per navigation. **Owner check** on the reference machine through `just dev`: worst at most 34 ms, median at most 17 ms. Ask the master to add it to "Waiting on wobbblefoot". If it fails, apply the degrade ladder of §4.7 and ask again.
9. Every existing gate stays green: G0–G8, axe 0, the contrast tests, tokens only, i18n, RTL, 125 % text scale without clipping, G7 at its current limits, and answer → next card under 50 ms.
10. Each AW report attaches a before/after contact sheet of the screens it touched, light and dark.
11. wobbblefoot approved the three reference screens at the owner gate.

---

## 10. The owner gate (step 7)

Show wobbblefoot, after AW-REF merges:

- One contact sheet: Today, Deck overview, Study question, Study answer and Study done, before and after, light and dark, at 1280 × 800.
- How to try it: `just dev` on `main`, then Today → a deck → Study → Back. The real webview on their laptop is the only place the feel can be judged.
- Four questions: Is the text size right? Is the black dark mode right (D3)? Are the pills and flat tiles right? Does anything still feel clunky?

Their comments go into tokens and primitives first, then the reference screens, before AW-READ and AW-WORK start. When AW-MOTION merges, ask once more about the screen change and run check 8.

---

## 11. Risks and constraints

| Risk | Handling |
|---|---|
| Size of the change: 85 files hold sub-12 px text and almost every baseline moves. | Old and new tokens coexist so `main` stays shippable between steps; contact sheets make the review possible. |
| Working screens lose density. | D2 and §4.1. Browse, the editors and options stay at 14 px. |
| View transitions block pointer input by default and can reopen the first-key races (R26, PREACT-FOCUS). | `pointer-events: none` on the transition root, `skipTransition()` on re-navigation, checks 4 and 5, the entire Playwright suite. |
| WebKitGTK on Intel UHD 620 may not hold 60 fps with blur plus a transition. | The probe and the degrade ladder (§4.7); owner check 8. Frame rates on that machine were not measured by the side session. |
| Tests pin the old spec. | D4. |
| Bundle limit (R19). | CSS first; G7 per step. No new dependency and no new font file: Inter's optical-size axis is already bundled. |
| Preact branch conflicts. | §8.1. |
| Long strings at 125 % in pills (German, RTL). | §4.6; the existing 125 % and RTL gates. |
| User and built-in themes. | Colour token names stay; Graphite and Paper are retuned (§4.3). |
| Reviewer speed. | Card-to-card motion and the iframe are untouched; the 50 ms budget is check 9. |
| Looking like Apple versus copying Apple. | The app takes a visual language: type scale, spacing, flat tiles, pills, curves. It ships no Apple font, icon, logo, image or copy, and does not reproduce an apple.com page. P16.06 (the public website) needs the most care here: it must read as Athena's own site. |

**Left alone on purpose:** the card iframe and note-type styling; native menus and window chrome; `font-feature-settings`; chart palettes; copy casing (buttons and group headers are Title Case today while §8 of the spec says sentence case; raise it with wobbblefoot if you want it settled).

---

## Appendix A — apple.com measurements

Method: Playwright (Chromium, 1440 × 900) loaded apple.com, apple.com/macbook-air and apple.com/apple-intelligence on 2026-11-28 and tallied computed styles of visible elements. Computed sizes, line heights and tracking are CSS values, so they hold whatever font rendered.

| What | Values |
|---|---|
| Font stack | "SF Pro Text", "SF Pro Icons", "Helvetica Neue", … |
| Type: size / line-height ratio / weight / tracking | 80 / 1.05 / 600 / −0.015em · 48 / 1.083 / 600 / −0.003em · 40 / 1.10 / 600 / 0 · 28 / 1.143 / 600 / +0.007em · 24 / 1.167 / 600 / +0.009em · 21 / 1.381 (1.19 in tiles) / 400–600 / +0.011em · 17 / 1.471 / 400 / −0.022em · 14 / 1.429 (1.286 in UI) / 400 / −0.016em · 12 / 1.333 / 400 / −0.01em |
| Radii | 28 px tiles (62 elements on the home page) · 980 px buttons · 8 px small elements · 6 px badges |
| Colours | `#f5f5f7`, `#ffffff`, `#000000` surfaces · `#1d1d1f` text and dark tiles · `#6e6e73` and `#86868b` secondary and tertiary text · button `#0071e3` · link `#0066cc` |
| Navigation bar | 44 px tall, `rgba(29,29,31,0.8)` on the measured pages, `saturate(1.8) blur(20px)`; local navigation 52–60 px |
| Easing | `cubic-bezier(0.4, 0, 0.6, 1)` at 0.24 s and 0.32 s · `cubic-bezier(0.28, 0.11, 0.32, 1)` at 0.24 s · `cubic-bezier(0, 0, 0.5, 1)` at 0.3 s on transforms |
| Widths | 980 px content · 680 px captions and prose · 1024 px navigation |

The 80 px hero size and the 24 px size are not used in §4.2. The script is not in the repo; rerun the idea with the app's own Playwright if a number needs checking.

## Appendix B — what the reference engine supports

Probed on 2026-11-28 in a bare WebKitGTK 2.54.2 web view (`webkit2gtk-4.1`, the library Tauri uses on Linux) on wobbblefoot's laptop.

| Supported | Not supported | Not probed |
|---|---|---|
| `document.startViewTransition`, `view-transition-name`, `view-transition-class`, `animation-timeline: scroll()` and `view()`, `linear()` easing, `backdrop-filter`, `text-wrap: balance` and `pretty`, `@starting-style`, `transition-behavior: allow-discrete`, container queries, `content-visibility`, `font-optical-sizing` | `interpolate-size`, `calc-size()` | `timeline-scope` and named scroll timelines; frame rates; the same features inside Tauri's window; WKWebView on macOS and WebView2 on Windows |

Feature-detect everything in §4.7 on every platform. Animating to `height: auto` needs another route, since `interpolate-size` is missing.

## Appendix C — skills research

**Finding:** the needed skills were already installed and under-used. `apple-design` was assigned to no agent; `impeccable` ran only `audit` and `polish`; the motion skills were not in the UI agents' sets.

| Skill | Verdict | Why |
|---|---|---|
| `apple-design` | Assign to Apple Designer and the three UI agents | Apple's motion, typography and materials translated for the web. |
| `impeccable` (4.11.1) | Use `typeset`, `layout`, `distill`, `quieter`, `critique` as well as `audit` and `polish` | A redesign needs its shaping commands, not only its checks. |
| `emil-design-eng` | Always, for Apple Designer and design-system | Detail and motion judgement, including "animate less what is used most". |
| `choreograph`, `page-transition-animation`, `animation-performance`, `60fps-animation` | Motion step | Sequencing, View Transitions, and frame-rate discipline. |
| `improve-animations`, `find-animation-opportunities` | Before planning motion | Read-only planners. |
| `design-review`, `apple-hig:review` | Reviewing each AW step | A second opinion by eye and against Apple's guidelines for app chrome. |
| `break-ui`, `accessible-animation`, `accessibility-compliance` | Keep | Worst-case data, Reduce Motion, WCAG. |
| `make-interfaces-feel-better` (jakubkrehel, MIT; `npx skills add jakubkrehel/make-interfaces-feel-better`) | Optional, D9 | Detail polish. Not installed and not read by the side session; third-party skills can carry injected instructions, so read it fully first. |
| Apple `DESIGN.md` from VoltAgent/awesome-design-md (MIT) | Reference only | Describes Apple's marketing pages. The side session read it and measured apple.com directly instead. |
| Community "apple-design-skill" variants | Skip | Unvetted duplicates of `apple-design`. |
| `taste-skill` | Move to P16.06 | Scoped to company websites by its own description. |
| `liquid-glass` | Skip | SwiftUI only. |
| `glassmorphism`, `epic-design`, `gsap-*` | Skip | Large blurred surfaces on integrated graphics, or animation libraries the project bans. |
| `react-view-transitions` | Remove from ui-study | A React component; Preact rules it out and no code uses it. |
| `review-animations`, `design-motion` | Not usable here | The first cannot be called by an agent; the second is for video. |

Sources:
- https://github.com/voltagent/awesome-design-md and https://getdesign.md/apple/design-md
- https://github.com/jakubkrehel/make-interfaces-feel-better
- https://snyk.io/articles/top-claude-skills-ui-ux-engineers/ (the prompt-injection warning)
- https://claude.com/blog/improving-frontend-design-through-skills
