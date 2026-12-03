# SYNC-CLOSE-BG-a report (hidden-window IPC probe)

## Summary
- Branch `agent/platform/SYNC-CLOSE-BG-a` from `origin/main` `1df3e29d`. Complete.
- New file only: `app/src-tauri/examples/hidden_ipc_probe.rs`. No Cargo.toml change: the example uses `tauri::test::mock_context`, which the existing dev-dependency (`tauri` with `test`) provides to examples.
- What it does: one window, `Builder<Wry>` + `mock_context` + one in-memory page (the `webview_proof.rs` pattern, without `any_thread`, since an example owns the main thread, so it also runs on macOS). The page loops the async `probe_sleep` command (3 s in `spawn_blocking`), receives an event every 2 s through `webview.eval` (emit's transport; `plugin:event|listen` is refused under the mock authority), runs a 1 s `setTimeout` chain, and reports each through `probe_seen(kind)`, stamped by Rust on receipt. It also reports `visibilitychange`. Phases: 5 s visible, 45 s hidden (`window.hide()`), 5 s visible again. Exit 1 when the hidden phase has an IPC or event gap over 10 s (window boundaries count as points, so "nothing at all" is a 45 s gap); timer gaps are printed only. Exit 2: 120 s watchdog (prints the table, then `process::exit`, so a stuck event loop still ends), or the app could not start or ended before the phases. Exit 64: bad argument. Flags: `--throttling disabled` (`BackgroundThrottlingPolicy::Disabled`, macOS 14+; a no-op on Linux/Windows per Tauri's docs), `--self-test-stall` (while hidden, no events and `probe_sleep` takes 12 s).
- Local proof, Linux, WebKitGTK 2.54.3 (Wayland), final code:
  - `--self-test-stall`: **exit 1** (hidden: 4 IPC, 0 events, largest gaps 12003 / 45001 ms).
  - plain run: **exit 0** (hidden: 15 IPC, 22 events, 26 timer ticks, largest gaps 3020 / 2015 / 2006 ms).
  - Before a small lean edit (dropping an unused sequence number) I also ran `--throttling disabled`: exit 0, PASS, and `--bogus`: exit 64.
- Gates: see below.

## Local outputs (final code)
```text
$ cargo run -q -p jade-app --example hidden_ipc_probe -- --self-test-stall   # exit 1
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall true
| phase | ms | ipc | events | timer | largest gap ms (ipc / event / timer) |
|---|---|---|---|---|---|
| visible | 5629 | 1 | 2 | 4 | 4549 / 2629 / 2540 |
| hidden | 45001 | 4 | 0 | 25 | 12003 / 45001 / 2004 |
| visible again | 5000 | 1 | 3 | 5 | 4940 / 2000 / 1006 |
other reports (kind, ms): [("visibility-hidden", 5642), ("visibility-visible", 50636)]
RESULT: STALL (an IPC or event gap over 10 s while hidden)

$ cargo run -q -p jade-app --example hidden_ipc_probe   # exit 0
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall false
| phase | ms | ipc | events | timer | largest gap ms (ipc / event / timer) |
|---|---|---|---|---|---|
| visible | 5136 | 1 | 2 | 4 | 3343 / 2141 / 1340 |
| hidden | 45001 | 15 | 22 | 26 | 3020 / 2015 / 2006 |
| visible again | 5000 | 2 | 3 | 5 | 3010 / 2000 / 1009 |
other reports (kind, ms): [("visibility-hidden", 5137), ("visibility-visible", 50175)]
RESULT: PASS
```
Same picture as the researcher's Python probe (§6): full IPC and event rate while hidden, 1 s timers at 2 s.

## ci.yml (master-owned; for the master to add)
In the `native` job, after the `cargo nextest` step:

```yaml
      - name: hidden-window IPC probe (SYNC-CLOSE-BG)
        # A hidden window must keep IPC round-trips and Rust events (exit 1: a gap over 10 s
        # while hidden). macOS only reports here; the next step decides its policy.
        continue-on-error: ${{ runner.os == 'macOS' }}
        timeout-minutes: 6
        run: cargo run -p jade-app --example hidden_ipc_probe
      - name: hidden-window IPC probe, throttling disabled (SYNC-CLOSE-BG)
        if: runner.os == 'macOS'
        timeout-minutes: 6
        run: cargo run -p jade-app --example hidden_ipc_probe -- --throttling disabled
```
Notes: a `continue-on-error` step that fails still lets the next step run (its outcome counts as success for `if: success()`). Each step takes about 1 min (55 s of phases plus linking the example; the deps are already built by nextest). Optional: a `--self-test-stall` step per OS (expects exit 1, e.g. `! cargo run ... -- --self-test-stall`) proves the check can go red on that engine; I left it out to keep the job short.

