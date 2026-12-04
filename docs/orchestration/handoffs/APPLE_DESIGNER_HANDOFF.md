# Handoff: apple-designer (the AW redesign of Jade)    (2026-12-04T01:37Z)

**Why this exists:** the owner, verbatim (relayed by the master): "make all lead agents: master, designer, researcher, and assistant to write their own respective handoffs. I will / clear all the lead agents context, point them to their handoffs". A fresh designer session resumes from this file alone.

**For:** a fresh apple-designer session (`claude --agent apple-designer`). It starts in plan mode.
**The owner** is **wobbblefoot**. Use plain, short words, one question at a time. He is asleep until morning; the master keeps monitoring.

**Where:**
- **Worktree:** `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`, on branch **`agent/apple-designer/NAV-JITTER`**. This file, the log, the plans and the reports are on that branch (local; never push the branch itself).
- **Second worktree:** `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer-flake` on **`agent/apple-designer/FLAKE-SCROLL-RESTORE`** (head `ed8abd77`), used only for that step's gate. Remove it after FLAKE merges.
- **main:** `fcec2786` when this was written (`git fetch origin` first).

**How the owner wants you to work** (2026-12-03): "assign more smaller chunk coding work to your own subagents" and "you act more as their overseer". Helpers write the code in small chunks in their own worktrees; you write briefs, read every diff, send back what's wrong, merge helper branches, run the final checks, talk to the master. You still do design calls, DESIGN_SYSTEM text, reports, and small integration/test-mechanics fixes.

## 1. Read first, in order
1. `CLAUDE.md` (Hard rules bind you and every helper).
2. This file.
3. `docs/orchestration/notes/apple-designer-log.md`: the full record; its newest entries (2026-12-03/04) and the "Open items" table.
4. `docs/DESIGN_SYSTEM.md` §2.5 "Screen change" (updated tonight: a step rises only when inserted; "A screen that fails") and §8 (Title Case buttons).
5. On branch `record`: `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` entries **A-NAV-JITTER, A-DEEP-JADE-DARKER, A-THEME-AMBER, A-DEEP-JADE-GLOW-GREEN, A-DEEP-JADE-SUBTLE, A-AMBER-NAME-ONLY, A-BUTTON-TITLE-CASE, A-G7-RELOCK**; `docs/orchestration/notes/UI-JITTER-THEMES-plan.md` (the owner-approved master plan with the lanes).
6. Plans: `notes/apple-designer-plan-10-motion.md` (AW-MOTION, a done, b and c pending), `notes/apple-designer-plan-11-error-boundary.md` (done).
7. `handoffs/APPLE_WEB_HANDOFF.md` §9 checks and §10 owner gate (history, still apply).

