# PARITY-LB — load balancer and Easy Days fixtures (for P04.05)

## Summary
- Status: DONE. The gate result is appended at the end of this report.
- Branch: agent/interop-parity/PARITY-LB, branched from the P05.06b head.
- New fixture kind: `crates/testkit/fixtures/parity/load_balancer.json`, 13 scenarios written by anki 26.09.4 with `_set_load_balancer_enabled(True)`.
- **Fuzz is on only for this kind.** `generate.py` runs it in child processes without `ANKI_TEST_MODE` (`PARITY_FUZZ_ON=1`, and the child asserts test mode is off). The other kinds stay unfuzzed; only `load_balancer.json` was regenerated.
- Each scenario uses fixed ids (target note `guid0001` → card `100100`, load cards `1002..` → `nid*100`). It records:
  - **input:**
    - `fuzzSeed {cardId, reps}`, the crafted card and the load cards' due days (relative to today);
    - Easy Days, sibling due day and the filtered flag;
    - `timeZone`, `utcOffsetMins`, `rollover` and `todayWeekday` (Mon = 0, the local weekday of today's study day);
  - **output:** all four next states, the card after Good, and `chosenDueDaysFromToday`.
- Scenarios, as dispatched:
  1. `load_0`, `load_5` (one card on each of 5 days across the fuzz range) and `load_50_spike_day25` (50 cards over days 20–30 with 20 on day 25), all for a review card with ivl 10, ease 2.5.
  2. `easy_days/<zone>` and `easy_days/<zone>_rollover23` with `[1,1,1,1,1,0.5,0]` in `Etc/GMT+11`, `UTC` and `Etc/GMT-13`. This produced weekdays 2 and 3 on the generation day.
  3. `sibling_on_day25`: the reversed sibling is due on a candidate day.
  4. `good_90_days` / `good_91_days`: ivl 36 × ease 2.5 / 2.528 gives an unfuzzed Good of 90 / 91 days. This tests the band around 90/91.
  5. `filtered_resched`: the card is in a rescheduling filtered deck.
- Replay: `load_balancer` is listed as `PENDING P04.05` in `crates/testkit/tests/parity/main.rs`. `just parity` gives 12 tests, all passing, and the summary line is present.

## Findings while generating (useful for P04.05)
- **The balancer only acts after the queues are built.** Asking for next states on a fresh collection gave the plain fuzzed interval (23 in every load scenario). After `get_queued_cards`, the load changes the choice: `load_0` → 23, `load_50_spike` → 22. Anki keeps the balancer in the queue state, so the generator builds the queues first, like the reviewer does. Our port should match this: no balancing in `get_scheduling_states` without built queues (or document it if it differs).
- Easy Days weekdays depend on the real date, time zone and rollover, which can't be faked without libfaketime (not installed). The time zones and rollover 23 give two or three different weekdays depending on the time of day. The replay must set its clock to the recorded weekday, offset and rollover.

## Caveats
- **Reproducibility:** this kind depends on the generation date's weekday and time of day. A regeneration on another day can produce different, equally valid outputs. This is documented in the README. Every other kind is unaffected.
- `todayWeekday` is computed in Python as local date of (now − rollover hours). P04.05 should cross-check it against our own timing on the first replay.

## Files
- tools/parity/generate.py (load_balancer kind + child runner), tools/parity/README.md
- crates/testkit/fixtures/parity/load_balancer.json
- crates/testkit/tests/parity/main.rs

## Gates (I read both logs in full)
- Quick (target/lb-gates.log): G0 PASS, G1 PASS (723 tests), G8 PASS.
- `G2 PASS — parity: 3 kinds replayed, 8 pending (6s)` (target/lb-gates-g2.log)