## Decisions and assumptions
- The exit code for "app could not build/open the window" reuses 2 (not a stall verdict); documented in the module doc.
- Gaps use Rust receipt time, so an "event" counts only when the eval reached the page and the page's report came back over IPC, which is what the -b close sync needs.
- **Inferred, not checked:** the windows-latest image ships WebView2 and runs the job in a session where a hidden window can be created; macOS runners have a GUI session. The CI run settles both.
- Not run here: macOS/Windows (the point of the CI steps).

## Gates
- `just check-fast`: PASS (fmt, clippy `-p jade-app --all-targets --all-features -D warnings`, which covers the example; nextest 292 passed, 2 skipped).
- `tools/gates/run.sh --level quick --paths app/src-tauri/examples/hidden_ipc_probe.rs`: PASS (G0, G1 rust 292, G8; 22 s).

## Self-review (ponytail-review)
One lean finding, fixed: the page sent a sequence number that Rust ignored (removed from the page, the command and the event loop). Nothing else found; both proofs were re-run after the fix.

---

# Round 1 (SYNC-CLOSE-BG-a-r1, fix round 1 of 2)

## Summary
- Branch `agent/platform/SYNC-CLOSE-BG-a-r1` from `aa63f4c0` (`origin/ci/SYNC-CLOSE-BG-a`). Red commit `30c0ddb8`, fix commit `80020fb8`, then this report (head SHA in the hand-off message).
- Touched: `app/src-tauri/examples/hidden_ipc_probe.rs`, the probe steps of the `native` job in `.github/workflows/ci.yml` (granted for this round), this report and my notes.
- All seven review findings fixed. Four unit tests in the example, each red on `aa63f4c0`, green after the fix, and red again when only its fix is reverted.
- Local Linux (WebKitGTK 2.54.3): plain **exit 0**, `--self-test-stall` **exit 1**; with temporary mutations, a window that does not hide **exit 4**, and a run whose exit is never handled **exit 2** from the watchdog after 128 s.

## Findings and fixes
1. **macOS default probe was non-blocking (ci.yml:426).** `continue-on-error` removed: the default-throttling step now fails the job on both OSes. It has `id: probe-default`. The `--throttling disabled` step (macOS) and the new self-test step run with `!cancelled() && steps.probe-default.outcome != 'skipped'`, so one run still shows all three results when the default step goes red. Earlier failures (nextest, the unit-test step) still skip the probes.
2. **`hide()` and `eval` results discarded (:242, :257).**
   - After `hide()` the probe checks `is_visible() == Ok(false)`. A failed hide, `Ok(true)` or an `is_visible` error ends the run with **exit 4** and a `NOT HIDDEN: <why>` line after the table.
   - A failed `eval` is recorded as an `eval-error: <msg>` report (listed under "other reports"); the missing event shows up as a gap anyway. A failed `show()` is printed to stderr (it only affects the informational last phase).
   - The table has a new line, `page saw hidden: yes|no (<os>, visibilitychange; informational)`. It does not change the verdict.
3. **`t - last` underflow (:104).** `stats` sorts the times and uses `saturating_sub`. `report` maps an unreached phase mark (0) to "now", so the rows are in order, and treats `show == 0` as STALL (`RESULT: STALL (the run never reached the end of the hidden phase)`).
4. **Hung exit hid from the watchdog (:266).** The watchdog now waits for a separate `returned` flag, set right after `run_return` returns. `done` still stops the event thread and detects an early end.
5. **Start failures used `EXIT_WATCHDOG`.** New named codes: `EXIT_START = 3` (app or window could not start), `EXIT_NOT_HIDDEN = 4`, `EXIT_EARLY_END = 5` (the event loop ended before the phases; it used to be 2 as well). The module doc lists all of them.
6. **Temp dir left on the watchdog path.** `remove_temp(dir)` (ignores NotFound, prints other errors) runs on the watchdog path and, from `main`, after every return of `run`, including start failures.
7. **CI red step.** New step `hidden-window IPC probe self-test, must exit 1` on macOS and Windows: it passes only when `--self-test-stall` exits 1 and prints an `::error::` with the actual code otherwise. Also a new step that runs the example's unit tests (`cargo test -p jade-app --example hidden_ipc_probe`), since nothing else in CI runs them (see "Follow-ups").

