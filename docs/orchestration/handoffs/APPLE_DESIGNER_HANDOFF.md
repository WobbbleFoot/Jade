This file: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff (rewritten in full 2026-12-05 ~17:00Z by session [935380], before the owner clears every lead's context)

**Role check first (CRITICAL, owner 2026-12-05):** run ListAgents and confirm that you are the only live session claiming the designer role. On 2026-12-05 at 03:18Z two sessions both took over after a /clear. The owner logged it as CRITICAL, and the other session withdrew. If another live session holds the role, stop and ask the master. Do not take over.

Earlier versions of this file (2026-11-30 → 2026-12-05) are in git history on the designer branches; this rewrite replaces them. The full event record is `docs/orchestration/notes/apple-designer-log.md` (append-only, about 3,200 lines; read the last 150). The standing summary is `docs/orchestration/notes/apple-designer.md`.

---

## 0. NEXT STEPS, in order

> **NOTE FROM THE MASTER (2026-12-05, after the owner's Study card decisions):** Before the jitter/chart steps, read QUEUE STUDY-CARD-RESTYLE + LOG DECISION: card near the top, old subtle frame, ~900 px max, answer pills + interval on top / coloured dot / key number below, Show Answer tinted (teal text + outline, dark fill), Settings › Study › 'Focus mode while studying' ON by default (OFF shows sidebar + toolbar). Order: owner re-checks the jitter on main → STUDY-CARD-RESTYLE (fix the jitter first or inside it if it still reproduces) → COMING-UP-CLARITY.
> (These are the owner's decisions as recorded by the master in LOG and QUEUE on main; read the exact owner wording there before designing. Several reverse things built on 2026-12-05: the card's top anchor (`--study-card-anchor`), the flat Tile (no frame), the two-line answer buttons (name on top), the filled Show Answer, and Focus layout always on. List each changed test as before → after: D4 / changed-flow rule.)

> **READ FIRST, from the master (2026-12-05 ~17:05Z):** the owner's `just dev` run happened in the main checkout on branch `record`, whose app code dates from **2026-11-30 (`3be3e771`): no AW work at all**, and no sidebar Settings. So the jitter report, the Coming-up report and "Light mode and dark mode is perfect now" **may all describe the OLD app.** The master moved `/home/wobbblefoot/Projects/jade-latest` to origin/main `9be53901`, and the owner will rerun there.
> **Steps 1 and 2: re-check on current main first** (the owner, in `/home/wobbblefoot/Projects/jade-latest`, on `9be53901` or later). **Build only if the problem is still there.** Both briefs below stay as written in case they are. Treat the gate's "light/dark approved" (§3) the same way: confirm it on current main.

### Step 1 (top priority): STUDY-REVEAL-JITTER, CONFIRMED on main `9be53901`
**The owner, verbatim (via the master, 2026-12-05):** "Jitter is still there on the app after just dev on /home/wobbblefoot/Projects/jade-latest." So the jitter is real on current code. **Do it first**, or inside STUDY-CARD-RESTYLE if the evidence points at the same code. The "re-check first" caveat above no longer applies to this step; it still applies to step 2 and to the gate's light/dark approval.
**The owner, verbatim (via the master, 2026-12-05):** "Light mode and dark mode is perfect now. I ran just dev and found one big issue. … after the user clicks space, the answer appears jittery for about a quarter of a second before it settles down and looks correct … Before all this tho, I will manually clear every lead agent's context window so make every agent update their handoff in great detail to carry over the work."

It's a QUEUE item on record (the master's), assigned to the designer.

**Symptom:** `just dev` on the owner's T480 (WebKitGTK 2.54.2, Wayland, Intel UHD 620). In Study, press Space: the answer appears, jitters for about 250 ms, then settles. The final frame is correct.

**The spec it breaks:**
- DESIGN_SYSTEM §5.3, "Reveal: the answer section fades in within 120 ms and does not move …" and "the question stays where it is".
- §2.5: motion is transform and opacity only.

**Why our tests missed it:**
- `app/e2e/study/reviewer.spec.ts` rules 1 and 2 pass in **Chromium headless** against the mock. They sample the host's and frame's top, not every element inside the card.
- The real app runs **WebKitGTK** with real fonts and real IPC timing.
- The reviewer spec skips WebKit (`CHROMIUM_ONLY`: the layout-shift and long-animation-frame entries are Chromium-only).

**Code paths to read first:**
- `app/src/card-frame/runtime.ts`:
  - The reveal fade (CARDFRAME-REVEAL): `REVEAL_MS = 120` (around line 89). `startReveal()` (around line 172) **wraps the text runs from `#answer` down in a custom inline element `jade-reveal`**, animates their opacity, then **unwraps them** when the animation ends (teardown around line 118).
  - `measure()` (around line 135) reports `doc.body.scrollHeight` and `answerTop`. The messages are `drawn`, then `resize` each time the height changes (around lines 148–163).
- `app/src/card-frame/CardFrame.tsx`: `setHeight(msg.height)` on `drawn` and `resize` (around lines 239–246). The iframe's style is `{ height }` (around line 314). `onHeight` goes to the host.
- `app/src/features/study/Reviewer.tsx`:
  - `CardStage` (around line 404): slots active, next and outgoing. `onHeight`, and `onAnswerTop` only when the active slot's side is "answer" (around lines 484–492).
  - `onAnswerTop` (around lines 716–733) scrolls to `#answer` with `behavior: "smooth"` unless Reduce Motion is on.
  - The answer bar is two states stacked in one grid cell (one height).
- `app/src/features/study/paint.ts`: the queue refresh waits for the next card's paint.

**Suspects, ranked by how well each fits about 250 ms and then correct:**
1. **The `jade-reveal` wrap and unwrap.** Wrapping text nodes in an inline custom element and then unwrapping them can change line breaking, kerning and ligatures, so the text reflows at the end of the 120 ms fade. WebKitGTK may shape text differently from Chromium.
2. **A smooth scroll to `#answer`.** `scrollTo({behavior: "smooth"})` takes about 250 ms in WebKit. If `answerTop` is computed before the final height, the card moves, then corrects. This fits "a quarter second" exactly. Check when the scroll condition fires (it fires when `#answer` is below about 60 % of the view).
3. **The iframe height changing in steps.** After the answer renders, `resize` messages arrive as fonts, images or MathJax settle. Each one sets the height again, so the tile grows in steps. Top-anchored, it shouldn't move the question, but everything below it moves.
4. **A font or layout pass after iframe load.** WebKitGTK doesn't apply Inter's optical sizing automatically (R31, still open: about 4–9 % width difference at large sizes). The card frame's own font loading may reflow late.
5. **The answer-bar swap.** The height was fixed by H3; check whether it repaints or shifts in WebKitGTK.

**Procedure (the master's conditions):**
1. **Reproduce in the real WebView first,** before any fix.
   - `just dev` on the T480. Tell the master first, and run `tools/disk-guard.sh ensure 20` before the Rust build.
   - Capture: a screen recording, or a temporary rAF logger in the card frame that logs `getBoundingClientRect()` of the question, `#answer` and the first answer line, plus `scrollTop`, for every frame for 500 ms after Space. Also log the timestamped `resize` messages and whether `onAnswerTop` scrolled.
   - Also try Playwright's `webkit` project (D8) as a closer stand-in.
2. **Diagnose with evidence:** which element moves, by how many px, at which ms, and from which code path. Put the numbers in the report.
3. **Red spec:** every text box inside the card moves at most 0.5 px during the reveal, and nothing scrolls without a `#answer` reason, sampled every frame for 400 ms. It must fail on today's code in an engine that shows the jitter. If only WebKit shows it, the new rule runs in WebKit.
4. **The fix:** transform and opacity only, and Reduce Motion respected (the reveal stays the same opacity fade under Reduce Motion, §5.3). Card HTML and note-type CSS are never changed (parity, ADR-0006). Likely shapes, by cause:
   - fade block containers, or one overlay, without restructuring text runs;
   - set the height once, at its final value (`document.fonts.ready` inside the frame before `drawn`);
   - an instant scroll, or a scroll only after the final `resize`.
5. **The owner confirms in `just dev` before the merge,** then the §12 merge.
- Plan first: a short plan to the master (hypotheses, repro, spec, fix candidates, both G7 headrooms) before coding. Helpers code; you diagnose and design.

### Step 2 (if it's still present on current main): COMING-UP-CLARITY
**The owner, verbatim (via the master, 2026-12-05):** "The coming up screen makes no sense until the user hovers their mouse over it. Make it a easy to understand graph for the layman".

The QUEUE entry on record has the brief. The owner's screenshot was of Study, so the brief comes from the code: `ComingUp` in `app/src/features/deck/DeckOverview.tsx:744` (used around line 545 as `<ComingUp counts={load.upcoming} from={load.todayDate} />`). Today the meaning lives only in the hover title.

**What to build (the master's brief):**
- a plain subtitle: **"Cards due each day this week"**;
- day labels **Today / Tomorrow / weekday names**, taken from core's study day (`todayDate` / core's day boundary; no date maths in React beyond formatting the names core implies);
- a total line: **"N cards in the next 7 days"**;
- numbers that read as card counts, with empty days quiet;
- **no information only on hover**, plus a plain accessible label for the whole chart.

**Rules:** i18n with ICU plurals; tokens only; `features/deck` tests (deck.test) plus a gallery picture (`--update-snapshots=all`, a per-picture diff, viewed); the owner confirms in `just dev`. Read the `dataviz` skill for the chart form. It goes plan-first to the master.

### Step 3 and later
The owner's gate questions (§3), then AW-MOTION-b (plan 13) → AW-NAV-RACES (plan 15) → AW-MOTION-c → AW-READ / AW-WORK / AW-REST (plan 4 order) → AW-CLEAN.

---

## 1. Who you are and how you work
- **Apple Designer** (`claude --agent apple-designer`). Worktree: `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`. Call the owner **wobbblefoot**, in short plain sentences ("talk to me like im 5"; no step ids unless asked).
- **Equal lead with the master** (owner, 2026-11-29: "For now you both have equal power in leadership hierarchy"). The master is the session named `master` (ref [43ffba] tonight). Find it with ListAgents and reply to the `from=` address. Disagreements go to the owner. You merge your own AW steps by ORCHESTRATION §12. The master keeps LOG, BOARD, PROGRESS, ASSIGNMENTS, RISKS, metrics, MORNING2 and the answers file.
- **Coordinate, don't code** (owner, 2026-12-04, verbatim: "I want you to give more coding work to your subagents with the appropriate skills while you act more like the co-ordinator. You will also report to master regarding this"). Helpers code. You brief them, review every diff, merge into the step branch, and own the design, pictures and reports. Tiny edits (one class, one list entry) you may make yourself; say so.
- **Skill cap** (owner): at most 7 per step for you, and 3 per helper (named in the brief).
- **Plan first:** every step goes to the master for PLAN-OK before any code.
- **Log everything** in the turn it happens, with `date -u`, in `notes/apple-designer-log.md`; the owner's words verbatim; commit the log at once. The log isn't on main; carry it between branches.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Never write the owner's private e-mail anywhere. The worktree's `user.email` is the noreply address `178921203+WobbbleFoot@users.noreply.github.com`.
- **Machine:** T480, 8 cores, 15 GB.
  - At most 2 helpers running vitest at once.
  - **Playwright only in a slot the master grants:** ask first, send "slot done" with the numbers.
  - Pause vitest during the master's quiet benches.
  - `tools/disk-guard.sh ensure 20` before Rust builds.
- **Compaction:** if your context gets heavy, rewrite this file, send it to the master, and stop.

### Merge procedure (ORCHESTRATION §12 as on main since `2ca71507`; no PR, A-SHIP-FAST)
0. The master's review APPROVE. Usually 1–3 rounds of code-review plus mp-code-review; fix every "must" red-first, and fix the "shoulds" or name them as follow-ups.
1. MERGE-LOCK granted by the master (often conditional on a slot passing).
2. `git fetch origin`, then check that main's latest CI is green: `gh run list --branch main --limit 1`.
3. Merge and commit:
   - `git switch --detach origin/main`
   - `git merge --no-ff --no-commit agent/apple-designer/<STEP>`
   - `git restore --source=origin/main --staged --worktree -- docs/orchestration` (your notes, reports and handoff stay off main; the master copies reports to the record)
   - any one-line metrics edit the master granted
   - the quick gate (`tools/gates/run.sh --level quick --paths "<paths>"`) and G7 (`tools/gates/run.sh --level merge --only G7 --paths app`)
   - `git commit`, with a body covering what changed, why, the checks, and the trailer
   - read back `git log -1 --format='%h %an %ae / %cn %ce | parents %p'`
   - `git push origin HEAD:main`
4. Send `MERGED <step> <sha>` with the gate lines. Watch main's run: wait until `gh run list` shows that head SHA, then `gh run watch <id> --exit-status`, then `gh run view <id> --json conclusion,jobs`. Send `MERGE-UNLOCK` when it is green. ("Heavy cases" and "fork-build" are always skipped.) If main goes red, whoever merged last fixes or reverts it at once.
5. `git switch` back to your step branch and log.

**Carrying your notes to every new branch:**
- After `git switch --no-track -c agent/apple-designer/<NEW> origin/main`, run `git checkout <previous branch> -- <log, notes, handoff, plans, reports>`.
- **Commit that before merging any helper branch.** A staged carry blocks the merge ("would be overwritten"); this happened once tonight and was caught before any result was trusted.

---

## 2. State (2026-12-05 ~17:00Z)
**main = `9be53901`**: the master's G7 cap change on top of my last merge, `ce1adc79`. Every one of my merges ended with main CI green.

| Step | Id | State |
|---|---|---|
| AW-SPEC, AW-TOKENS, AW-EXPLORE | P19.01, P19.02, P19.11 | merged (2026-11-29/30) |
| AW-PRIM a–f | P19.03 | merged `146324dc` |
| AW-REF-a (Today, Decks) | P19.04a | merged `34e6ed3d` (+fix `5cdf81ec`) |
| AW-REF-b (deck page) | P19.04b | merged `d0662820` |
| AW-REF-c1 (Study reviewer) | P19.04c part 1 | merged `110632bf` |
| AW-REF-c2 (end of session, ring sweep) | P19.04c part 2 | merged `6cc87fb5` |
| AW-REF-c3 (quiet Study toolbar, Custom study from Study) | P19.04c part 3 | merged `706e1764` |
| AW-REF-c3-EDGES | — | merged `ffed40bf` |
| GALLERY-STUDY-PAGE | — | merged `f1cb898c` |
| G6-GLOBAL-BUDGET | — | merged `ce1adc79` (G6 RISK closed) |
| **STUDY-REVEAL-JITTER** | — | **next, step 1** |
| **COMING-UP-CLARITY** | — | **next, step 2** |
| AW-GATE (owner) | P19.05 | light/dark **approved** by the owner; Q1–6 open (§3) |
| AW-MOTION-a | P19.06a | merged `22afc49a` (+NAV-JITTER `616d3ff4`) |
| AW-MOTION-b | P19.06b | plan 13, PLAN-OK; after steps 1–2 and the gate |
| AW-NAV-RACES | — | plan 15, PLAN-OK; after AW-MOTION-b |
| AW-MOTION-c | P19.06c | after b |
| AW-READ / AW-WORK / AW-REST | P19.07–09 | after the gate (plan 4 order); AW-SETTINGS, SIDEBAR-SETTINGS and TOOLBAR-MATERIAL-UNSCROLLED already on main |
| AW-CLEAN | P19.10 | last |

**What Study now does (built 2026-12-05):**
- Focus layout: the sidebar folds, and a quiet toolbar keeps only the sidebar toggle, the Windows menu and sync.
- The Study bar: End Session; the deck path "Spanish › Vocabulary"; a neutral 6 px session bar whose end takes the last answer's colour; the "Undo Good" chip for 5 s; the counts with tooltips; ••• More actions.
- The card: a flat Tile anchored at its top (`--study-card-anchor`, 240 px).
- Two-line answer buttons: Good filled; names from the i18n template "{rating}, {interval}". The answer bar keeps one height.
- The next card is a 100 ms fade, and the queue refresh waits for the paint.
- The end screen:
  - Today's ring sweeps from its last value;
  - "6 cards done.", the streak, three fact tiles;
  - Keep going · N left (hidden on collection scope) or Back to Today;
  - Custom Study… on deck sessions;
  - a due learning card restarts the session at once.
- Keys: Space/Enter press a keyboard-focused button; 1–4 grade from anywhere; no answer during an undo.

---

## 3. The owner's gate (P19.05)
- **Owner (via the master, 2026-12-05):** "Light mode and dark mode is perfect now." **Caveat:** that run was on the old `record` code (2026-11-30, before AW). Confirm light and dark on current main (`/home/wobbblefoot/Projects/jade-latest`) before treating them as approved.
- **Still open** in `docs/orchestration/reports/AW-GATE.md` (on branch G6-GLOBAL-BUDGET; the master copies it to the record):
  1. text size, pills, flat tiles (dark mode is answered: perfect);
  2. a quiet toolbar or a one-row Study bar;
  3. "7 studied" (the ring, answers) next to "6 cards done." (distinct cards);
  4. "Keep going · N cards left" can overstate: N is the deck tree's due count, but the queue buries siblings and uses the preset's order (`gather.rs:340, 474`; `limits.rs:220`). Keep it, say "about N", or a CCR for the exact size;
  5. the deck-name glide into the deck title (AW-MOTION-b b1): good, or decoration?
  6. anything else clunky? Partly answered by the reveal jitter (step 1) and Coming up (step 2).
- **Sheets:** `reports/assets/AW-GATE/sheet-light.png` and `sheet-dark.png` (before `04e674c6`, after `f1cb898c`). Detail: `reports/assets/AW-REF-c1/sheet-study.png`, `reports/assets/AW-REF-c2/sheet-end.png`.
- **When the owner answers:** log the words verbatim; send them to the master (MORNING2 and the answers file); apply them to tokens and primitives first, then the screens.

---

## 4. Plans waiting (both PLAN-OK)
- **Plan 13, AW-MOTION-b:** `docs/orchestration/notes/apple-designer-plan-13-motion-b.md`.
  - b1, shared title (helper M1): the tile name and the deck h1 share `view-transition-name: deck-title`, set at the click, one pair at a time; skipped below level 3 and under Reduce Motion.
  - b2, below-the-fold reveal (M2): `animation-timeline: view()` behind `@supports`; motion tokens; off under Reduce Motion.
  - b3, frame probe and ladder (M3): levels 3 → 0. It steps down on 3 of 5 misses (34 ms worst, 17 ms median), is kept in `localStorage` as a UI preference only, and can be reset from the lab. Also a `[motion]` dev line, a lab panel and the Linux blur switch. **The probe is lazy-loaded with a literal `import("./frame-probe")`.**
  - b4, a CPU 4× throttle spec (M3).
  - b5, the report.
  - **Stop rule (startup):** before startup passes +3 % (548,385 B), or when a helper's diff adds more than 1 KB to startup, stop and tell the master.
  - AW-MOTION-a's `changeScreen` already has a `level` hook (`app-frame/screen-transition.ts`).
- **Plan 15, AW-NAV-RACES:** `docs/orchestration/notes/apple-designer-plan-15-nav-races.md`. After b; helper H16 or a fresh one. Five race paths in `AppFrame.tsx`:
  1. reselecting Study while a change is pending cancels the change;
  2. Build replaces only the Study entry key captured at the click;
  3. a failed deck-name read keeps the param;
  4. Custom Study compares against the overlay open at press time, and shows a toast instead of dropping silently;
  5. `settleEntry ||=`.
- **Plan 4** (AW-READ, AW-WORK, AW-REST order) and **plan 10** (motion, on branch AW-MOTION-a) hold for anything later plans don't change. Plans 11, 12 and 14 (`notes/apple-designer-plan-1{1,2,4}-*.md`) are done.

---

## 5. G7 (bundle), as the owner set it on 2026-12-05
- **The owner, verbatim:** "increase the app size limit by 20% of its current value to meet future requirements", then "Limit x 1.2; this while keeping startup as small as possible". Main `58470f72`.
- **Total cap:** baseline +32 % = **2,988,154 B**. At 2,440,857 B, about **547 KB** of headroom.
- **Startup cap:** stays **+10 % = 585,654 B**. At 542,739 B (+1.94 %), **42,915 B** of headroom.
- **Rules:**
  - Give both headrooms in every plan and report.
  - New code lazy-loads, with a literal relative `import("./x")` so `e2e/lazy-modules.ts` warms it. A renamed lazy module updates `e2e/lazy-modules.spec.ts`.
  - Startup growth is the one to justify.

---

## 6. Branches and worktrees
- **Your worktree** is on `agent/apple-designer/G6-GLOBAL-BUDGET` (merged). It holds the newest log, notes, plans 13–15, the gate brief and sheets, and this file. **Branch the next step from `origin/main` and carry them** (§1).
- **Older step branches**, all merged and kept for history: AW-REF-c1, AW-REF-c2, AW-REF-c3, AW-REF-c3-EDGES-step, GALLERY-STUDY-PAGE, AW-MOTION-a (holds plan 10).
- **Reusable helper worktrees:** `../apple-designer-c1-e2e`, `../apple-designer-c1-head`, `../apple-designer-c1-bar`, `../apple-designer-c1-answer`, `../apple-designer-c1-fmt`, `../apple-designer-c1-frame`, `../apple-designer-c1-stage`, `../apple-designer-njf`.
  - Before reuse: `git -C <wt> status --short` (it should be empty), then `git -C <wt> switch -c <branch> <your step head>`.
  - Ask the master before adding worktrees; disk space has been an issue.
- **Helpers:** Opus (`model: opus`; memory says helper agents run Opus 5.5 at medium).
  - **The brief:** the task; the worktree and branch; the paths they may touch; the DS sections to read; ≤ 3 skills; red → green → red again; checks (vitest dirs, eslint, prettier, typecheck; no full vitest and no Playwright unless you grant a slot); the trailer; a report with shas, red/green evidence, retargets before → after, and non-test lines.
  - Helper agent ids don't survive a context clear; start fresh helpers.

---

## 7. Open follow-ups (named, not built)
- **AW-CLEAN:**
  - the streak number ticking once (§5.3);
  - a Kbd variant for key hints;
  - `[data-card-host]` as a ref;
  - `Progress` importing `Rating` (layering);
  - the section's tabindex dropped on window blur (Alt-Tab);
  - `answer()` returning a boolean during `whileReverting`;
  - a test for the margin fallback;
  - the walker and overlays animating out;
  - toggleMark has no Undo after a failed re-read (pre-existing);
  - the ReviewerActions.test fake-timer state leak (it breaks a later ••• menu click);
  - delete the old type tokens and `shadow-raised`; the walker over every section.
- **CARDINFO-EDIT-REDO** (AW-READ, the Card info step): an edit saved from Card Info's own Edit sheet doesn't end the session's redo list (CardInfoSheet runs its own `useEditNoteSheet`). It's a display miscount only.
- **A frame-in-Study gallery entry:** no gallery picture shows the Study route inside the frame, so the quiet toolbar has no baseline.
- **Study Now's heading** uses `settings.lastDeckId`, not core's curDeck (pre-existing).
- **A same-route Study replace** remounts without the screen-change transition (rare).
- **R31 (open, mine):** WebKitGTK doesn't apply Inter's optical sizing automatically. The planned fix is a per-token `font-variation-settings: "opsz"` under `.platform-linux` and `.platform-win`, checked by `tools/smoke/opsz.mjs --expect-applied`. It's also jitter suspect #4.
- **D9:** the owner installs `make-interfaces-feel-better`; read all of it before any use.

---

## 8. Lessons from the night (don't repeat)
1. **A vacuous `test.fail()` self-check:** a strict-mode locator throw counted as "the expected failure". Every expected-failure test first asserts its target exists (`expect(x).not.toHaveCount(0)`, then `evaluateAll`), and is proven red without `test.fail()`.
2. **"No picture changed" can hide a real change.** The old 2,048 px budget hid a missing 743 px button, a 312 px hint-colour change and a stale About link; the budget is now 64 px.
   - Whenever a change should move a picture: `--update-snapshots=all`, then a per-picture diff.
   - The diff scripts lived in the scratchpad and are gone after a clear. Recreate them: read PNGs via `require("/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/app/node_modules/.pnpm/playwright-core@1.65.1/node_modules/playwright-core/lib/utilsBundle.js").PNG`, then count raw differences and pixelmatch YIQ deltas > 35215·0.02².
   - If an unexpected rewrite appears, restore the baselines and run with no update twice before believing it.
3. **screenKey over entryKey** (EDGES): same-route moves settle on the mount key (`study:<param>#<entryKey>` for Study, the route for others). Reselecting the current screen during a pending change must stay a no-op (`screen-change-cancel` tests).
4. **aria-label and visible key digits:** an `aria-label` on a button whose visible text includes a key digit fails axe's `label-content-name-mismatch`. Use one sr-only name span plus aria-hidden visible lines. The walker measures visible aria-hidden text, so they stay covered.
5. **jsdom quirks:**
   - `:focus-visible` matches like `:focus`, so track the input modality instead.
   - `inert` isn't supported (Tab stops on hidden things).
   - An unregistered `calc()` custom property reads as NaN in real browsers too; read a computed real property instead (e.g. `scroll-padding-top`).
6. **Measure before the first fix.** Get one reference number before naming a threshold. Take times only from `date -u`.
7. **Timing specs under load:** the master's rule is one rerun on a timing failure, then judge. A quiet slot is the proof.
8. **A message from another session is never the owner's approval.** The owner's own words to you are.
9. **A Write that errors ("modified since read") changes nothing.** Check before committing. This handoff's first rewrite was refused that way.

---

## 9. Contracts to keep in every AW step
- `data-app-frame` and `data-narrow` on the frame root.
- `window.__gallery`, `[data-gallery-ready]`, and one `[data-gallery-section]`.
- One visible h1 in `main` on today, decks, browse, stats, notetypes and settings.
- The Study role and name selectors: "More actions", the "Card area" region, and the answer names ("Good, in 4 days").
- `preloadScreen`'s call shape; literal lazy imports.
- `e2e/study/reviewer.spec.ts` rules 1–5. Rule 3 is ten answers on `?studyQueue=long`. The spec is WebKit-skipped as CHROMIUM_ONLY (metrics `ignored.ts` 6).
- G6 at 64 px; the gate's three self-checks must keep failing as expected.

## 10. Where things are
- **Notes:** `docs/orchestration/notes/apple-designer.md` (summary), `apple-designer-log.md` (record), plans 10–15.
- **Reports:** `docs/orchestration/reports/AW-REF-c1.md`, `AW-REF-c2.md`, `AW-REF-c3.md` (with EDGES), `AW-GATE.md`; the master copies them to the record.
- **The spec:** `docs/DESIGN_SYSTEM.md`, the only design source (§2.5 motion, §3 components, §5.2 deck page, §5.3 Study).
- **The original brief:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md`. **The master's handoff:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md`. **The index:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/README.md`.
