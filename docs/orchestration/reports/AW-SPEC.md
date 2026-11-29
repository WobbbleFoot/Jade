# Report AW-SPEC — Design spec rewritten to the apple.com language; skills rewired
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-SPEC · **Head:** see `git log` (spec commit `0bf67b6`) · **Base:** main@cea46e8
**Status:** DONE (documents only; nothing in `app/` changed)

## Summary
- `docs/DESIGN_SYSTEM.md` now describes the apple.com language: the new type scale, one kind of screen at 17 px, flat tiles on the page colour, pill buttons, the black dark page, layout widths, the screen-change motion with its fallback and degrade ladder, and five new checklist lines in §9.
- `docs/orchestration/SKILLS.md` follows handoff §7: an `apple-designer` row, `apple-design` for the three UI agents, the motion skills, the changed Conflicts lines.
- This report carries what the master needs: the `A-APPLE-WEB` text (below), the AW rows for ASSIGNMENTS, PROGRESS and BOARD, and four requests.
- "Done when":
  - No line of the spec contradicts the owner's answers: ✔ searched for every old size, radius, shadow and token name; the only remaining mentions are the "old tokens" migration note (§2.2) and the retired-shadow note (§2.3).
  - Every skill named in `SKILLS.md` is installed: ✔ `ls ~/.claude/skills/` shows each one I added (`apple-design`, `emil-design-eng`, `page-transition-animation`, `choreograph`, `animation-performance`, `60fps-animation`, `improve-animations`, `find-animation-opportunities`, `design-review`, `break-ui`, `apple-hig`). `make-interfaces-feel-better` is **not** in `SKILLS.md`: it is not installed yet (D9 below).
- Quick gates: `tools/gates/run.sh --level quick --paths "docs/DESIGN_SYSTEM.md docs/orchestration/SKILLS.md"` → `GATES quick: PASS G8 · SKIP G0 G1 · FAIL —`.

## Tests added
None (documents only).

## Decisions & assumptions
Owner answers applied: none indexed for this step (A-P16.01 and A-ANKI-REF read; nothing in them applies). The step rests on wobbblefoot's answers below, which are not in the answers file yet.
Skills loaded: `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`. `impeccable`'s own context launcher was not run: this step edits no UI, and the project rule is that `DESIGN_SYSTEM.md` is the brief.

### wobbblefoot's answers (to Apple Designer, in this session's dialogs, 2026-11-29)
Each answer is the option wobbblefoot chose, quoted as it was shown.

| # | Question (short) | wobbblefoot's choice, verbatim |
|---|---|---|
| D1 | Visual language from apple.com, app-wide? | "Yes, app-wide (Recommended)" |
| D2 | Two kinds of screen? | "One kind, all 17 px" |
| D2 follow-up | Browse rows; big title on tool screens? | "17 px rows, opt-in compact, no hero (Recommended)" (default 17 px / 44 px rows; the existing compact setting is 14 px / 32 px; tool screens keep toolbar-then-content) |
| D3 | Black dark page with `#1d1d1f` tiles? | "Black page (Recommended)" |
| D4 | May tests that pin the old look be updated? | "Yes, incl. the ones found (Recommended)" |
| D5 | Model for Apple Designer's sub-agents | "Opus, high" |
| D6 | Owner gate after three screens? | "Gate after three screens (Recommended)" |
| D7 | Screen-reader walkthrough waits for the new UI? | "Wait for the new UI (Recommended)" |
| D8 | WebKit run in hosted CI for navigation and motion specs? | "Yes, nav + motion specs (Recommended)" |
| D9 | Install `make-interfaces-feel-better`? | "Install after I read it" |
| D10 | Path grant | "Yes, plus the i18n catalogues (Recommended)" |
| Baselines | Who regenerates AW baselines? | "I regenerate, master verifies (Recommended)" |

wobbblefoot then approved the plan (`~/.claude/plans/tender-toasting-tide-of-797f350c-d07b-48df-93fc-164f6900b214.md`) and added: "when the real coding actually begins pause and let me set your effort to medium".

