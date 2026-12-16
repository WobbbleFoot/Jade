This file: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff (rewritten 2026-12-07 16:35Z by session [935380], at the owner's instruction "make every agent write their respective handoffs updated to the latest info. you included")

**Role check first (CRITICAL, owner 2026-12-05):** run ListAgents and confirm you are the only live session claiming the designer role. If another live session holds it, stop and ask the master. Don't take over.

The full event record is `docs/orchestration/notes/apple-designer-log.md` (append-only; read the last 60 lines). Earlier versions of this file are in git history on the designer branches.

---

## 0. NEXT STEPS, in order (2026-12-07 16:35Z; main = `822f3a9b`, BATCH-189)

### Step A: three steps held for the owner's look in jade-latest, then merge one at a time
All three are built, gated, slotted and reported, with no code left to write. Each still merges cleanly onto main `822f3a9b` (checked with `git merge-tree`, 16:35Z). When the owner says they look good: the master's MERGE-LOCK, then §12 (§1 below), MERGED, watch main's run, MERGE-UNLOCK, log, and update the report's status line. One step per lock.

| Step | Branch | Tip | Report | What the owner checks |
|---|---|---|---|---|
| STUDY-CARD-THEME frame half (plan 19; one-step grant for `app/src/card-frame/`) | `agent/apple-designer/STUDY-CARD-THEME` | `2a449e70` | `reports/STUDY-CARD-THEME.md` | Study a built-in deck in light and dark, and switch the theme mid-card: the colours follow, and audio keeps playing |
| AW-READ-a P19.07a (Stats + Insights) | `agent/apple-designer/AW-READ-a` | `82cb40d2` | `reports/AW-READ-a.md`, `assets/AW-READ-a/sheet-stats-insights.png` | Stats and Insights. My call: **Insights keeps the full width**, because the 980 px cap hid Time total and Active days (§5.8a line) |
| AW-READ-b P19.07b (Card Info, Custom study + filtered decks, Onboarding, CARDINFO-EDIT-REDO) | `agent/apple-designer/AW-READ-b` | `48a43395` (later commits are docs only) | `reports/AW-READ-b.md`, `assets/AW-READ-b/sheet-cardinfo-custom-onboarding.png` | The sheets and onboarding. Named for him: `TILE_ON_SHEET` and its §3 Tile line; the "Clear tag filter" i18n key (`en/filtered.json`); the onboarding a11y fix |

**Merge notes:**
- **SCREEN_SECTIONS:** a and b both append to `SCREEN_SECTIONS` in `app/e2e/gallery-walker.spec.ts` after `"settings-error"`. Whichever merges second gets a trivial conflict: keep both blocks. a also adds `insights-map`, `insights-map-worst` and `insights-card` to `MIGRATED`. The master agreed this plan.
- `docs/orchestration` is restored from origin/main at each merge (§12), so the notes conflict between a and b doesn't reach main.
- STUDY-CARD-THEME's code commits come from helper T1 (`609333bf`, `29806af7`, `ea92d886`). The step branch was built in `../apple-designer-c1-head`, which now holds `AW-READ-b4`; the branch itself is safe.
- Main's `insights-card-*` baselines have been stale since BATCH-153 (CARD-QA-CLASS's inset). AW-READ-a rewrites them. The visual suite never runs in CI (`PW_VISUAL`; ci.yml:318 `GATES_SKIP_VISUAL`); the master logs this as a known gap.
- If the owner asks for changes: give each one to a helper on a new `-fix` branch from the step tip, then slot the affected specs and pictures again.

### Step B: after the merges, the next AW step (plan first)
P19.08 AW-WORK is next (the table below). Write plan 20 the same way as plan 18:
- an Explore survey;
- one helper per screen or sub-area;
- PLAN-OK from the master before any code.
Use `TILE_ON_SHEET` wherever a working screen puts grouped content on a sheet.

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

## 2. State (2026-12-07 16:35Z)
**main = `822f3a9b`.** My merges since 2026-12-05 17:00Z, all by §12:

| Step | Merge |
|---|---|
| STUDY-REVEAL-JITTER | `97537466` |
| DECK-COUNT-TOPLEVEL | `44b4d11a` |
| STUDY-CARD-RESTYLE + AW-GATE-ANSWERS | `152bb0d5` |
| AW-MOTION-b | `efa929d7` |
| STUDY-CARD-FILL A | `add79ee3` |
| FLAKE-REVIEWER-TIMING | `e391fb3d` |
| AW-NAV-RACES | `e542d377` (2026-12-06 06:21Z, main CI green; owner via the master: "It all looks good to me.") |

- AW-GATE P19.05 PASSED. COMING-UP-CLARITY was DROPPED.
- Reports for each are in `docs/orchestration/reports/<STEP>.md` on the step branch.
- Held for the owner: STUDY-CARD-THEME, AW-READ-a, AW-READ-b (§0).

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
- 2026-12-06 night, via the master: "let the lead agents know of my absence and to send their decisions to you instead on my behalf". Decisions go to the master while he's away; UI looks wait for him.

