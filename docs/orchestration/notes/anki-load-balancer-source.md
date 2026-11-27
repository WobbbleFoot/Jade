# Anki load balancer — source facts (read by master 2026-11-27)
Source: ankitects/anki `rslib/src/scheduler/states/load_balancer.rs` (main branch, AGPL). Read for parity of P04.05. Verify version tag against 26.09.4 when fixtures (PARITY-LB) arrive.

- MAX_LOAD_BALANCE_INTERVAL = 90; LOAD_BALANCE_DAYS = (90 * 1.1) as usize = 99.
- Weight for a candidate day with 0 reviews = 1.0 (modifiers ignored).
- Otherwise weight = (1/count)^2.15 * (1/target_interval)^3 * sibling_modifier * easy_days_modifier
  (target_interval = day offset). NOTE: the doc comment in Anki says ^2 and ^1 — the CODE uses 2.15 and 3.
- Sibling modifier by distance from any sibling's due day, steps [-5..=5] →
  [1.0, 0.8, 0.6, 0.4, 0.2, 0.000001, 0.2, 0.4, 0.6, 0.8, 1.0]; siblings searched across all presets by note id.
- Easy days: percent 1.0 → Normal(1.0), 0.0 → Minimum(0.0001), anything else → Reduced.
  Reduced resolves per day: other_total = total_reviews - this_day_reviews; other_pct = total_percents - 0.5;
  if (this_day_reviews / 0.5) > other_total / other_pct → Minimum(0.0001) else Normal(1.0).
  total_percents = sum of raw class load_modifier (Reduced contributes 0.5). Empty list → all Normal; len != 7 → error.
- Choice: StdRng::seed_from_u64(fuzz_seed) + rand WeightedIndex over weights; returns the target interval.
- None (→ caller falls back to plain fuzz) when interval > 90 or minimum > 90, preset missing, easy-days missing,
  fuzz_seed None, or WeightedIndex fails.
- Cards: storage.get_all_cards_due_in_range(today, today+99) grouped by deck-config; add_card only if interval < 99.
  Queue / filtered / suspended / buried rules live in that SQL (not in this file) — check storage source.

## Follow-up (2026-11-27)
- Sibling modifiers COMPOUND (`*day_modifier *= value`) across sibling days; sibling_days is a HashSet (a day counts once).
- Card counting = storage `get_all_cards_due_in_range(today, today+99)`:
  `select id, nid, did, due from cards where due >= ?1 and due < ?2` — NO queue/type/odid filter.
  → includes suspended & buried cards and even new cards whose `due` (a position) falls in [today, today+99).
  Grouped by current `did` → did_to_dcid map; filtered-deck cards are dropped unless the map contains the filtered deck id.
  Range: lower inclusive, upper exclusive (99 days). Returns (cid, nid, did) per day.

## Custom scheduling JS contract (ts/reviewer/answering.ts, read 2026-11-27)
- `type StateMutatorFn = (states: JsonValue, customData: CustomDataStates, ctx: SchedulingContext) => Promise<void>`
- states = `SchedulingStates.toJson({ emitDefaultValues: true })` (protobuf-es JSON: plain objects, camelCase, defaults present); converted back with `fromJson` after the script mutates it.
- customData = {again,hard,good,easy} each JSON.parse(current.customData) (fallback {}), packed back via JSON.stringify.
- ctx = SchedulingContext (deckName, seed). Script mutates in place; nothing returned.

## scheduler.proto (read 2026-11-27)
- SchedulingState { oneof kind {Normal normal=1; Filtered filtered=2}; optional string custom_data=3 } — custom_data on each of the 5 states (current/again/hard/good/easy); backend doesn't populate it in GetQueuedCards (front-end sets it).
- Normal oneof: new{position} | learning{remaining_steps, scheduled_secs, elapsed_secs, optional memory_state} | review{scheduled_days, elapsed_days, float ease_factor, lapses, bool leeched, optional memory_state} | relearning{review, learning}.
- Filtered oneof: preview{scheduled_secs, finished} | rescheduling{original_state: Normal}.
- SchedulingContext { string deck_name=1; uint64 seed=2; optional float decay=3; optional float desired_retention=4 }.
