This file: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff (rewritten in full 2026-12-06 ~01:15Z by session [935380], before the owner clears this session)

**Role check first (CRITICAL, owner 2026-12-05):** run ListAgents and confirm you are the only live session claiming the designer role. If another live session holds it, stop and ask the master. Don't take over.

The full event record is `docs/orchestration/notes/apple-designer-log.md` (append-only; read the last 120 lines). Earlier versions of this file are in git history on the designer branches.

---

## 0. NEXT STEPS, in order

### Step A (in flight): AW-NAV-RACES — plan 15, PLAN-OK + refresh accepted
- **Branch:** `agent/apple-designer/AW-NAV-RACES` (my worktree, from origin/main `e391fb3d`; notes carried).
- **Helper N1 finished all five** before the clear, each red → green → revert-red, and I merged them into the step branch as `4dfde740` (N1 commits `ad0ef893` #1, `c33a21e6` #2, `249d920f` #3, `e5054ff6` #4, `c653152e` #5; new `app/src/app-frame/nav-races.test.tsx`; `AppFrame.tsx` +38/−12). Checked after the merge: vitest `src/app-frame` 46 files 356/356, typecheck clean. G7 (N1's measure): +256 B total and startup (startup 545,595 B).
  - #1 also applies to every screen (choosing the screen already shown while a change waits cancels it and pushes nothing); existing tests unchanged and green.
  - #4 shows the existing toast "Custom Study… isn't available yet." when the same sheet was open at press and still is. N1 suggests a clearer new string ("Close Import to open Custom Study") — a design call for you; ask the owner if you want it.
  - #5 leftover (harmless, named): with `||=` a `true` that never renders stays until the next nav render; a one-line `settleEntry.current = false` in `changeScreen`'s commit would close it. Decide in review.
- **Still to do for Step A:** quick gate + G7 on the step head, a master slot (e2e/nav/* incl. deck-title, throttle, screen-change-cancel + keyboard.flows, ×1–3 at load < 4), the report `reports/AW-NAV-RACES.md` (per fix: red/green/revert-red from N1's report — it's in the log), master review, §12 merge.
- Then: review every diff, merge into the step branch, scoped vitest (`src/app-frame`), quick gate + G7, ask the master for a slot (e2e/nav/* incl. deck-title, throttle, screen-change-cancel + keyboard.flows, ×1–3 at load < 4), report `reports/AW-NAV-RACES.md`, master review, §12 merge. No owner check needed unless a visible behaviour changes (fix 4 shows an existing toast: mention it to the owner).

### Step B: DONE — FLAKE-REVIEWER-TIMING `e391fb3d`, main run 47592514806 green, MERGE-UNLOCK sent (2026-12-06).

### Step C onward (the owner's table, 2026-12-06)
| Step | What | Waits on |
|---|---|---|
| P19.06c AW-MOTION-c | tune motion on the owner's T480 in the real window (WebKitGTK): the probe's `[motion]` dev line in `just dev`, card changes not yet timed, Back to Today measured 183 ms worst at 4× throttle; Linux blur fallback by measurement | after AW-NAV-RACES; needs the owner at the laptop |
| P19.07 AW-READ | the redesign for the reading screens: Stats, Insights, Onboarding, Card info, Custom study (+ CARDINFO-EDIT-REDO) | the gate is done; plan 4 order |
| P19.08 AW-WORK | the tool screens: Browse, Add/Edit + occlusion, Note types, Deck options, Settings, Import/Export/Maintenance/Profiles | — |
| P19.09 AW-REST | command palette, About, sync dialogs, profiles sheet, features/sync, features/plugins | — |
| P19.10 AW-CLEAN | delete old type tokens + `shadow-raised`, the retired-utility test, the walker over every section, final baselines, the §7 follow-ups | P19.06–P19.09 |
| then design-system's P15.04 (a11y audit), P15.06 (polish), P16.06 (README/manual); P18.09 is the master's | | P19.10 |
| STUDY-CARD-THEME (frame half) | built-in cards follow the theme (owner: "Follow the theme (Recommended)") | templates' core half first (STOCK_CSS `var(--jade-card-*, literal)`, byte-equal migration, render-payload field via CCR); low priority per the owner |

**How to run AW-READ / AW-WORK / AW-REST (owner's new rule, §1):** one plan per step to the master (PLAN-OK), split into small helper tasks — one screen (or one sub-area of a big screen) per helper, plus separate helpers for pictures/contact sheets or a spec. Two to three helpers at a time within the machine rules; review each diff; one report per step with per-part sections. Plan 4 (`notes/apple-designer-plan-4-*.md` if present on an older branch; otherwise the order in the original brief §5.2–§5.3 and §8) gives the screen order.

**Machine rules now:** ≤ 2 helpers running scoped vitest at once (3 only if the master says so and load < 8); Playwright only in a master slot (ask; start at load < 4; log uptime; send "slot done" with numbers). Rust builds and other agents share the machine; the master pauses them for slots.

---

## 1. Who you are and how you work
- **Apple Designer** (`claude --agent apple-designer`). Worktree: `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`. Call the owner **wobbblefoot**, in short plain sentences ("talk to me like im 5"; no step ids unless asked).
- **Equal lead with the master** (owner, 2026-11-29: "For now you both have equal power in leadership hierarchy"). The master is the session named `master` (ref [43ffba] tonight). Find it with ListAgents and reply to the `from=` address. Disagreements go to the owner. You merge your own AW steps by ORCHESTRATION §12. The master keeps LOG, BOARD, PROGRESS, ASSIGNMENTS, RISKS, metrics, MORNING2 and the answers file.
- **Coordinate, don't code** (owner, 2026-12-04, verbatim: "I want you to give more coding work to your subagents with the appropriate skills while you act more like the co-ordinator. You will also report to master regarding this"). Helpers code. You brief them, review every diff, merge into the step branch, and own the design, pictures and reports. Tiny edits (one class, one list entry) you may make yourself; say so.
- **More sub-agents, smaller chunks** (owner, 2026-12-06, verbatim: "since you are tasked with a lot of work (apple-designer is your section of work) please start using more subagents for smaller mini tasks to be done in chunks."). Split every step into small, independent helper tasks (one screen, one component, one spec, one doc table), run them in parallel within the machine rules, review each diff, merge into the step branch. Do the design, the review, the spec text, the pictures and the reports yourself.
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

## 2. State (2026-12-06 ~01:15Z)
**main ≈ `e391fb3d`** (FLAKE-REVIEWER-TIMING) on top of the master's batches. Every merge of mine since 2026-12-05 17:00Z, all by §12 with the master's APPROVE/MERGE-LOCK:

| Step | Merge | Notes |
|---|---|---|
| STUDY-REVEAL-JITTER | `97537466` | height set in the message task; fade `offset: 0`; waits for the settled answer (owner: "Wait, then show") |
| DECK-COUNT-TOPLEVEL | `44b4d11a` | Decks lead + Today link count top-level decks (owner: "Top-level only") |
| COMING-UP-CLARITY | — | DROPPED (owner: "Coming up chart makes sense") |
| STUDY-CARD-RESTYLE + AW-GATE-ANSWERS | `152bb0d5` | card near the top in a hairline frame; four alike three-line pills; Show Answer = Button `tinted`; Focus switch (default on; "Keep the thin strip"); end screen "N studied" only, plain "Keep going" |
| AW-GATE P19.05 | — | PASSED (owner: text size + flat tiles "Both right"; glide "Yes, build it") |
| AW-MOTION-b | `efa929d7` | glide, below-the-fold reveal, frame probe + ladder + Linux materials-opaque (incl. `app/public/appearance-boot.js`, granted for that step), throttle spec; ignored.ts 6 → 10 |
| STUDY-CARD-FILL A | `add79ee3` | card fills its frame; frame body margin 20 px; stock inset 48/40 |
| FLAKE-REVIEWER-TIMING | `e391fb3d` | rule 2 frames from the commit, rule 3 in-page key gaps; proof hooks `REVIEWER_MUTATE` (throw in CI); close-out pending (Step B) |

Reports for each: `docs/orchestration/reports/<STEP>.md` on the step branch (the master copies them to the record).

**Owner decisions 2026-12-05/06 (verbatim; the master logged them):** "Top-level only"; "Keep the thin strip"; "All four alike"; "disregard the 900px. keep the current Narrow, Default, Wide standards."; "Follow the theme (Recommended)"; "Card fills the frame and ensure good apple like design principles while designing the layout for card and frame."; "Wait, then show (Recommended)"; "Looks good, merge" / "lgtm" on each step; and the new working rule in §1.

## 3. G7 (bundle)
- Caps: total baseline +32 % = **2,988,154 B**; startup +10 % = **585,654 B** (owner: "Limit x 1.2; this while keeping startup as small as possible").
- Now (main `e391fb3d`): total **2,448,993 B** (headroom 539,161 B), startup **545,339 B** (headroom **40,315 B**). Startup is the number to protect: new code lazy-loads with a literal `import("./x")`; give both headrooms in every plan and report; stop and tell the master if a helper's diff adds > 1 KB startup.

## 4. Branches and worktrees
- **Mine:** this worktree, now on `agent/apple-designer/AW-NAV-RACES`. Branch each step from `origin/main`, then `git checkout <previous step branch> -- docs/orchestration/notes docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md docs/orchestration/reports` and **commit that carry before merging any helper branch**.
- **Helper worktrees (reuse; ask the master before adding new ones):** `../apple-designer-c1-frame` (N1 on AW-NAV-RACES-N1 now), `../apple-designer-c1-bar` (detached at `efa929d7` after the A/B; free), `../apple-designer-c1-head` (detached at `903e9494`; free), plus `../apple-designer-c1-e2e`, `-c1-answer`, `-c1-fmt`, `-c1-stage`, `-njf` (older, check `git status --short` before reuse). Before reuse: status empty, then `git -C <wt> switch -c <branch> <your step head>`. Two worktrees can't share a branch.
- **Helper brief template:** one task; worktree + branch; the exact paths; DESIGN_SYSTEM sections to read; ≤ 3 skills; red → green → revert-red; checks (scoped vitest, eslint, prettier, typecheck; no Playwright unless you grant it); the trailer; report with shas, red/green evidence, tests before → after, non-test lines, G7 if relevant. Tell helpers to run vitest only when `pgrep -fa "vitest run" | grep -v pgrep | wc -l` < 2.
- **Useful scratch tools (recreate if gone):** the per-picture diff `/tmp/claude-1000/s/451367044430/scratchpad/pdiff.cjs` (lesson 2 says how); a JSON-annotation summariser for reviewer.spec (`sum.py` there).

## 5. Plans
- Plan 15 (AW-NAV-RACES): in flight.
- Plan 17 (STUDY-CARD-FILL): part A merged; part B = STUDY-CARD-THEME (waits for templates).
- Plans 13, 14, 16: done. Plan 4 (READ/WORK/REST order) and plan 10 (motion, on branch AW-MOTION-a) hold for anything later plans didn't change.

## 6. Gotchas learned tonight (add to §8's list)
1. `--update-snapshots=all` rewrites `frame-light.png`, the gate's self-check ("Expected to fail, but passed"): always `git checkout` it back, and 0-px rewrites too.
2. Don't pass `app/e2e/__screenshots__` to the quick gate: eslint fails G0 on an ignored path. Give source paths only.
3. G8 (brand) flags the word "Anki" in app code comments: write "the reference reviewer" / "parity".
4. A module read inside a later callback races its lazy import (AW-MOTION-b r1 #1): capture it when the change starts.
5. Scroll-driven (view-timeline) animations stay "running" off-screen: the shared e2e settle helpers count only `DocumentTimeline` animations.
6. CI timing asserts must not depend on wall clock across Playwright calls (FLAKE-REVIEWER-TIMING); prove a timing check with a red mutation and a loaded run.
7. `gh run watch` can return before a run completes: poll `gh run view <id> --json status` until `completed`.
8. A Write/Edit that errors changes nothing; check before committing.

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

- **From AW-MOTION-b:** card changes aren't timed (AW-MOTION-c); the reveal replays when a tile leaves and re-enters; after Back with scroll restore or a resize, a marked tile can sit across the fold; each revealed tile may keep a compositor layer; the deck page's reveal is unit-tested only; the throttle spec hard-codes the ladder key and budget.
- **From STUDY-CARD-FILL:** STUDY-CARD-THEME (part B); CARD-QA-CLASS (queued parity step: `.card` on both `body` and `#qa` doubles a note's padding vs the reference reviewer).
- **From STUDY-CARD-RESTYLE:** gallery entries for the end screen with a failed ring and its loading skeleton; the ~24 px gap when there is no streak sentence.
- **From FLAKE-REVIEWER-TIMING:** thin margins under heavy load (commit→visible 2 of 2; key gap 95.5 of 120 ms; rule 5 median 29.4 of 50 ms) — the next candidates if a much busier runner trips them.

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
