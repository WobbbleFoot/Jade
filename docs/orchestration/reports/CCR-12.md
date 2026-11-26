# Report CCR-12 — `answer_card` reports leeches
**Agent:** scheduler · **Branch:** agent/scheduler/CCR-12 · **Head:** see branch tip · **Base:** agent/scheduler/P04.04@0ac5171
**Status:** PARTIAL. The code and tests are done, but G1 needs `just bindings` (master-owned) before it can pass.

## Summary
- **Shape:** `answer_card` now returns `Result<OpOutput<AnswerResult>>` (previously `OpOutput<()>`), with a new `pub struct AnswerResult { pub leeched: bool }` (serde camelCase, specta) in `scheduler::answering`.
  - This is the least disruptive shape: the shared `OpOutput` and `OpChanges` contracts are untouched, and callers that ignore `output` still compile.
  - Inside the crate, only test helpers needed changing.
- **`leeched` meaning:** true exactly when this answer made the card a leech, which is the same flag that triggers the `leech` tag and the suspend.
- **Leech rule:** already an exact port of Anki in P03.05/P03.07, and unchanged here (`leech_threshold_met`, ANALYSIS §6.4 RULE):
  - a leech at `lapses == threshold`, then every `ceil(threshold/2)` lapses after it;
  - threshold 0 disables leeches;
  - only an Again on a review card counts;
  - the note is always tagged `leech`; `LeechAction::Suspend` also suspends the card, and `TagOnly` leaves it in its queue.
- **Tauri stub:** `scheduler_answer_card` now returns `OpOutput<AnswerResult>`.
- **Contracts:**
  - `public-api.txt` regenerated (diff: the new `AnswerResult` and the two changed signatures);
  - `core-api.md` and `ipc.md` rows updated.
- **Quick gates: G1 FAILS on one test that I can't fix in my paths.** `athena-app tests::bindings_are_up_to_date` fails because the `scheduler_answer_card` signature changed and `bindings.ts` (master-owned) needs regenerating. All results below were read in full:
  - **First run** (`target/ccr12-gates.log`): `G0 PASS — rust app`, `G8 PASS`, and `G1 FAIL`. That G1 failure was "No space left on device": the disk filled up again (2.9 G free). I deleted only my own `target/debug/incremental`.
  - **G1 rerun** (`target/ccr12-gates-g1.log`): `G1 FAIL — cargo nextest`, and the only failing test is `bindings_are_up_to_date`.
  - **Full suite** (`cargo nextest run --workspace --no-fail-fast`, log `target/ccr12-nextest-all.log`): 665 run, 664 passed, 1 failed, and the failure is `bindings_are_up_to_date`.

## Tests
| Test | Proves | § |
|---|---|---|
| answer_result_reports_leeches_at_threshold_and_halfway_repeats (new) | threshold 8 → `leeched` at lapses 8, 12, 16 only; Good at the threshold is not a leech; threshold 0 disables | §6.4 |
| leech_is_tagged_and_suspended (now asserts `leeched`) | Suspend action: tag + suspend + `leeched: true` | §6.4, §10 |
| leech_tag_only_keeps_the_card_studyable (now asserts `leeched`) | Tag-only action: tag, card stays in its queue, `leeched: true` | §6.4 |
| states/review `again_flags_leeches`, `leech_threshold` (existing) | the threshold table | §6.4 |

## Requests to master
- **Bindings:** run `just bindings` so `schedulerAnswerCard` returns `OpOutput<AnswerResult>`.
- **UI mock:** `app/src/ipc/mock/base.ts` (around line 607) currently returns `null` for `answerCard`. It should return `{ leeched: false }` (ui owner).
- **Note on contract files:** this branch is based on P04.04, so its `public-api.txt` doesn't yet include CCR-8's lines. Merging both branches will need the snapshot regenerated once more.
- No dependency changes.
