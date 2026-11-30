# Master handoff: 146/166, PERF wave 1 approved (written 2026-11-30, real clock; see §1 for the exact time)

You are the fresh master of Project Hercules. The previous master (session `3df9e55c`, the one after `project-hercules-03`) used its one allowed compaction and handed off before dispatching the PERF builds, so that their reports come to you. Address the owner as **wobbblefoot**.

**Read in this order:**
1. This file.
2. The last 60 entries of `LOG.md`, plus the latest `HANDOFF` entry.
3. `ORCHESTRATION.md` §2a (plan first), §6 (where gates run), §8 (the log rule) and §12 (owner policies: plan first, log everything, equal leadership, CI speed policy).
4. `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`.
5. `RISKS.md`.
6. The five approved plans in `docs/orchestration/plans/` (named in §2).

**Before you act:** run `date -u`, `git status`, `git worktree list | wc -l`, `gh run list --branch main --limit 3` and `gh pr list`. If the repo and the LOG disagree, trust the repo for code and the LOG for intent, and log a `RISK`.

**The two most important rules:**
- **Log everything,** in the same turn, with a timestamp from `date -u` run in the same command. The previous master wrote estimated times three times; all three are logged as MISS.
- **Plan first:** the master plans once per session, and every sub-agent dispatch is plan-first, approved by the master.

---

## 1. State right now (update this line when you take over)

**Written at 2026-11-30T06:42Z, last updated 2026-11-30T07:27Z (date -u).**
- main `7c56dc4` (BATCH-16 merged) + docs. Progress 146/166 PROGRESS steps. metrics: rust 1358, vitest 1801, e2e 664.
- Open: P19.03–P19.11 (AW, apple-designer), P18.09 (master), P15.04/06, P16.03–07, P17.01–02, P13.02b (deferred).