## Windows caveat
WebView2 does not treat a hidden window as a hidden page. On CI run 47101988077 the Windows probe saw no `visibilitychange` and its 1 s timers ran at full rate (45 ticks, largest gap 1016 ms); macOS saw hidden and visible again. So on Windows the probe shows that IPC and events keep flowing in a window that `hide()` made invisible (now checked with `is_visible() == Ok(false)`), but not that a page the engine considers hidden keeps them. That is still the evidence -b needs, because -b uses the same `hide()`. Not covered on any OS: a minimised window and an occluded (covered) window, which engines may throttle differently (WebView2 has occlusion-based throttling, for example).

## Red, green, revert (per test)
Command for all: `cargo test -p jade-app --example hidden_ipc_probe`.

| Test (behavioural, on `Probe`) | Red on `aa63f4c0` | Green | Revert only its fix |
|---|---|---|---|
| `reveals_bug_out_of_order_reports_underflow_the_gap`: reports stored 3000 then 2000 in [0, 5000] give (2, 2000) | panicked at :105 `attempt to subtract with overflow` | ok | drop `sort_unstable`: `left: (2, 3000) right: (2, 2000)` |
| `reveals_bug_a_window_ending_before_it_starts_underflows`: `stats("ipc", 5000, 0)` is (0, 0) | panicked at :105 `attempt to subtract with overflow` | ok | `t - last` again: panicked at :118 (subtract with overflow) |
| `reveals_bug_watchdog_before_show_is_a_stall`: phases [5000, 0, 0], full-rate IPC/events, `report` says STALL | panicked at :105 `attempt to subtract with overflow` | ok | `stalled = hide == 0` only: assertion at :418 "a run that never reached show must be a STALL" |
| `report_says_whether_the_page_saw_hidden`: "yes" with a `visibility-hidden` report, "no" without | assertion at :348, table had no such line | ok | match on `"never"`: assertion at :432 |

Line numbers in the last column are from the revert run, before the clippy rewrite below moved later lines down by one. All four reverts ran in one script (`sed` one fix, `diff` to prove it landed, run, restore); after restoring, `4 passed`. Each revert reddened exactly its own test (3 passed, 1 failed).

Not unit-tested (they need a real window and event loop): the `is_visible` check and the watchdog on a hung exit. Both were driven locally with temporary mutations, below.

## Local outputs (Linux, WebKitGTK 2.54.3, final code)
```text
$ cargo run -q -p jade-app --example hidden_ipc_probe   # exit 0
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall false
| phase | ms | ipc | events | timer | largest gap ms (ipc / event / timer) |
|---|---|---|---|---|---|
| visible | 5622 | 1 | 2 | 4 | 4463 / 2622 / 2450 |
| hidden | 45002 | 15 | 22 | 25 | 3021 / 2005 / 2008 |
| visible again | 5000 | 2 | 3 | 5 | 3009 / 2004 / 1006 |
other reports (kind, ms): [("visibility-hidden", 5631), ("visibility-visible", 50645)]
page saw hidden: yes (linux, visibilitychange; informational)
RESULT: PASS

$ cargo run -q -p jade-app --example hidden_ipc_probe -- --self-test-stall   # exit 1
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall true
| phase | ms | ipc | events | timer | largest gap ms (ipc / event / timer) |
|---|---|---|---|---|---|
| visible | 5429 | 1 | 2 | 4 | 3942 / 2433 / 1918 |
| hidden | 45000 | 4 | 0 | 25 | 12010 / 45000 / 2006 |
| visible again | 5000 | 1 | 3 | 5 | 4564 / 2002 / 1004 |
other reports (kind, ms): [("visibility-hidden", 5432), ("visibility-visible", 50471)]
page saw hidden: yes (linux, visibilitychange; informational)
RESULT: STALL (an IPC or event gap over 10 s while hidden)
```

