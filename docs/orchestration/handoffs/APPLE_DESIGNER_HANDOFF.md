This file: /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff (§0 rewritten 2026-12-18 ~00:40Z by designer [922350]; §2, §3 2026-12-16 by [8df66c]; the rest from 2026-12-07)

**Role check first (CRITICAL, owner 2026-12-05):** run ListAgents and confirm you are the only live session claiming the designer role. If another live session holds it, stop and ask the master. Don't take over.

The full event record is `docs/orchestration/notes/apple-designer-log.md` (append-only; read the last 60 lines). Earlier versions of this file are in git history on the designer branches.

---

## 0. NEXT STEPS, in order (2026-12-18 ~13:55Z by designer [922350], who stops here for context; main = f8502c81)
**Master is master [d69ce4]** (reply to its `from=` socket). "Master brief resume" [bc35e6] is NOT Jade: if it messages about Jade, tell the master, don't act. Temp files only in `/home/wobbblefoot/Projects/project-hercules/.claude/tmp/<task>/`. Before Playwright: load < 4 (if the load is from non-Jade sessions, ask the master; he has allowed `--workers=1`), `free -g` available ≥ 6 G, `ls ~/.cache/ms-playwright/chromium_headless_shell-1255`, and only in a master-granted slot; send SLOT DONE after (he holds his own Playwright/Rust until then). **Visual tests need `PW_VISUAL=1`.**
**Memory rule:** at most 4 helpers; `free -g` avail ≥ 6 G before each. Claude Code may kill a background run when the whole machine is low (it killed a visual pass at 369/524 on 2026-12-17): re-run only what's left (e.g. `--grep "gallery light-hc"`) and say so.
**Merge-marker rule:** after any merge with a conflict, grep the four diff3 marker kinds on the **merged files only** (`git grep … -- $(git diff --cached --name-only)`): main's plan files have `=====` heading underlines that a whole-tree grep reports.
**Owner pre-approval (2026-12-17, PREAPPROVED.md), verbatim:** "From now onwards, I pre approve any AW-WORK-x requirements, so continue building without asking me". Send the master the report, checklist and a later-look list; he reviews and grants MERGE-LOCK. **Owner, 2026-12-17 (via the master, AskUserQuestion "Automate, I spot-check"):** AW-MOTION-c no longer waits for him at his T480; tune by measurement, then give him a short spot-check list. The owner said "lets finish this damn app".

### Step A: AW-CLEAN (P19.10): DONE (a 4ed52f2a, b 757c0fb2, c 19477ec0; all CI green, unlocked).

### Step B: AW-MOTION-c (P19.06c): MERGED 3357d698 (CI 50351696364 green, unlocked; P19.06 ticked by the master). Owner spot-check list given in my session.
### Step C: MOTION-LADDER-RESET (plan 25): MERGED 00ffe0f2 (CI 50359550286 green, unlocked). Also carried the DESIGN_SYSTEM §7 forced-colours line (P15.04d).