### Text for `A-APPLE-WEB` (for the master to transcribe once wobbblefoot confirms it to the master)
> **A-APPLE-WEB — Athena takes its visual language from apple.com.** wobbblefoot found the UI clunky and asked a side session how to make it look like Apple's website. Owner's request, verbatim: "The UI for Athena is so clunky. […] make the UI look like Apple's websites? While also being smooth and seamless and readable". Confirmed to Apple Designer on 2026-11-29 by choosing, in its dialogs: "Yes, app-wide", "One kind, all 17 px", "17 px rows, opt-in compact, no hero", "Black page", "Yes, incl. the ones found", "Opus, high", "Gate after three screens", "Wait for the new UI", "Yes, nav + motion specs", "Install after I read it", "Yes, plus the i18n catalogues", "I regenerate, master verifies".
> - **Supersedes:** `DESIGN_SYSTEM.md` §2.2 type table, §2.3 radii and resting shadows, §3 Button shapes, §6 body sizes (13/14 px), and the "no strict Apple emulation" part of A-Q17 as far as visual language goes.
> - **One kind of screen.** Content is 17 px on every screen and platform; chrome and labels are 14 px; nothing is under 12 px. The Browse table defaults to 17 px text in 44 px rows; its compact setting is 14 px in 32 px rows. Tool screens (Browse, editors, options, Settings) keep toolbar-then-content with no large title.
> - **Dark mode** is a black page (`#000000`) with `#1d1d1f` tiles; the built-in themes keep that order in their own hues.
> - **Unchanged:** no macOS private API (A-Q17); no SF Pro or SF Symbols files; no Apple logos, product imagery or copy; no faked macOS chrome on Windows or Linux; tokens only; Base UI; CSS-only motion with no animation library; bundle and startup budgets; WCAG 2.2 AA; i18n; RTL; the accent picker; the text-size preference; built-in and user themes; plain coloured count numbers (A-Q19); every Hard rule in `CLAUDE.md`. Card content inside the iframe keeps its note-type styling (parity).
> - **Contrast tests outrank Apple's values.** Where a measured value fails a test, take the nearest passing value.
> - **Tests:** a test that pins a superseded value, class name or position of a control is updated to the new spec and listed, with before and after, in the step's report; the 400 visual baselines are regenerated. No other test is changed to pass, and none is skipped, deleted or weakened.
> - **Baselines:** Apple Designer regenerates them on its branch on a quiet machine, looks at every changed image and attaches contact sheets; the master's G6 at merge must show zero differences. Its sub-agents never update baselines.
> - **Agents:** Apple Designer (Fable 5.2, high effort; the owner sets its effort per step) does the AW steps and may spawn sub-agents (Opus, high effort) for smaller tasks. Its paths on its own branches: `app/src/design/`, `app/src/app-frame/`, every folder under `app/src/features/`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, and its own reports, notes and handoffs. The master keeps `main`, the gates, the log and this file, and tells Apple Designer before dispatching another agent onto those paths.
> - **Also decided:** the screen-reader walkthrough (P15.04b) waits until the AW screens have merged; hosted CI gains a WebKit run for the navigation and motion specs only (no second baseline set); `make-interfaces-feel-better` may be installed after Apple Designer has read it in full.
> - **Action (Apple Designer; steps AW-…):** `DESIGN_SYSTEM.md` is rewritten (AW-SPEC); then the AW steps in `ASSIGNMENTS.md`, with an owner gate after the three reference screens. The master merges each step.
> - **Index:** the AW steps, P15.04, P15.06, P16.06 and every later UI step.

### Decisions I made (candidates for OPEN_QUESTIONS)
1. **"One kind" is about sizes; how a screen opens follows its job** (spec §4). This is wobbblefoot's follow-up answer written as a rule.
2. **`tile-title` (21/25/600) is its own token**, where the handoff used `lead` with an overridden line height.
3. **One mover at a time in a screen change** (spec §2.5): the handoff stacks a 12 px screen rise and 12 px staggered rises. Both variants will be in the motion lab for the owner gate.
4. **Inputs are at least 36 px tall and use `reading` text**; grouped-form labels are `reading`. The handoff set these in `ui` for working screens, which D2's answer removed.
5. **Menus, popovers, tooltips and the command palette stay `ui`**: they are chrome under the one-kind rule.
6. **Copy casing is left as it is** (Title Case buttons while §8 says sentence case), as the handoff suggests.
7. **§2.1 now says `tokens.css` holds the tested colour values.** The table's label alphas and accent hexes already differed from the code since P10.01; I did not rewrite rows I am not changing.