**My design calls this session (in the reports, for the owner to judge):**
- Insights keeps the full width (§5.8a).
- `TILE_ON_SHEET`: a tile on a sheet or dialog takes `--fill-3` (§3 Tile).
- A theme-only re-render of the card sends `lookOnly`, so the frame keeps its audio queue and doesn't autoplay again.

## 3. G7 (bundle)
- Caps: total **2,988,154 B**; startup **585,654 B**.
- Last measured, on the held branches: STUDY-CARD-THEME total 2,452,972 / startup 546,025; AW-READ-a 2,451,846 / 545,676; AW-READ-b 2,453,482 / 546,676 (+651 B vs the NAV-RACES merge). Main has moved since, so measure again at each merge.
- Protect startup: new code lazy-loads with a literal `import("./x")`. Give both headrooms in every plan and report. Stop and tell the master if a helper's diff adds > 1 KB startup.

## 4. Branches and worktrees
- **Mine:** this worktree, on `agent/apple-designer/AW-READ-b`. Each held step has its own branch (§0).
- **Helper worktrees** (reuse them; ask the master before adding new ones). All are clean:
  - `../apple-designer-c1-frame`: on `AW-READ-b2`.
  - `../apple-designer-c1-bar`: on `AW-READ-b3`.
  - `../apple-designer-c1-head`: on `AW-READ-b4`.
  - Older ones: `-c1-e2e`, `-c1-answer`, `-c1-fmt`, `-c1-stage`, `-njf`. Check `git status --short` before reuse.
  - Before reuse: status empty, then `git -C <wt> switch -c <branch> <your step head>`. Two worktrees can't share a branch.
- **Helpers:** Agent tool, `model: opus`, `effort: medium`, `run_in_background`; three at a time worked well tonight. Resume a helper with SendMessage to its id for follow-up rounds; its context stays.
- **Helper brief template:**
  - one task; worktree and branch; the exact paths; the DESIGN_SYSTEM sections to read; ≤ 3 skills;
  - red → green → revert-red, quoting the failing line;
  - checks: scoped vitest (only when `pgrep -fa "vitest run" | grep -v pgrep | wc -l` is < 2), `eslint --max-warnings 0`, prettier, typecheck; no Playwright, no baselines;
  - the commit trailer;
  - a report with shas, red/green lines, tests before → after, non-test lines.
  - Ask helpers to put their red/green lines in the commit body, so the evidence survives a clear (tonight N1's evidence didn't, and I re-proved it by reverting each fix in `c1-bar`).
- **Useful scratch tools** (recreate if gone): the per-picture diff (lesson 2 below says how).

## 5. Plans
- Plan 19 (STUDY-CARD-THEME frame half): PLAN-OK with 4 conditions, all met; held for the owner.
- Plan 18 (AW-READ): PLAN-OK with 7 conditions, all met (see each report); a and b held for the owner.
- Plan 15 (AW-NAV-RACES): merged.
- Plan 17 (STUDY-CARD-FILL): part A merged; part B = plan 19.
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
11. In Tailwind 4, `shadow-none` computes to a stack of transparent shadows, not `none`, and the walker counts it as a resting shadow. Drop the class; primitives have no shadow anyway.
12. Gallery boxes for a screen with no fill must paint `bg-window`, or the tiles vanish on `bg-content`. Taller tiles can push a heading out of a fixed-height gallery box (card-map-height.spec).
13. A gallery entry that shows several states side by side (several primaries) belongs in `MIGRATED`, not `SCREEN_SECTIONS` (the one-primary rule).
14. The mock IPC's cards carry literal CSS (`src/ipc/mock/fixtures.ts:116`), so no gallery picture shows card-theme changes. Prove those with e2e and the owner's look.
15. Contact sheet: build an HTML page of before/after PNGs (`git show <merge-base>:<png>`) and screenshot it with app/node_modules' playwright-core, from a script in the scratchpad (`chromium.launch()`, `fullPage`). Put the result in `reports/assets/<STEP>/`.
16. Re-run axe on new gallery sections. An `aria-label` that is only part of the visible text fails `label-content-name-mismatch`: use an sr-only name span and `aria-hidden` visible lines (lesson 4).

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
- **CARDINFO-EDIT-REDO:** built in AW-READ-b (b2), held with it.
- **From AW-READ-a/b:**
  - the card-map table keeps the shared Table primitive's zebra rows (AW-WORK decides for Table);
  - the Insights calendar/heatmap is small with the mock month;
  - Card Info's window always opens on "no card" (`App.tsx` passes `cardId={null}`), so its h1 shows only after a card loads;
  - `FormSection` has no surface prop, so a FormSection on a sheet can't take `TILE_ON_SHEET` yet (AW-WORK: add the prop).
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
