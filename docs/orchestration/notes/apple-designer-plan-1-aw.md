# Plan: Apple-web redesign of Athena's UI (AW)

## Context

wobbblefoot finds Athena's UI clunky and wants it to look like apple.com while staying smooth, seamless and readable. The cause is the spec, not the build: `docs/DESIGN_SYSTEM.md` describes a dense Mac utility (13/14 px body, 179 uses of text under 12 px, shadowed boxes inside boxes, hard screen swaps). This plan rewrites the spec, then moves tokens, primitives, three reference screens, motion and every remaining screen to the new language, with an owner gate after the three reference screens.

AW has not started: there is no `AW-*` report, no `notes/apple-designer.md`, no `agent/apple-designer/*` branch.

## 1. What I read, and where the handoff no longer matches

Read in full: the handoff, `SUBAGENT_PROTOCOL.md`, `CLAUDE.md`, `DESIGN_SYSTEM.md`, `tokens.css`, `theme.css`, `global.css`, `fonts.css`, `motion.ts`, `presence.ts`, `tokens.test.ts`, `no-raw-values.test.ts`, `AppFrame.tsx`, `screens.tsx`, `navigation.ts`, `TodayScreen.tsx`, `DeckList.tsx`, `DeckOverview.tsx`, `Reviewer.tsx`, `StudyScreen.tsx`, `Button`, `Badge`, `EmptyState`, `Skeleton`, `Kbd`, `IconButton` (full) and the style lines of `Sidebar`, `Toolbar`, `SegmentedControl`, `Table`; `themes.ts`; `playwright.config.ts`, `gallery.visual.spec.ts`, `gallery-helpers.ts`; the answers file, `SKILLS.md`, `MASTER_HANDOFF.md`, ORCHESTRATION §1, §6, §7, the gate scripts G6 and G7. Baselines viewed: `today-light`, `deck-overview-light`, `study-reviewer-answer-light`, `study-reviewer-done-light`, `onboarding-light`, `frame-dark`.

`main` is at `48ec324`; the two commits since `625dd6a` are docs only, so the code evidence is current. My recount matches §3 of the handoff (141 `text-footnote`, 38 `text-subheadline`, 85 files, 23 `shadow-raised`, 74 `border-separator`, 608 px column, no `startViewTransition`).

Differences found:

| Handoff says | Code says | Effect on the plan |
|---|---|---|
| Scroll lives in `<main>` (§4.7) | Every screen has its own scroller (`SCREEN = "… overflow-y-auto bg-window"`); 30 feature files scroll on their own | Scroll restore and the toolbar hairline target a `data-screen-scroller` element, not `<main>` |
| D4 lists two tests in `tokens.test.ts` | A third pins the dark sidebar `#1e1e20`; `design/insights/insights.test.tsx:194–196` pins `text-numeral-xl/title-1/title-2`; `home.test.tsx:53` finds "Study All" inside the summary card | Covered by wobbblefoot's D4 answer |
| D10 paths | New strings need `app/src/i18n/locales/` and `app/src/i18n/ns/` | Covered by wobbblefoot's D10 answer |
| "Light and dark" baselines | Three looks: light, dark, light-hc (132 sections × 3 + 4 reduced-motion = 400) | Regeneration reviews all three; contact sheets show light and dark |
| Sub-agents regenerate baselines | Team rule: agents never update baselines | wobbblefoot's answer: I regenerate, the master verifies |
| — | `html { font-size: var(--type-body-size) }`, so `rem` = body size; 42 `max-w-{sm…6xl}` uses depend on it | Root size stays 14 px for good (§4 below) |
| — | The 125 % reflow spec sets the root font size, which does not scale token-sized text | I add a walker pass at `data-text-size="xlarge"` (a new test; the old one is untouched) |
| — | `<main>`'s wrapper is `bg-content`; screens paint `bg-window` themselves | Wrapper becomes the page colour in AW-PRIM |
| — | Mock IPC already has `?latency=<ms>` | Check 6 needs no mock change |
| — | The card iframe is `bg-transparent` | Dark tile change needs no card-frame edit |

