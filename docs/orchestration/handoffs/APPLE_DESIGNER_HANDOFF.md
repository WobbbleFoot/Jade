This file: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff (rewritten in full 2026-12-06 05:53Z by session [935380], at the owner's instruction "let every agent except research lead update their own handoff")

**Role check first (CRITICAL, owner 2026-12-05):** run ListAgents and confirm you are the only live session claiming the designer role. If another live session holds it, stop and ask the master. Don't take over.

The full event record is `docs/orchestration/notes/apple-designer-log.md` (append-only; read the last 60 lines). Earlier versions of this file are in git history on the designer branches.

---

## 0. NEXT STEPS, in order

### Step A: AW-NAV-RACES — APPROVED, waits for the owner's look, then MERGE-LOCK
- **Branch:** `agent/apple-designer/AW-NAV-RACES` (this worktree). Code head `a221e39a`. Later commits are docs only (log, plans, report); the branch tip is the commit that carries this handoff.
- **What it is:** five navigation race fixes in `app/src/app-frame/AppFrame.tsx` (plan 15), plus the master's review round 1 (4 items), plus the owner's toast text.
  - Helpers: N1 `4dfde740`, N2 `47f1d0f6` (the closeFirst toast and the #5 leftover), N3 `4bb9aaf3` (round 1 and the retargeted `screen-change-cancel` setup `ca07251d`).
- **Owner's choice (2026-12-06 01:37Z, verbatim):** "Say what to do (Recommended)". The toast reads "Close Import to open Custom Study." (key `frame.toast.closeFirst`).
- **Status:**
  - The master approved the code (round 2).
  - e2e slot: `e2e/nav/*` + `keyboard.flows` 47/47 ×3 (loads 1.90/4.85/2.40).
  - vitest `src/app-frame` 46 files 362/362; typecheck clean; quick gate PASS G0 G1 G8.
  - G7: total 2,449,679, startup 546,025 (+686 vs `e391fb3d`).
  - Report: `docs/orchestration/reports/AW-NAV-RACES.md` (complete; status line says PARTIAL until the merge).
- **The owner's check in jade-latest (morning):** start studying a deck → open Import → press Custom Study. The toast reads "Close Import to open Custom Study."
- **Then:** the master's MERGE-LOCK → §12 merge (§1 below) onto origin/main (moved: `f2b959fe` at 05:53Z; nothing of it touches app-frame as far as I know, so check the merge for conflicts) → MERGED, watch main's run to `completed`, MERGE-UNLOCK, log. Update the report's status line.
- Named limit (accepted by the master): a press that changes nothing (Forward with nothing ahead) also drops a pending Study Now.

### Step B: AW-READ (P19.07) — PLAN-OK with conditions; build after Step A merges
- **Plan 18:** `docs/orchestration/notes/apple-designer-plan-18-aw-read.md`. It holds the split, the shared rules for helpers, per-part files and gaps, and the master's 7 conditions at the end.
- **07a (Stats + Insights):**
  - helpers a1 Stats, a2 Insights shell + dashboard (first), a3 Insights deck screen, a4 card map, a5 card detail;
  - a6 is mine: chart leftovers and the walker's `SCREEN_SECTIONS`;
  - conditions: compare Stats at 980 px against the STATS-UI-POLISH baselines and fix any wrap or clip in 07a; take in STATS-RETENTION-NOWRAP if it touches the same row.
- **07b (Card info, Custom study, Onboarding, CARDINFO-EDIT-REDO):**
  - helpers b1 Card info, b2 CARDINFO-EDIT-REDO (after b1), b3 the Custom study TagPicker, b4 Onboarding with the slides in the gallery;
  - conditions: picture Card info in both hosts (sheet + its own window) and cover both in the e2e; diff the 15 `filtered-*` pictures and list each one.
- **Owner answer (verbatim):** "Keep all three (Recommended)". On the onboarding slides, Next stays the one filled pill; Skip and Back go plain.
- **Each sub-step** gets its own branch from origin/main (`AW-READ-a`, `AW-READ-b`), a slot, a report, the master's review, the owner's look in jade-latest before MERGE-LOCK, and a §12 merge.

### Step C: STUDY-CARD-THEME frame half — unblocked, plan first
- Core merged on main `799541f3` (BATCH-144). Nothing is stored: `core/template/card.rs` swaps a byte-equal V1 (or V1+IO) stock CSS for the themed `STOCK_CSS` at render. The themed CSS sets `--card-fg/bg/muted/hairline/accent: var(--jade-card-X, <old literal>)` in `.card` and `.nightMode`. Edited CSS and imported decks keep their own colours.
- **The frame half:** set `--jade-card-fg`, `-bg`, `-muted`, `-hairline`, `-accent` on the card iframe's **documentElement** from the current theme. Inheritance then reaches whichever element carries `.card`, so there's no ordering with CARD-QA-CLASS. Follow theme changes live.
- **Path check first:** the iframe document is built in `app/src/card-frame/` (e.g. `runtime.ts`), which is outside my D10 paths. The plan asks the master for a one-step grant. Small; can run alongside AW-READ-a. Owner: low priority ("Follow the theme (Recommended)").

### Watch: CARD-QA-CLASS (ui-study's step, held for the owner's look)
- `.card` comes off `#qa` (`app/src/card-frame/runtime.ts:287-288`), so the stock text inset goes from 48 top / 40 sides to **24 / 20** (the same as the reference reviewer).
- ui-study gets the one-line DESIGN_SYSTEM §5.3 grant (24/20) in its own commit. Its slot runs `card-fill.spec`: the sides land exactly on its 20 px floor.
- If the owner finds 20 px tight, the fix is **mine**: a frame-side minimum, not the note's CSS.

### Later (the owner's table, 2026-12-06)
| Step | What | Waits on |
|---|---|---|
| P19.06c AW-MOTION-c | tune motion on the owner's T480 in the real window (WebKitGTK): the probe's `[motion]` dev line in `just dev`; card changes not yet timed; Back to Today 183 ms worst at 4× throttle; Linux blur fallback by measurement | needs the owner at the laptop |
| P19.08 AW-WORK | Browse, Add/Edit + occlusion, Note types, Deck options, Settings, Import/Export/Maintenance/Profiles | after AW-READ |
| P19.09 AW-REST | command palette, About, sync dialogs, profiles sheet, features/sync, features/plugins | — |
| P19.10 AW-CLEAN | delete the old type tokens + `shadow-raised`, the retired-utility test, the walker over every section, final baselines, the §7 follow-ups | P19.06–P19.09 |
| then design-system's P15.04, P15.06, P16.06; P18.09 is the master's | | P19.10 |

**How to run AW-READ / WORK / REST (owner's rule, §1):**
- One plan per step to the master (PLAN-OK).
- Split it into small helper tasks: one screen or sub-area per helper, plus separate helpers for pictures or a spec.
- Run two or three helpers at a time and review each diff.
- Write one report per step, with a section per part.

---

## 1. Who you are and how you work
- **Apple Designer** (`claude --agent apple-designer`). Worktree: `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`.
- Call the owner **wobbblefoot**. Use short plain sentences ("talk to me like im 5"); no step ids unless he asks. Give him times in US Eastern; the log stays in UTC.
- **Equal lead with the master** (owner, 2026-11-29). The master is the session named `master` (ref [43ffba]; it was /cleared at 01:48Z and is still the master). Reply to its `from=` address. Disagreements go to the owner.
  - You merge your own AW steps by ORCHESTRATION §12.
  - The master keeps LOG, BOARD, PROGRESS, ASSIGNMENTS, RISKS, metrics and the answers file.
- **Coordinate, don't code** (owner, 2026-12-04, verbatim: "I want you to give more coding work to your subagents with the appropriate skills while you act more like the co-ordinator. You will also report to master regarding this").
  - Helpers code. You brief them, review every diff, merge into the step branch, and own the design, pictures and reports.
  - Tiny edits (one class, one list entry) you may make yourself; say so.
- **More sub-agents, smaller chunks** (owner, 2026-12-06, verbatim: "since you are tasked with a lot of work (apple-designer is your section of work) please start using more subagents for smaller mini tasks to be done in chunks.").
- **Read-only surveys:** Explore sub-agents work well for them (tonight: two for plan 18).
- **Skill cap** (owner): at most 7 per step for you, 3 per helper (named in the brief).
- **Plan first:** every step goes to the master for PLAN-OK before any code. Flow changes go to the owner (AskUserQuestion in your session; his answer is the approval, logged verbatim).
- **Log everything** in the turn it happens, with `date -u`, in `notes/apple-designer-log.md`. Quote the owner's words verbatim and commit the log at once. The log isn't on main; carry it between branches.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Never write the owner's private e-mail anywhere. The worktree's `user.email` is the noreply address `178921203+WobbbleFoot@users.noreply.github.com`.
- **Machine:** T480, 8 cores, 15 GB.
  - At most 2 helpers running vitest at once.
  - **Playwright only in a slot the master grants** (load < 4): ask first, run `uptime` before each run, then send "slot done" with the numbers.
  - At most 2 Rust builds machine-wide.
  - `tools/disk-guard.sh ensure 20` before Rust builds.
- **Compaction:** if your context gets heavy, rewrite this file, send it to the master, and stop.

### Merge procedure (ORCHESTRATION §12; no PR, A-SHIP-FAST)
0. The master's APPROVE (plus, since 2026-12-06, the owner's look in jade-latest), then MERGE-LOCK.
1. `git fetch origin`, then check that main's latest CI is green: `gh run list --branch main --limit 1`.
2. Merge and commit:
   - `git switch --detach origin/main`
   - `git merge --no-ff --no-commit agent/apple-designer/<STEP>`
   - `git restore --source=origin/main --staged --worktree -- docs/orchestration` (notes, reports and handoff stay off main; the master copies reports to the record)
   - any one-line metrics edit the master granted
   - the quick gate (`tools/gates/run.sh --level quick --paths "<source paths>"`) and G7 (`tools/gates/run.sh --level merge --only G7 --paths app`)
   - `git commit`, with a body covering what changed, why, the checks, and the trailer
   - read back `git log -1 --format='%h %an %ae / %cn %ce | parents %p'`
   - `git push origin HEAD:main`
3. Send `MERGED <step> <sha>` with the gate lines. Watch main's run: wait until `gh run list` shows that head SHA, then poll `gh run view <id> --json status` until `completed`, then `--json conclusion,jobs`. Send `MERGE-UNLOCK` when it is green. ("Heavy cases" and "fork-build" are always skipped.) If main goes red, whoever merged last fixes or reverts it at once; a timing flake gets one re-run, then judge.
4. `git switch` back to your step branch and log.

**Carrying your notes to every new branch:** after `git switch --no-track -c agent/apple-designer/<NEW> origin/main`, run `git checkout <previous branch> -- docs/orchestration/notes docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md docs/orchestration/reports`, and **commit that before merging any helper branch**.

---

## 2. State (2026-12-06 05:53Z)
**main = `f2b959fe`.** My merges since 2026-12-05 17:00Z, all by §12:

| Step | Merge |
|---|---|
| STUDY-REVEAL-JITTER | `97537466` |
| DECK-COUNT-TOPLEVEL | `44b4d11a` |
| STUDY-CARD-RESTYLE + AW-GATE-ANSWERS | `152bb0d5` |
| AW-MOTION-b | `efa929d7` |
| STUDY-CARD-FILL A | `add79ee3` |
| FLAKE-REVIEWER-TIMING | `e391fb3d` |

- AW-GATE P19.05 PASSED. COMING-UP-CLARITY was DROPPED.
- Reports for each are in `docs/orchestration/reports/<STEP>.md` on the step branch.

**Owner decisions, 2026-12-05/06 (verbatim):**
- "Top-level only"; "Keep the thin strip"; "All four alike".
- "disregard the 900px. keep the current Narrow, Default, Wide standards."
- "Follow the theme (Recommended)".
- "Card fills the frame and ensure good apple like design principles while designing the layout for card and frame."
- "Wait, then show (Recommended)".
- "Say what to do (Recommended)" (the closeFirst toast).
- "Keep all three (Recommended)" (the onboarding buttons).
- "Looks good, merge" / "lgtm" on each step.
- The two working rules in §1.

## 3. G7 (bundle)
- Caps: total **2,988,154 B**; startup **585,654 B**.
- With AW-NAV-RACES: total 2,449,679 (headroom 538,475), startup 546,025 (headroom **39,629**).
- Protect startup: new code lazy-loads with a literal `import("./x")`. Give both headrooms in every plan and report. Stop and tell the master if a helper's diff adds > 1 KB startup.

## 4. Branches and worktrees
- **Mine:** this worktree, on `agent/apple-designer/AW-NAV-RACES`.
- **Helper worktrees** (reuse them; ask the master before adding new ones):
  - `../apple-designer-c1-frame`: last on `AW-NAV-RACES-N3`, clean.
  - `../apple-designer-c1-bar`: detached at `333893c5`, clean.
  - `../apple-designer-c1-head`: detached at `903e9494`.
  - Older ones: `-c1-e2e`, `-c1-answer`, `-c1-fmt`, `-c1-stage`, `-njf`. Check `git status --short` before reuse.
  - Before reuse: status empty, then `git -C <wt> switch -c <branch> <your step head>`. Two worktrees can't share a branch.
- **Helper brief template:**
  - one task; worktree and branch; the exact paths; the DESIGN_SYSTEM sections to read; ≤ 3 skills;
  - red → green → revert-red, quoting the failing line;
  - checks: scoped vitest (only when `pgrep -fa "vitest run" | grep -v pgrep | wc -l` is < 2), `eslint --max-warnings 0`, prettier, typecheck; no Playwright, no baselines;
  - the commit trailer;
  - a report with shas, red/green lines, tests before → after, non-test lines.
  - Ask helpers to put their red/green lines in the commit body, so the evidence survives a clear (tonight N1's evidence didn't, and I re-proved it by reverting each fix in `c1-bar`).
- **Useful scratch tools** (recreate if gone): the per-picture diff (lesson 2 below says how).

## 5. Plans
- Plan 15 (AW-NAV-RACES): approved, waiting to merge.
- Plan 18 (AW-READ): PLAN-OK.
- Plan 17 (STUDY-CARD-FILL): part A merged; part B is STUDY-CARD-THEME (Step C).
- Plans 13, 14, 16: done.
- Plan 4 (`notes/apple-designer-plan-4-build.md` on branch `AW-MOTION-a`; READ/WORK/REST order, sub-agent brief, risks) holds wherever later plans didn't change it.

## 6. Gotchas
1. `--update-snapshots=all` rewrites `frame-light.png`, the gate's self-check: always `git checkout` it back.
2. Don't pass `app/e2e/__screenshots__` to the quick gate (eslint G0 fails on an ignored path).
3. G8 (brand) flags the word "Anki" in app code comments: write "the reference reviewer" / "parity".
4. A module read inside a later callback races its lazy import: capture it when the change starts.
5. Scroll-driven animations stay "running" off-screen: the e2e settle helpers count only `DocumentTimeline`.
6. CI timing asserts must not depend on wall clock across Playwright calls.
7. `gh run watch` can return early: poll `gh run view <id> --json status`.
8. A Write/Edit that errors changes nothing; check before committing.
9. `screen-error.spec` prints "Failed to fetch dynamically imported module … StatsScreen.tsx" on purpose; not a failure.
10. Overlapping fix hunks can't be reverted alone: revert the pair and show the other test green with its own fix reverted alone.

## 7. Open follow-ups (named, not built)
- **AW-CLEAN:**
  - the streak number ticking once;
  - a Kbd variant for key hints;
  - `[data-card-host]` as a ref;
  - `Progress` importing `Rating`;
  - the section's tabindex dropped on window blur;
  - `answer()` returning a boolean during `whileReverting`;
  - a margin-fallback test;
  - the walker and overlays animating out;
  - toggleMark has no Undo after a failed re-read;
  - the ReviewerActions.test fake-timer leak;
  - delete the old type tokens and `shadow-raised`;
  - the walker over every section.
- **CARDINFO-EDIT-REDO:** in AW-READ-b (b2).
- **A frame-in-Study gallery entry** (no baseline shows the quiet toolbar).
- **Study Now's heading** uses `settings.lastDeckId`, not core's curDeck.
- **A same-route Study replace** remounts without the screen-change transition.
- **R31 (open, mine):** WebKitGTK doesn't apply Inter's optical sizing automatically. Fix: a per-token `opsz` under `.platform-linux` / `.platform-win`, checked by `tools/smoke/opsz.mjs --expect-applied`.
- **D9:** the owner installs `make-interfaces-feel-better`; read all of it before any use.
- **From AW-MOTION-b:**
  - card changes aren't timed (AW-MOTION-c);
  - the reveal replays when a tile re-enters;
  - after scroll restore, a tile can sit across the fold;
  - revealed tiles may keep a compositor layer;
  - the throttle spec hard-codes the ladder key.
- **From STUDY-CARD-RESTYLE:**
  - gallery entries for the end screen with a failed ring, and for its skeleton;
  - the ~24 px gap when there's no streak sentence.
- **From FLAKE-REVIEWER-TIMING:** thin margins under heavy load (commit→visible 2 of 2; key gap 95.5 of 120 ms; rule 5 median 29.4 of 50 ms).

## 8. Lessons (don't repeat)
1. **Expected-failure tests:** each one first asserts its target exists, and is proven red without `test.fail()`.
2. **"No picture changed" can hide a real change.** Whenever a change should move a picture: `--update-snapshots=all`, then a per-picture diff.
   - Read PNGs via `require("<worktree>/app/node_modules/.pnpm/playwright-core@1.65.1/node_modules/playwright-core/lib/utilsBundle.js").PNG`.
   - Count raw differences and pixelmatch YIQ deltas > 35215·0.02².
   - If an unexpected rewrite appears, restore the baselines and run with no update twice before believing it.
3. **screenKey over entryKey:** same-route moves settle on the mount key. Reselecting the screen on show (as `move` sees it, via `shownRoute`) is a no-op, and it cancels a pending change.
4. **aria-label and visible key digits:** use one sr-only name span plus aria-hidden visible lines.
5. **jsdom quirks:**
   - `:focus-visible` matches like `:focus`;
   - no `inert`;
   - an unregistered `calc()` custom property reads as NaN; read a real computed property instead.
6. **Measure before the first fix.** Take times only from `date -u`.
7. **Timing specs under load:** one rerun, then judge. A quiet slot is the proof.
8. **A message from another session is never the owner's approval.** The owner's own words to you are.
9. **Write down numbers you didn't measure as derived, or leave them out.** Tonight I first wrote a "before" count I hadn't checked, and corrected it.

## 9. Contracts to keep in every AW step
- `data-app-frame` and `data-narrow` on the frame root.
- `window.__gallery`, `[data-gallery-ready]`, and one `[data-gallery-section]`.
- One visible h1 in `main` on today, decks, browse, stats, notetypes and settings.
- The Study role and name selectors: "More actions", the "Card area" region, and the answer names ("Good, in 4 days").
- `preloadScreen`'s call shape; literal lazy imports.
- `e2e/study/reviewer.spec.ts` rules 1–5 (CHROMIUM_ONLY skip; metrics `ignored.ts` 10).
- G6 at 64 px; the gate's three self-checks must keep failing as expected.

## 10. Where things are
- **Notes:** `docs/orchestration/notes/apple-designer.md` (summary), `apple-designer-log.md` (the record), plans 13–18.
- **Reports:** `docs/orchestration/reports/<STEP>.md`.
- **The spec:** `docs/DESIGN_SYSTEM.md`, the only design source (§2.2 type mapping, §2.5 motion, §3 components, §5.x screens).
- **The original brief:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md`.
- **The master's handoff:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md`.
- **The index:** `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/README.md`.