## 2. Merged this session (all on main, CI green on 3 OSes, lock released)
- **AW-MOTION-a** re-merged `22afc49a` (fix-forward after the revert; the master's 4 conditions).
- **SCREEN-ERROR-BOUNDARY** `c4b37b51`: per-screen error state with Try Again; a failed lazy is never reused; a new visit makes a fresh attempt (`renewIfFailed`); focus to h1 after Try Again. 3 new pictures (screen-error-*). §8 Title Case in the same push.
- **ROW-MENU-BUBBLE** `bc78d7b5`: the shared Sidebar row ignores events from outside its own DOM (`fromOutside`), so a ••• menu choice no longer opens the deck.

## 3. FLAKE-SCROLL-RESTORE (master: APPROVED; gate in progress)
- **Cause (proven):** a test bug. The Decks rows still play `screen-rise` when `screen-change.spec.ts` clicks one; Playwright's actionability retry scrolls the moving row into view (92 → 81) just before the press; the app correctly saves and restores 81. **Fix (test-only):** wait for rows + no finite animation; a pointerdown premise; poll the restore within `RESTORE_CAP_MS`; ≤ 2 px unchanged. `scroll-memory.ts` unchanged. Red `c560002d`, fix `50dbb04d`. Report `reports/FLAKE-SCROLL-RESTORE.md`.
- **Gate (started 00:56Z in `apple-designer-flake`, on `ed8abd77`), at 01:35Z still in G6:** e2e/nav ×3: 40 passed, **2 failed = row 6b** (`screen-change.spec.ts:222`, an AW-MOTION-a test, not touched by FLAKE): once "the premise: the second click landed mid-change" false, once a 30 s timeout in `transitionRunning`, under load average ~31. Full gate so far: G0 PASS, **G1 FAIL (vitest: `features/browser/paged.test.tsx` "2: fetches only the pages near the window", a known load-timing test, not mine)**, G4 PASS; G5–G8 pending. Log: `/tmp/claude-1000/s/040484548398/scratchpad/gate-merge-flake.log`, `flake-nav-x3.log`; `target/gates/` in that worktree.
- **Next:** when the gate ends, rerun the two failures once each, unchanged (master's rule: rerun a flake once, never loosen). If both pass: tell the master, get MERGE-LOCK, merge origin/main if it moved (keep my docs/orchestration files from HEAD), quick gate, code-only `--no-ff` push (only `app/e2e/nav/screen-change.spec.ts`), watch CI, MERGED + MERGE-UNLOCK.
- **New follow-up in my lane: ROW-6B-UNDER-LOAD.** Row 6b's premise fails under heavy load (it correctly refuses to pass, but it reds the gate). Make the mid-change premise hold by construction (e.g. slow the transition with the CDP animation rate before the second click, as rows 6a/6b already partly do) — never loosen it.

## 4. NAV-JITTER (Lane A, mine, top priority)
**Owner's words (A-NAV-JITTER):** "When clicking between decks and today, … a lot of what i imagine UI redrawing in the background which causes a lot of jitter."
**Lanes (owner-approved master plan):** A NAV-JITTER = me. B SCREEN-DATA-WARM (last data shown on a revisit, refreshed quietly) = ui-authoring; **B rebases after my A fix** (both touch `data-enter` in Today/Decks/DeckOverview). D themes = design-system (I review the look).
**Branch `agent/apple-designer/NAV-JITTER`, head `ea646f34`** (from origin/main `fcec2786` + my notes `34561073`).

**A1 measure — DONE** (helper nj-a1, `c6b9b320`, merged `384ad3c7`). `app/e2e/smooth/nav-jitter.spec.ts`, opt-in `@jitter` (`PW_JITTER=1 PW_PORT=<free> pnpm exec playwright test e2e/smooth/nav-jitter.spec.ts --workers=1 --project=chromium`), asserts nothing. `app/playwright.config.ts` +6: grepInvert built from opt-in tags (@visual unless PW_VISUAL=1, @jitter unless PW_JITTER=1) — **granted by the master**; normal list stays 1417; G6 still gets @visual. Results (headless Chromium, vite dev = React dev mode, light theme, 4 navigations × latency 0/200 × cold/warm):
1. **Rises replay on parts already shown: PROVEN** (warm Today→Decks 200 ms: data 777 ms, transition done 963, title + New Deck rise at 1116). Also at latency 0: the shared 150 ms hold is used by `prepare` (transition starts 177 ms after the press), so the readiness wait gets 0 ms.
2. **Crossfade dip: NOT proven** (≤ 1.7 % warm) → **dropped** (master agreed).
3. **Frozen paint: PROVEN**, max frame gap 187–368 ms in every navigation (update callback ~155 ms + ~105 ms dev render long tasks; the sidebar selection moves 68–214 ms after the press). Much may be React dev cost → **measure a production build before choosing the fix** (A2-3).
4. **Remount/refetch: PROVEN** → Lane B.
5. **Toolbar: NOT proven** (only the Back button's own press feedback). **A4 is open but low priority**: the platform probe (WEBVIEW-MOTION-PROBE) first said "engine holds 60 Hz, blur ≈ 1 ms p95", then the master **corrected it: not reliable yet** (frames pooled across 10 changes; the VT page lacked the app's CSS); its fix round 1 with per-change worst frames is coming via the master.
Videos/traces: `/tmp/claude-1000/s/040484548398/scratchpad/nj/out/`; raw `nj/results3.jsonl`. The real window was not run (a debug jade-app from the main checkout holds :1420).

**A2-1 rises only on insertion — DONE on the branch** (helper njr: red `8970192f`, fix `580004cf`, merged `776f9ed4`). The Today hero, the Decks header (title block 1, New Deck 2) and the deck page hero carry `data-enter` from their first render; nothing gains a mark later. Red was exactly the measured elements; red again on revert; vitest home+deck 125/125; check-fast OK. Three AW-MOTION-a tests' *loading* expectation changed to the new rule (they asserted "no marks while loading", the rule that caused the bug); loaded assertions unchanged. Visible change: these parts rise on every forward visit, also for empty/failed loads. §2.5 updated (`ea646f34`). **Not yet checked in the browser** (that the rise still starts on the first visible frame): do it with the jitter spec in the next slot.

**Next for NAV-JITTER, in order:**
1. **The assistant's guards:** `app/e2e/smooth/jitter.ts` + `jitter.spec.ts` on branch `assistant/JITTER-E2E-HELPER` (it confirmed suspect 1 on fcec2786: Today→Decks rises restart at 506 ms, 295 ms after visible; Decks→Today 'Today's summary'; Back clean). Two app guards are marked `test.fail("NAV-JITTER…")`: pull the files into NAV-JITTER (agreed with the master), run them — A2-1 should flip them to "unexpectedly passing" — and remove the markers.
2. **Production measurement (~15 min slot):** a scratch Playwright config (not committed) that imports `app/playwright.config.ts` and swaps the webServer for `vite build` (mock IPC) + `vite preview`; run nav-jitter.spec.ts there; compare frame gaps with the dev numbers.
3. **A2-3 frozen paint**, chosen from 2: either the update callback commits at once (no data wait inside it; late data fills in place, nothing re-rises thanks to A2-1), or the data wait moves before `startViewTransition` (the hold, old screen live) — the master notes SCREEN-DATA-WARM makes most revisits ready on frame 1, so "wait in the hold" may become almost free; also look at why the sidebar selection lags the press. Red first (jsdom with the fake VT API, as `screen-change-*.test.tsx` do); §2.5 text by me (it currently says the new snapshot is never a loading state — revise if the design changes).
4. **A3:** re-measure with the same spec (dev + prod) and turn the numbers into guard assertions (or rely on the assistant's guards); Reduce Motion spec green; e2e/nav + smooth suites.
5. Report `reports/NAV-JITTER.md`, master review, full `--level merge` gate, MERGE-LOCK, code-only merge (DESIGN_SYSTEM.md + app/ + the granted playwright.config.ts), CI, unlock. Then tell the owner what to look at in `just dev`.

## 5. Deep Jade look review (Lane D is design-system's; I review before merge)
- Owner rules: **Dark** keeps round 1's surfaces ("the BG green is fine, its the diffused lighting that is too bright"), glow **jade only** ("Remove the violet and plum, keep the green, be minimalistic yet not reductive"; confirmed "I also agree green only"), **much dimmer / barely visible** ("Deep Jade has to by very subtly Jade green, not disrupt the viewing experience"). **Light:** a faint **champagne** glow. Amber = name only (`paper` id kept).
- My session's earlier owner answer "Keep violet, much dimmer" is **superseded** (master recorded it).
- Round-2 pictures will land in `/tmp/claude-1000/s/585914263352/scratchpad/deep-jade-dark/round2-*.png` and `deep-jade-light/` (at 01:35Z only round0/round1 were there). Review: glow barely visible, no violet/plum in Dark, surfaces as round 1, green undertone, AA text, distinct from Jade/Graphite/Amber dark; send findings to the master. The owner approves on return.

## 6. Slot order agreed with the master (strictly one Playwright run at a time; load ~31)
FLAKE gate (running) → FLAKE push → **the assistant's 8 min** → **my prod measurement ~15 min** → NAV-JITTER runs. Ask the master before every Playwright/dev-server/real-window use; say "done" after.

## 7. Queue after NAV-JITTER
ROW-6B-UNDER-LOAD; AW-MOTION-b (plan 10 part b: shared element, below-fold reveal, frame-probe + degrade ladder + CSS levels, motion-lab incl. the a1 section, 4× throttle spec); AW-MOTION-c (WebKit runs of e2e/nav — `screen-error.spec.ts` included, it has no Chromium skip — and the real window, incl. a forced chunk failure + Try Again); DECK-H1-STATES; INFOHOVER-LAZY; WALK-ONBOARDING. AW-GATE/AW-REF-c wait on CCR-STUDY-SUMMARY (confirm any pre-approval with the owner directly).

## 8. Working rules (keep them)
- **Plan first**; departures from an approved plan go to the owner. Tests red → green → red on revert.
- **Log everything** in `notes/apple-designer-log.md` the same turn; `date -u` before writing any time; owner words verbatim. Keep `handoffs/<STEP>.md` while a step is open.
- **Merge procedure (ORCHESTRATION §12):** report → master review (≤ 2 fix rounds) → merge origin/main into the branch keeping **my** docs/orchestration files from HEAD (main's code-only merges read as deleting them: restore them) → check-fast, quick gate (`GATES_SCANS=all`), **full `--level merge` gate** → MERGE-LOCK → `git switch --detach origin/main`, `merge --no-ff --no-commit`, `git restore --source=origin/main --staged --worktree -- docs/orchestration`, add only approved lines, check files outside app/ and the picture list, commit, plain `git push origin HEAD:main` → MERGED sha → `gh run watch` → MERGE-UNLOCK.
- **Helpers:** own worktree (`git worktree add -b agent/apple-designer/<STEP>-<x> ../apple-designer-<x> <sha>` + `pnpm -C app install --frozen-lockfile --offline`); Opus **medium for everything, fix rounds and debugging included** (A-SUBAGENT-MODEL amendment 2, 2026-12-04); the brief names one task, files, spec sections, 2–3 skills, red-first tests, the done check, what to report; no Playwright without a slot. Remove the worktree after merging.
- **Lessons tonight:** stop processes **by PID after checking their cwd**, never by a broad `pkill -f` pattern (mine matched my own shell). Quoted heredocs (`<<'EOF'`) for any text with backticks. A test that passes alone can fail in the parallel gate: look for a real race before calling it a flake (SCREEN-ERROR-BOUNDARY's return-visit race was real). Copying whole folders across branches (`git checkout <sha> -- docs/orchestration/notes`) can overwrite other agents' files — check the file list.
- **Never:** force-push; disguise a command; take a relay as the owner's approval; write the product name as a literal; put docs/orchestration on main beyond approved lines.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.
- **The master** is the session named "master" [43ffba]; its messages arrive as cross-session messages from `master`.