## 2. wobbblefoot's answers (this session, 2026-11-29)

| # | Answer | Consequence |
|---|---|---|
| D1 | Yes, app-wide | As the handoff |
| D2 | **One kind, all 17 px.** Follow-up: "17 px rows, opt-in compact, no hero" | Handoff §4.1 is superseded. Every screen uses 17 px body text and 44 px rows. Browse default is 17 px / 44 px; its existing compact setting is 14 px / 32 px. Tool screens (Browse, editors, options, Settings) keep toolbar-then-content, with no big title |
| D3 | Black page, `#1d1d1f` tiles | §4 below |
| D4 | Yes, including the tests I found | Each updated test is listed in its step report with before and after; nothing is skipped, deleted or weakened |
| D5 | Apple Designer does the work; **my sub-agents run Opus at high effort** | Brief sets `model: opus`, `effort: high` |
| D6 | Gate after three screens | AW-GATE |
| D7 | Walkthrough waits for the new UI | P15.04b after AW-CLEAN |
| D8 | Yes, WebKit for navigation and motion specs | The master edits `ci.yml` and `playwright.config.ts` project list on my request (AW-MOTION report) |
| D9 | Install after I read it | wobbblefoot runs `npx skills add jakubkrehel/make-interfaces-feel-better`; I read the whole `SKILL.md` as data and report before first loading it. It joins `SKILLS.md` only if clean |
| D10 | Yes, plus the i18n catalogues | `app/src/design/`, `app/src/app-frame/`, `app/src/features/*`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, plus my reports, notes and handoffs. Everything else is a request to the master |
| Baselines | I regenerate, the master verifies | §7 below |

**The one-kind rule I will write into the spec:** 17 px (`reading`) for content; 14 px (`ui`) for chrome and labels (toolbar, sidebar, menus, tooltips, column headers, control labels, legends, secondary text); 12 px (`fine`) for hints, key hints, chart ticks and overlines. Nothing is smaller than 12 px at text scale 1.

## 3. The AW steps

Each row is one branch `agent/apple-designer/<STEP>`, one report, quick gates plus `--only G7` before reporting. "Tests first" lists what is written red before the code.

| Step | Who | Files | Tests first | Ends with (handoff §9) |
|---|---|---|---|---|
| **AW-SPEC** | me | `docs/DESIGN_SYSTEM.md` (edit list §6, with D2 as answered), `docs/orchestration/SKILLS.md` (§7 + an `apple-designer` row); report carries the `A-APPLE-WEB` text with wobbblefoot's words, the AW rows for ASSIGNMENTS/PROGRESS/BOARD, "P15.06 needs AW-CLEAN" | — (docs) | No line of the spec contradicts A-APPLE-WEB; every skill in `SKILLS.md` exists in `~/.claude/skills/` |
| **AW-TOKENS** | me | `tokens.css`, `theme.css`, `motion.ts`, `tokens.test.ts`, `motion.test.ts`, new gallery section `type` (`dev-gallery/sections-type.tsx`, `section-ids.ts`) | New tokens exist with the spec values; each new type token ≥ 12 px; every new token has a utility; fade curve in sync between CSS and `motion.ts` | **Additive only: G6 shows zero differences on the 400 existing images**; 3 new `type-*` images; tracking values tuned by eye on the Type page and recorded |
| **AW-PRIM** | me; sub-agents for single primitives in parts 4–5 | One batch for the master, six parts (below) | Per part: primitive tests for the new shape; the gallery walker (check 3) introduced as a ratchet over a `MIGRATED` list that starts with the primitive sections | Walker green on primitive sections; D4 tests updated and listed; **one** regeneration of all baselines; entire Playwright suite; contact sheet |
| **AW-REF** | me | `features/home/`, `features/deck/`, `features/study/` and their `gallery.tsx`, i18n catalogues `home`, `deck`, `study`, frame toolbar action for New Deck | Walker entries for all `today*`, `deck*`, `study*` sections added to `MIGRATED` (red first); layout-stability spec (check 6) with `?latency=300` | Checks 3 and 6 on the three screens; §5.1 targets met in every state; contact sheet for the gate |
| **AW-GATE** | me, wobbblefoot | — | — | Check 11. Comments go into tokens and primitives first |
| **AW-MOTION** | me (while the gate waits) | `app-frame/` (`screen-transition.ts`, `ScreenReady.tsx`, `scroll-memory.ts`, `navigation.ts`, `screens.tsx`, `AppFrame.tsx`), `design/frame-probe.ts`, `theme.css`, `dev-gallery/MotionLab.tsx`, `e2e/nav/*.spec.ts` | Specs for checks 4, 5, 7 written first and failing | Checks 4, 5, 7, 8; entire Playwright suite; request to the master for the WebKit project (D8) |
| **AW-READ-1…5** | one Opus sub-agent per screen; I review | Stats · Insights · Onboarding (plus gallery entries that render the slides) · Card info · Custom study and filtered decks | Section ids added to `MIGRATED` first | Check 3 on its sections; own baselines; contact sheet |
| **AW-WORK-1…6** | one Opus sub-agent per screen; I review | Browse · Add, Edit and Image occlusion · Note types · Deck options · Settings and Profiles · Import, Export and Maintenance | Same | Same; Browse keeps 60 fps scrolling and its first-page budget |
| **AW-REST** | sub-agents; I review | Command palette, About, sync dialogs, profiles sheet, `features/sync/`, `features/plugins/` | Same | Same |
| **AW-CLEAN** | me | Delete old type tokens and utilities, `--shadow-1`, `shadow-raised`; retired-utility test; `tokens.test.ts` floor for all tokens; walker over every section in light and dark plus an `xlarge` pass | Retired-utility test (check 2) red first | Checks 1, 2, 3, 9; final baselines |

