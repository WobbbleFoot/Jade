# Report FIX-P05.05 — "About N min" estimate (A-P05.05)
**Agent:** queues-search · **Branch:** agent/queues-search/P05.05 · **Commit:** abf3a64
**Status:** DONE in core. **One CCR is needed** (contract field type). Until `bindings.ts` is regenerated, G1 fails on exactly one test, `athena-app tests::bindings_are_up_to_date`.

## Summary
- **Field change:** `DeckTreeNodeWithCounts.estimated_minutes: u32` is now **`estimated_secs: Option<u32>`**.
  - `None` when there are no answers in the last 30 days, so the UI shows nothing.
  - `None` when the deck has nothing due.
  - Otherwise the estimated seconds (rounded), so the UI can show "< 1 min" below 60 s and "about N min" above.

  With a `u32` of minutes, "no history" and "under a minute" can't be told apart, so the owner's rule needs the type change.
- **Computation (in core):** the average answer time per kind comes from one indexed range aggregate over the revlog primary key (last 30 days, `GROUP BY type`). It runs once per deck-list build, not per deck. The P05.05 deck-tree budget (criterion bench and release test) includes it.
- **Tests** (`counts_tests.rs`):
  - no history gives `None`;
  - recent history gives exact seconds (120 s and 80 s);
  - history older than 30 days only gives `None`;
  - an answer time of 2 s per card gives 12 s, i.e. under a minute;
  - an empty deck gives `None`.

  `cargo nextest run -p athena-core scheduler::queue` passes 36 of 36.
- **Gates:** `GATES quick: PASS G0 G8 · SKIP — · FAIL G1 (382s)`. Log: `target/fix0505-gates.log`. The only failing test is `athena-app tests::bindings_are_up_to_date`, which is the expected result of the field change. Every core test passes.

## Decisions & assumptions
- Owner answers applied: A-P05.05. A-Q6 and A-P16.01 were read; they don't apply here (this step reads no external data).
- "Cached aggregates": the estimate uses one aggregate query per deck-list build. To cache it across builds as well (keyed by day and max revlog id), `CollectionState` (core-storage's `collection/mod.rs`) needs a field for it. I can't add one in my paths. Tell me if you want that, and grant the one-line field or route it.

## CCR
- **CCR (A-P05.05):** `crates/core/src/scheduler/queue/mod.rs`, `DeckTreeNodeWithCounts`: `pub estimated_minutes: u32` becomes `pub estimated_secs: Option<u32>`, which serialises as `estimatedSecs: number | null`.
  - Master: regenerate `app/src/ipc/bindings.ts` (`just bindings`) and update `docs/contracts/public-api.txt` and the `core-api.md` row.
  - The UI (P11.01 deck list) formats nothing, "< 1 min" or "about N min" through i18n.
  - `app/src/ipc/mock/base.ts` sets `estimatedMinutes` and needs the same rename (ui-authoring).
