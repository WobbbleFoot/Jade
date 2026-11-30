Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: PERF-CHECKPOINT round 2, fix P1 — THE PROOF (fix work, last round allowed for this step)
PHASE: BUILD (proof only). The plan is docs/orchestration/plans/PERF-CHECKPOINT-R2.md on main: section 5 is the proof and its five pass criteria; "Master's answers" at the end override the text above them. The report is on the branch: docs/orchestration/reports/PERF-CHECKPOINT.md, section "R2 (round 2)": read what P1 changed and its tests before you run anything.

WHAT HAPPENED: the agent that built P1 (a75bf9bd213302808) was killed at 19:05Z when the previous master's process restarted. Its work is complete and committed on agent/core-storage/PERF-CHECKPOINT-r2 @ 98c22b42 (fix c57add09, report 98c22b42), worktree clean. It died while building the release test binary for the proof. The proof has not run.

BASE: branch agent/core-storage/PERF-CHECKPOINT-r2 @ 98c22b42
BRANCH TO CREATE: agent/core-storage/PERF-CHECKPOINT-r2p (`git checkout -b agent/core-storage/PERF-CHECKPOINT-r2p agent/core-storage/PERF-CHECKPOINT-r2`), then `git merge --no-edit main` (the branch is well behind main; BATCH-22 landed; nothing on main since the branch point touches storage/checkpointer.rs. Keep both sides if the notes file conflicts; any other conflict: stop and report). Leave the old worktree and branch alone.
OWNED PATHS: yours per ORCHESTRATION §1. This dispatch changes NO production code: only the report, your notes file, and the proof's recorded output.
OWNER ANSWERS: A-NAME-JADE, A-ANKI-REF, A-P16.01, A-Q6. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: m07-concurrency, m10-performance
FIRST COMMAND: `tools/agent-target.sh core-storage`, before any cargo command. Leave CARGO_TARGET_DIR unset.

PART 1 (now, on a busy machine)
1. Branch, merge main, read the plan's section 5 and the report's R2 section.
2. Run the `data_safety` group once and `just check-fast`; then `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string). Report every G-line. (On the old base G1 said "new #[ignore] tests (3 > baseline 2)"; main's baseline is 3 now, so G1 should pass. If it does not, report the line.)
3. Build the release test binary the proof needs, so the slot is spent on runs and not on compiling: the same command as the proof with `--no-run`.
4. Then STOP. Your final message for part 1 starts with exactly: `PARTIAL: QUIET SLOT NEEDED (proof) ~25 min`, and gives the exact commands you will run in the slot. The master asks the other sessions to go quiet and resumes you with `quiet slot: go`.

PART 2 (only after `quiet slot: go`)
5. The proof, exactly as section 5 says: `TMPDIR=/home/wobbblefoot/.cache/athena-perf-checkpoint`, `ATHENA_HEAVY_CASES=full`, `--release --ignored --nocapture`; 8 runs of `perf_bench_backup_lock_time` with `ATHENA_BENCH_UNAIDED=1` for the paired A/B, the 1000 ms budget unchanged; then 5 runs of `perf_bench_answer`, one at a time. Before each run read `uptime` and `/proc/pressure/io`; start a run only at load below 1.0 and `some avg10` below 5, and record both with the run. If the machine does not go quiet within about ten minutes, stop and report the load you saw and what was running (`ps` top CPU lines).
6. Every run counts. A failed run is printed with its trace and PSI numbers and stays in the table: you never repeat a run to replace it. A run you can show was disturbed (load or PSI above the bar during the run) is marked disturbed and repeated once, and both lines stay in the table.
7. Write "R2 proof" into the report: the table (per run: lock ms, unaided T0, fill_commit_ms, interrupts_sent, deadline_hit, checkpointBusy, load, PSI), then each of the five pass criteria with PASS or FAIL and the numbers behind it. Add a line to docs/orchestration/notes/core-storage.md. Commit.

IF THE PROOF FAILS: say so plainly in the first line of your final message, with the trace of each failed run and what it shows. Write no further fix: this is the last round, and the decision what to do next is the master's.

RULES THAT APPLY
- You cannot message the master mid-run; each final message must carry the whole status.
- Production code and tests stay exactly as committed. If you believe something in P1 is wrong, describe it in the report with the evidence.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.
- A refused command: follow the refusal's own instruction if it gives one; otherwise stop and report it.
- The report keeps the protocol's template; its "Owner answers applied" and "Skills loaded" lines must be true.

PARALLEL WORK RIGHT NOW: templates is finishing the LaTeX containment build (crates/core/src/latex, compiling), ui-study is finishing CARD-WRAP (Playwright). apple-designer is on AW-PRIM and may run Vitest; a security researcher session runs read-only helper agents. All of them are asked to go quiet before your slot. Nobody else edits storage/ or backup/.

DELIVER: commits on agent/core-storage/PERF-CHECKPOINT-r2p, the "R2 proof" section in docs/orchestration/reports/PERF-CHECKPOINT.md, the notes line, and the final message in the report format.