Order: AW-SPEC → AW-TOKENS → (P18.08 merged) → AW-PRIM → AW-REF → AW-GATE ‖ AW-MOTION → AW-READ, AW-WORK, AW-REST (two sub-agents at a time) → AW-CLEAN → P15.04b, P15.06.

**AW-PRIM parts** (stacked commits, handed over as one batch so shared baselines regenerate once):
1. *Flips* (me): radii, dark surfaces, sidebar colours, theme retune, first-paint colour, table row tokens, macOS body split removed, `<main>` wrapper to the page colour; the three `tokens.test.ts` tests moved (D4).
2. *Tile and buttons* (me): new `Tile` primitive (`data-tile`; Insights' `data-tile-index` is a different attribute); `Button`, `IconButton`, `SegmentedControl`.
3. *Chrome* (me): `Sidebar` (a `size` prop: chrome 32 px / list 44 px; icons `--label-2`), `Toolbar`, frame title, `EmptyState`, `Skeleton`.
4. *Inputs* (sub-agents): `TextField`, `Field`, `SearchField`, `TagInput`, `Select`, `Combobox`, `Stepper`, `Slider`, `Checkbox`, `Radio`, `Toggle`, `Tabs`, `Disclosure`, grouped form.
5. *Data and overlays* (sub-agents): `Table`, `Badge`/`CountPill`, `Kbd`, `Progress`, `Toast`, `Dialog`, sheet, `Menu`, `Popover`, `Tooltip`, `design/charts/`, `design/insights/` text.
6. *Close* (me): fix any reflow, i18n-layout or axe failure the larger primitives cause on screens not yet moved; regenerate and review all baselines; contact sheet.

**Sub-agent brief** (every one): the one task · worktree and branch `agent/apple-designer/<STEP>` from the named base · allowed paths · `DESIGN_SYSTEM.md` sections · skills to load first (handoff §7 by step kind) · the check that ends it · `model: opus`, `effort: high` · never update baselines, list them · every Hard rule · the `Co-Authored-By` trailer. I read each diff before it enters my report.

## 4. Token design

### Type (new; px at text scale 1, all × `--text-scale`)

| Token / utility | Size / line height / weight | Tracking: macOS · Inter | Use |
|---|---|---|---|
| `display` · `text-display` | 48 (fluid down to 34) / ×1.083 / 600 | 0 · 0 | Large numerals, onboarding and done headlines |
| `screen-title` | 40 (fluid down to 28) / ×1.1 / 600 | 0 · 0 | The one title of a screen that opens with a title |
| `section-title` | 28 / 32 / 600 | 0 · 0 | Section headings, dialog and window titles |
| `tile-title` | 21 / 25 / 600 | 0 · −0.014em | Tile titles (the handoff's "`lead` at 600 with 25 px": its own token, so no ad-hoc line height) |
| `lead` | 21 / 29 / 400 | 0 · −0.014em | The sentence under a title |
| `reading` | 17 / 25 / 400 | 0 · −0.011em | Content everywhere, list rows, large button labels |
| `ui` | 14 / 20 / 400 | 0 · −0.006em | Chrome and labels |
| `fine` | 12 / 16 / 400 | 0 · 0 | Hints, key hints, chart ticks, overlines |

- Fluid sizes: `clamp(28px, 2.61cqi + 12.35px, 40px)` and `clamp(34px, 3.04cqi + 15.74px, 48px)` (full size from a 1060 px column, minimum at 600 px), with unitless line heights.
- Tracking starts at these values and is tuned by eye within ±0.01em on the Type page; final numbers go in the AW-TOKENS report. macOS values are unverified by eye (no Mac in the loop): stated in the report.
- Emphasis is `font-semibold` on the same token. Weights are 400 and 600.

### Old to new (moved by hand, one kind of screen)

| Old | New |
|---|---|
| `large-title` | `screen-title`; `section-title` on a tool screen or window |
| `title-1` | `section-title` |
| `title-2` | `tile-title` |
| `title-3`, `headline` | `reading` semibold; `ui` semibold in chrome |
| `body` | `reading`; `ui` in chrome and control labels |
| `callout` | `ui` |
| `subheadline` | `ui` for a label or header, `fine` for a hint or overline |
| `footnote` | `ui` if needed to operate, else `fine` |
| `numeral-xl` | `display` |

### Coexistence until AW-CLEAN

- Old `--type-*` tokens and `text-*` utilities stay beside the new ones; no name is reused. A screen is moved in one step and its sections join the walker's `MIGRATED` list.
- Radius and colour tokens keep their names and change value once, in AW-PRIM part 1.
- The root font size stays 14 px on every platform (macOS loses its 13 px override in AW-PRIM part 1). At AW-CLEAN `html` points at `--type-ui-size`, so `rem` widths never move.
- `--shadow-1` and `shadow-raised` lose uses step by step and are deleted in AW-CLEAN.

### Radius, sizes, layout

| Token | Today | New |
|---|---|---|
| `--r-xs` / `--r-md` / `--r-lg` / `--r-full` | 4 / 10 / 14 / 9999 | unchanged |
| `--r-sm` | 6 | 8 |
| `--r-xl` | 20 | 28 |
| `--table-row-regular` / `-compact` | 28 / 22 | 44 / 32 |
| `--control-sm` / `-md` / `-lg` (new) | — | 28 / 32 / 44 |
| `--row-chrome` / `--row-list` (new) | — | 32 / 44 |
| `--width-page` / `--width-measure` (new; `max-w-page`, `max-w-measure`) | — | 980 / 680 |
| `--motion-ease-fade` (new) | — | `cubic-bezier(0.4, 0, 0.6, 1)` |

Tile gap 12 px (`gap-3`), tile padding 24 or 32 px (`p-6`, `p-8`), section gap 48–64 px (`gap-12`, `gap-16`): all on the existing spacing scale.

### Colour (names unchanged)

| Token | Light | Dark today | Dark new |
|---|---|---|---|
| `--bg-window` | `#f5f5f7` | `#1c1c1e` | `#000000` |
| `--bg-content` | `#ffffff` | `#232325` | `#1d1d1f` |
| `--bg-elevated` | `#ffffff` | `#2c2c2e` | unchanged |
| `--bg-grouped` / `-row` | `#f5f5f7` (was `#f2f2f7`) / `#ffffff` | `#1c1c1e` / `#2c2c2e` | `#000000` / `#1d1d1f` |
| `--bg-sidebar-opaque` | `#f5f5f7` (was `#f6f6f8`) | `#1e1e20` | `#000000` |
| `--bg-sidebar-translucent` | `rgba(245,245,247,0.8)` | `rgba(30,30,32,0.7)` | `rgba(0,0,0,0.7)` |
| First paint (`tokens.css:746`) | — | `#1c1c1e` | `#000000` |

Built-in themes, starting values (the contrast tests decide; a failing value moves to the nearest passing one):

| Theme | Page | Tile | Note |
|---|---|---|---|
| Graphite light | `#f3f4f6` (kept) | `#ffffff` (was `#f9fafb`) | Raise the tile, keep the page: a darker page would push `--system-orange-text` under 4.5:1 |
| Paper light | `#f8f5ee` (kept) | `#fffdf8` (was `#fbf8f1`) | Same reason |
| Graphite dark | `#0d0f11` (was `#16181b`) | `#1a1d21` | Grouped and sidebar follow |
| Paper dark | `#12100d` (was `#1e1b17`) | `#211e19` | Same |

Labels, fills, accents, data colours, chart palette and shadows 2–3 are unchanged. Tiles gain a hairline under `contrast-more`, and also when a **user theme** makes page and tile nearly equal (ThemeProvider compares the two with the existing `contrastRatio` and sets one attribute).

## 5. Motion design

**Wiring.** Every route change in `AppFrame` (`go`, Back, Forward, `onExit`) goes through one function in `app-frame/screen-transition.ts`:

1. Save the leaving screen's scroll position under its history-entry key (`navigation.ts` gains a key per entry).
2. *Hold:* make sure the incoming screen's code is loaded (`preloadScreen` covers every screen, returns a promise, and is called on hover and focus of whatever leads there). If it is already loaded this step is synchronous. Otherwise the old screen stays live for at most 150 ms.
3. `document.startViewTransition(callback)`. In the callback: `flushSync(() => setNav(next))` (`react-dom`; `preact/compat` exports the same call, and `lazy-popup.ts` already uses it), then wait for the screen's ready signal or what is left of the 150 ms, then restore scroll on Back/Forward. A screen reports ready through `useScreenReady(loaded)`; one that does not report is ready on mount.
4. A second navigation calls `skipTransition()` on the running one; the latest wins.

`Screen` renders an already-loaded module directly, so Suspense shows nothing on a warm path; on a cold path past 150 ms the fallback is a tile-shaped skeleton. `<Loading />` stays only for a failed load.

**CSS** (`theme.css`): `:root { view-transition-name: none }`, `<main>` named, `::view-transition { pointer-events: none }`, group clipped to `<main>`. Old screen fades out in 120 ms on the fade curve. Direction comes from a `data-nav` attribute on `<html>`.

**Entrance.** Forward to a screen that opens with a title: the transition only fades, and up to six blocks (title, lead, pill, tiles) rise 12 px, 40 ms apart, once. Back, and tool screens: the whole screen settles 12 px on `spring-smooth`, no stagger. Everything ends within 500 ms.

**Scroll.** One capture-phase scroll listener on `<main>` toggles `data-scrolled` on the frame for the toolbar hairline and material. Tiles below the fold fade and rise 8 px through `animation-timeline: view()` behind `@supports`.

**Fallback.** No `startViewTransition` (jsdom, old engines): today's instant `setNav`, so existing unit tests are unchanged.

**Reduce Motion.** 150 ms crossfade, no shared element, no rise, no stagger, no scroll reveal.

**Degrade ladder** (`design/frame-probe.ts`, one probe): level 3 full → 2 without the shared element (deck row name → Deck overview title) → 1 fade only → 0 instant swap. The probe records frame times during each screen change and card change; when 3 of the last 5 screen changes exceed worst 34 ms or median 17 ms it steps down one level and remembers it on the device. Dev builds print the line per navigation; the motion lab shows last worst/median and the level, with a reset. The same probe decides the Linux blur fallback the spec already describes. Card-to-card motion in Study is untouched.

**Motion lab first.** Before wiring, the lab gets probes for: the card iframe inside a transition snapshot on WebKitGTK, `overflow: clip` on the group, and the Study-pill-to-card shared element. Results decide details and are shown at the gate.

## 6. Risks beyond the handoff's §11, and where I disagree with it

Risks:
1. **Every e2e test gains a transition.** Chromium has the API, so all 590 tests run through it; this codebase's recurring bug family is focus and timing. The entire suite runs before AW-MOTION reports, three times.
2. **Card iframe in a snapshot on WebKitGTK is unverified.** If it captures blank, Study enters with a plain fade.
3. **Hybrid `main`.** Between AW-PRIM and a screen's own step, that screen has new primitives and old layout; Browse rows jump to 44 px at once. Functional, not finished. AW-PRIM part 6 fixes gate failures this causes.
4. **Bundle.** About 24.7 KB of total headroom (CSS counts) while old and new utilities coexist; startup has its own +10 % limit. G7 per step; if AW-PRIM cannot fit, I stop and report.
5. **17 px everywhere in fixed windows.** Add, Note types and Settings windows have sizes set in `app/src-tauri/` (platform's path). If a form no longer fits, that is a request to the master, not my edit.
6. **Long strings at 17 px × 125 %** (21 px body) in pills, German and RTL: wrap rules in the primitives, walker pass at `xlarge`.
7. **User themes** with equal page and tile: handled by the hairline rule in §4.
8. **macOS and Windows looks are checked by gates only**; baselines are Linux. Tracking on the system font is my estimate.
9. **Disk is at 81 %** with 45 worktrees. I keep at most two sub-agent worktrees alive and ask the master before more.
10. **Preact** is held for wobbblefoot's decision. AW uses only calls both runtimes have. I ask the master to merge `main` into `master/PREACT` after AW-PRIM, and to re-run the AW-MOTION specs there (R26 touches check 5).
11. **Black sidebar on a black page** is separated only by the splitter hairline. Shown at the gate with D3.

Disagreements with the handoff:
- **§4.1 two kinds of screen:** superseded by wobbblefoot's D2 answer.
- **Value flips in AW-TOKENS:** I move radii, dark surfaces and theme retune into AW-PRIM part 1. AW-TOKENS is then provably pixel-neutral, and the shared baselines regenerate once, not twice.
- **Rise plus stagger (§4.7):** a 12 px screen rise with 12 px staggered rises inside it is double movement. One mover at a time, as in §5. Both variants are in the motion lab for the gate.
- **`flushSync` alone:** it commits the route but not the data, so the new snapshot would be an empty screen. The callback also waits for the ready signal, capped.
- **Walker only from AW-CLEAN (§9.3):** I run it as a ratchet from AW-PRIM, so each screen step is test-first.
- **Copy casing:** I agree with leaving it alone; changing it would rewrite button names in hundreds of test queries.

## 7. Verification

- Per step: `tools/gates/run.sh --level quick --paths <changed>` and `--only G7`; AW-PRIM and AW-MOTION also the entire Playwright suite on a quiet machine.
- Baselines (wobbblefoot's answer): on a quiet machine, on my branch, `PW_VISUAL=1 pnpm -C app exec playwright test e2e/gallery.visual.spec.ts -g "<names>" --update-snapshots`; I look at every changed image, re-run three times without updating, and attach a before/after contact sheet (light and dark, 1280 × 800) under `docs/orchestration/reports/assets/<STEP>/`. The master's G6 at merge must show zero differences.
- By eye: the gallery for every step; `just dev` on the T480 for AW-REF and AW-MOTION.
- Owner checks: the gate (four questions of handoff §10) and check 8 (worst ≤ 34 ms, median ≤ 17 ms through `just dev`), which I ask the master to add to "Waiting on wobbblefoot".
- Reports to wobbblefoot: now (plan agreed), at the gate, and when AW-CLEAN has merged.

## 8. First actions after approval

1. `git worktree add .claude/worktrees/apple-designer -b agent/apple-designer/AW-SPEC main`; start `docs/orchestration/notes/apple-designer.md`.
2. Load `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`.
3. Write AW-SPEC and hand the master the `A-APPLE-WEB` text with wobbblefoot's answers above, verbatim.
4. Ask wobbblefoot to run the D9 install; read the skill before any use.
