# LEARN-FETCH-LIMIT: plan (agent a8e59a08426187220 phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN LEARN-FETCH-LIMIT

Read-only turn: no branch, no edit, no build or test run. Skills loaded: red-green-proof, domain-modeling.

**Status of claims (red-green-proof labels)**
- Anki ignores `fetch_limit` when `intraday_learning_only` is true: **Proven** by reading `tools/parity/anki-ref`.
- Our code truncates in that case: **Proven** by reading `session.rs`.
- The red run itself: **Unknown** until the build phase.
- The installed Anki package: **Proven** present, version 26.9.4, at `/usr/lib/python3.14/site-packages/anki`. Its `scheduler/v3.py:48-57` exposes `get_queued_cards(*, fetch_limit, intraday_learning_only)`. The generator can therefore reach the flag, and no network is needed.

**1. Where Anki applies a limit to intraday learning, and where we differ**
Anki, `tools/parity/anki-ref/rslib/src/scheduler/queue/mod.rs:90-137`, `get_queued_cards`:
- Lines 97-104:
  ```
  let entries: Vec<_> = if intraday_learning_only {
      queues.intraday_now_iter().chain(queues.intraday_ahead_iter()).map(Into::into).collect()   // 98-102, no take()
  } else {
      queues.iter().take(fetch_limit).collect()                                                   // 104
  };
  ```
- The limit applies only to the whole queue, in the order now, main, ahead (`iter()`, `mod.rs:155-160`).
- With `intraday_learning_only` there is no limit at all. The result is every "now" entry followed by every "ahead" entry, and no main-queue entries.
- Nothing else in rslib reads `fetch_limit`. The other hits are `service/mod.rs:246` (pass-through) and two test calls.
- The queue is not bounded at gather time either. `gather_intraday_learning_cards` (`builder/gathering.rs:23-32`) pushes every intraday card of the active decks, so no limit is ever applied to them.

Ours, `crates/core/src/scheduler/queue/session.rs:285-337`, `get_queued_cards_inner`:
- Lines 303-318 build the same order. Now entries come first. Main entries are added only when `!intraday_learning_only` (309-311). Ahead entries come last.
- **Line 319, `order.truncate(limit);`, is unconditional.** This is the only difference.
- `limit` is computed at line 300.
- `mod.rs:143-166` has two thin public wrappers that pass the arguments through. They are unaffected.
- Counts, `ensure_queues` and the all-zero cutoff refresh run before line 299 (`refreshed_counts`, `session.rs:138`, called at 280). They are unaffected.

Nothing in the app sets the flag. The app passes `false` (`mock-scenario.test.ts:12`, and `session.ts` calls `queuedCards(fetchLimit)`). Only the IPC contract `study_queued_cards` exposes it, and the one test that passes `true` uses limit 10 with a single card.

**2. Red test first**
Unit test, in `crates/core/src/scheduler/queue/session_tests.rs`, in the LEARN-QUEUE-PARITY block. Name: `intraday_only_ignores_the_fetch_limit` (cites `mod.rs:97-102`).
- Setup: `Fx::new(1, 0)`, so one new card sits in main. Add 5 intraday learning cards with `add_learning_cards`: three due now (dues -30, -20, -10), one ahead at +500, one past the window at +2000. All use `reps >= 1`.
- Asserts:
  - `get_queued_cards(2, true)` returns exactly the four now and ahead cards, in order, with no new card.
  - `get_queued_cards(0, true)` returns the same four.
  - `get_queued_cards(2, false)` still returns 2 cards (the non-intraday path stays truncated). This is a guard. It is green before and after.
  - Counts equal those of an unlimited call.
- Today: the first assert fails with 2 cards where 4 are expected. This is the red run I will record.

Real-Anki fixture. Yes, `learning_session.json` can take new scenarios.
- Generator, `tools/parity/generate.py` `learning_session` kind only:
  - `_ls_fetch` gains optional `limit=100` and `intraday_only=False`.
  - The fetch op becomes `("fetch", at, limit, intraday_only)`. The existing ops keep their 2-tuple form, so the 12 existing scenarios do not change.
  - Append, at the END of `LS_SCENARIOS` so order and bytes of the old ones hold, scenarios such as `intraday_only_ignores_fetch_limit`. Cards: one new, three now, one ahead, one beyond the window. Ops: `fetch(limit 2, intraday_only)`, `fetch(limit 0, intraday_only)`, `fetch(limit 2, all)`.
