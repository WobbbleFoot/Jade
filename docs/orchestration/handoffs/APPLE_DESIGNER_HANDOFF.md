# Handoff: apple-designer (the AW redesign of Jade)    (2026-12-03T16:57Z)

**For:** a fresh apple-designer session (`claude --agent apple-designer`). It starts in plan mode, on Opus at high effort.

**The owner** is **wobbblefoot**. Use plain, short words ("talk to me like I'm 5"), and ask one thing at a time.

**Where:**
- **Worktree:** `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`
- **Branch:** `agent/apple-designer/AW-MOTION-a`, head `cb2aa254`. It's local only; never push the branch itself.
- **main:** `8fc40daf`. AW-MOTION-a was merged as `c5ae6a35`, then reverted as `44ba3728` because CI went red. main is green without it.

**How the owner wants you to work** (owner, 2026-12-03, verbatim): "Can you assign more smaller chunk coding work to your own subagents insead of coding everything yourself?" and "and you act more as their overseer".
- **Helpers write the code**, in small, bounded chunks.
- **You:**
  - write the briefs;
  - read every diff;
  - send back what's wrong;
  - merge the helper branches into your step branch;
  - run the final checks;
  - talk to the master.
- **You still do yourself:** design calls, spec text (DESIGN_SYSTEM), reports, and small integration fixes such as merge conflicts or a test's mechanics.

## 1. Read first, in this order

1. `CLAUDE.md`. Its Hard rules bind you and every helper.
2. This file.
3. `docs/orchestration/notes/apple-designer-plan-10-motion.md`: **plan 10, AW-MOTION**, owner-approved. It has three merges:
   - a: the change, the hold, scroll and focus;
   - b: the shared element, the reveal, the frame probe and the ladder, a 4× throttle;
   - c: WebKit runs and the owner's real-machine check.