Temporary mutations (restored afterwards; `cmp` against the saved fixed file):
```text
== mutation A: hide() replaced by Ok(()), so the window stays visible (expect exit 4)
page saw hidden: no (linux, visibilitychange; informational)
RESULT: STALL (the run never reached the end of the hidden phase)
NOT HIDDEN: is_visible() is still true after hide()
exit 4
== mutation B: the final handle.exit dropped, so the app never exits (expect exit 2)
page saw hidden: yes (linux, visibilitychange; informational)
RESULT: PASS
WATCHDOG: the run did not end within 120 s
exit 2 after 128 s
```
Mutation B on the old code would have hung until the step timeout: its watchdog checked `done`, which the phase thread sets before `exit` (read from the code, not run). After both runs no `jade-hidden-ipc-probe-*` directory was left in `/tmp`, but I did not check that the app creates one at all, so this does not prove fix 6 (inferred from the code).

## Decisions and assumptions
- Unreached phase marks map to "now" in `report` (not only `saturating_sub`), so a watchdog table shows the real length of the hidden phase so far.
- "page saw hidden" is "yes" when any `visibility-hidden` report exists: the page starts visible, and the report can arrive before the phase thread marks `hide` (the `is_visible` round-trip sits in between).
- The not-hidden state lives outside `Probe` (its own `Arc<Mutex<Option<String>>>`), so `Probe`'s fields, and the red tests built against them, stayed unchanged.
- The self-test and disabled steps run whenever the default probe ran (`outcome != 'skipped'`), not only after its success, so a red default still shows the other two.
- Small race left on purpose: if `run_return` returned at exactly 120 s, both the watchdog and `main` could print a table. The phases end at about 55 s, so this is theoretical.

## Follow-ups
- **CCR (Cargo.toml, not mine):** examples default to `test = false`, so `cargo nextest run --workspace` and `clippy --all-targets` skip this example's `cfg(test)` module; Linux CI never runs the four tests. Either add `[[example]] name = "hidden_ipc_probe"` with `test = true` to `app/src-tauri/Cargo.toml`, or keep the native-job unit-test step I added (macOS/Windows only).

## Gates
- `cargo test -p jade-app --example hidden_ipc_probe`: 4 passed.
- `cargo clippy -p jade-app --example hidden_ipc_probe --profile test -- -D warnings` (the test module, which `--all-targets` skips): first run found one `collapsible_if` in the event loop; rewritten with an early `continue`, then clean. After that change I re-ran the unit tests (4 passed), the plain probe (exit 0, PASS) and `--self-test-stall` (exit 1, hidden 4 IPC / 0 events, gaps 12010 / 45000 ms).
- `just check-fast`: PASS (292 passed, 2 skipped).
- `tools/gates/run.sh --level quick --paths "app/src-tauri/examples/hidden_ipc_probe.rs,.github/workflows/ci.yml"`: PASS (G0, G1, G8; 130 s).
- ci.yml: parsed with PyYAML (step names, `if` and `id` as intended); no actionlint on this machine. The self-test step's shell logic was checked with stand-in exit codes: 0 → step fails, 1 → step passes, 2 → step fails, each with the `::error::` line. The steps themselves run only on the master's `platforms=all` push.

---

# Round 2 (SYNC-CLOSE-BG-a-r2, 2026-12-03)

## Summary
- Branch `agent/platform/SYNC-CLOSE-BG-a-r2` from `origin/main` `76e9ea7e`. Red commit `e87c8a51`, fix commit `d8d594f4`, then this report (head SHA in the hand-off message).
- Touched: `app/src-tauri/examples/hidden_ipc_probe.rs`, the probe steps of the `native` job in `.github/workflows/ci.yml` (granted for this round), this report and my notes.
- Owner answer A-WIN-CLOSE-SYNC-ON: Windows gets the background close sync once the fixed probe is clean x10 plus one CPU-load run. This round builds the probe changes and the CI steps; the evidence comes from the master's `platforms=all` run.
- Done: (1) the visible phase starts at the page's first `ready`, with a 60 s start timeout and a new exit 6 SLOW START; (2) every report carries Rust receipt time and the page's `performance.now()`, all printed, plus a `SUMMARY` line; (3) Windows x10 loop of the built binary in one step; (4) one Windows `--cpu-load` run; (5) every round-1 guarantee kept.
- Local Linux (WebKitGTK 2.54.3): plain **exit 0**, `--self-test-stall` **exit 1**, `--cpu-load` **exit 0** (8 busy processes while hidden).

