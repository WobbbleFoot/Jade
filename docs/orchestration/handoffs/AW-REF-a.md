# Handoff — AW-REF-a (P19.04a): Today and the Decks page (open step; delete in the step's final commit)

**Agent:** apple-designer · **Branch:** `agent/apple-designer/AW-REF-a` (local; from `d86e8603`, code = `origin/main` `3be3e771`) · **Plan:** `notes/apple-designer-plan-5-ref-a.md` (owner-approved 2026-12-02) · **Master:** `project-hercules-37` [ef97f8] (its log, 14:51Z).

## State (2026-12-02T15:12Z)
- a0 done (hold lifted, master's answer). a1 committed `0f148fc2`.
- **Waiting for the master's "done"** (STREAK-JOIN quiet slot, given 15:00Z). Nothing may run until then.
- Written, uncommitted, not yet run: a2 tests (`pills.test.tsx` chevron, `feedback.test.tsx` ring `xl` + track); `charts.test.tsx` caption title; `decks.test.tsx`; new `home.test.tsx`; `DeckTile.tsx`, `deck-actions.ts`, `layout.ts`; `DeckList.tsx` (list size, Study pill, `COUNT_COLUMN`); strings + `home.json`; `--motion-lift` + `lift` utility + `motion.test.ts` line; `screens.tsx` (decks registered, own h1); `lazy-modules.spec.ts`; `section-ids.ts` + `gallery.tsx` (decks sections, 200-deck worst case); walker (`SCREEN_SECTIONS` in `MIGRATED`, one-primary check + control); `DESIGN_SYSTEM.md` §3, §5.1, §5.1a.
- **Drafts in the scratchpad** (`<scratch>/draft/DecksScreen.tsx`, `TodayScreen.tsx`): move in only after the tests are seen red.
- **After "done":** run `home`, `decks`, `pills`, `feedback`, `charts`, `motion` tests → see red for the right reasons → implement Button `chevron`, ProgressRing `xl` + children + track, ChartFrame/HeatmapCalendar `titleStyle` → move the drafts in → green → `check-fast` → commits a2, a3, a4 (+a5 files) → the walker run ("quiet please" first).

## Owner answers this step
- "No page-wide Return (Recommended)" for Study All.

## Rules to keep
- `date -u` before any time; `check-fast` to its own log file, exit code read, never behind a pipe; Edit/Write for files.
- "quiet please" to the master before any dev server, Playwright run or build.
- Baselines: `--update-snapshots=all` on the step's sections + `--grep-invert "gate itself"`; 2 workers.
