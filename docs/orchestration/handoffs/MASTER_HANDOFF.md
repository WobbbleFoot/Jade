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

## 1. State right now (rewritten 2026-11-30T17:06Z by master-session-housekeeping-plan, after one compaction: a FRESH master takes over)
- **The app is Jade, inside the code too** (owner, 2026-11-30, A-NAME-JADE amendment 2). Say Jade everywhere. Existing `athena-*` names stay until JADE-RENAME lands; nobody renames them by hand.
- **Priority order:** `docs/orchestration/plans/QUEUE.md`, the owner's "priority reset" of 2026-11-30. Follow it.
- **main:** BATCH-19 a2e21bca (BRAND-JADE-a, CARDFRAME-REVEAL, CCR-STUDY-SUMMARY-a) and TOOLING-2 23029db3 merged. `dirs = "7"` was added for b1 (989bac73).
- **Integration and CI** (`.claude/integ`, branches pushed):
  - **BATCH-20a (PR #24)** = SYNC-JOBID + LEARN-QUEUE-PARITY + WIRE-P15.01b + master docs. Local G6 passed 417/417 on the superset branch (same UI code). On green: `--no-ff` merge in the main checkout, push. Then metrics (tests grew), PROGRESS, and LEARN-FETCH-LIMIT unblocked. PR #23 was closed as superseded.
  - **BATCH-21 (PR #22)** = BRAND-JADE-b1 with revision 1 (macOS socket path). platforms=all re-run 46468379144: merge when it passes on all 3 OSes.
- **Approved and waiting for BATCH-20b:** CSV-GUID-PARITY (branch agent/interop-parity/CSV-GUID-PARITY f17731d1, round 1 approved). PERF-CHECKPOINT and CCR-STUDY-SUMMARY-b join it when done.
  - Integration needs: metrics `ignored.rust` 2 → 3 (PERF's ignored probe; CCR-b may add one: approve it if it's a quiet-slot perf test); the ADR-0008 line for PERF-CHECKPOINT (a background PASSIVE checkpointer; wal_autocheckpoint 10000 backstop; journal_size_limit 4 MiB); local G6 if app/ changed.
- **Running sub-agents** (resume by SendMessage to the id):
  - **core-storage PERF-CHECKPOINT round 1** a13a194d2ceea4581 (plans/PERF-CHECKPOINT-R1.md: backup pauses and interrupts the checkpointer). It reports PARTIAL "QUIET SLOT NEEDED". Then give "quiet slot: go" for 8/8 backup-lock runs on ext4 plus one answer re-probe. Earlier probe: answers max 343 → 5.8 ms.
  - **queues-search CCR-STUDY-SUMMARY-b** ada21c1ad01dca716 (bench + 200k perf test + 6 named mocks). It reports PARTIAL "QUIET SLOT NEEDED" (~10 min).
  - **platform JADE-RENAME plan** acc712f79d80229e9 (read-only).
    - Review the plan; PLAN-OK; dispatch a fresh BUILD (high) at the freeze point: after BATCH-20a, 20b and 21 merge, before b2.
    - Approved inputs: the script with a legacy allowlist and `--check`; never-lose-data migrations for persisted names. Those are athenaUiPrefs (a collection config key), athena.locale.v1, the athena.frame.* keys, SplitView and palette recents, `.athena-backup-` files, the athena_users server table, and any data-athena-* stored in notes.
    - `athena.appearance.v1` is migrated by apple-designer's h2 (to jade.appearance.v2), so it only goes on the allowlist. `"athena-theme"` follows the plan's call.
    - GitHub secret names stay unchanged unless the owner renames them. The app id belongs to b2. History is not rewritten.
    - Send apple-designer the rebase steps before the freeze.
- **apple-designer** (session now named plan-part-b-visual-refresh; equal standing): AW-PRIM part a a58f0951 is proven (416/416 pictures, opsz smoke exit 0). Part b is in progress (owner-approved 16:52Z), with helper h1 building now and h2 later; both Vitest-only. Its gallery.visual stays red from b1 to f by design. It gets the machine first when it says "quiet please". Startup bundle room: 16,894 B.
- **Waiting on the slot queue** (one heavy local job at a time; tell apple-designer before each): CCR-b bench, then the PERF round-1 proof.
- **Machine fix:** the Playwright WebKit libjxl.so.0.8 links were repointed to /usr/lib/libjxl.so.0.13 (they break on each libjxl update; logged).
- **Side sessions:** incremental-tsc-check-fast did the feature-gaps audit (→ plans/FEATURE-GAPS.md). History has read access. The chat agent relays owner answers: always confirm with the owner directly.

## 2. Next actions, in order
1. On resume, read the last ~60 LOG entries (from "2026-11-30T17:06Z" back), QUEUE.md and this file. Run `git worktree list`; regenerate BOARD from LOG.
2. Merge BATCH-20a (PR #24) and BATCH-21 (PR #22) as each goes green. After BATCH-21: dispatch BRAND-JADE-b2 only after JADE-RENAME lands (QUEUE 5b). Carry the b1 review findings into b2's brief: remove_path's guard must be a release-mode check; warn when the old root has profiles and the new root is empty; log best-effort root failures.
3. As reports arrive: run the CCR-b quiet slot and the PERF proof slot; build BATCH-20b (CSV f17731d1 + PERF + CCR-b); merge.
4. JADE-RENAME: review the plan, then the freeze, then the build, then a 3-OS batch.
5. Wave 4 by QUEUE.md (plans can start now; they're read-only):
   - I18N-LANGS-a (design-system): the owner wants the "top 10 written languages": en, zh-Hans, hi, es, ar, fr, bn, pt, ru, id. apple-designer adds the font fallbacks the plan names.
   - CARD-WRAP (ui-study; A-CARD-WRAP);
   - LEARN-FETCH-LIMIT (scheduler, after 20a);
   - LATEX-GEN (templates);
   - EXPORT-CARDS-TEXT (interop-parity);
   - CUSTOM-SCRIPT-UI and JOBID-EXPORT (ui-authoring).
   Every step is plan-first. Browser and Study items go to apple-designer before PLAN-OK.
6. Queued follow-ups: BENCH-CID, MIGRATE-BYTE-COMPARE, NOTICES-CHECK, DBCHECK-CANCEL-MID, MEDIACHECK-CANCEL-ATOMIC, ZOOM, MENU-UNHANDLED-FEEDBACK, DECK-BROWSE-SEARCH (see QUEUE.md tier 2).
7. CP-06 (R15) in a night window agreed with apple-designer. The CI-SPEED nightly cron check after 2026-12-01T03:17Z.

## 3. Waiting on wobbblefoot
- Optional: correct the 10-language list. Custom themes: "decide later" (ask before release).
- The `just dev` check (after AW output); the screen-reader pass (P15.04b, after AW); signing certificates (P16.03+).
- Whether to rename the GitHub secrets named ATHENA_* (JADE-RENAME leaves them as they are unless the owner says so).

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
