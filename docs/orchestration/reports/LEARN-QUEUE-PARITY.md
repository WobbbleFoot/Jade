# Report LEARN-QUEUE-PARITY — the intraday learning queue matches Anki exactly (fix, RULE)
**Agent:** scheduler · **Branch:** agent/scheduler/LEARN-QUEUE-PARITY · **Head:** see `git log -1` (report commit on top of 5 commits) · **Base:** main@0a116d66 (the worktree already sat on it; no fast-forward needed)
**Status:** DONE

## Summary
- **Learning cutoff.** `CardQueues` gains `learning_cutoff` (Anki `current_learning_cutoff`, `rslib/src/scheduler/queue/mod.rs:37-40`): set at build, moved to the answer time by every answer, moved to the clock when all counts are zero, never moved by time alone. `answered` is now `(CardId, answer time)`; the answer time is the collection clock (`timing.now` in `answer_card_inner`), not the client's `answered_at`.
- **Per answer, in Anki's order** (`mod.rs:216-229`): pop; requeue with the stale cutoff (`learning_cutoff + learn_ahead`); then `learning_cutoff = answer time`. A rolled-back answer (card unchanged) moves nothing.
- **Requeue = `requeue_learning_entry`** (`learning.rs:107-150`): nudge only if `entry.due <= cutoff`, main empty, `next.due >= entry.due` and `next.due + 1 < cutoff` (was `next.due <= cutoff`); insert by `binary_search_by` on `(reps == 0, due)` (was "before the first larger due").
- **Counts and presentation** use the stored cutoff (`learning.rs:33-67`, `mod.rs:186-195`): "now" and "ahead" are filters over the whole queue (were `take_while`/`skip_while` prefixes, wrong for a `(reps == 0, due)` order), with the all-zero refresh to the clock (`refreshed_counts`). Counts stay derived from the queue (not Anki's incremental counters).
- **Real Anki fixture:** `learning_session.json` (12 scenarios, Anki 26.09.4) and its Rust replay `queues.rs::learning_session`. Deterministic: two independent generator runs are byte-identical (`cmp`). Against the pre-fix code the replay fails 10 of 12 scenarios; post-fix 12/12.
- Done-when evidence: red first, then green, then revert-red for each behaviour (below); `just parity` 13/13; `just check-fast` OK; quick gate below.

## Owner answers read (mandatory)
- **A-ANKI-REF** (answers file line 165): Anki's source is `tools/parity/anki-ref/`; read it there and quote path and lines; never fetch it. Applied: every test and comment cites `learning.rs` / `mod.rs` lines from there. The real Anki *package* was used only to generate the fixture (granted).
- **A-Q22** (line 91): negative elapsed time clamps to 0. Not touched (no elapsed-time code changed).
- **A-Q6** (line 59): id/mtime/usn range guard for readers of external data. Not applicable: nothing here reads external data.
- **A-P16.01** (line 110): non-commercial/licences. Nothing added (no dependency).
- **A-NAME-JADE** (line 239): product is Jade, Athena internal. No user-visible string touched.
- Plan answers 1-5 from `plans/LEARN-QUEUE-PARITY.md` (owner: "Match Anki fully (Recommended)") applied as written.
- Skills loaded: red-green-proof, domain-modeling.

## Red / green / revert-red
**Red first** (commit `2ad94a7b`, the new tests and the two rewritten ones on the unchanged code; 10 failed, the other 3 new ones are boundaries where old and Anki agree):

| Test | Red failure on the old code |
|---|---|
| `nudge_does_not_apply_one_second_inside_the_cutoff` | left `[(y, +1199), (x, +1200)]` right `[(x, +60), (y, +1199)]` |
| `nudge_does_not_apply_at_the_cutoff` | left `[(y, +1200), (x, +1201)]` right `[(x, +60), (y, +1200)]` |
| `a_requeue_sees_the_cutoff_before_this_answer` | left `[(y, +1500), (x, +1501)]` right `[(x, +660), (y, +1500)]` |
| `counts_hold_still_while_no_answer_is_made` | left `(1, 1, 0)` right `(1, 0, 0)` |
| `the_learn_ahead_window_is_anchored_at_the_last_answer` | 2 cards fetched, expected 1 |
| `all_zero_counts_refresh_the_cutoff_to_now_once` | left `(0, 2, 0)` right `(0, 1, 0)` |
| `requeue_inserts_by_reps_then_due` | left `[a, z, x]` right `[a, x, z]` |
| `now_and_ahead_are_filters_not_prefixes` | first card New, expected Learning z |
| `counts_update_incrementally_and_learning_is_requeued` (rewritten) | the due learning card was shown before the main card (left `first`, right `second`) |
| `learn_ahead_edge_is_inclusive_to_the_second` (rewritten) | left `(1, 2, 0)` right `(1, 1, 0)` |

Passing on the old code by design (boundaries where old and Anki agree): `nudge_applies_two_seconds_inside_the_cutoff`, `nudge_does_not_apply_past_the_cutoff`, `an_all_zero_fetch_offers_the_card_that_became_due`.

**Green** (commit `5a62b6fa`): `cargo test -p athena-core --lib scheduler::queue` 74 passed.

**Revert-red** (one behaviour at a time, on the fixed code, restored with `git checkout` each time):

| Mutation of the fix | Tests that went red |
|---|---|
| nudge bound back to `next.due <= cutoff` | `nudge_does_not_apply_one_second_inside_the_cutoff`, `nudge_does_not_apply_at_the_cutoff` |
| cutoff moved before the requeue (fresh instead of stale) | `a_requeue_sees_the_cutoff_before_this_answer` |
| cutoff = clock on every count (no stored cutoff) | `all_zero_counts_refresh_the_cutoff_to_now_once`, `counts_hold_still_while_no_answer_is_made`, `counts_update_incrementally_and_learning_is_requeued`, `learn_ahead_edge_is_inclusive_to_the_second`, `the_learn_ahead_window_is_anchored_at_the_last_answer`, `scripted_thirty_answer_session` |
| insert key `(false, due)` instead of `(reps == 0, due)` | `requeue_inserts_by_reps_then_due` |
| "now" as `take_while` instead of `filter` | `now_and_ahead_are_filters_not_prefixes` |

**Real Anki, revert-red** (pre-fix `session.rs/mod.rs/builder.rs/answering.rs` from `2ad94a7b` put back under the new fixture, then restored): `learning_session: 10 of 12 scenarios differ from Anki 26.09.4` (only `nudge_next_due_cutoff_minus2` and `_plus1` agree). With the fix: `learning_session REPLAYED 12/12`.

## The tests that pinned non-Anki behaviour (before / after)
The plan named two; a third (the scripted snapshot) also changed. Nothing removed, skipped or weakened; each now asserts what Anki does.

1. `counts_update_incrementally_and_learning_is_requeued`
   - Before: after Again (due +60) and 61 s of clock, `assert_eq!(f.next().unwrap().card.id, first.card.id)` (the card is "now" by the clock).
   - After (Anki `learning.rs:33-47`, `mod.rs:216-229`): after 61 s the main card `second` still comes first (the card is "ahead" of the cutoff); after answering `second` (cutoff moves to the answer time) `first` comes first.
2. `learn_ahead_edge_is_inclusive_to_the_second`
   - Before: learning cards at +1200 / +1201, counts `(0,1,0)`, `advance_secs(1)`, counts `(0,2,0)`.
   - After: a new card in main too; counts `(1,1,0)` at build and still `(1,1,0)` one second later (time alone doesn't move the cutoff, `builder/mod.rs:196-197`); after answering the new card at +1 s the cutoff is +1 and counts are `(0,2,0)`.
3. `scripted_thirty_answer_session` snapshot (re-pinned, reason in the test's doc comment): answers 19, 20 and 29 changed. c15 (answered Again at +225 s, due +285 s) is not "now" at answer 19 because the cutoff is the previous answer's time (+270 s): c19 (New) comes first, c15 at answer 20. Line 29 follows from the changed order. All other 27 lines and the "queue built once" assertion are unchanged.

Also adapted (not behavioural): the oracle `old_sync_answered_entries` uses the same cutoff rules (scan finds what changed, the pending list gives the answer time); `a_rolled_back_answer_leaves_the_queues_alone` passes `(id, time)` pairs. `several_answers_between_fetches_follow_anki_answer_order` needed no change.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `nudge_applies_two_seconds_inside_the_cutoff`, `..._does_not_apply_one_second_inside_the_cutoff`, `..._at_the_cutoff`, `..._past_the_cutoff` | the nudge boundary `next.due + 1 < cutoff` at C-2, C-1, C, C+1 | ANALYSIS §9.5; `learning.rs:117` |
| `a_requeue_sees_the_cutoff_before_this_answer` | requeue uses the cutoff of the previous answer, then the cutoff moves | §9.5; `mod.rs:223-229` |
| `counts_hold_still_while_no_answer_is_made` | counts follow the cutoff, not the clock; an answer picks up newly due cards | §9.6; `learning.rs:51-67` |
| `the_learn_ahead_window_is_anchored_at_the_last_answer` | presentation uses the same cutoff | §9.5; `learning.rs:41-47` |
| `all_zero_counts_refresh_the_cutoff_to_now_once`, `an_all_zero_fetch_offers_the_card_that_became_due` | the all-zero refresh, once, on counts and on fetch | §9.6; `mod.rs:186-195` |
| `requeue_inserts_by_reps_then_due` | insert position by `(reps == 0, due)` | §9.3/9.5; `learning.rs:22-28,140-150` |
| `now_and_ahead_are_filters_not_prefixes` | "now"/"ahead" filter the whole queue | §9.5; `learning.rs:33-47` |
| parity `learning_session` (12 scenarios, real Anki 26.09.4) | all of the above against Anki's own output, incl. a 12-answer session | G2; ANALYSIS §9.5/9.6 |

## Decisions & assumptions
1. The cutoff moves to `timing.now` (collection `Clock`) at each answer, not to the client's `answered_at` (Anki uses the backend's own `TimestampSecs::now()`; the scheduling dues use the same clock).
2. Counts stay **derived** from queue + cutoff (approved plan). Equal to Anki's incremental counts whenever the clock does not go backwards between answers; if it does, Anki keeps counting entries that left the window, we recount. Also differs only in Anki's `saturating_sub` FIXME case (`mod.rs:167-170`). Not guarded, as in Anki.
3. Kept defensive: an answered id that is not queued here is skipped (Anki's `pop_entry` errors "not at top of queue"), and a rolled-back answer (card unchanged) moves nothing. Two answers to the same card between fetches: the first handles the queue, later ones only move the cutoff (cannot happen from the UI).
4. Undo still clears the queues (Athena) instead of Anki's `QueueUpdate` undo; unchanged.
5. Fixture determinism: scenarios start at a planned whole second `T0` ahead of setup, ops run at `T0+k+0.05 s`, a scenario is rerun when an op ends in another second; dues are seconds from `T0`; cards sit 1-3 s past the window edge so the longest scenario waits ~6 s (whole kind ~40 s to generate). Verified byte-identical across two runs.

### Wording for OPEN_QUESTIONS (master to paste)
> **LEARN-QUEUE-PARITY (2026-11-30, scheduler).** The intraday learning queue now matches Anki 26.09.4: one learning cutoff (set at build, moved to each answer's time and, when all counts are zero, to the clock), requeue seeing the cutoff before the answer, the nudge bound `next.due + 1 < cutoff`, insert order `(reps == 0, due)`, counts and "now"/"ahead" from the cutoff. **Visible effect (owner chose "Match Anki fully"):** a learning card that falls due while the learner is on a review card waits behind the main queue until the next answer, exactly as in Anki; the learn-ahead window no longer widens with the clock between answers. Two tests and the scripted-session snapshot that pinned the old behaviour were rewritten to Anki's. Still different from Anki: counts are derived from the queue rather than kept incrementally (identical unless the clock goes backwards); undo clears the queues; answered ids not in the queue are ignored rather than an error; `intraday_learning_only` still truncates to `fetch_limit` (Anki ignores it, `queue/mod.rs:97-102`). Owner to confirm the wording or ask for any of these to be changed.

## Requests to master
- Dependencies: none.
- CCRs: none (no public signature changed; `CardQueues` fields are `pub(crate)`).
- Cross-path edits: none beyond the granted ones (`queue/{session,session_tests,mod}.rs`, `builder.rs` one line and `answering.rs` one line, which sit in the scheduler's own paths or are the same struct's constructor; `generate.py` `learning_session` kind only; parity README; `queues.rs` + `main.rs` registration of the replay test; ANALYSIS §9.5/§9.6).
  - `queue/builder.rs` (sets `learning_cutoff: timing.now` at build) is queues-search's file, outside my grant list; it is a one-line field set required by the new struct field. Please confirm or fold into the merge.
  - `crates/testkit/tests/parity/main.rs` got the `learning_session` test registration (3 lines); it was not in the grant list either.
- Follow-ups suggested:
  - `intraday_learning_only` ignores `fetch_limit` in Anki (`queue/mod.rs:97-102`); Athena truncates. Not in this step's plan; one-line fix if wanted.
  - `ANKI_ANALYSIS.md` line ~271 (§6.x) still says learning cards are due when `due <= now + learn_ahead_secs`; outside the granted sections, the wording should say "cutoff" (§9.5).
  - notes of other agents mention "Findings vs Anki (NOT fixed)" for this (scheduler notes updated; `PERF-LEARN-QUEUE` entry is now resolved).

## Risks noticed
- Reviewer UX: the UI fetches after each answer, which moves the cutoff, so a due learning card is shown at the next answer. A reviewer who sits on one card for a long time and then asks for the counts (without answering) sees the old learning count; it updates on the next answer or when all counts are zero. This is Anki's behaviour and the owner's choice.
- Queue-cutoff state is in memory only (rebuilt with the queues on day change, settings change, undo, sync); a rebuild sets the cutoff to the clock, as Anki does.
- The `learning_session` fixture needs wall-clock seconds to regenerate (~40 s) and a quiet machine (retries on second-boundary slips; 30 tries per scenario).

## Quick gates
- `just parity`: 13 passed (incl. `learning_session`).
- `just check-fast`: OK (fmt, clippy, 1044 tests passed, 2 skipped).
- `tools/gates/run.sh --level quick --paths <the 13 changed files>`:
  - G0 PASS — rust (140s)
  - G1 PASS — rust 1044 (18s)
  - G8 PASS — brand clean · Rust licences ok (3s)
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (161s)`
- Extra: `tools/gates/run.sh --level merge --only G2`: `G2 PASS — parity: 12 kinds replayed, 0 pending; export check OK (latest+legacy, scratch deck) (3s)`.