## Requests to master
- Dependencies: none.
- CCRs: none.
- Cross-path edits needed:
  - `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`: transcribe `A-APPLE-WEB` (text above) when wobbblefoot confirms it to you, index it, log the `DECISION`.
  - `docs/orchestration/ASSIGNMENTS.md`, `docs/PROGRESS.md`, `BOARD.md`: add the AW rows below; P15.06 gains `Needs: AW-CLEAN`; P15.04b waits for AW-CLEAN (D7).
  - `.github/workflows/ci.yml` and the project list in `app/playwright.config.ts` (D8): a `webkit` project limited to `e2e/nav/`. Not needed until AW-MOTION reports; that report will name the specs.
  - Stage by name, if wobbblefoot wants them in history: `.claude/agents/apple-designer.md`, `docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md` (both untracked in the main checkout).
- Follow-ups / sequencing:
  - **P18.08 before AW-PRIM.** AW-SPEC and AW-TOKENS change no existing baseline. AW-PRIM regenerates all of them once, so it must start from a `main` that contains P18.08. Please tell me when P18.08 has merged.
  - **WIRE-WINDOWS** (ui-authoring, running) touches `App.tsx` and adds `app/e2e/windows/`. No overlap with AW-SPEC or AW-TOKENS. AW-PRIM should start after it has merged, because the secondary windows are tool screens that the primitives change.
  - **Preact:** AW uses only calls both runtimes have. Please merge `main` into `master/PREACT` after AW-PRIM and re-run the AW-MOTION specs there (R26 touches the first-key check).
  - **Owner check to add to "Waiting on wobbblefoot"** when AW-MOTION reports: `just dev`, Today → a deck → Study → Back; the motion lab must show worst ≤ 34 ms and median ≤ 17 ms.

### AW rows for ASSIGNMENTS / PROGRESS / BOARD
| Step | Title | Owner | Needs |
|---|---|---|---|
| AW-SPEC | Design spec and skills | apple-designer | — |
| AW-TOKENS | New type, size, width and curve tokens beside the old ones; Type gallery page (no existing image changes) | apple-designer | AW-SPEC |
| AW-PRIM | Value flips (radii, dark surfaces, themes, row heights), Tile, every primitive, frame chrome; all baselines regenerated once | apple-designer (+ sub-agents) | AW-TOKENS, P18.08, WIRE-WINDOWS |
| AW-REF | Today, Deck overview, Study and all their states | apple-designer | AW-PRIM |
| AW-GATE | Owner approves the three reference screens | apple-designer, wobbblefoot | AW-REF |
| AW-MOTION | Screen change, hold-then-swap, entrance, scroll, scroll restore, frame-time probe, navigation specs | apple-designer | AW-REF |
| AW-READ-1…5 | Stats · Insights · Onboarding · Card info · Custom study and filtered decks | apple-designer sub-agents | AW-GATE |
| AW-WORK-1…6 | Browse · Add, Edit and Image occlusion · Note types · Deck options · Settings and Profiles · Import, Export and Maintenance | apple-designer sub-agents | AW-GATE |
| AW-REST | Command palette, About, sync dialogs, profiles sheet, `features/sync/`, `features/plugins/` | apple-designer sub-agents | AW-GATE |
| AW-CLEAN | Delete old type tokens, `--shadow-1`, `shadow-raised`; retired-utility test; walker over every section; final baselines | apple-designer | every step above |
| P15.06 | Design polish pass | design-system | AW-CLEAN, P15.04 |

## Risks noticed
- **Hybrid `main` between AW-PRIM and each screen step:** new primitives under old layouts; Browse rows become 44 px at once. Functional, not finished.
- **Bundle:** about 24.7 KB of total headroom (CSS counts in G7) while old and new utilities coexist.
- **Fixed window sizes** for Add, Note types and Settings live in `app/src-tauri/` (platform). At 17 px a form may need a larger minimum; that would come as a request.
- **Every e2e test will run through the screen transition** once AW-MOTION lands (Chromium has the API). The entire suite runs before that report.
- **Scroll lives in each screen's own scroller**, not in `<main>` as the handoff assumed; AW-MOTION targets a `data-screen-scroller` element.
- **Disk at 81 %.** I keep at most two sub-agent worktrees alive.

## Screenshots (UI steps)
None: no UI changed in this step.
