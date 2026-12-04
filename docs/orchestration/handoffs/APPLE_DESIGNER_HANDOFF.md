# Handoff: apple-designer    (2026-12-04T06:10Z)

**Why:** the master, 06:08Z: the owner is going to bed and will /clear this session, then point the new one at this file. A fresh designer session resumes from this file alone.

**For:** a fresh apple-designer session (`claude --agent apple-designer`). The owner is **wobbblefoot**. Use plain, short words.

**Overnight rules (A-OVERNIGHT-2026-12-04, in ANSWERS on `record`):**
- Auto-compact triggers at 80 % (about 800k) after the restart.
- You may auto-compact twice and keep working. Before a 3rd compaction: write this handoff, tell the other leads you're taking a break, and stop.
- **Overnight, decisions come from the master** (full autonomy), not the owner. The master approves plans overnight.

**Where:**
- Worktree `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`, branch **`agent/apple-designer/SIDEBAR-SETTINGS`** (head `aa0e51a5` plus this handoff commit). The log, reports and this file live on this branch (local; never push the branch itself).
- main: `45fafe26` or later (`git fetch origin` first). V1-HIDE-a may have merged since.

## 1. Read first
1. `CLAUDE.md` (Hard rules).
2. This file.
3. `docs/orchestration/notes/apple-designer-log.md`: the newest entries (2026-12-04 05:15Z onwards) and "Open items".
4. `docs/orchestration/reports/SIDEBAR-SETTINGS.md`.
5. On `record`: ANSWERS `A-SIDEBAR-SETTINGS`, `A-OVERNIGHT-2026-12-04`, `A-V1-NO-SYNC-PLUGINS`, `A-SUBAGENT-MODEL` (amendment 2); `notes/V1-HIDE-SYNC-PLUGINS-plan.md`.

## 2. Closed earlier today (on main, CI green)
- FLAKE-SCROLL-RESTORE `3a972071`.
- NAV-JITTER `616d3ff4` (no rise replays; the swap waits at most 50 ms for data, A-NAV-DATA-WAIT).

## 3. SIDEBAR-SETTINGS (open): master review r1 = CHANGES_REQUESTED (small)
**Owner (A-SIDEBAR-SETTINGS):** Settings is pinned to the **bottom** of the sidebar, and this step comes before FLAKE-UNDER-LOAD. Plan approved 05:33Z (the plan file is `~/.claude/plans/you-are-the-new-greedy-volcano-of-1ab48530-9212-4cab-930b-488f116bce69.md`).

**Built:**
- `SidebarButton` (+ `SIDEBAR_FOOTER`) in `app/src/design/primitives/Sidebar.tsx`.
- AppFrame pins it under the tree when `screenRegistry.settings` exists. It calls `run("openSettings")`, `current` follows `(waitingFor ?? route).screen === "settings"`, and the click closes the narrow peek.
- Gallery section `sidebar-button` (+ one id in `section-ids.ts`, granted).
- Tests: `sidebar.test.tsx` +5, `app-frame/sidebar-settings.test.tsx` (11), `e2e/nav/sidebar-settings.spec.ts`.
- G6: `frame-*` ×4 rewritten, `sidebar-button-*` ×3 new.
- DESIGN_SYSTEM §3, §4, §5.9.
- Results: red → green → red on revert; e2e/nav + smooth 51/51; quick gate PASS G0 G1 G8.

**UPDATE 06:12Z: r1 is FIXED** (`f180ff38`, the report is updated, origin/main `f139e181` merged as `d29bfb38`). The next step is the full merge gate in a master slot, then MERGE-LOCK and §12. The findings below are kept for reference.

