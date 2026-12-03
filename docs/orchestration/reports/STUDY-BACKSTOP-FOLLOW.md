# Report STUDY-BACKSTOP-FOLLOW — not-at-top backstop and custom-script follow-ups
**Agent:** ui-study · **Branch:** agent/ui-study/STUDY-BACKSTOP-FOLLOW-r1 (round 0 on agent/ui-study/STUDY-BACKSTOP-FOLLOW) · **Head:** see `git log -1` · **Base:** agent/ui-study/STUDY-BACKSTOP-FOLLOW@377a8c84 (round 0: main@de3a45b6)
**Status:** DONE (round 0 + fix round 1; see Revision 1)

## Summary (round 0 + r1)
- r1 Must 1: the frame rebuilds every worker reply from known fields (`{ok:true,states,customData}` / `{ok:false,error}`), so a user script calling the prelude's `__post` can no longer forge `retry: true`. A non-ready post before ready is the script's `{ok:false,error:"protocol"}`, untagged.
- r1 Must 2: a load stays in `pending` until it settles, also past its 5 s timeout, so `customize` keeps rejecting (no caching) until then. Covers the first load (no `null` cached) and the Undo/backstop restart refresh (no old-script result cached); closes round 0's known gap (decision 4).
- r1 Should 3: a successful answer re-arms the backstop only when it belongs to the current generation.
- r1 Should 4: a script that fails to compile (an ErrorEvent before ready) is the script's own error: untagged, cached per card like a throw. Start-up hangs, Worker construction throws and a worker script that fails to load (a plain Event) stay tagged. Doc comment updated.
- r1 Should 5/6, Nit: `warnedRetry` doc states repeat run timeouts/resets of the same text are silent; a load timeout warns once per read (`warn` option); `LOAD_TIMEOUT_MS` moved above the JSDoc. runner.ts:152: a rejected `sandbox.run` is now tagged retry (host's fault), 1 line.
- e2e spec (granted): lines 143/154 now expect `retry: true`; 2 new cases (forged retry, compile error). Chromium, whole spec: **7 passed**.
- Evidence: `vitest run src/features/study` **239/239** pass; every r1 fix revert-checked red (7 checks, Revision 1); tsc clean; eslint and prettier clean on the changed files.
- Quick gates (r1): `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (164s)` (G1 vitest 341 PASS).

## Summary (round 0, as reported)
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

## Revision 1 (review a5a130a4a7b0eac82)
Branch `agent/ui-study/STUDY-BACKSTOP-FOLLOW-r1` from 377a8c84. Owner answers: A-CUSTOM-SCRIPT-LIVE, "all" row. Skills loaded first this time: tdd, red-green-proof, vitest-v4, react-best-practices, ponytail, verification-before-completion.

| Finding | Fix | Red test (behavioural) | Revert-red |
|---|---|---|---|
| Must 1: script forges `retry: true` through `__post` | sandbox-source.ts: after start, `finish(d.ok === true ? {ok,states,customData} : {ok:false,error})`, `error` a string or `"error"`; never forwards `retry` or extra fields | runner.test "rebuilds the worker's reply %j from known fields only" (4 cases: forged retry, ok+retry+extra, non-string error, null), real frame script in node:vm; e2e "a script cannot forge the sandbox's retry tag @security" (`__post({ok:false,error:"forged",retry:true}); await new Promise(() => {})` → `{ok:false,error:"forged"}`) | Proven: 4 vitest cases RED on the round-0 frame (`+ "retry": true`); e2e RED on the round-0 frame in Chromium (`+   "retry": true,`) |
| Must 2: caching window after a load timeout | index.ts: a load leaves `pending` only when `done` settles (`void done.finally(() => pending.delete(mine))`), not when its cap fires; its capped promise stays `"timeout"`, so every customize rejects at once until it settles | index.test "after a load timed out but before it settles": "first load: customize rejects rather than caching 'no script'", "restart refresh: customize rejects rather than caching the old script's result"; guard "a late read that fails keeps the current script" | Proven: both RED with the delete back in the cap's `finally` (`expected null to be 'rejected'`, `expected { states: … } to be 'rejected'`) |
| Should 3: old-generation answer re-arms the backstop | session.ts: `if (gen === this.generation) this.backstopArmed = true` | session.test "an answer from before a restart that succeeds late does not re-arm the restart" (answer in flight → `start()` → refusal restarts → old answer lands → refusal again ⇒ error) | Proven: RED on the old line (`expected 'question' to be 'error'`) |
| Should 4: compile error tagged retry | sandbox-source.ts `onerror`: an ErrorEvent (`typeof e.message === "string"`) is the script's own error, before or after ready; only a plain Event (the worker script failed to load) is `retry`. Doc comment rewritten | runner.test "does not tag retry when the script fails to compile"; e2e "a script that fails to compile is its own error, not a retry" (`"("` → `{ok:false,error:~"SyntaxError"}`) | Proven: vitest RED on the Must-1-only frame; e2e RED on the round-0 frame (`+ "retry": true`) |
| (same class as Must 1) escaped script posts before ready | a non-ready message before ready → `{ok:false,error:"protocol"}`, untagged (only user code can post then) | runner.test "does not tag retry when an escaped script posts before ready" | Proven: RED on the Must-1-only frame |
| Should 5 | `warnedRetry` doc: once per script text, repeat run timeouts/resets of the same text silent | doc only | n/a |
| Should 6: load timeout silent | index.ts: the cap's timer calls `warn(...)` (new `warn` option, default `console.warn`); fires once per read however many cards wait | index.test "warns once per timed-out read, however many cards wait on it" | Proven: RED without the call (`called once, but got 0 times`) |
| Nit | `LOAD_TIMEOUT_MS` moved above `scriptCustomizer`'s JSDoc | n/a | n/a |
| runner.ts:152 (pre-existing) | 1 line: a rejected `sandbox.run` → `{ok:false,error,retry:true}` (host's fault) | runner.test "attempt rejects when the sandbox itself fails (run rejects)" | Proven: RED on HEAD (`promise resolved "null" instead of rejecting`) |
| e2e lines 143/154 | `toEqual({ ok: false, error: "timeout", retry: true })` | — | spec passes |

### Decisions & assumptions (r1)
6. Existing round-0 frame tests changed to the r1 decisions (not weakened): "tags retry when the worker fails to load" now feeds a plain Event without `message` (a real load failure) instead of an ErrorEvent "SyntaxError" (now untagged by Should 4); "tags retry when the worker breaks the protocol" moved to "does not tag retry when an escaped script posts before ready" (asserts the exact untagged reply). The two "does not tag … after start" cases are unchanged (renamed with "after start").
7. Should 4 approach: no pre-check in the frame (its CSP has no `'unsafe-eval'`, so `new Function` would throw for every script). The ErrorEvent vs plain Event split follows the HTML spec (a script error reports an ErrorEvent to the Worker object; a failed fetch fires a plain `error` Event). Real Chromium confirms the compile-error side (the e2e reply's error contains "SyntaxError"); the load-failure side is only unit-tested (I found no way to make Chromium fail a blob fetch in the spec).
8. "Warn once" for a compile error: it is now cached per card like a throw, so it warns once per card (not per showing). I did not add a once-per-script warning for it; ask if you want one.
9. Must 2 trade-off: a read that never answers keeps every card on the core's states (rejected, never cached) until a newer refresh applies (an older load is never waited for once a newer one applied). That is the invariant the review preferred ("never cached from a load that hasn't settled"). The warning makes it visible.
10. Round-0 decision 4 (first-load gap) and decision 5 (syntax error retried each showing) are superseded by Must 2 and Should 4.
11. Bash guard refusals this round: `git show HEAD:… > file` chained with other commands, and a `python3 - <<EOF` edit, were refused as too complex to verify. Did as told: plain separate commands (`cp` to scratchpad, `git checkout HEAD -- <file>` alone, `cp` back) and the Edit tool.

### Requests (r1)
None. The e2e spec edit requested in round 0 is applied (path granted this round).

### Gates (r1)
`tools/gates/run.sh --level quick --paths "<the 8 changed files>"` (exit 0):
```
G0 PASS — app rename (102s)
G1 PASS — vitest 341 (57s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (5s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (164s)
```
- `pnpm exec vitest run src/features/study`: 21 files, **239/239** passed.
- `pnpm exec tsc --noEmit -p .`: exit 0. `pnpm exec eslint src/features/study e2e/custom-scheduling.security.spec.ts`: exit 0. `prettier --check` same paths: clean (runner.test.ts needed `--write` once).
- `PW_PORT=1497 pnpm exec playwright test e2e/custom-scheduling.security.spec.ts --project=chromium`: **7 passed** (5 existing incl. the two `retry: true` lines, 2 new).
- Commits: bec6c478 (frame/runner + e2e), 737ee0d8 (customizer + session), then this report/notes commit.