## What changed in the probe
- **Ready first.** The page's first call is `seen("ready")`. `probe_seen` stores the first ready time in `Probe::ready` (`OnceLock`). The phase thread calls `wait_ready(START_TIMEOUT)` and polls every 20 ms. Then it runs 5 s visible, 45 s hidden and 5 s visible again, as before. The table's visible row now starts at ready.
- **Exit 6 SLOW START** (`EXIT_SLOW_START`, documented in the module doc). If no ready arrives within 60 s, the run ends before any phase. The table says `RESULT: SLOW START (... not a STALL)`, then `SLOW START: no ready report within 60 s`. `report` returns a `Verdict` (`Pass | Stall | SlowStart`): no ready means SlowStart, a run that never showed again means Stall, and a hidden gap over 10 s means Stall. So a STALL now always means a live page went quiet while hidden.
- **Start timeout 60 s, not the 30 s suggested.** In CI run 47179653411 the slow page started about 31.5 s after launch. 30 s would have turned that run into a red SLOW START, even though the page was fine once it ran. 60 s matches the researcher's recipe. The extra time is only spent when a run fails.
- **Watchdog 120 s → 175 s.** That covers the 60 s start timeout plus the 55 s of phases, plus the same ~60 s exit margin as before.
- **Per-report times.** The page sends `performance.now()` with each report (`probe_seen(kind, page: Option<f64>)`). After the table:
  - a `marks (rust ms): ready R, hidden H, shown S, end E` line;
  - one line per kind, `ipc|event|timer (rust/page ms): a/b c/d ...`;
  - `other reports (kind rust/page ms): ready 647/53, visibility-hidden ...`.
  Small page gaps next to large Rust gaps would mean late IPC. Large gaps on both sides would mean a frozen renderer.
- **SUMMARY line:** `SUMMARY <PASS|STALL|SLOW_START> ready_ms <ms|-> hidden_gaps_ms <ipc> <event> <timer>`. The CI loop reads it; the exit code still decides.
- **`--cpu-load`.** At hide, the probe starts one child process per core (`available_parallelism`). Each child is this binary with `--burn 45000`: it spins and then exits on its own, so nothing leaks if the probe dies. The children are killed at show. The table lists `cpu-load N processes`. If a child cannot be spawned, the run exits 3 with `NO LOAD: ...`.
  - I chose separate processes over a PowerShell loop in the CI step, because the load then lines up exactly with the hidden phase, runs on every OS and can be tested locally. Separate processes compete with the WebView2 renderers just as another app would.
  - A child keeps one core fully busy: `--burn 1000` took real 1.088 s, user 0.997 s.
- **Early ends** (not hidden, slow start, no load) share one `abort: Option<(code, line)>`, which replaces round 1's `not_hidden`. The `NOT HIDDEN: <why>` line is unchanged.
- **Kept:** the `is_visible() == Ok(false)` check (exit 4), the self-test exit 1, sorted gap maths with `saturating_sub`, watchdog exit 2 (it now waits 175 s), temp cleanup on every path, exit 5 early end and exit 64 usage (`--bogus` and `--burn x` both exit 64 locally).

## CI (native job)
- The macOS default, throttling-disabled and self-test steps are unchanged. Only the default step's comment now also mentions exit 6.
- New step, **every native run, Windows:** `hidden-window IPC probe under CPU load, Windows`, `cargo run ... -- --cpu-load`, timeout 6 min. It must PASS.
- New step, **Windows, `workflow_dispatch` (platforms=all) only:** `hidden-window IPC probe x10, Windows`.
  - It runs `cargo build` (a no-op after the earlier steps), then runs `target/debug/examples/hidden_ipc_probe.exe` 10 times. Nothing is rebuilt between runs.
  - Each run's full output goes in a collapsible `::group::`, followed by one line: `run i: exit c, RESULT, ready at R ms, hidden gaps ipc/event/timer a/b/c ms`.
  - It ends with `N/10 PASS, worst hidden gaps ipc/event/timer a/b/c ms, slowest ready R ms, exit codes: ...`.
  - All 10 runs always execute. The step fails with `::error::` unless all 10 exit 0. Timeout 30 min, since the worst case is 10 x 175 s.
