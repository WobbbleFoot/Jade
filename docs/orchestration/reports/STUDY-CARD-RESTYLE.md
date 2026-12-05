# STUDY-CARD-RESTYLE (+ AW-GATE-ANSWERS) — report (Apple Designer)

**Status:** PARTIAL — built, gates and slot green; the master's review and the owner's `just dev` check pending.
**Branch:** `agent/apple-designer/STUDY-CARD-RESTYLE` from origin/main `44b4d11a`. Plan 16 (`notes/apple-designer-plan-16-card-restyle.md`), PLAN-OK with conditions.
**Owner (verbatim):** LOG 17:05Z: old "Card position, Card frame / border, Answer buttons, Show Answer button"; "Near the top after all"; "Old frame, subtle"; "Current pills + details" with "Interval on top, Coloured dot, Key number below"; "Tinted, not filled"; Focus "…a single setting that sits in the correct section" + "Study section, on by default (Recommended)". My session ~20:45Z: "Keep the thin strip"; "All four alike"; "disregard the 900px. keep the current Narrow, Default, Wide standards." AW-GATE: "7 studied looks better"; "Keep button, drop number".

## R1 — the card (helper A, `b69f3bf6`; my fix `eed7607f`)
- Card area `pt-8` (32 px under the Study bar) instead of `max(32 px, 50cqh − --study-card-anchor)`; still top-anchored, so the reveal doesn't move the question (reviewer.spec rule 1 green). `--study-card-anchor` and the card area's `@container-size` removed (no users).
- Frame: its own `data-tile` element, `rounded-xl border border-separator bg-content contrast-more:border-control-border p-6`; no shadow, no ring.
- **Deviation from plan 16 R1 (accepted by the master):** the plan said "no fill". Helper A found the stock note types paint `.card` in the content colour inside the frame (`crates/core/src/notetype/stock.rs:27-50`), so a no-fill frame would show a block in a page-coloured gap. The frame keeps `--bg-content` under the hairline: the old card's look with a hairline in place of its shadow.
- Width unchanged (560/720/960).
- Contrast (decorative edge, 1.4.11 reading accepted): `--separator` vs page 1.27 (light) / 1.55 (dark) / 1.37 (Deep Jade light) / 1.53 (Deep Jade dark); under `contrast-more` `--control-border` 5.05 / 6.76 / 4.96 / 6.70.
- Tests before → after: Reviewer.test "the card surface is a flat Tile (no shadow)" (bg-content via Tile) → "a subtle frame: the content colour, a hairline at the tile radius, no shadow" (bg-content, border-separator, contrast-more:border-control-border, no shadow, no ring); "anchors the tile's top edge: near the middle…" (`@container-size`, 50cqh) → "sits a fixed 32 px under the Study bar, top-anchored" (`pt-8 pb-8`, no cqh/anchor); tokens.test `--study-card-anchor` = `calc(var(--space-unit) * 60)` → absent. Red 3 → green → revert-red (helper A).

## R2 — answer bar (helper B, `96d1e5ca`)
- Four alike pills (`bg-fill-3`, `text-label`, `rounded-tall`, contrast-more ring), three centred `aria-hidden` lines: interval (`ui`, label-2, tabular), dot + name (`ui` semibold), key number (`fine`, label-2, plain `<kbd>`). Accessible name unchanged ("Good, in 4 days") from the one sr-only span (contains every visible word; WCAG 2.5.3).
- Show Answer: tinted — `bg-fill-3`, `text-accent-text`, 1 px `border-accent` (a border, not a ring: rings are box-shadows and the walker keeps buttons flat); Space hint kept; disabled drops the hue, border transparent.
- Study now shows no filled primary (walker rule "at most one" holds).
- The bar is ~72 px (was ~58 px) because of the third line; still one height in both states.
- Contrast: pill fill vs page 1.14–1.24 (text-identified); Show Answer outline vs page 4.67 / 9.03 / 4.09 / 8.55 (light / dark / Deep Jade light / dark), ≥ 3:1 everywhere; text on pills ≥ 5.27:1.
- Tests before → after (AnswerBar.test): "two lines: name and key hint first, then the interval" → "three centred lines: interval, dot and name, key number"; "Good is the filled one…" → "all four are alike…"; "without interval labels there is no second line" → "…no interval line"; "loading: …empty second line" → "…empty interval line" (+ disabled classes); new "Show Answer is tinted, not filled, and keeps its Space hint". Red 5 → green → revert-red.

## R3 — Focus mode setting (helper C, `d2d5a0b3`)
- `UiPrefs.studyFocus` (default `true`, sanitised, persisted in `athenaUiPrefs` with `cardWidth`). Settings › Study › Reviewing, first row: "Focus mode while studying", explanation "Hides the sidebar and the toolbar buttons while you study." (i18n `settings.json`).
- AppFrame: `focused = studying && settings.ui.studyFocus` drives the folded sidebar, the peek toggle, the quiet toolbar and the hidden title. Off: Study is laid out like any other screen (sidebar as saved, full toolbar). Applies at once. Narrow windows still fold the sidebar either way.
- Tests: 10 new (model default + sanitise; the switch row, default on, description, saves false; three next-launch tests on the same stored prefs — off keeps sidebar + Search/Add, default folds them, the Settings switch reads off; study-focus on/off, hidden sidebar stays hidden, toggle saved while off, live switching). Revert-red per part (4 / 2 / 4). No existing assertion changed.