- Replay, `crates/testkit/tests/parity/queues.rs::learning_session`: read `op[2]`/`op[3]` with defaults (`100` / `false`) and call `get_queued_cards(limit, only)`. It is the same function, the same `report.finish("learning_session")` and the same registration in `main.rs`. The registration and summary line already exist (`REPLAYED n/n` is written in `support.rs:91-107`). This is a new scenario in an existing kind, not a new fixture file, so the CSV-GUID-PARITY failure mode (a fixture with no replay and no G2 line) does not apply. The merge gate's "12 kinds" count stays 12. The scenario count goes 12 to about 14, and no gate or doc hard-codes it except the lines I will update (`docs/OPEN_QUESTIONS.md:113` and `tools/parity/README.md:37`).
- Regeneration, per `tools/parity/README.md`: `ANKI_TEST_MODE=1 python3 -I tools/parity/generate.py crates/testkit/fixtures/parity learning_session`. There is no `.venv` in the repo; the system `anki` 26.9.4 is importable, as LEARN-QUEUE-PARITY found. It needs wall-clock seconds, about 40 s, on a quiet machine.
- Checks after regeneration: run it twice and `cmp` the outputs (byte-identical), and diff the old 12 scenarios against the committed fixture (must be unchanged).
- Real-Anki revert-red: put the unconditional `truncate` back and run the parity replay. It must report `learning_session: 2 of N scenarios differ`.

**3. Effects on counts, other queues, and performance**
- Counts: none. Counts are computed before the order is built and are returned unchanged.
- `fetch_limit` for the other queues: unchanged. Non-intraday-only calls still `truncate(limit)` on now, main, ahead, exactly like Anki line 104. Main-queue fetching (limit 1 or 3 in the app) is untouched.
- Performance: Anki has no bound on this path. The result size equals the number of intraday cards with `due <= cutoff + learn_ahead` in the current scope (default window 20 min). Each result card costs one `get_card`, one `get_scheduling_states` and one `answer_button_intervals_secs`, which is the same per-card cost as any fetched card.
  - A very large learning queue (for example thousands of cards) makes the call proportional to that size. Counts and `current_counts` already scan the whole queue on every call, so the asymptotics do not change.
  - Nothing in the app calls this path today, so there is no UX exposure.
  - In the build phase I will time a one-off fetch of about 5,000 learning cards and put the number in the report. I do not plan a bench.
  - Not proposing a cap. A cap would be a deliberate difference from Anki, and the owner chose "Match Anki fully". If you want a cap anyway, that is a master decision and would be recorded as an intentional departure.

**4. Existing tests that pin the truncating behaviour**
None. I searched `get_queued_cards[_in](...true)` across `crates` and `app/src-tauri`:
- The only caller passing `true` is `session_tests.rs:266`, in `presentation_order_now_main_ahead_and_intraday_only`. It uses limit 10 with one learning card, so it passes before and after the fix and is not touched.
- Every parity replay call uses `false`.
- No test is re-pinned, skipped, deleted or weakened.

Before and after: nothing changes in existing tests. The new assertions only add the cases above.

**Files**
- `crates/core/src/scheduler/queue/session.rs` (fix, about 4 lines): skip `order.truncate(limit)` when `intraday_learning_only`. Move the `limit` computation to where it is used.
- `crates/core/src/scheduler/queue/mod.rs`: doc comment only on `get_queued_cards` and `get_queued_cards_in`, saying "`fetch_limit` is ignored when `intraday_learning_only` (Anki `queue/mod.rs:97-102`)". No signature change, so G5 is unaffected.
- `crates/core/src/scheduler/queue/session_tests.rs`: the red test above.
- `tools/parity/generate.py` (`learning_session` kind only), `tools/parity/README.md` (line 37 scenario count and text), `crates/testkit/fixtures/parity/learning_session.json` (regenerated), `crates/testkit/tests/parity/queues.rs` (replay reads the optional limit and flag).
- `docs/ANKI_ANALYSIS.md` §9.5: one sentence, "`intraday_learning_only` returns all now and ahead entries and ignores `fetch_limit`" (CLAUDE.md rule: update the doc with what we learned).
- `docs/OPEN_QUESTIONS.md`: change the LEARN-QUEUE-PARITY "Still different" item to "fixed in LEARN-FETCH-LIMIT", and update the "12 scenarios" mention.
- Report `docs/orchestration/reports/LEARN-FETCH-LIMIT.md` and `docs/orchestration/notes/scheduler.md`.