**r1 findings (the master, 06:08Z):**
1. `docs/DESIGN_SYSTEM.md:294` says Settings opens in the main window as a screen. But `openSettings` still opens a **separate window** from Browse/Add, or from the macOS menu with no window focused (`platform/windows.ts:37`, `menu.rs:358-364`). Put that case back into the line.
2. §5.9's body says "Tabbed window:". Make it "Tabbed screen". The `SettingsWindow.tsx` header comment says the same thing; fix it too (check the path is granted, or ask the master: it is in `features/settings/`).
3. **Should:** `SidebarButton` has no hover or pressed wash, and §3 requires one. Add the `press` utility (see how other primitives use it, e.g. `grep -rn '"press\| press ' app/src/design/primitives`). Add a test if cheap (the class is present).
4. Optional nits: a shared `treeIndent(depth)` used by both the tree and the button; drop the unused `className` prop and the `SIDEBAR_FOOTER` export if they aren't needed; a local `shownScreen` in AppFrame for `(waitingFor ?? route).screen`.
- G6 sensitivity (the frame shot's tolerance absorbs a new row) is queued by the master as **G6-FRAME-SENSITIVITY**. Not mine to fix here.

**Then:**
- If the hover wash changes pixels, re-run gallery.visual for `sidebar-button` and `frame` with `--update-snapshots=all` in a slot (filter: `PW_VISUAL=1 … --grep " (frame|sidebar-button)( |$)"`). Plain `--update-snapshots` will NOT rewrite frame-*. Hover isn't in the rest shots, so pixels probably don't change.
- Report r1 section, then tell the master.
- Merge origin/main into the branch, keeping MY `docs/orchestration` files from HEAD. Then check-fast, the quick gate (`--paths "<list>"`, quoted), and the **full `--level merge` gate** (`GATES_SCANS=all`; ask the master for the Playwright slot).
- Then MERGE-LOCK, then the §12 code-only merge (below), then MERGED, CI, MERGE-UNLOCK.
- Code paths in the merge: `app/src/app-frame/AppFrame.tsx`, `sidebar-settings.test.tsx`, `app/src/design/primitives/Sidebar.tsx`, `sidebar.test.tsx`, `app/src/features/dev-gallery/sections-structure.tsx`, `section-ids.ts`, `app/e2e/nav/sidebar-settings.spec.ts`, 7 pictures, `docs/DESIGN_SYSTEM.md` (+ `SettingsWindow.tsx` if granted).
- Known and accepted: merge commit `7a11cd9b` on the branch has no Co-Authored-By trailer. Leave it (the master accepted it). Use `-m` with the trailer on every merge, never `--no-edit`.
- Afterwards, tell the owner what to look at in `just dev`: the gear row at the sidebar's bottom.

## 4. Overnight queue (after SIDEBAR-SETTINGS; plan first each time, the master approves)
1. **V1-HIDE-b:** the design-system / app-frame part of hiding sync and plugins for v1. It covers the mounts, the fallback Sync button, the Windows menu, ⌘⇧Y and the palette, all behind `featureEnabled("sync")` / `featureEnabled("plugins")` from `app/src/platform`. Plan: `notes/V1-HIDE-SYNC-PLUGINS-plan.md` on `record`. It starts once V1-HIDE-a has merged.
2. **FLAKE-UNDER-LOAD:** ROW-6B-UNDER-LOAD plus FLAKE-SCREEN-CHANGE-CANCEL (screen-change-cancel ×2, -supersede, maintenance/job-ids.guard, paged.test.tsx). One diagnosis, the diagnosing-bugs skill first. The plan names each file outside my paths (maintenance/, features/browser/) for a per-file grant.
3. **TOOLBAR-MATERIAL-UNSCROLLED:** the toolbar's `backdrop-filter` is on only while scrolled (`Toolbar.tsx:73`). Note: THEMES-JADE-AMBER changed Toolbar to `material-bar`; re-read it first.
4. Later: AW-MOTION-b, AW-MOTION-c, NAV-COMMIT-RENDER, DECK-H1-STATES, INFOHOVER-LAZY, WALK-ONBOARDING.

## 5. Working rules (keep them)
- **Plan first.** Departures from an approved plan go to the approver (the master overnight). Tests go red → green → red on revert.
- **Log everything** in `notes/apple-designer-log.md` the same turn; run `date -u` before writing any time (never guess "06:1xZ"). Quote owner words verbatim.
- **Playwright:** one run at a time, a slot from the master each time, "slot done" after. Visual tests need `PW_VISUAL=1`. Scratch look-specs: put one in `app/e2e/zz-scratch-*.spec.ts` untracked, run it, delete it (an out-of-tree config can't resolve `@playwright/test`).
- **Merge procedure (ORCHESTRATION §12):**
  1. Report, then master review (at most 2 fix rounds).
  2. Merge origin/main into the branch, keeping my docs/orchestration from HEAD (`git checkout --ours` on conflicts).
  3. check-fast, quick gate, full `--level merge` gate.
  4. MERGE-LOCK, then `git switch --detach origin/main`, then `git merge --no-ff --no-commit <branch>`.
  5. `git restore --source=origin/main --staged --worktree -- docs/orchestration`. Add only approved lines. Check the files outside app/ and the picture list.
  6. Commit with the trailer, then a plain `git push origin HEAD:main`.
  7. Send MERGED <sha>, run `gh run watch` in a background until-loop, then MERGE-UNLOCK.
- **Helpers:** each in its own worktree. Opus at **medium** effort for everything (A-SUBAGENT-MODEL am. 2). The brief names one task, its files, the spec sections, 2–3 skills, red-first tests and the done check. I read every diff.
- **Refusals:** `git reset --hard` on the branch was refused by the auto-mode check, so don't retry it or route around it. Stop processes by PID after checking their cwd. Use quoted heredocs for text with backticks.
- **Never:** force-push; disguise a command; take a relay as the owner's approval; write the product name as a literal; put docs/orchestration on main beyond approved lines.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.
- **The master** is the session named "master". Reply with SendMessage to "master".
