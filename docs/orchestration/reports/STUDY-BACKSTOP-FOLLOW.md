# Report STUDY-BACKSTOP-FOLLOW — not-at-top backstop and custom-script follow-ups
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-BACKSTOP-FOLLOW · **Head:** see `git log -1` (code at f44b845b, report/notes commit on top) · **Base:** main@de3a45b6
**Status:** DONE (one cross-path edit requested: the e2e spec, see Requests)

## Summary
- Item 1: the not-at-top backstop restarts once per refusal streak (`backstopArmed` + private `restart()`); a second refusal in a row shows the error. A successful answer or the user's `start()` re-arms it.
- Item 2: a refused answer, and the answers queued after it, leave `history` (trimmed to the length before that answer).
- Item 4: the sandbox frame tags its own failures `retry: true` (run/boot timeout, Worker construction throw, `onerror` before ready, protocol); the host copies only `retry === true` and tags reset/watchdog itself; `attempt()` rejects on the tag, not on the error text; the retry warning fires once per script text.
- Item 5 + Q3: `customize` waits only for loads newer than the applied one (`pending` Map), each capped at 5 s (`{ loadTimeoutMs }`, injectable); a timeout rejects (not cached, retried next showing) and the late text still applies.
- live.ts: `refetchOnMount: false`. Item 6: api.ts uses the shared `call` (ipc/queries), `CommandError` kept.
- Item 3 split to STUDY-BACKSTOP-FOLLOW-b (master Q1); not built.
- Evidence: `vitest run src/features/study` 228/228 pass; every fix revert-checked red (12 cases, below); tsc and eslint clean on src/features/study.
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (184s)` (G0 app rename PASS, G1 vitest 341 PASS, G8 brand clean PASS).
- e2e `custom-scheduling.security.spec.ts` run alone: 3 pass, 2 fail only because they assert the exact old reply `{ ok: false, error: "timeout" }`; the real browser now returns `{ ok: false, error: "timeout", retry: true }` (confirms the frame tagging for run timeout and start-up hang). Needs a 2-line edit outside my paths (Requests).

## Tests added
| Test / suite | What it proves | Revert-red |
|---|---|---|
| session.test "a second refusal in a row shows the error screen…" (1) | one restart per streak | RED with `if (true)` |
| session.test "a successful answer, or a retry, re-arms the restart" (1b) | success and `start()` re-arm | RED without either re-arm |
| session.test "a refused answer, and the answers queued after it, leave the session history" (2) | history trim | RED without the trim |
| runner.test "sandbox frame retry tags" (4a, 6 cases, real frame script in node:vm with a fake Worker) | frame tags its own failures, never a script's | RED untagged |
| runner.test "iframe sandbox host" (4b, jsdom MessageEvents) | host copies only `retry === true`; reset is tagged | RED both |
| runner.test "a script that throws Error('timeout') is a broken script…" + updated "attempt rejects when the run ended in %s" (4c) | tag, not text | RED with text matching |
| runner.test "warns about a run worth retrying once per script…" | warning at most once per script text | RED without the guard |
| index.test "customize does not wait for an older load once a newer one applied" (5) | superseded hung read doesn't block | RED waiting all |
| index.test "a load that hangs past the timeout rejects customize; a late answer still applies" (Q3) | 5 s cap, late apply | RED without the throw |
| live.test "a remount after an invalidation made while unmounted does not fire, later ones do" | refetchOnMount:false | RED without it |
| api.test "%s errors reject with CommandError" (6) | every api read keeps the kind | passes on base too (refactor guard) |

## Decisions & assumptions
Owner answers applied: A-CUSTOM-SCRIPT-LIVE (script stays live; the timeout/late-apply keeps that), "all" row.
Skills loaded: ponytail, tdd, verification-before-completion, vitest-v4, react-best-practices (the last three loaded late, before the report; they changed nothing).
1. Existing tests updated to the new contract (not weakened): runner.test/index.test "timeout"/"reset" fakes now carry `retry: true`, the frame tag being the new signal; StudyScreen.custom-script.test two `[1, 2]` run-order asserts now sort (the order is microtask timing; the new waiting loop changes it; the same file already sorts at line 156).
2. api.ts uses `call` rather than `unwrap`: the shared `unwrap`'s conditional type distributes over the result union and doesn't type-check (`tsc` errors). Same behaviour, throws `CommandError`.
3. History is trimmed on every not-at-top refusal, also when the backstop is disarmed and the error shows (nothing was written either way).
4. Known gap: when the FIRST script read times out, cards shown before it arrives cache "no script" (`null`) once the timed-out wait is over and no load is pending; later cards get the script, but those already cached keep the core's states until restart or a config change. Not covered by the plan; small, logged here.
5. A worker that never starts (including a script syntax error) is retried on each showing, accepted by the master; warns once per script.

## Requests to master
- Cross-path edits needed: `app/e2e/custom-scheduling.security.spec.ts` lines 143 and 154: `expect(reply).toEqual({ ok: false, error: "timeout" });` → `expect(reply).toEqual({ ok: false, error: "timeout", retry: true });` (the observed reply in the failure diff is exactly this). Not edited: outside my owned paths.
- Follow-ups: STUDY-BACKSTOP-FOLLOW-b (item 3, on `QueuedCard.answerable`). Optionally the first-load gap (decision 4).

## Risks noticed
- The e2e spec fails on main until the edit above is applied (CI runs Playwright after merge).

## Screenshots (UI steps)
None: nothing visual changed.