**Tests first and red-green-red protocol**
1. Commit the unit test and the fixture scenarios on the unfixed code. The unit test must fail with the 2-versus-4 assert, and the parity replay must report the scenario mismatch. Record both outputs.
2. Apply the fix. The same commands go green.
3. Restore `truncate(limit)` unconditionally and confirm both go red again. Then restore the fix.
4. Run `just parity`, `cargo test -p athena-core --lib scheduler::queue`, `just check-fast`, and the quick gate on touched paths.

**Approach**
- A one-condition change: apply `truncate` only when `!intraday_learning_only`. The "now then ahead, no main" order is already correct and was verified against Anki by LEARN-QUEUE-PARITY.
- The parity fixture is the referee. The new scenarios record what real Anki returns for `intraday_learning_only` with limits 2 and 0.
- The "limit 2, all" scenario is a guard that Anki's non-intraday path still truncates.

**Owner answers applied**
- A-ANKI-REF: the Anki source was read in `tools/parity/anki-ref` with paths and lines quoted. The installed Anki package is used only to generate the fixture, as before.
- Owner's "Match Anki fully" choice on the learning queue (LEARN-QUEUE-PARITY entry in `docs/OPEN_QUESTIONS.md`): applied. No cap and no deliberate departure.
- A-NAME-JADE: no user-visible text is touched. Internal names stay `athena-*`.

**Contracts/CCRs, cross-path needs, dependencies**
- No contract or signature change; the IPC contract `study_queued_cards` is unchanged. No CCR.
- No new dependency.
- Cross-path edits beyond `scheduler/` (the same grant LEARN-QUEUE-PARITY had), listed for your approval:
  - `crates/core/src/scheduler/queue/{session,session_tests,mod}.rs`
  - `tools/parity/generate.py` (the `learning_session` kind only)
  - `tools/parity/README.md`
  - `crates/testkit/fixtures/parity/learning_session.json`
  - `crates/testkit/tests/parity/queues.rs`
  - `docs/ANKI_ANALYSIS.md` §9.5
  - `docs/OPEN_QUESTIONS.md`
- `main.rs` needs no change this time.

**Risks and questions for the master**
1. Regenerating `learning_session.json` needs about 40 s of wall time on a quiet machine, with up to 30 retries per scenario if a second boundary is crossed. Please make sure no heavy build runs concurrently, or the generator may need several tries.
2. If the old 12 scenarios do not come back byte-identical, I will stop and report rather than commit a changed fixture. Anki's output is deterministic by design, so I expect identical output.
3. Question: should the doc comment on the two public wrappers in `mod.rs` count as a public-API touch for G5? I believe not, since `public-api.txt` records signatures only, but tell me if you want the comment kept out.

**Size**
About 150 changed lines: fix about 5, unit test about 50, generator about 40, replay about 12, docs about 15, plus the regenerated fixture JSON (a few hundred generated lines that are not hand-written). Far under 600, so no split.

## Master's answers (PLAN-OK, 2026-11-30)
Checked myself: anki-ref `rslib/src/scheduler/queue/mod.rs:97-104` has no `take()` on the intraday-only branch; our `session.rs:319` truncates unconditionally.
1. Approved as planned. No cap: the owner chose "Match Anki fully".
2. Grants: the files listed under "Cross-path edits", except `docs/OPEN_QUESTIONS.md`: put the paste-ready wording in the report and the master applies it at integration. `docs/ANKI_ANALYSIS.md` §9.5 is yours to edit.
3. The doc comments on the two wrappers are fine; G5 records signatures only.
4. Fixture regeneration needs a quiet machine. Do everything else first; then, if `uptime` shows a 1-minute load above 3, end the turn with "PARTIAL: QUIET SLOT NEEDED" (about 3 minutes) and wait for "quiet slot: go". If the 12 old scenarios do not come back byte-identical, stop and report.
5. The one-off 5,000-card timing goes in the report as a number with `date -u` and `uptime`; no bench is added.
6. Build: fresh agent, effort high, skills red-green-proof and domain-modeling.
