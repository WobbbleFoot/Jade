# Wave 3 dispatch briefs (written 2026-11-28T20:08Z real clock)

Sent after PR #1 (BATCH-4) merges. Every dispatch goes to a **fresh** agent at medium effort with the ORCHESTRATION §3 template and the common preamble in `notes/wave2-dispatch.md` (Skill calls first, quick gate only, Co-Authored-By trailer, stay out of the main checkout, TaskStop not pkill, read ANSWERS, write `reports/<STEP>.md`). Add to each: run cargo with a short TMPDIR, or `env -i HOME=$HOME PATH=$PATH cargo …` if sccache reports SUN_LEN.

## Split decision: P18.05 → a / b / c
P18.05 is three screens with loading, empty, error and worst-case states, a virtualised composite grid and tests: far over ~600 lines. One agent (ui-study), three branches in sequence, each merged on its own. P18.05 is ticked when c merges.
- **P18.05a — Dashboard and screen shell.** `InsightsScreen` with the sub-view state (dashboard → deck → card; Back returns one level and restores sort, filter and scroll), the shared Period control, the Dashboard tree (§8.2).
- **P18.05b — Deck screen.** KPI tiles, Trouble spots, Card Map with filters, sort, theme and "Show as table" (§8.3).
- **P18.05c — Card Detail and flows.** Card Detail (§8.4) and the Playwright flows against mocks. Needs P18.06 (route) merged.
- **P18.06 (design-system)** becomes ready when P18.05a merges: it only needs the exported `InsightsScreen`.

## 1. ui-study · P18.05a (critical path)
- **Plan:** `prompts/phase-18-insights.md` §8.1 (sub-view state only), §8.2, §8.6, D11; step text "P18.05".
- **Owner answers:** A-Q24, A-Q10, A-Q6, A-Q8, A-Q13, A-Q17, A-P05.05, A-P16.01, A-P18.
- **Skills:** impeccable, react-best-practices, break-ui.
- **Paths:** `app/src/features/insights/` (granted; new). Mock data lives in `app/src/ipc/mock/scenarios/stats.ts` (yours).
- **Build from what exists:** commands `statsInsightsTree`, `statsInsightsDeck`, `statsTroubleSpots`, `statsDeckMap`, `statsCardInsights` in `app/src/ipc/bindings.ts`; query hooks pattern in `app/src/ipc/queries.ts`; components in `app/src/design/insights/` (KpiCard, Sparkline, DeltaBadge, InsightsTile, TileGrid); `useVirtualRows` in `app/src/design/primitives/virtual.ts`. TS type for the map's card state is `MapCardState` (CCR-33).
- **Wording (PLAIN-LANG items 3–5, they outrank §8.6):** column "How often you remember" with the tooltip "Share of reviews where you didn't press Again. Learning steps are excluded. Also called true retention."; "Well-known cards" for "Mature cards"; "Average time per card" for "Avg per card". All strings through `t()` and `locales/en.json` (i18n landed in P15.05a; the hardcoded-string ratchet test must stay at an empty baseline).
- **The screen is reached in tests by rendering `InsightsScreen` directly** (the `insights` route arrives with P18.06). Leave a typed `onOpenDeck(deckId)` seam inside the screen state so P18.05b plugs in the Deck screen; until then the row button opens a placeholder sub-view that shows the deck name and Back.
- **Done when:** every state in §8.2 renders (loading skeleton, empty text, error with "Try again", worst case 500 decks at depth 8 scrolling through the virtualiser); chevron and row are separate hit targets; narrow widths drop columns in the §8.2 order; Period is shared session state; Back restores scroll; component and interaction tests cover each of these; a gallery entry shows the Dashboard in its four states; axe is clean on the gallery entry; quick gate green.

## 2. interop-parity · NEXTPOS-PARITY
- **Owner answers:** A-NEXTPOS-IMPORT (verbatim in ANSWERS), A-Q6, A-Q22, A-P16.01.
- **Skills:** tdd, test-scenarios.
- **Work:** remove `raise_next_position` from the .apkg import transaction (added by DATA-KILL-IMPORT, 6f779c6). The "completed import needs no repairs" and kill-during-import tests then accept exactly one Check Database fix, `dbcheck.nextPositionFixed`, and fail on any other. Read Anki's `rslib/src/dbcheck.rs` and `rslib/src/storage/card/fix_due_*.sql` and make the `odid≠0` due validation match Anki exactly (the current skip was a guess; also settle whether Anki validates `odue`). Correct the nextPos note in `docs/ANKI_ANALYSIS.md` and cite the Anki source lines.
- **Cross-path grant:** `crates/core/src/dbcheck/` (core-storage is idle).
- **Done when:** the tests above are red before and green after; G2 parity 12/12 and the real-Anki round trips stay green; the report quotes the Anki lines each behaviour was matched to.

## 3. ui-authoring · P15.05a-3 (+ FLAKE-HTML-LANG as its first commit)
- **Base:** `master/BATCH-5` (contains P15.05a-2).
- **Owner answers:** A-P06.03, A-P12.01, A-P16.01, A-Q6.
- **Skills:** impeccable, vitest-v4, accessibility-compliance.
- **FLAKE-HTML-LANG (commit 1):** `editor` html-language "closing-tag completion" test fails under load (seen twice, passes alone 9/9). Make it wait on the completion source's real result. Prove it with 30 repeats under CPU load.
- **P15.05a-3:** the 30 computed or conditional messages listed under "Left for P15.05a-3" in `reports/P15.05a-2.md`, plus `lintMessage` / `problemMessage` helpers and toast-title literals, move to ICU messages (`plural`, `select`) in `locales/en.json`. Extend the ratchet test to `.ts` toast titles; its baseline ends empty.
- **Done when:** no user-visible English literal is left outside the catalogue in the files the ratchet covers; existing tests pass with wording-only updates; each converted plural has a test at 0, 1 and many.
- **Then (separate dispatches):** P15.05b (pseudo-locale, RTL pass, workflow doc), WIRE-P15.01b (Browser uses `browserSearchPage`).

## Master work in the same window
- **BATCH-5 integration** (dry run 2026-11-28: all five merge cleanly onto a3efb1c in this order: SCHEMA11-USN, P15.01b, PER-COMMAND-CAPS, A11Y-FOLLOWUPS, P15.05a-2). Then register `browser_search_page` in `commands/mod.rs` **and** in the `cmds-search` set of `app/src-tauri/permissions/command-groups.toml`, `just bindings`, accept public-api for P15.01b's approved items, apply the ARCHITECTURE/ipc.md patch from `reports/PER-COMMAND-CAPS.md`, local G6 (review P15.05a-2's 6 baselines; `reflow.spec` with the emptied list), push `master/BATCH-5`, PR, merge on green.
- **PREACT-MERGE** after BATCH-5.
- Prune the worktrees and `target/` of merged branches after each merge.