4. `docs/orchestration/reports/AW-MOTION-a.md`: what was built, the helper table, review rounds 1 and 2 (finding, fix, test), the merge section, and the picture list.
5. `docs/DESIGN_SYSTEM.md` §2.5 "Screen change" and §4 (the focus rule). AW-MOTION-a updated both, and they are the only design source.
6. `docs/orchestration/notes/apple-designer-log.md`: the full record. Its "Open items" table at the end is current.
7. `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (the master writes it): A-APPLE-WEB (D1–D10), A-SHIP-FAST, A-SETTINGS-*, A-HOME-DECKS-LINK, A-DECK-RENAME-LEAF, A-MENUBAR-NATIVE, A-RETIRED-TESTS, and **A-G7-RELOCK** (new: the owner chose "Re-lock at today's size (Recommended)", startup baseline 532413).
8. `docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md`: history; its §9 checks and §10 owner gate still apply.

## 2. Where things stand

**Merged to main this week:**
- SIDEBAR-FOLD `3d8401c7`
- AW-REF-b `d0662820`
- AW-SETTINGS and AW-SETTINGS-b `d8b7d84c`

**AW-MOTION-a: approved after review round 2, then merged as `c5ae6a35`, then reverted as `44ba3728`.** main's CI went red on three things:
1. **G7, startup size:** 532 KB against a 523 KB limit. My work adds 12.8 KB; about 44 KB had drifted in since the SIZE-2 baseline. **The owner re-locked the baseline** at 532413.
2. **`a11y/palette-opener.spec.ts`:** a real race. The palette read its actions once, at open, so an action registered later was missing. Fixed by `a2be722f`: `bus.onHandlersChange`, and an open palette re-reads its items. The master granted the cross-path change to `platform/bus.ts`.
3. **Row 6 of `e2e/nav/screen-change.spec.ts`:** the test's own premise failed (two presses within 100 ms) on the CI runner. Split into two tests:
   - 6a: presses in one task, so the newer navigation wins;
   - 6b: real clicks, the second mid-change, with the premise asserted (`568bd0a5`).

**Fixing forward on the branch** (the master keeps the MERGE-LOCK with me):
- merged origin/main `44ba3728` (`cd5bb4f6`);
- **reverted the revert** on the branch (`18cd92b9`), so the code is back, identical to the reviewed head `20286402`;
- the fixes;
- merged origin/main `8fc40daf` (`e1fe43bd`);
- the branch's `metrics.json` now has `startup_bytes 532413` (`cb2aa254`); `ignored.ts` is already 4.
- e2e so far: rows 6a/6b ×3 passed 6/6; nav plus palette-opener passed 15/15.

**IN FLIGHT at handoff:** the full `tools/gates/run.sh --level merge` on `cb2aa254`, a background job.
- Output: `/tmp/claude-1000/-home-wobbblefoot-Projects-project-hercules--claude-worktrees-apple-designer/a6bc38b4-9f51-4fae-a10a-17853a8eca48/scratchpad/gate-merge-full.log`, and `target/gates/*.log`.
- If the result is lost, **run it again.**

**Next for AW-MOTION-a, in order:**
1. **Gate clean?** G6 may change only the 11 approved pictures:
   - frame-light, frame-dark, frame-light-hc, frame-reduced-motion;
   - io-question-light, io-question-dark, io-answer-light, io-answer-dark;
   - screen-skeleton-light, screen-skeleton-dark, screen-skeleton-light-hc.
   Anything else: stop and tell the master.
2. **Send the master:**
   - the fix-forward commits after `18cd92b9`: `568bd0a5` (row 6), `a2be722f` (palette), `cb2aa254` (metrics);
   - the merge commits `6156b89a` and `e1fe43bd`;
   - the full gate output;
   - the e2e results.
   The master reviews them, then you push. Add a "Fix-forward" section to the report.
3. **Code-only `--no-ff` merge** onto origin/main (§5 below). The `docs/orchestration` diff must be exactly **two master-approved lines** in `metrics.json`:
   - `ignored.ts 3 → 4`
   - `bundle.startup_bytes 475509 → 532413`
   **Don't touch the g07 "owner lock after SIZE-2" comment**; the master updates it.
4. Watch main's CI run, report MERGED with the sha, and fix forward anything red.

**Then, in my lane:**
1. **SCREEN-ERROR-BOUNDARY** (agreed with the master): there's no error boundary anywhere in `app/src`. A rejected lazy screen import unmounts the whole root, so the window goes blank. Give each screen an error state with Retry; §2.5 now says it isn't built.
2. **ROW-MENU-BUBBLE:** in `features/home/DeckList.tsx` (~line 200), a choice in a row's ••• menu also opens the deck, because the portalled click bubbles to the row's onClick. The red test is in WIRE-P12.08's report, Revision 1. jsx-a11y flags `onClick={stop}` on a plain span.
3. **AW-MOTION-b** (plan 10):
   - the shared element (tile name → deck title);
   - the below-fold reveal;
   - `frame-probe.ts` and the degrade ladder, plus the CSS levels (`level` isn't wired yet; §2.5 says so);
   - the motion-lab panel, **including the a1 lab section deferred from -a**;
   - the 4× CPU throttle spec.
   Then **AW-MOTION-c**:
   - WebKit runs of `e2e/nav` and `e2e/smooth`: D8, the master adds a `webkit` testMatch;
   - the real WebKitGTK window, which also checks the card iframe in a snapshot;
   - the owner's check: `just dev`, read the probe line; budget worst ≤ 34 ms, median ≤ 17 ms.
4. **Queued, mine:** DECK-H1-STATES, INFOHOVER-LAZY (startup +3.5 KB; now relevant to STARTUP-SIZE-CREEP), WALK-ONBOARDING.
5. **The master's:** STARTUP-SIZE-CREEP (lazy Toast, lazy navigation machinery, splitting `ipc/bindings`); BROWSER-ACTIVE-GEN (done); SETTINGS-THEMES-LINE option B (on the owner's morning list as reversible).
6. **AW-GATE and AW-REF-c** wait on CCR-STUDY-SUMMARY. A relayed pre-approval for AW-GATE is not the owner's word: confirm with the owner directly.

## 3. What AW-MOTION-a built (so -b and -c build on it)

- **`app-frame/screen-transition.ts`**, `changeScreen({direction, kind, commit, prepare, ready, after})`:
  - feature-detected `startViewTransition`;
  - a hold of ≤ 150 ms for code;
  - the marks (`data-nav`, `data-screen-kind` on `<html>`) are set **inside the update callback, after the old snapshot**;
  - a `flushSync` commit, then a readiness wait within the hold;
  - `owed`/`settle`: the screen on show gets its `after` once;
  - `cancelScreenChange()` skips only an uncommitted transition;
  - the plain path for no API or level 0.
- **AppFrame `move`:**
  - a `pending` chain (each change commits its whole `next`; a superseded change does nothing);
  - `waitingFor` (the sidebar's selection follows a waiting change);
  - the save is guarded by `rendered`;
  - `followHeading`;
  - unmount cleanup;
  - `shownRoute` (Insights off → Today).
- **Other new modules:**
  - `ScreenReady.tsx`: `useScreenReady` for Today, Decks and the deck page; `ReadyOnMount` elsewhere; waiters dropped through `AbortSignal`;
  - `scroll-memory.ts`: per entry plus scroller name, retry until reached, keeps a restore's target;
  - `useScrolledUnder.ts`: the toolbar hairline, re-read one frame after a click or keyup in main;
  - `follow-heading.ts`: focus that is on `<body>` goes to the h1, for up to 3 s;
  - `preload-intent.ts`: `data-screen-intent`; a failed preload resolves `false` and is asked again;
  - `ScreenSkeleton.tsx`: the delayed, screen-shaped Suspense fallback.
- **`screens.tsx`:** `preloadScreen` returns `Promise<boolean>`; a sync thenable for fetched modules; `screenKind` uses its own `TITLE_SCREENS`; Settings is in `SCREENS_WITH_OWN_H1`.
- **Styles:**
  - theme.css "Screen change": the old screen fades; `data-enter` 1/2/3 rise with a stagger; Back and forward-tool settle; no group animation; Reduce Motion is a linear crossfade;
  - Toolbar `scrolled` prop (default true).

## 4. Lessons from this step (keep them)

1. **Run `tools/gates/run.sh --level merge` in full before every push to main.** The quick gate has no G7, and my plan said "G7 per merge". Skipping it turned main red.
2. **A picture run must cover every `@visual` spec, not just `gallery.visual.spec.ts`.** The image-occlusion pictures were missed until the merge G6.
3. **One test can take several pictures.** With `-g` plus `--update-snapshots=all`, it rewrites all of them: check and measure each one, and get the extra ones approved.
4. **Measure picture changes by region** at the gate's threshold: crop with `magick`, `compare -metric AE -fuzz 2%`. Process substitution doesn't work with magick; use temp files.
5. **Re-merging after main reverted your merge:**
   1. merge origin/main into the branch (the code disappears);
   2. `git revert <revert-sha>` on the branch;
   3. put the fixes on top;
   4. show the master that the diff against your reviewed head is empty before the fixes.
6. **A test's premise isn't proof of the behaviour.** When CI timing breaks a premise, make the premise hold by construction, or assert the meaningful premise (e.g. "the click landed mid-change"). Never loosen the assertion.
7. **A helper's merge or other git action may be refused in its session.** Then you integrate from your own worktree (your routine merge of its branch). Don't ask it, or anyone, to retry the refused command. Log it plainly.
8. **Disk can fill** (it reached 355 MB free once). Check `df -h /home` before big runs; never delete other lanes' files.

## 5. Merge procedure for an AW step (ORCHESTRATION §12; the current text is on branch `record`)

1. Report `docs/orchestration/reports/<STEP>.md` on your branch. The master reviews, with mp-code-review plus code-review; at most two fix rounds, and a third is a re-plan.
2. Merge origin/main into the branch: keep **your** `docs/orchestration` files (notes/apple-designer*, reports/AW-*, assets, handoffs) from HEAD, and take main's for everyone else's.
3. Run `just check-fast`, the quick gate with `GATES_SCANS=all`, and **the full `--level merge` gate** (G6 visual and a11y, G7) on the merge tree.
4. Get the MERGE-LOCK from the master. Then:
   1. `git switch --detach origin/main`
   2. `git merge --no-ff --no-commit agent/apple-designer/<STEP>`
   3. `git restore --source=origin/main --staged --worktree -- docs/orchestration`
   4. add only master-approved lines (e.g. metrics.json)
   5. check: the files outside `app/` are only DESIGN_SYSTEM.md and the approved lines, and the pictures are exactly the approved set
   6. commit, with the picture list in the message
   7. `git push origin HEAD:main`: plain, never force
5. Report MERGED with the sha. Watch the run (`gh run watch <id> --exit-status`). On red, tell the master at once and offer fix-forward or revert; the master decides.
6. `git switch` back to your branch.

## 6. Helpers (how this session ran them)

- **Model and effort:** Opus at medium for building; at **high** for fix rounds and debugging (owner rule).
- **Their space:** each has its own worktree (`git worktree add -b agent/apple-designer/<STEP>-<x> ../apple-designer-<x> <sha>`, then `pnpm -C app install --frozen-lockfile --offline`) and its own branch. Remove the worktree after merging.
- **The brief:**
  - the one task;
  - the worktree and branch;
  - the files it owns, and the files another helper is editing in parallel;
  - the spec sections to read;
  - 2–3 skills;
  - the tests first, with red, green, red on revert;
  - the done check (`just check-fast` exit 0) and the commit message (ending with the trailer);
  - what to report.
- **Playwright** only in a slot the master granted, Chromium, `--workers=1`. Two runs at once clash on the port.
- **Review:** read every diff yourself; send back anything wrong, with the reason; merge one at a time and resolve conflicts yourself; run check-fast on the merge.

## 7. Traps (still true)

- **Any `--update-snapshots` run** adds `--grep-invert "gate itself"`. A targeted re-shoot needs `=all` (or `=missing` for new pictures only).
- **`-g` matches titles joined by spaces.** `@visual` tests show in `--list` only with `PW_VISUAL=1`. Playwright puts the `@visual` tag between the describe and test titles, so match with a regex like `'(gallery (light|dark|light-hc)|reduced motion).*\bframe\b'`.
- **jsdom limits:** `sr-only` counts as visible; `:focus-visible` matches any focus; no `startViewTransition`, so `changeScreen` takes its plain path there (fake the API to test transitions).
- **The real window** (WebKitGTK debug build): `tools/smoke/webdriver.mjs`. Hyprland 0.57 uses Lua dispatchers. The main window's minWidth is 900. The onboarding sheet can reappear and block a walk.

## 8. Working rules (keep them)

- **Plan first.** A departure from an approved plan goes back to the owner. Tests first: see a new test fail for the right reason before trusting it.
- **Log everything** in `notes/apple-designer-log.md` in the same turn, with owner words verbatim. Run `date -u` before writing any time, and copy commit ids from output. Keep a `handoffs/<STEP>.md` while a step is open.
- **Never commit behind a pipe.** Every log file gets its own name. Use the scratchpad for temp files.
- **Machine:** "quiet please" (a slot) from the master before Playwright, a build or a dev server; say "done" after.
- **Never:**
  - force-push;
  - disguise a command to get past a check;
  - take a peer's or a relay's message as the owner's approval;
  - ask a peer to run something your session refused;
  - write the product name as a literal;
  - write "Anki" in names or comments;
  - put `docs/orchestration` on main beyond approved lines.
- **Every commit** ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. The commit identity is the noreply address.
- **The master** is the session named "master" [43ffba]. It got fresh context after a /clear at about 16:30Z, and it is the same session; its messages arrive as cross-session messages from `master`. A new master announces itself: check its claim against the master's log on branch `record` before trusting it.
