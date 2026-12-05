# Plan 12: AW-REF-c2 (P19.04c part 2): end screen, ring sweep, quiet Study toolbar

Base: plan 11 §c2 (`notes/apple-designer-plan-11-ref-c.md`), which stands except where this file changes it. Branch `agent/apple-designer/AW-REF-c2` from `origin/main` (110632bf or later). Owner rule: I coordinate, helpers code (Opus, medium), I review every diff and own the design, the pictures and the report.

## Data (on main, checked 2026-12-05)
`studySessionMark`, `studySessionSummary`, `statsStudyStreak`, `studyCongratsInfo` are in `ipc/bindings.ts`. Mock scenarios are in `ipc/mock/scenarios/study-summary.ts` (`?studySummary=`): default (7 answers, 6 cards, 6 remembered, 372 s, 12-day streak), missed-day, day-one, all-again, empty, long (135 cards, 2 h 5 min, 1234 days). No CCR needed. React computes nothing: every number comes from the core.

## Parts
**A. End screen (`features/study/StudyEnd.tsx`), helper H14** (plan 11 §c2 items 1–3, 5, 6):
- `StudyScreen` asks `studySessionMark()` once at open, without holding up the first card. Keep going keeps the mark; a failed mark means no summary.
- On `done`, best-effort, each part absent on failure, never a spinner: summary, streak, congrats, and today's ring.
- Layout, centred:
  - the ring at Today's size, sweeping old → new;
  - `display` headline "6 cards done." (ICU plural);
  - `lead` streak sentence ("That makes a 12-day streak." / "Day 1 of a new streak.", absent when 0);
  - three fact tiles (`--r-tall`, `section-title` numeral over a `ui` label): time studying, "6 of 7 answers remembered", next card ("tomorrow" or a live countdown while learning cards are pending);
  - the actions: **Keep going · N cards left** (primary) with Back to Today as a link when other decks have cards due, else **Back to Today** (primary) with Custom study as a link.
- **Keep going** restarts in place with the collection scope, exactly the call Study All makes; it keeps the mark, the customizer and the time-limit timer.
- States: loading (end-screen skeleton after 150 ms), summary missing, streak missing, congrats error, all-again, empty (the old "All caught up" sentence, Back to Today), long.
- Tests first: one per mock scenario; Keep going's call and the kept mark; the countdown with fake timers.
- D4: `Reviewer.test` "shows the done state with a way back" retargeted, before → after listed.

**B. Ring sweep (`design/primitives/Progress.tsx`, `ProgressRing`), helper H15** (plan 11 §c2 item 4):
- Two half rings turned by transform under fixed clips, sequenced across 50 %; at most 400 ms (`dur.moment`); start delay ≤ 100 ms.
- Reduce Motion: a 150 ms crossfade to the new value.
- Today's ring keeps jumping.
- §3's "Until AW-REF-c builds the sweep" line goes.
- Tests: transform only (motion-rules), duration, Reduce Motion path, values 0, 49, 50, 51, 100 and back down.

**C. Quiet Study toolbar (`app-frame/AppFrame.tsx`), helper H16. Design decision, mine; §5.3 updated:**
- In Study the frame toolbar keeps its height (48 px: the macOS overlay title bar and the drag region need it on every platform, so it is the same everywhere).
- It shows only the sidebar toggle, the Windows menu and sync.
- Back/Forward, the screen title, Search and Add leave the bar in Study: the Study bar's End Session replaces Back, and Search and Add stay on their shortcuts and in the command palette. The title stays in the DOM, sr-only, because `main` is labelled by it (`aria-labelledby={titleId}`).
- Leaving Study brings everything back. No height change, so the card anchor does not move.
- Reduce Motion: same.
- Tests:
  - in Study the toolbar has exactly the toggle (+ sync, + the Windows menu on Windows);
  - leaving Study restores the actions;
  - `main` keeps its accessible name;
  - `data-app-frame` / `data-narrow` unchanged;
  - `toolbar-band` and the nav specs green.
- **Check before building:** the contract "one visible h1 inside `main` on every routed screen" lists today, decks, browse, stats, notetypes, settings, not Study. H16 confirms that and does not change it.
- If the owner wants one row (the Study bar becoming the toolbar), that is a post-gate change. I'll ask at the gate.

**E. Rule 3 to ten answers (H14, test only):** STUDY-MOCK-QUEUE-11 adds an opt-in `?studyQueue=long` flag (12 cards). `openSmooth` in `e2e/smooth/helpers.ts` gains `query?: Record<string, string>` (about 3 lines). reviewer.spec rule 3 opens Study with the flag and asserts `answers === 10`. Without the flag nothing changes.

**D. Pictures and walker (me):**
- New `study-end-*` gallery entries: default, day-one, all-again, empty, long × 3 themes, plus Deep Jade light/dark of the default.
- `study-reviewer-done*` replaced.
- A frame picture of Study with the quiet toolbar.
- `study-end-*` and `study-reviewer-done` join the walker.
- `--update-snapshots=all` plus a per-picture diff (the G6 tolerance finding), every picture viewed.
- Contact sheet for the gate.

## Order and helpers
H14, H15 and H16 run in parallel in their own worktrees, with at most 2 running vitest at once. H15 merges first, because StudyEnd uses the ring. Then H14, then H16. Then the pictures in one slot, then the report, the master's review and the §12 merge.

## Checks
- `just check-fast`; the quick gate; G7 (Study is a lazy route; startup must not grow).
- Full vitest once.
- Playwright slots from the master:
  - reviewer.spec (rule 3 to ten answers if STUDY-MOCK-QUEUE-11 has landed);
  - keyboard.flows, card-frame-reveal, nav/screen-change, smooth/toolbar-band, sidebar-narrow;
  - the full walker;
  - gallery.a11y study;
  - gallery.visual study|frame plus Deep Jade.
- Then the owner's gate (P19.05): the contact sheet, and `just dev` on the T480 (Today → deck → Study → answers → end → Keep going → Back).

## Follow-ups carried (from c1, not in c2 unless they touch it)
- The section's blur drops `tabindex` on a window blur.
- `answer()` returns a boolean during `whileReverting`.
- A test for the margin fallback.
- The walker and overlays animating out.
- toggleMark: no Undo after a failed re-read.
- The ReviewerActions.test fake-timer leak.
- CARDINFO-EDIT-REDO (AW-READ).
- Kbd variant, the card-host ref, Progress → Rating (AW-CLEAN).

## Risks
1. Keep going must not lose the custom script or the time-limit timer (covered by keeping StudyScreen's customizer and recreating only the session).
2. Five parallel fetches at the end: each is best-effort.
3. The ring's old value needs Today's cached data: from a cold start there is no sweep (§5.3 says so).
4. The quiet toolbar changes `frame-*` pictures in Study only. Other screens must show zero differences (diffed).
5. The size is about 700 lines with tests. If it goes over about 800 lines without tests, I'll split C into its own step and say so.
