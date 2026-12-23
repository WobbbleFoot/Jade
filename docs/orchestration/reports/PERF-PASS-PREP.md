# PERF-PASS-PREP: every speed budget in one command (platform, 2026-12-23)
Branch `agent/platform/PERF-PASS-PREP` from master/BATCH-275 (3b9e58151). Nothing measured for real yet.

## Commands
1. `just perf-build`: the release app of the current commit, any time before (one long build).
2. `just perf-pass`: measures and prints the table. How it works and what it leaves out: `tools/perf/README.md`.

## What was reused
- The real-app walk's private desktop and page helpers (`tools/smoke`, taken unchanged from agent/platform/WINDOW-LINUX, whose app changes are not here).
- The app's own marks (`jade:first-screen`, `jade:study:answer-to-next`) and gate G7's bundle numbers and limits.
- The criterion benches are not run: the same commands are timed in the app instead, on one collection. `backup/perf_bench.rs` covers backups, which §7 has no budget for.

## Tried with a debug app while the machine was busy (load 13 to 21)
- 10,000 cards: every step ran, 2 minutes. 200,000 cards and the 30,000-note package with few rounds: every step ran, 3 minutes. Both were called NOT VALID, with the reasons.
- Making the full data: 50 s, 141 MB.
- The debug numbers say nothing about the budgets. Two things to watch in the real run: single frames of more than 4 s while changing screens, and idle CPU of about 16 % (5 s only, soon after the start).
- Undo right after a grade: 20 pairs in the last two runs, worst 551 ms. The 15 s case did not show.

## Not covered
See "What it can't tell" in the README. Also: §7 has no budget for memory, for showing the answer or for undo. Memory and showing the answer are shown without a verdict; undo is judged by a limit of mine (worst at most 1 s).
