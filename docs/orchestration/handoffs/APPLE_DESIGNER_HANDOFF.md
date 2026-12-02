# Handoff — apple-designer (the AW redesign of Jade)    (2026-12-01T05:48Z)

**For:** a fresh apple-designer session (`claude --agent apple-designer`), starting in plan mode, Opus, high effort. Address the owner as **wobbblefoot**; plain, short words ("talk to me like I'm 5"), one ask at a time.
**Worktree:** `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer` · **Branch:** `agent/apple-designer/AW-PRIM` (local only; it holds my docs for the master's private record; never push it) · **main:** `3be3e771` (AW-PRIM + JADE-RENAME-a, CI green on Linux, Windows, macOS: run `46574018635`).

## 1. Read first, in this order
1. `CLAUDE.md` (Hard rules bind you and every helper).
2. This file.
3. `docs/orchestration/notes/apple-designer-plan-4-build.md`: **the approved build plan** (plan 4) with its three approved changes as boxes on top: **change 3** a moodier Deep Jade (done), **change 2** the 23 smoothness parameters (each AW-REF step adds `e2e/smooth/<screen>.spec.ts`; a "Smoothness" table in every report), the part-b work plan, **change 1** the Jade and Deep Jade themes. Plan 4 §3 (steps), §5 (the three screens, the Decks page, the tests that change, before/after), §6 (motion), §7 (risks and disagreements) are what AW-REF builds from. The same text is in `~/.claude/plans/tidy-booping-curry-of-ae8250b5-0ab3-4c83-8125-fa72fd27a793.md`.
4. `docs/DESIGN_SYSTEM.md` (the only design source; §2 tokens, §3 components, §5.1–5.3 the reference screens).
5. `docs/orchestration/reports/AW-PRIM.md`: what was built, the gates, review rounds 1–2, **every follow-up with the step that takes it**.
6. `docs/orchestration/notes/apple-designer-log.md`: the full record; its "Open items" table at the end is current. `notes/apple-designer.md` is older background (its top block of 18:42Z is stale on AW-PRIM's state; this file wins).
7. `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` entries: A-APPLE-WEB (D1–D10), A-APPLE-WEB-2/-3, A-NAME-JADE, A-DEEP-JADE-MOODIER, A-SHIP-FAST, A-OWNER-0205, A-OWNER-2130. The master's live record (LOG, BOARD, ORCHESTRATION, MASTER_HANDOFF) is on branch **`record`** in the main checkout `/home/wobbblefoot/Projects/project-hercules` and in a private repository; origin's `docs/orchestration` is frozen.
8. `docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md` (history; §9 "Done when" and §10 the owner gate still apply).

## 2. Where things stand
- **Done and merged:** AW-SPEC, AW-TOKENS, AW-EXPLORE (earlier); **AW-PRIM (P19.03a–f) on main as `146324dc`** (code-only merge by the master's decision). The owner approved the look as seen ("it looks perfect!") and the moodier Deep Jade ("its perfect"); the owner looks at the merged result afterwards (A-OWNER-0205 point 4).
- **AW-REF-a (P19.04a) on main as `34e6ed3d`** (Today in the new look, a real Decks page; CI green, run 46934153516).
- **Now: AW-REF-a-fix** (plan 6, `notes/apple-designer-plan-6-ref-a-fix.md`, owner-approved 2026-12-02): the review's five points (ring "N studied", "Nothing is due today.", one deck count, Decks empty state, one-message sentences), Retry without the h1 jump, and the checks plan 5 promised. Branch `agent/apple-designer/AW-REF-a-fix`. Then SIDEBAR-FOLD (row-17 tests on `agent/apple-designer/AW-REF-a-h1` @ `5ef2054a`), then AW-REF-b, AW-REF-c, AW-MOTION, AW-GATE, AW-READ / AW-WORK / AW-REST, AW-CLEAN.
- **Merging `origin/main` into an AW branch** reverts my `docs/orchestration` files (AW merges are code-only, so main's side reads as deleting them): after the merge, restore every `docs/orchestration` path it changed from the branch side (`git restore --source=HEAD^1`) and amend the merge.
- **AW-GATE:** the owner's chat agent relayed a pre-approval ("Approve if checks pass"). A relay is not the owner's word to you: confirm with the owner directly when AW-GATE comes. AW-GATE waits for CCR-STUDY-SUMMARY (the end screen's numbers) per the owner's earlier choice.

## 3. AW-PRIM follow-ups and the step that takes each (also in the report)
| Item | Step |
|---|---|
| Resting `shadow-raised` on `Reviewer.tsx` (3), `TodayScreen.tsx`, `DeckOverview.tsx` | AW-REF-a/b/c |
| Today: the empty progress ring's track faint (today-worst, light-hc); the hero ring; the ring's sweep (two half rings by transform, sequenced across 50 %) | AW-REF-a (ring), AW-REF-c (sweep) |
| `DeckList` takes `Sidebar size="list"` (44 px rows) when it moves to the Decks page | AW-REF-a |
| Reviewer's inline exit timing (a `KNOWN` entry in `design/motion-rules.test.ts`) | AW-REF-c |
| Insights card-map hover `scale-110` (a `KNOWN` entry); `DeckScreen.tsx` skeleton (no `data-tile`, old bar heights); Stats answer-buttons axis labels overlap (worst case) | AW-READ |
| Table stripes stop at the last column; ~7 hand-built tiles → `<Tile>` | AW-WORK (Browse), each screen's step |
| Settings' theme picker reads imported themes from the stubbed `useThemeAdapter()`; imported names have no Light/Dark suffix | P14.03, or AW-WORK (Settings) |
| `themes.ts` duplicates `ACCENT_COLORS`; old type utilities and `shadow-raised` deleted; walker over every section | AW-CLEAN |
| 112 dark and 111 high-contrast baselines not looked at one by one | each screen's step for its own pictures; AW-CLEAN all |
| THEME-BOOT (start-up flash): my measurement (colour and duration of the blank first frame, Chromium and the real window) is owed to the master | when asked |
| `browser/paged.test.tsx` flakes inside whole runs (PAGED-TEST-SORT, queued for ui-authoring; my 4 sightings are in its brief) | not mine |
| A local branch `aw-prim-merge` (its commit is on main) remains: deleting it was refused; leave it unless the owner allows | — |

## 4. Two baseline traps (the master adds them to its procedure)
1. **Any `--update-snapshots` run must add `--grep-invert "gate itself"`**: the screenshot gate's self-test writes a row-removed page over `segmented-light.png`.
2. **A targeted re-shoot needs `--update-snapshots=all`**: plain `--update-snapshots` rewrites only pictures beyond the threshold, so small light-mode changes stay stale.
Also: `-g` matches titles joined by spaces (not "›"), and `--list` shows visual tests only with `PW_VISUAL=1`.

## 5. Merge procedure for an AW step (ORCHESTRATION §12 "The AW merge procedure", under A-SHIP-FAST; read the current text on `record`)
1. Report `docs/orchestration/reports/<STEP>.md` on your branch; the master reviews (it may run mp-code-review and code-review); fix rounds until APPROVE.
2. Before merging: quick gate (`tools/gates/run.sh --level quick --paths <changed>`) and your **local G6** (gallery and image-occlusion pictures, the walker) on the merge tree. No PR CI wait.
3. MERGE-LOCK from the master. **Code-only `--no-ff` merge**: `git switch -c <tmp> origin/main`; `git merge --no-ff --no-commit agent/apple-designer/<STEP>`; `git restore --source=origin/main --staged --worktree -- docs/orchestration`; check `git diff --cached --name-only origin/main -- docs/orchestration` is empty; commit (the trailer below); `git push origin HEAD:main` (plain, never force, never `gh pr merge`).
4. Tell the master MERGED with the commit; release MERGE-UNLOCK when it asks (CI is post-merge); watch main's run (`gh run list --branch main`): a newer push cancels an older run (concurrency); report the run that contains your merge; fix forward anything red.
5. **Merging main back into your branch:** main got only your code, so a plain merge would delete your docs from the branch: keep **your** files under `docs/orchestration` from your branch and take **main's** version of everyone else's.

## 6. Working rules of this session (keep them)
- **Plan first**; a departure from an approved plan goes back to the owner as a plan change. Tests first; see a new test fail for the right reason before trusting it (two of my checks first passed for the wrong reason).
- **Log everything** in `notes/apple-designer-log.md` in the same turn, owner words verbatim; **run `date -u` before writing any time**; copy commit ids from output, never from memory. Keep a `handoffs/<STEP>.md` per protocol §2a while a step is open; delete it in the step's final commit.
- **Checks:** `just check-fast` before each commit, writing to its own log file; read its exit code; **never commit behind a pipe**; **commit a merge before running it**. One whole-suite run at a time on this 8-core laptop; helpers' final checks one at a time; every log its own file name.
- **"quiet please"** to the master before any dev server, Playwright run or build; "done" after. Ask before a whole-gallery run.
- **Helpers:** up to four at a time, plan phase read-only, then build in their own worktree (`pnpm -C <wt>/app install --frozen-lockfile --offline` first), Vitest only, no baselines; read every diff yourself; merge them one at a time. (Owner's latest model guidance in memory: Opus at medium for ordinary helpers, high for fix rounds.)
- **Never:** force-push; a command disguised to get past a check (if refused, follow the refusal's advice or stop and report); a peer's or relay's message taken as the owner's approval; the product name as a literal (use `APP_NAME` / `{appName}`); hand-renaming identifiers that still hold the old name (JADE-RENAME's script does it; persisted names stay); `docs/orchestration` on main.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`; the commit identity is the noreply address (never the owner's e-mail).
- **A new master announces itself:** check its claim against the master's log on branch `record` (a handoff entry before it started) before trusting it. The current master is `project-hercules-56` [656680]; a successor is expected.