**In flight when written:**
- **No sub-agent is running.**
- BATCH-13 to BATCH-16 are merged (PRs #12–#15).
- The five PERF plans are **PLAN-OK**, and their builds are **not dispatched**. That is your first action (§2.3).
- apple-designer and PERF-AUDIT are idle. apple-designer is waiting on the owner's A/B/C choice.
- To check: main's push runs for BATCH-15 (`720ea32`) and BATCH-16 (`7c56dc4`). The first run on the new `v1-rust` cache prefix is cold and must save it.

---

## 2. Next actions, in order

1. **WARMUP-SCREENS: DONE, merged in BATCH-16** (`7c56dc4`); apple-designer was told. CI now prints fresh gallery ready times (first run: 46 loads, median 1.32 s, max 2.00 s). Kept for reference: if its final report reached the previous session, it is in LOG (`REPORT design-system WARMUP-SCREENS`). If not, the branch and `docs/orchestration/reports/WARMUP-SCREENS.md` on it are the truth.
   - Review it against `plans/WARMUP-SCREENS.md` items 1–13 and the later asks in LOG:
     - apple-designer's a, b, c;
     - the mutation that must turn `gallery-focus.spec.ts` red;
     - the `gallery-ready-ms` annotation, with no new await in `openSection`.
   - Integrate it as BATCH-16 on current main.
   - The local **G6 visual** run (PW_VISUAL=1, zero differences, no update) is a joint standing rule for any `openSection` change. The agent's full-suite PW_VISUAL=1 pass can count only if it ran on the final commit.
   - Tell apple-designer when it merges.
   - If the agent stopped at PARTIAL in the old session and can't be resumed from yours, dispatch a fresh build agent with the plan and the branch, and log it.
2. **BATCH-15 and BATCH-16 are merged.** Watch **main's push runs** for them: it must save the new `v1-rust` cache. The run after that is the first warm one on the named-list profile. Compare its G0/G1 with PR #14's G0 239 s and G1 934 s, both cold.
3. **Dispatch the five PERF builds** as fresh agents carrying their approved plans (`PHASE: BUILD`), effort as noted. Every one of them stops at PARTIAL with "QUIET SLOT NEEDED" before timing runs. Book slots one at a time with apple-designer and PERF-AUDIT, sized from the agent's own estimate.

   | Step | Agent | Plan | Effort | Notes |
   |---|---|---|---|---|
   | PERF-BACKUP | core-storage | `plans/PERF-BACKUP.md` | high | Two commits merge together. CCR-BACKUP-JOB approved. Grant: `app/src-tauri/src/profile/periodic.rs` tick 57-95, plus an app test. Grant: a `data_safety_kill.rs` backup mode, scaled with the heavy-cases helper. |
   | PERF-IMPORT-GUID | interop-parity | `plans/PERF-IMPORT-GUID.md` | medium | RULE behaviour toward Anki: duplicate guids are both added; last wins in the target. Real-Anki fixture if `import anki` works. ANKI_ANALYSIS updated. |
   | PERF-LEARN-QUEUE | scheduler | `plans/PERF-LEARN-QUEUE.md` | medium | Grant: `scheduler/queue/{session,session_tests,mod}.rs` and a bench. The oracle must be identical for one answer per fetch. |
   | SIZE-CRATETYPE | platform | `plans/SIZE-CRATETYPE.md` | medium | Desktop `crate-type = ["rlib"]`, comment only. The master runs a fork-build dispatch on the branch before merge. |
   | PERF-BROWSE-PAGING-a | queues-search | `plans/PERF-BROWSE-PAGING.md` | medium | Sub-step -a only (positional field LIKE). -b comes later with CCR-BROWSE-TOTAL plus a ui-authoring WIRE step. -c is deferred. |

   After each merge, tell PERF-AUDIT. It re-measures the item on main with its §A probes in a slot you give it.
4. **Next PERF waves** (plan-first):
   - PERF-CHECKPOINT (core-storage, after PERF-BACKUP; build on `checkpoint_truncate`);
   - PERF-ROWCACHE + ROWSQL (core-storage);
   - PERF-EXPORT-BULK (interop-parity, after IMPORT-GUID);
   - PERF-MEDIA and PERF-STARTUP (platform);
   - SIZE-IPC (platform + master for bindings);
   - SIZE-ZIP and SIZE-SCHEMARS (master, one-line manifest changes, each with a justification);
   - DEPS-OPT-BISECT (PERF-AUDIT, ~6–7 × 1.5 min quiet: find the crate that makes `sync-server::it` 36 s instead of 12.5 s);
   - PERF-BROWSE-PAGING-b.
   The audit backlog is `docs/research/PERFORMANCE_AUDIT.md` §4.
5. **PALETTE-ESC-TEST** (design-system, after WARMUP-SCREENS): make the palette Escape test pin `CommandPalette.tsx:117`. Today it survives removing that line.
6. **CI-SPEED finish** (the owner's CI speed brief; report, then stop):
   - Done: the before/after report (`notes/ci-speed-baseline.md` "After") and the fork-build plus heavy verification (dispatch run 46357640023, green).
   - **Open:**
     - (a) The nightly `heavy` cron didn't fire on its first night (03:17Z, 2026-11-30). Check `gh run list --event schedule` after 2026-12-01 03:17Z.
     - (b) The deliberate G3 red check. Suggested form, no scratch branch needed: in `.claude/integ`, run `tools/gates/run.sh --level merge --only G1,G3 --paths crates/core/tests/it/data_safety_kill.rs`. Then edit `target/gates/nextest-junit.xml` to mark one data_safety testcase as failed, and re-run G3 alone with the same `GATE_RUN_ID`. It must FAIL; restore the file and it must PASS. An `#[ignore]` is already caught by G1's ignore baseline and count ratchet.
     - (c) The full checkpoint run (`tools/gates/run.sh --level checkpoint`, hours, quiet machine), which also covers CP-05 part 2 (§7).
   - Then send wobbblefoot the before/after summary and stop CI-SPEED.
7. **P18.09** (master): Insights integration and acceptance.

---

## 3. Waiting on wobbblefoot

- **P19.11 AW-EXPLORE:** choose prototype A, B or C. When they choose, ask them directly about B-Today's "4 due", which departs from A-Q19. AW-PRIM (P19.03) also waits for the owner's approval of apple-designer's re-plan of P19.03–P19.10; that re-plan includes R31's opsz fix.
- Long unbroken words in cards: wrap or scroll sideways?
- The VM move. Preact (§6). The screen-reader walkthrough (P15.04b, after the AW screens). Signing certificates (P16.03+). A real-keychain sign-in.
- An OK to remove the merged agent worktrees (there are 64 worktrees, and the disk is 91 % full, 19 GB free; R10). PERF-AUDIT removed its own two on the owner's word to it.
- A `just dev` check by the owner: Add cards, deck Options, Card Info Edit, the Study menu (all fixed on main).

---

## 4. Peers: apple-designer and PERF-AUDIT

- **apple-designer's own handoff** (written at the owner's request, 2026-11-30 ~09:04Z): `docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md` and its two approved plans, `notes/apple-designer-plan-1-aw.md` and `notes/apple-designer-plan-2-change.md`. They are on the **local** branch `agent/apple-designer/AW-EXPLORE` (worktree `.claude/worktrees/apple-designer`), not on main, unless a later LOG entry says they were copied. The session name changes with each apple-designer session (`redesign-athena-ux-plan` ended at ~09:15Z; its successor is `apple-designer-f7`). Find it with ListAgents; each new one announces its name.
- **apple-designer** (session name: see the line above) is an **equal lead** (owner, 2026-11-29). It owns the AW steps (P19.x) and `app/e2e` jointly, and merges its own AW steps by the ORCHESTRATION §12 procedure. Write to it with SendMessage and log every message both ways. Standing joint rules:
  - **Quiet machine:** "quiet please" / "done". Size every slot from the run count (spec time × repeats × throttle) and check in at the booked end.
  - **Any change to `openSection`** gets one `gallery.visual` run with PW_VISUAL=1, zero differences and no update, on the batch's final commit, before merge.
  - **R33 one-re-run rule:** a CI failure on an AW PR at the unchanged ready wait on a lazy-chunk section gets one re-run after apple-designer tells the master. It **lapses by itself** after five consecutive CI runs whose gallery-ready line shows a max of 3.5 s or less. apple-designer reads those lines and tells the master when it has lapsed. After that, a failure at the ready wait is real and investigated, with no re-run. A run above 3.5 s at any time is the GALLERY-LAZY trigger. The first CI run (PR #15) showed a max of 2.00 s.
  - **GALLERY-LAZY** is not scheduled. It builds only on a trigger:
    - a CI fresh gallery load over 3.5 s (CI-PW-TIMES prints it);
    - any CI failure at the ready wait;
    - apple-designer's gallery.visual timing out at 4 workers or fewer.
    Never inside an AW step; the plan goes to apple-designer first.
  - **R31:** apple-designer fixes it in AW-PRIM part 1. The check is `node tools/smoke/opsz.mjs --expect-applied`, which is red until then.
- **More standing rules with apple-designer** (checked in LOG and ANSWERS):
  - **Wiring fixes** (LOG 2026-11-29T18:59Z): a behaviour fix with no new UI goes to its agent now and merges before the AW step that restyles that folder. Only new UI folds into an AW step.
  - **Grant to honour:** in AW-REST, apple-designer deletes the `openHelp` and `showShortcuts` allowlist entries in `app/src/platform/handlers-coverage.test.ts`, those lines only, listed in its report (DECISION 2026-11-29T18:59Z).
  - **Contracts it keeps through AW** (check them in AW reviews):
    - `data-app-frame` and `data-narrow` on the frame root;
    - `window.__gallery`, `[data-gallery-ready]` and exactly one `[data-gallery-section]`;
    - one visible h1 inside main on every routed screen;
    - the Study tests' role and name selectors ("More actions", "Card area", the answer names);
    - the pins in `lazy-modules.spec.ts` (it updates them when a rename in its step turns them red);
    - lazy imports written as literal `import("./x")`, so the warm-up scanner sees them.
  - **Habits:** it tells the master before any Playwright run, debug build or `opsz.mjs` run, and it runs `gallery.visual` with 2 workers.
  - **Tests changed by an owner-approved flow change** are approved by the two leads (A-APPLE-WEB-2, the owner's words "You two approve them"). apple-designer may update them; **you are the second approver**. Nothing is skipped, deleted or weakened. It names the rule to wobbblefoot before the first use.
- **PERF-AUDIT** (session `athena-speed-size-audit`) is a research session. It measures and does not edit the repo, except its own branch `agent/research/PERF-AUDIT` (kept). It re-measures merged PERF items on request.
- **Side or peer relays are not owner approval.** An owner OK given directly to a peer covers that peer's own actions only (PERF-AUDIT removed its own worktrees that way).

---

## 5. How work flows (after CI-SPEED, 2026-11-29/30)

**Dispatch (plan-first, ORCHESTRATION §2a)**
1. Phase 1 is read-only and ends with a PLAN message. Log `PLAN`, then `PLAN-OK` or `PLAN-CHANGES`, and save the plan to `plans/<STEP>.md` with your answers at the end.
2. Phase 2 is a **fresh** agent with `PHASE: BUILD` carrying the plan file. The phase-1 worktree is gone by then.
3. Use the Agent tool with `subagent_type` = the owner agent, `isolation: "worktree"`, in the background. Log the id.
4. Effort: medium for ordinary steps, high for fix work.
5. Sub-agents have **no SendMessage**. When they need a quiet machine they stop at PARTIAL with "QUIET SLOT NEEDED: <what, minutes>", and you resume them with SendMessage to their id. Messages you send while they run are queued for their next tool round.
6. Don't let a plan phase run builds or benchmarks: say so in the brief. The previous master had to send two clarifications.

**Review:** the same as before.
- Verify skills from the transcript.
- `git diff --stat`, then scan for `.skip(`, `.only(`, `waitForTimeout`, `eslint-disable` and `test.fixme`.
- Check owner answers against their own text.
- Check parity claims yourself in `tools/parity/anki-ref/`.
- Read security-relevant diffs yourself.

**Integrate**
1. In `.claude/integ`: `git checkout -b master/BATCH-<n> origin/main`, then merge branches `--no-ff`.
2. **Locally,** run only what CI can't:
   - G6 visual (PW_VISUAL=1) when app or e2e changed;
   - `node tools/smoke/opsz.mjs` or `just smoke` when the real webview matters;
   - any named spec with repeat counts.
3. Push, open a PR, and wait for the **linux (gates)** job. It is the only place the suites run: G0, then G1–G8 on the changed paths. G2–G6 and G8 reuse G1's results.
4. Merge: in the main checkout `git merge --no-ff origin/master/BATCH-<n>`, push, then update metrics, BOARD, RISKS and LOG.
5. Then watch **main's push run**, including the native macOS and Windows nextest jobs.

**CI facts**
- **linux** runs on PRs, pushes to main and dispatch. Pipeline paths (`.github`, `tools/gates`, `tools/ci`, `.config`, `Cargo.toml/lock`, `rust-toolchain.toml`, `justfile`) force a full run.
- **native** (macOS/Windows nextest) runs on main pushes and on dispatch with `platforms=all`. **heavy** (ATHENA_HEAVY_CASES=full) is nightly at 03:17Z and runs on dispatch with `heavy=true`. **fork-build** runs on dispatch, on `v*` tags and weekly (Sundays at 04:41Z).
- `concurrency: cancel-in-progress` per ref: a dispatch on main would cancel main's push run, so dispatch on a branch instead.
- **rust-cache** keys are per job, saved only on main, and never re-saved on an exact hit. **Bump `prefix-key` whenever `[profile.dev]` changes** (BATCH-15 did, v1-rust).
- Docs-only pushes start no run.

**Machine:** an 8-core T480 with 15 GB. Five plan-phase agents are light, but building agents push the load past 16. Don't run timed proofs while anything builds.

---

## 6. Preact (held: A-PREACT-HOLD, owner 2026-11-30: stay on React at least until the AW redesign is done)

Unchanged since the last handoff:
- `master/PREACT` `45e6e10` is local-only and far behind main.
- Merge main into it, run the full suites under Preact, and give wobbblefoot the bundle/test/key-window table (`reports/PREACT-FOCUS.md`, `notes/preact-proof.md`, `notes/bundle-size-plan.md`).
- Merge only on the owner's word. Then re-lock G7 at the new numbers +10 %.
- The G7 total limit is back at 110; startup is at +5.8 % (503,017 B, about 20 KB of headroom before AW-PRIM's CSS).
- Local-only branches: `master/PREACT`, `agent/design-system/PREACT-FOCUS`, `agent/design-system/PREACT-PROOF`, `agent/ui-authoring/PREACT-IO-KEYS`.

---

## 7. Checkpoint debt: CP-05 part 2 (R15)

Still not run. The order:
1. **Gate audit.** Confirm hosted CI runs every check and fails when it can't. After CI-SPEED, also confirm the reuse logic itself, using the G3 red check in §2.6(b).
2. **`tools/gates/run.sh --level checkpoint`**, unfiltered, heavy cases at full size, plus the G7 benches. Save a bench baseline: `metrics.json` `"benches": {}` is still empty.
3. **Nightly extras:** cargo fuzz, cargo mutants on `scheduler/` and `search/`, coverage.
4. **`security-audit`** on the whole repo. It has been due since P09 and P13, and is required before P16.
5. **`ponytail-debt`** and **`improve-codebase-architecture`.**

Then write `checkpoints/CP-06.md` and log `CHECKPOINT`. The merges since CP-05 are far more than 8.

---

## 8. Follow-up queue (not dispatched)

From before (still open):
- WIRE-P15.01b; CCR-WINDOW-PARAMS; MAINTENANCE-MOUNT; ZOOM; MENU-UNHANDLED-FEEDBACK; CARDINFO-BROWSE; DECKOPTIONS-STALE; MODAL-KEY-GUARD; SMOKE-CI (put `just smoke` in CI); IMPORT-REFRESH.
- The palette-opener `slowExit` test; platform action titles into i18n; FRAME-STRINGS; the Add-window deck parameter; the Insights settings gallery entry; late-echo tests; the overlay focus audit; the scroll-to-answer clamp; the `study-reviewer-error` baselines check; per-feature translation loading; the `type-ahead.ts` comment wording.
- The wave2 dispatch preamble fix: it still says sub-agents can SendMessage, and they can't.

New this session:
- PALETTE-ESC-TEST, DEPS-OPT-BISECT, PERF-BROWSE-PAGING-b (+ CCR-BROWSE-TOTAL + WIRE), the PERF waves (§2.4), and the P17.01 note on crate-type from SIZE-CRATETYPE.

After each backend merge, check whether a UI screen still runs on mock IPC (R3), and queue a `WIRE-` step if so.

---

## 9. Risks in play (`RISKS.md` has the full rows)

| Risk | State | What you do |
|---|---|---|
| R31 Inter optical size not applied in WebKitGTK (+3.8 % at 22 px … +9 % at 72 px) | open, apple-designer's | the check is `tools/smoke/opsz.mjs --expect-applied`; it turns green with AW-PRIM |
| R33 fixed 5 s ready waits against the per-load browser cost (~494 eager scripts per fresh gallery load) | open | WARMUP-SCREENS (server warm-up plus the walker for deck options); GALLERY-LAZY only on a trigger |
| R32 150 ms sync idle timeout in tests | watching | raise only that constant if it flakes |
| R15 checkpoint debt | open | §7 |
| R10 disk at 91 % | open | the owner's OK to remove worktrees; SIZE-CRATETYPE saves ~0.5 GB per app build |
| R19 total bundle | open | §6 |
| R24, R26 Preact | open | §6 |
| R3 screens on mocks | open | WIRE- steps |
| R22, R30 | fixes merged | Playwright no longer runs on macOS or Windows (CI-SPEED), so close them on the evidence |

---

## 10. Worktrees and disk

- 64 worktrees (the main checkout, `.claude/integ`, and agent worktrees under `.claude/worktrees/`). The disk is 91 % full.
- Allowed without asking: delete `target/` inside finished agents' worktrees.
- Needs the owner's OK to the master: removing worktrees and deleting branches.
- The stash stack is shared: never use bare `git stash`.

---

## 11. Owner policies

All of the previous handoff's list still holds:
- the name wobbblefoot;
- plain status;
- one compaction per master;
- up to 10 agents;
- skills verified;
- the Co-Authored-By trailer, and the noreply e-mail for commits (the owner's e-mail is private);
- named-file staging only;
- no tags, releases, publishing, signing, deploys, renames or force-push without explicit go-ahead;
- non-commercial forever;
- refused commands are reported, never disguised, never run for an agent;
- side sessions are read-only;
- Anki source only from `tools/parity/anki-ref/`;
- Anki compatibility both ways;
- tests may only grow;
- the deck stats lifecycle;
- plain-language design;
- CSS springs only;
- Insights off by default;
- always `date -u`.

New since then (2026-11-29/30):
- **Plan first** (§2a).
- **Log everything,** the most important rule.
- **Equal leadership with apple-designer** (§12; it merges its own AW steps).
- **CI speed policy:** fix the pipeline, never the coverage; heavy cases at checkpoint and nightly; locally only G6 visual; the linux job also on pushes to main; a nightly heavy job.
- **GitHub ruleset 28339296:** no force-push and no deletion on main.

---

## 12. Mistakes the previous master made this session (don't repeat)

1. **Booked a quiet window of 35 min for runs that took 3 h 18 min.** Size slots from the run count.
2. **Wrote log times and message times without running `date -u`,** three times (05:08–05:21Z, then "06:50Z", then a "correction" to 06:31Z that was also a guess). Every time you write comes from `date -u` in the same command, or from a log entry's own timestamp.
3. **Used `[profile.dev.package."*"]` for the deps opt-level.** It also reached proc macros and build scripts and doubled clean builds (188 → 429 s). Measure clean builds too, not only test runs.
4. **Changed `[profile.dev]` without bumping the rust-cache key,** so CI kept a stale cache (fixed in BATCH-15).
5. **Told plan-phase agents to "measure in the plan",** which they read as "run benchmarks".
6. **Earlier ones,** kept from the last handoff:
   - promised apple-designer a quiet machine while Playwright ran;
   - entered plan mode while agents ran, which pauses them too;
   - told a sub-agent to SendMessage the master, which they can't.

---

## 13. Where things are

- Log, board, risks, metrics: `docs/orchestration/{LOG,BOARD,RISKS}.md`, `metrics.json` (tests: rust 1358, vitest 1801, e2e 664).
- Plans: `docs/orchestration/plans/`. Reports: `reports/<STEP>.md`. Notes: `notes/<agent>.md`, and `notes/ci-speed-baseline.md` (before/after) with `notes/ci-speed/`.
- The audit: `docs/research/PERFORMANCE_AUDIT.md`.
- Gates: `tools/gates/run.sh`, with `junit_check.py` and the self-tests in `tools/gates/tests/`. CI helpers: `tools/ci/changed-paths.sh` and `tools/ci/pw-slowest.py`. Local checks: `just check-fast` (`tools/check-fast.sh`).
- Real webview: `tools/smoke/` (`just smoke`, `node tools/smoke/opsz.mjs`).
- The previous master's transcript: `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/3df9e55c-ec18-4c0e-906f-222d72148cd4.jsonl`.