- Both steps run under the same condition as the self-test step: `!cancelled() && steps.probe-default.outcome != 'skipped'`.
- **Timing:** each run takes about 56 s locally (CI logs showed ~55 s plus start-up), so the loop is about 10 min. I put it on dispatch only, not on every push to main. Pushes already run the default probe, the self-test and the CPU-load run on Windows, about 3 min. 10 extra minutes on every main push would add runner time but no new information once the x10 evidence exists. The `native` job is not in the `gates` needs, so it never blocks merges either way. To run the loop on every push too, drop the `github.event_name == 'workflow_dispatch' &&` term from its `if`.
- **Checked locally:**
  - The loop body was extracted from ci.yml with PyYAML and run under `bash --noprofile --norc -eo pipefail`, which is GitHub's bash invocation.
  - With a stand-in binary: 10 passes give `10/10 PASS ...` and step exit 0. A mix of exit codes (PASS, STALL 1, SLOW_START 6, crash 101) gives `7/10 PASS ... exit codes: 0 1 0 0 6 0 101 0 0 0`, the `::error::` line and step exit 1. A missing binary (exit 126) gives 0/10 and exit 1.
  - With the real Linux binary for 1 run: `1/1 PASS, worst hidden gaps ipc/event/timer 3006/2002/2001 ms, slowest ready 893 ms, exit codes: 0`.
  - The Windows-only parts (git-bash, `.exe` path, WebView2) run only on the master's `platforms=all` push.

## Red, green, revert
Command: `cargo test -p jade-app --example hidden_ipc_probe`. Red commit `e87c8a51` holds scaffolding that keeps the old behaviour: `Report` struct, `Verdict` with the old two-way logic, and a `wait_ready` that returns `Some(0)`, i.e. "visible from launch". On it, 5 new tests failed on assertions and the 4 round-1 tests passed (`4 passed; 5 failed`).

| Test | Red on `e87c8a51` | Green | Revert only its fix |
|---|---|---|---|
| `reveals_bug_a_page_that_never_got_ready_is_a_stall`: no ready, no phases → `SlowStart`, code 6, `RESULT: SLOW START` | `left: Stall right: SlowStart` | ok | SLOW START branch off (`if false`): `left: Stall right: SlowStart` |
| `reveals_bug_the_visible_phase_starts_before_the_page_is_ready`: `wait_ready(200 ms)` is `None` without ready (and takes ≥ 200 ms), `Some(1234)` with it | `left: Some(0) right: None` | ok | `return Some(0);` at the top of `wait_ready`: `left: Some(0) right: None` |
| `reveals_bug_report_has_no_per_report_times`: line `timer (rust/page ms): 6000/5950 7001/6951` and `ready 1200/150` | assertion failed | ok | timeline loop over `[]`: assertion failed |
| `reveals_bug_report_has_no_summary_line`: the whole line `SUMMARY PASS ready_ms 0 hidden_gaps_ms 3000 2000 1000` | assertion failed | ok | `"SUMMARY "` → `"NOSUMMARY "`: assertion failed |
| `a_live_page_that_goes_quiet_while_hidden_is_a_stall`: ready at 1 s, silence while hidden → `Stall` and a line starting `SUMMARY STALL ready_ms 1000 hidden_gaps_ms 45000 ` | failed on the SUMMARY assertion only (the verdict part is a guard and was green on the old code too) | ok | `NOSUMMARY`: assertion failed |

- **A test I got wrong, then fixed:** the first version of the summary tests used `contains("SUMMARY ...")`. With the `NOSUMMARY` mutation it **stayed green**, because "NOSUMMARY PASS ..." contains the substring. The tests now match whole lines (`lines().any(|l| l == ...)` or `starts_with`), which is what the CI's `grep '^SUMMARY '` needs. Re-running all four reverts: each went red (A, B and C on their own test; D on both summary tests). After restoring: `9 passed`.
- The four round-1 tests are unchanged apart from types: the helper now builds `Report`s with `ready: OnceLock::from(0)`, and the watchdog test asserts `verdict == Verdict::Stall` where it used to assert `stalled`.
- **Not unit-tested, because they need a real window:** the phase thread waiting for ready, the slow-start exit path and `--cpu-load`. The local runs below exercise them. I did not drive the exit-6 path end to end with a real page that never gets ready; it was checked through `report` and `wait_ready` only.

