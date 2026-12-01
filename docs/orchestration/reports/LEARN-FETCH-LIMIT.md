# LEARN-FETCH-LIMIT report

## Summary
- Branch `agent/scheduler/LEARN-FETCH-LIMIT` from main `d96fe704`. Complete. Parity fix: `get_queued_cards` with `intraday_learning_only` now ignores `fetch_limit`, as Anki does.
- Cause (Proven, read in both codebases and then seen red): Anki `tools/parity/anki-ref/rslib/src/scheduler/queue/mod.rs:97-102` returns every now entry then every ahead entry with no `take`; only the whole-queue path takes the limit (line 104, `queues.iter().take(fetch_limit)`). Ours truncated unconditionally (`session.rs`, `order.truncate(limit)`).
- Fix: `if !intraday_learning_only { order.truncate(..) }`. Counts, order and main exclusion are unchanged. No signature change, no CCR, no dependency. Doc comments on the two wrappers in `queue/mod.rs`.
- No cap on the result (owner chose "Match Anki fully"). Nothing in the app sets the flag today.

## Commits
- 23daad25 test: red unit test, generator scenario, replay support for `[limit, intraday_only]`
- ef81a1b0 fix, plus `ANKI_ANALYSIS` §9.5 and the parity README
- ed92086b rustfmt of the new test
- b46016c0 scheduler notes
- dc54b4d3 fixture regenerated from real Anki (additions only)
- this report (last commit)

## Red-green-red evidence
Unit test `intraday_only_ignores_the_fetch_limit` (behavioural). One new card in main; learning cards at -30, -20, -10, +500 and +2000. Asserts: limit 100, 2 and 0 with the flag return the four now and ahead cards, no new card; counts equal the unlimited call; guard: limit 2 without the flag still returns 2 cards.
- Red, before the fix (23daad25):
  ```
  assertion `left == right` failed: limit 2 must not truncate
    left: [CardId(1710084600006), CardId(1710084600008)]
   right: [CardId(1710084600006), CardId(1710084600008), CardId(1710084600010), CardId(1710084600012)]
  ```
- Green with the fix: `cargo test -p athena-core --lib scheduler::queue` 75 passed.
- Revert-red: reverse-applied the `session.rs` change, same failure, `test result: FAILED. 0 passed; 1 failed`. Restored: 75 passed.

Real-Anki fixture, scenario `intraday_only_ignores_fetch_limit` in `learning_session.json` (generator `tools/parity/generate.py`, `learning_session` kind only; Anki 26.9.4 via `get_queued_cards(fetch_limit=, intraday_learning_only=)`). Anki's recorded answers: limit 2 with flag gives `[l1,l2,l3,a]`; limit 0 with flag gives `[l1,l2,l3,a]`; limit 2 without the flag gives `[l1,l2]`.
- Green with the fix: `learning_session REPLAYED 13/13`; `just parity` 13 passed.
- Revert-red on the parity replay: `learning_session: 1 of 13 scenarios differ from Anki 26.09.4` (`$[0].order: ours 2 items, anki 4`; `$[1].order: ours 0 items, anki 4`) and summary `learning_session MISMATCH 12/13 (unnoted)`. The plan said "2 of N"; it is one scenario with two differing steps. Note the old code returned 0 cards for limit 0 with the flag. Restored: REPLAYED 13/13.

## Fixture regeneration
- `ANKI_TEST_MODE=1 python3 -I tools/parity/generate.py <dir> learning_session`, run twice into separate directories: `cmp` IDENTICAL. Machine load at start 2.2-2.8.
- The 12 old scenarios: `diff` against the committed file shows 0 removed or changed lines (151 added lines), and the parsed JSON of all 12 is equal. Old ops keep the 2-item form (replay defaults: limit 100, flag false).
- Count is 13, not "about 14": one scenario with three fetch steps.

## 5,000-card timing (one-off, throwaway test, not committed, no bench)
`get_queued_cards(0, true)` on 5,000 intraday learning cards, all due in the window, debug (test) profile, in-memory collection:
- first call 1944 ms, second call 1930 ms (about 0.39 ms per returned card); `date -u` Mon Nov 30 18:13:21 2026; `uptime` load average 2.57 (1 min) at start, 2.44 after.
- Release would be faster (not measured). Cost is linear in the card count (one `get_card`, `get_scheduling_states`, `answer_button_intervals_secs` per card), as for any fetch. Nothing in the app calls this path; no cap, per the owner's choice.

## Gates
- `just check-fast`: OK (7 changed files), nextest 1065 passed, 2 skipped. First try failed on `cargo fmt --check`; formatted (ed92086b), then OK.
- `just parity`: 13 passed (with the regenerated fixture).
- Quick gate, first run (before the fixture), paths = the 7 changed files:
  - G0 PASS — rust (410s)
  - G1 PASS — rust 1065 (21s)
  - G8 PASS — brand clean · Rust licences ok (3s)
  - GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (434s)
- Quick gate, second run (with the fixture, generator, README, docs paths):
  - G0 PASS — rust (9s)
  - G1 PASS — rust 1065 (24s)
  - G8 PASS — brand clean · Rust licences ok (2s)
  - GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (35s)
- No G2/G5 run (quick level; no signature change).

## Paste-ready wording for `docs/OPEN_QUESTIONS.md` (master applies)
In the LEARN-QUEUE-PARITY entry:
- Change "`learning_session.json`, 12 scenarios" to "`learning_session.json`, 13 scenarios".
- Replace the last "Still different" bullet with: "- `intraday_learning_only` ignoring `fetch_limit` (Anki `queue/mod.rs:97-102`): **fixed in LEARN-FETCH-LIMIT (2026-11-30, scheduler).** `get_queued_cards` with the flag returns every now entry then every ahead entry, no main entries, no cap (the whole-queue path still takes `fetch_limit`, `mod.rs:104`). Real-Anki scenario `intraday_only_ignores_fetch_limit` in `learning_session.json`. Nothing in the app sets the flag yet. Owner chose "Match Anki fully", so no cap."

## Plan items not in the diff
- `docs/OPEN_QUESTIONS.md`: not edited, by the master's answer; wording above.
- `main.rs` of the parity tests: not touched. CSV-GUID-PARITY merged to main after I branched and touched it; no conflict expected with my files.

## Owner answers applied
- A-ANKI-REF: Anki source read only from `tools/parity/anki-ref/` with paths and lines quoted; the installed Anki package was used only to generate the fixture.
- A-NAME-JADE: no user-visible text touched; internal names stay `athena-*`.
- "Match Anki fully" (learning queue): applied, no cap, no departure.

## Skills loaded
red-green-proof, domain-modeling (no GLOSSARY or ADR change needed).

## Remaining uncertainty
- The timing is a debug-profile number on one machine.
- Behaviour only changes for callers that pass the flag; no caller in the app does.