## R4 — end screen (helper A, `f44eb463`)
- The "N cards done." headline and its i18n key are gone; the ring's "N studied" is the one number. The section keeps one h2: "Session complete", visually hidden (new key `study.summary.heading`); the "All caught up" fallback stays visible.
- "Keep going" plain, no count (`study.summary.keepGoing`).
- Tests before → after (StudyEnd.test): `headline()` (`/done\.$|caught up/`) → `heading()` ("Session complete" | "All caught up"); "default: ring, headline, streak…" → "default: ring, streak…" (no "cards done", sr-only heading, one heading, button exactly "Keep going"); the day-one / all-again / long / failed-streak / failed-tree / due-now / after-Keep-going / focus cases check "Session complete"; "a failed mark: the headline falls back" → "the heading falls back" (+ visible "All caught up"); "one card left reads in the singular" → "Keep going carries no count" (1, 9, 12,345). Red 10 → green → revert-red.
- Known: if the deck-tree read fails, the ring is absent and no count shows (one-number rule); with no streak sentence there's ~24 px extra gap. Left as is.

## R5 — me
- DESIGN_SYSTEM §1 rule 2 (Study's exception), §3 Answer button, §5.3 card surface, Focus layout (the setting), question state, answer bar, end of session.
- Pictures and the report.

## Slot (21:02Z on, load 3.4 at start; up to ~16 by the end from other work)
- `e2e/study` (reviewer 1–5, reveal chromium + webkit) + `card-frame-reveal` + `a11y/keyboard.flows`, `--workers=1`: 41/41.
- Walker + a11y on study / settings / frame: 200/200.
- Pictures `-g "study|settings|frame|progress"` `=all`: 36 rewritten, each diffed and the key ones viewed (study-reviewer dark, answer light/dark, study-end light, study-reviewer-done light, settings-study light): study-reviewer* (×10, card position, frame, bar), study-parts* (×3), study-end* (×15) and study-reviewer-done* (×3: no headline, plain Keep going), settings-study* (×3: the switch). `frame-light` (the gate's self-check; "Expected to fail, but passed") restored. Two no-update runs 82/82.

## Checks
- vitest study + settings + app-frame + i18n + tokens: 79 files, 1205/1205; typecheck clean; eslint/prettier clean on changed files.
- Quick PASS G0 G1 G8. G7 PASS: total 2,442,576 B (+480 B vs main; headroom ~545.6 KB), startup 542,864 B (+60 B; headroom 42,790 B).

## Review round 1 (master: CHANGES_REQUESTED)
1. **Ring null (helper A, `3f3556ca`):** the "Session complete" h2 is visually hidden only when `summary && ring`; with no ring it shows in `display`. New red-first test (ring null → visible, `text-display`) + a guard for the normal case; "a failed deck tree…" also checks not sr-only.
2. **Button primitive (helper B, `85d3ba5e`):** new `tinted` variant in `design/primitives/Button.tsx` (`border border-accent bg-fill-3 text-accent-text`; disabled `border-transparent bg-fill-3 text-label-disabled`; `data-variant="tinted"`, never counted as primary); Show Answer is `<Button variant="tinted" size="lg" fullWidth>`; the gallery's Button section and `classes.test` list it (one snapshot entry added). Tests: pills.test covers tinted at sm/md/lg + a new "accent text and a 1 px accent border, never a ring"; AnswerBar.test Show Answer checks `data-variant="tinted"`, `data-size="lg"`, no ring/shadow (was: not primary, no ring-1). Red 3 → green → revert-red.
3. **Ring = today's total:** StudyEnd comment (helper A) and §5.3 (me).
4. **Skeleton (helper A):** no `h-10` headline bar; the test pins 6 parts in order (ring, streak line, 3 facts, pill) (was: at least 4).
5–7. **Spec (me, `a736ffbd` + §3 table):** answer-bar diagram redrawn; rule 11 and the §9 checklist name the Study card hairline as the exception; "every visible word except the key hint"; §3 Button table lists `tinted`.
- Checks on the merged head: vitest study + settings + app-frame + i18n + design + dev-gallery 127 files 1981/1981; typecheck; quick PASS G0 G1 G8; G7 total 2,442,409 B, startup 542,953 B (+149 B vs main: the variant's classes; headroom 42,701 B).
- Pictures (slot, load 3.47): `=all` over `button|controls|study` rewrote only button-light/dark/light-hc (the tinted row, viewed); no Study picture moved; no-update 63/63.