## Local outputs (Linux, WebKitGTK 2.54.3, final code)
`hidden_ipc_probe` (plain): **exit 0 after 56 s**
```text
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall false, cpu-load false
marks (rust ms): ready 647, hidden 5666, shown 50666, end 55667 (start timeout 60 s)
| visible | 5019 | 1 | 2 | 5 | 3003 / 1997 / 1007 |
| hidden | 45000 | 15 | 23 | 25 | 3008 / 2009 / 2007 |
| visible again | 5001 | 2 | 2 | 5 | 3002 / 2000 / 1005 |
ipc (rust/page ms): 3650/3063 6666/6065 9668/9081 12672/12084 ... 51717/51130 54719/54132
other reports (kind rust/page ms): ready 647/53, visibility-hidden 5673/5085, visibility-visible 50688/50096
page saw hidden: yes (linux, visibilitychange; informational)
RESULT: PASS
SUMMARY PASS ready_ms 647 hidden_gaps_ms 3008 2009 2007
```
`--self-test-stall`: **exit 1 after 55 s**
```text
marks (rust ms): ready 429, hidden 5437, shown 50437, end 55438 (start timeout 60 s)
| hidden | 45000 | 4 | 0 | 25 | 12009 / 45000 / 2004 |
ipc (rust/page ms): 3431/3015 6433/6017 18442/18020 30450/30030 42455/42039 54463/54047
RESULT: STALL (an IPC or event gap over 10 s while hidden)
SUMMARY STALL ready_ms 429 hidden_gaps_ms 12009 45000 2004
```
`--cpu-load`: **exit 0 after 57 s**
```text
hidden_ipc_probe, linux, webview 2.54.3, throttling default, self-test-stall false, cpu-load true
marks (rust ms): ready 948, hidden 5965, shown 51032, end 56033 (start timeout 60 s)
| hidden | 45067 | 15 | 23 | 25 | 3021 / 2010 / 2008 |
other reports (kind rust/page ms): ready 948/19, visibility-hidden 5968/5048, cpu-load 8 processes 5975/-, visibility-visible 51035/50114
RESULT: PASS
SUMMARY PASS ready_ms 948 hidden_gaps_ms 3021 2010 2008
```
- The page started 0.4 to 0.9 s after launch.
- The Rust-to-page offset is steady within each run (about 590 ms plain, 920 ms cpu-load). That is the page clock's origin, not IPC delay.
- Linux timers drop to 2 s while hidden, as in round 1.
- After the runs, no `jade-hidden-ipc-probe-*` folder and no `--burn` process were left.

## Decisions and assumptions
- Start timeout 60 s and watchdog 175 s (see above).
- The CPU load comes from in-binary child processes, not a PowerShell loop (see above).
- **Inferred:** one busy process per logical core at normal priority is enough load to show the renderer priority / EcoQoS effect if it exists on the runner. A heavier load (2x cores, or above-normal priority) is a one-line change if the master wants it.
- The ready poll uses 20 ms steps (`READY_POLL`), so the visible phase may start up to 20 ms after the ready report. The table measures the visible phase from the ready report's own receipt time.
- The x10 loop's "worst" figures include any failing run. That is on purpose: the step fails anyway, and the worst gap points at that run.

## Gates
- `cargo test -p jade-app --example hidden_ipc_probe`: 9 passed.
- `cargo clippy -p jade-app --example hidden_ipc_probe --profile test -- -D warnings` and the same without `--profile test`: clean.
- `just check-fast`: PASS (301 passed, 2 skipped). nextest now also runs the example's tests (`jade-app::example/hidden_ipc_probe`), because round 1's CCR landed with the merge (`app/src-tauri/Cargo.toml:35-37`, `[[example]] name = "hidden_ipc_probe"`, `test = true`, in `601f2fcf`).
- `tools/gates/run.sh --level quick --paths "app/src-tauri/examples/hidden_ipc_probe.rs .github/workflows/ci.yml"`: `G0 PASS`, `G1 PASS`, `G8 PASS`, `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (21s)`. `--paths a b` as two arguments is refused (`unknown argument`); the paths must be one space-separated string.

## Follow-ups
- For the master: push a ci/ branch and run `platforms=all`. The Windows job should show the default, self-test (exit 1), `--cpu-load` and the x10 summary line. If all are PASS, A-WIN-CLOSE-SYNC-ON switches -b on for Windows.
- -b itself: keep `IsVisible` true. Never use the webview-level hide, `TrySuspend` or `MemoryUsageTargetLevel=Low` during the 45 s (owner answer).