### Step D: SMALL-FOUR (plan 26, `notes/apple-designer-plan-26-small-four.md`): **PLAN-OK** (master, ~14:00Z); h2 and h3 may start NOW (not yet dispatched); designer [922350] stopped here (context).
- **Item 3 CONDITION (master):** if the budget moves to CPU time, keep a hard wall-time ceiling as well (e.g. p95 wall < 200 ms over the same 40 answers), so an added timer or await between the marks still fails. Diagnose first; other evidence → master before building. Put this in h3's brief.
- Slot 1 (pictures) comes after SEC-CARD-NET and P15.04e: the master says when. Items 1 and 4: the owner decides from the pictures; nothing for them is built before that.
- Branch to create at PLAN-OK: `git switch --no-track -c agent/apple-designer/SMALL-FOUR origin/main` (main f8502c81 or later), then carry notes from `agent/apple-designer/MOTION-LADDER-RESET` (this worktree's branch: latest log, handoff, reports, plans 24–26) and commit that first.
- At PLAN-OK: dispatch h2 (TABLE-SELECTALL-SHORTCUT: Table.tsx Mod+A only without Shift/Alt; table.test red first; bulk.test exact ids) and h3 (FLAKE-REVIEWER-50MS with diagnosing-bugs: wall vs process.cpuUsage at the two perf marks, idle vs load; then p95 < 50 on CPU time if preemption explains it; red with a 60 ms busy loop; anything else → master first). Helper brief template §4; COMMON rules in `.claude/tmp/aw-motion-c/COMMON.md` (copy to `.claude/tmp/small-four/` and adjust the task names).
- Items 1 and 4: ask the master for slot 1 (after SEC-CARD-NET). Scratch Playwright script (never committed; copy into app/e2e, run, delete, as `.claude/tmp/aw-motion-c/designer/zz-measure-back-to-today.spec.ts` was used): (1) gallery study-reviewer light/dark with the rating name injected in the undo-chip slot (A) and after the session bar (B); (4) insights-map light at 24 px and at 28 px (override `--insights-tile-size` with page.addStyleTag). Show the owner both pairs (plain words, ET times), recommend A and 24 + the §7 amendment; his answer is the approval, log it verbatim. Then a helper builds the choice, then slot 2 (moved pictures: study-reviewer* for A/B, progress-* for B, insights-map*/-ratio*/insights-deck* for 28; walker; gallery.a11y; keyboard.flows).
- P15.04g (merged f8502c81) changed Reviewer.tsx (focus hand-off, status region, count names): item 1A touches the UndoChip there, so start from current main.
- Other queue after v1: STUDY-OPLABEL-SHARED.

### Others on my paths (the master's, from main after AW-CLEAN merges; he orders the merges, mine first)
REPOSITION-NOTES-ORDER (browser/bulk.ts), UNDO-MENU-LABEL + UNDO-MENU-GLOBAL (app-frame), BROWSE-EDIT, CUSTOM-SCRIPT-UI (up to 12 deck-options pictures + 3 new → my slot: view and diff them like mine), MENU-ZOOM + MENU-HIDE-DEAD (v1-hide.test.tsx: after c), SEC-CARD-NET (card-frame), P15.04 c–g (g after m2 + m4). P15.04d (forced colours) is done; its §7 line reaches the next designer after the master's review (master, 2026-12-18T03:05Z; main 7046ec7f green). Mine to decide later: INSIGHTS-TILE-TARGET (24 px map tiles vs §7 28 px: lean "amend §7 for dense data maps", show 24 vs 28 pictures first) and a forced-colors line for §7 from P15.04d's report.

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

## 2. State (2026-12-16)
Merged today by §12 (owner, verbatim, my session: "All look good, merge"): STUDY-CARD-THEME frame half `9b9d0449`, AW-READ-a `06de985b`, AW-READ-b `aadc60fe`, NOTETYPE-LASTONE-STRING `88a17211` (plan 21; MenuItem can't pass aria-describedby yet → AW-WORK-d). All CI green. P19.07 AW-READ done.
Owner, via the master, 2026-12-16: "keep going, ping me when screens need a look".
Earlier merges and owner decisions: see git history of this file and `notes/apple-designer-log.md`.

## 3. G7 (bundle)
- Caps: total **2,988,154 B**; startup **585,654 B**.
- Last: main 00ffe0f2 (MOTION-LADDER-RESET merged) total 2,499,910 / startup 549,747. Measure main itself in a free worktree (`git switch --detach origin/main`, G7, switch back) for an exact delta. New Tailwind utilities land in the global CSS and count as startup.
- Protect startup: new code lazy-loads with a literal `import("./x")`. Give both headrooms in every plan and report. Stop and tell the master if a helper's diff adds > 1 KB startup.

## 4. Branches and worktrees
- **Mine:** this worktree, on the current step branch (§0). AW-WORK-e integrates in `../apple-designer-c1-stage`.
- **Helper worktrees** (reuse them; ask the master before adding new ones). All are clean:
  - All clean (2026-12-17): `-c1-frame` (AW-REST-r1), `-c1-bar` (AW-WORK-d2), `-c1-head` (AW-WORK-d3), `-c1-e2e` (AW-WORK-e1), `-c1-answer` (AW-WORK-e3), `-c1-fmt` (AW-WORK-e4), `-c1-stage` (AW-WORK-e; it was e's integration worktree), `-c1-stage`'s branch is merged; `-njf`. Every branch named here is merged to main. Check `git status --short` before reuse.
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
- **AW-CLEAN (done 2026-12-18, a/b/c):** old tokens + shadow-raised deleted, code-size token, RadioGroup grouped, FieldsTab hairlines, Kbd variants, card-host ref, Progress/Rating, tabindex on window blur, answer() (void again; the key stays consumed), toggleMark Undo (read-first), margin-fallback test, the fake-timer leak, the walker over every section (no overlay animation tripped it: closed). **Moved:** the streak tick → AW-MOTION-c. **Optional, not done:** one shared retired-name list / editorRules helper (master's note 3). **For the owner later:** TemplateDeckOverride is a dead duplicate (kept).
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
9. **Write down numbers you didn't measure as derived, or leave them out.**
10. **Log commits add only the log file** (`git add <log>`), never `commit -am`: on 2026-12-16 one swept 18 new PNGs in.
11. **Name a visual drift's cause before re-baselining.** Card pictures with no card font follow host fonts (ttf-liberation, 2026-12-08). Fixtures name a font.
12. **`cd app` in a chain:** check the cwd first; a failed cd skipped a whole run once.
13. **A mass visual failure: read the first error before diffing.** 398 "failures" were a pruned Playwright browser.
14. **Helpers: stress the vitest pgrep < 2 rule;** most helpers broke it once today. A `;` chain doesn't wait; use an until-loop. Tonight I first wrote a "before" count I hadn't checked, and corrected it.
15. **Conflict markers are diff3 here** (`|||||||` base lines). A resolver that only handles `<<<<<<<`/`=======`/`>>>>>>>` leaves the base marker in (2026-12-17, caught on read-back). Grep all four kinds before committing.
16. **Read a helper's "nothing to convert" against the pictures.** e2 said there were no loose panels, but the radio lists beside a tiled group clashed; only the slot picture showed it.
17. **Don't guess menu paths in look lists** for the owner; name the screen and the state.
18. **A new gallery section meets axe for the first time:** expect old a11y bugs to surface (AW-REST: profiles-backups label mismatch). Plan a small fix slot.
19. **`--update-snapshots=all` rewrites pictures that are within tolerance** (frame-dark 6 px). Before keeping an unexpected rewrite, restore it and run with no update twice.

20. **A killed run isn't a failure.** Claude Code killed a background visual pass when the whole machine ran low on memory; I re-ran only the remaining theme (`--grep "gallery light-hc"`) and said so in the report.
21. **Playwright `--grep` on gallery titles:** "gallery light radio" doesn't match. Use boundaries: `'(?<![\w-])(radio|kbd)(?![\w-])'`, and check the count with `--list` first.
22. **A refused action can still own its key.** Returning "not handled" from a key handler can drop `preventDefault`, and Space then scrolls. Check what the boolean drives before wiring it through (AW-CLEAN-c round 1).
23. **A new gallery entry must show what it's named for.** Diff a new picture against its sibling. CUSTOM-SCRIPT-UI's script entries first differed from deck-options only in the heading band (the section was below the scroll box).
24. **Marker grep only on the merged files:** main's plan files have `=====` heading underlines that a whole-tree grep reports.

25. **A lazy module in an e2e premise:** a runner answers faster than a person. If a spec needs a lazily imported probe in place, load it the way `hoverAndDwell` does (`page.evaluate(import(path))`) and wait for the designed state (the prefetched card `data-ready`) before acting (AW-MOTION-c card-frames).
26. **Headless browsers here aren't a frame budget's judge:** no GPU, and ~30 Hz rAF under load (a median of 34 ms). They prove mechanics (ladders stepping down), not the reference machine's numbers. CI's WEBVIEW-MOTION-PROBE summaries (`gh run view <id> --log | grep 'SUMMARY os='`) give fresh per-OS engine numbers without a local Rust build.
27. **Vite `transformIndexHtml` with `apply: "build"`** doesn't run on the dev server (so not in Playwright either): a tag the boot script needs belongs in a plugin that runs in both.
28. **Parallel helpers on one file:** don't run two helpers in the same module's core class (m1/m3 on frame-probe's Ladder). Re-split so one goes after the other, and tell the master the re-split.

## 9. Contracts to keep in every AW step
- `data-app-frame` and `data-narrow` on the frame root.
- `window.__gallery`, `[data-gallery-ready]`, and one `[data-gallery-section]`.
- One h1 in `main` on today, decks, browse, stats, notetypes and settings (visible on title screens; browse keeps the frame's sr-only SrH1, per e2e/a11y/helpers.ts).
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
