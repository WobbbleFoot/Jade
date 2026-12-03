# Report CUSTOM-SCRIPT-RECONCILE — the custom script on fresh states, newest load/run wins, not-at-top restart
**Agent:** ui-study · **Branch:** agent/ui-study/CUSTOM-SCRIPT-RECONCILE · **Head:** see the last commit on the branch (code commit dcf73704) · **Base:** main@61f9ca87
**Status:** DONE

## Summary
- `reconcile` (session.ts) runs the script on the shown card's fresh states from a queue refresh, and shows the queue head when the shown card has a non-`learning` card ahead of it (the core's new "not at top of queue" refusal, QUEUE-ANSWER-NOT-AT-TOP Q2).
- `runCustomizer`: only the newest run for a card writes or clears its entry (`customizing` holds `{original, run}`; `customGen` removed, since clearing the map on start/recustomize already drops older runs).
- `scriptCustomizer.customize` (custom-scheduling/index.ts): (a) waits for every pending load (`loads = Promise.all([loads, done])`, r1 loop and `applied` kept); (b) uses the new `CustomScheduler.attempt()`; (c) answers `null` after dispose without a read.
- `CustomScheduler.attempt()` (runner.ts): rejects on timeout or reset (the session does not cache it, so the card's next showing retries), resolves `null` on a throw or bad output (cached: it fails the same way for the same states). `customize()` = `attempt().catch(() => null)`.
- Q2 backstop: an answer that fails with InvalidInput "not at top of queue" calls `start()` instead of the error screen. `api.ts` now throws `CommandError` (ipc/queries) so the AppError kind reaches the session.
- "Done when" (approved plan): every item built ✔; each red test seen red on 61f9ca87 and red again with its fix reverted ✔ (table below); Q1 option A (no onStart `.then`) ✔: the StudyScreen Undo test passes unchanged.
- check-fast: OK (9 changed files; eslint, prettier, tsc, vitest related 26 files / 312 tests).
- Quick gates (final code): `G0 PASS — app rename (166s)` · `G1 PASS — vitest 312 (80s)` · `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (12s)` · `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (258s)`.

## Quick gates
Run 1 (before the comment fix): `G0 PASS — app rename (70s)` · `G1 PASS — vitest 312 (53s)` · `G8 FAIL — 'Anki' in user-visible files (not allowlisted) (0s)`: my new comment in session.ts said "(as Anki's)". Reworded to "(reference parity)".
Run 2 (final code, same paths): G0 PASS (166s), G1 PASS vitest 312 (80s), G8 PASS (12s); `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (258s)`. No setup-hook timeout or load flake (load average was about 18).

## Tests added
| Test / suite | What it proves | Red on 61f9ca87 | Red with fix reverted |
|---|---|---|---|
| index.test `customize waits for every pending load: an older load's new text runs when the newer one fails first` | (a) | yes: got v=1 (old script) | revert (a) `loads = done`: red |
| index.test `first load: a refresh that fails first does not make customize answer 'no script'` | (a), first-load variant | yes: got null | revert (a): red |
| index.test `customize after dispose answers null without reading the script` | (c) | yes: load called once | revert (c): red |
| index.test `a script that throws / returns bad output resolves null (the session caches it)` (2 rows) | (b) | yes: rejected | revert (b) (customize rejects on null again): both red; revert attempt-null (attempt rejects on every failure): the throw row red |
| index.test `a run that ended in timeout / reset rejects…` (2 rows; the timeout row is the old test, reset added) | guard: retryable failures stay uncached | passes (guard) | revert attempt-reject (no throw): both red |
| runner.test `attempt rejects when the run ended in timeout / reset` (2 rows) | `attempt` split | yes: no `attempt` | revert attempt-reject: red |
| runner.test `attempt rejects when the watchdog tears a hung sandbox down` | host watchdog timeout rejects | yes | revert attempt-reject: red |
| runner.test `attempt resolves null on a throw / bad output` (2 rows) | `attempt` split | yes: no `attempt` | revert attempt-null: the throw row red (bad output never rejected in any variant; red on base only) |
| session-custom.test `fresh states for the shown card from a queue refresh run the script` | reconcile runs the script on fresh states | yes: customData null | revert "fresh" (no runCustomizer in reconcile): red |
| session-custom.test `an older run of the same card never overwrites a newer one` | newest run wins | yes | revert "newest" (no run guard): red (and 3 CUSTOM-SCRIPT-LIVE stale-script tests, which the guard now also covers); revert "fresh": red |
| session.test `shows the queue head when a refresh puts a new card ahead of the shown card` | reconcile head rule (Q2) | yes: stayed on card 2 | revert "head": red |
| session.test `keeps the shown card when only learning cards are ahead of it` | guard: intraday learning ahead is fine | passes (guard) | n/a (guard) |
| session.test `an answer refused as not at the top of the queue restarts from the head, no error screen` | Q2 backstop | yes: error phase | revert "backstop": red |
| api.test `a refused answer keeps the AppError kind` | api.ts keeps the kind for the backstop | yes: plain Error | revert "api" (`new Error(message)`): red |

Base run: 15 red (13 at first; the two (a) tests passed on base because customize started waiting before the newer refresh began, so it was still waiting on the older load; I moved customize after both refreshes and they went red with the expected values). Revert runs were repeated after the last code edit with the same results.

## Decisions & assumptions
Owner answers applied: A-CUSTOM-SCRIPT-LIVE (the live apply is kept and made correct in the failed-read and fresh-states cases), A-NAME-JADE (G8: no "Anki" in source comments), A-ANKI-REF (quoted rslib `scheduler/queue/mod.rs:175` `invalid_input!("not at top of queue")` from tools/parity/anki-ref), A-P16.01 and A-Q6 (nothing applies).
Skills loaded: react-best-practices, vitest-v4, tdd, ponytail, verification-before-completion.
1. The approved plan file says "Tests 1-10 as planned" but the list itself is not in the plan file, the LOG or QUEUE. I rebuilt it from the LOG PLAN line (00:17Z) and QUEUE scope (a)-(c): the table above. It has more rows than 10 because the it.each rows are counted separately; every planned item has a red test, plus the Q2 backstop test.
2. api.ts (my path, not named in the plan's file list): it threw `new Error(message)`, dropping the AppError kind, so the backstop could never fire with the real IPC. It now throws `CommandError` (same message, `.appError` added). Two lines plus one test.
3. The backstop matches `kind === "InvalidInput"` and the exact message "not at top of queue": the scheduler branch asserts `err.message == "not at top of queue"` (its test at the diff line `assert_eq!(err.message, "not at top of queue")`). If the core ever reworded it, the backstop would stop firing and the answer would go to the error screen as before (no data risk).
4. On the backstop, answers queued after the refused one in the same chain are dropped (start() bumps the generation), as with any answer error today. The refused answer wrote nothing (the core checks before any write).
5. The reconcile rule uses `kind !== "learning"` for every card ahead, including when the shown card is itself an intraday learning card (which the core would accept anywhere). That jumps to the head in a case that would have worked; harmless, and it keeps the rule simple. The backstop covers the opposite gap (a day-learning card in main, kind "learning").
6. `attempt` classifies by the reply's error string: "timeout" and "reset" reject. A script that itself throws `Error("timeout")` is therefore retried like a timeout (comment `shortcut:` in runner.ts). Harmless; a tagged sandbox error would fix it if it ever matters.
7. `loads` keeps a chain of every load for the customizer's lifetime (one link per script refresh: start, Undo, config change). Small; not trimmed on purpose (trimming to null would make the next customize re-read).
8. `customize` no longer checks `disposed` after the wait: `dispose()` clears `scheduler`, so `!scheduler` covers it (ESLint flagged the narrowed `disposed` as always falsy).

## Requests to master
- ANKI_ANALYSIS custom-script row: replace the last clause at merge as the plan says ("a run that timed out or was cut short is retried on the card's next showing; a script that throws or returns bad output is not run again for that card's states"). Matches the code.
- Merge with or before QUEUE-ANSWER-NOT-AT-TOP (as planned). The backstop is inert until that step lands.
- notes/ui-study.md: my branch's copy was 207 lines (main); the record copy has the CUSTOM-SCRIPT-LIVE sections on top. I appended an updated version of those sections plus this step's notes, so take the branch's section "CUSTOM-SCRIPT-LIVE (current state after CUSTOM-SCRIPT-RECONCILE)" in place of the record's two CUSTOM-SCRIPT-LIVE sections. The notes file is now over the ~150-line guide (it was already ~225 on record); pruning older sections is a follow-up I did not do here.

## Risks noticed
- Pre-existing, not this step (master decision): a prefetched `next` card can still be behind a card the rebuild put ahead of it; when the user answers the shown card the session swaps in `next` synchronously, and if that is no longer at the top the core refuses it. The backstop now turns that into a restart instead of an error screen.
- e2e: no spec drives the custom script's failure paths or the not-at-top refusal, so none was run.

## Screenshots (UI steps)
None: no visual change (the restart shows the normal loading → question flow).
