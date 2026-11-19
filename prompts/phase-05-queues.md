# Phase 05 — Study queues & session engine

**Outcome:** selecting a deck yields exactly Anki's v3 queue: same cards, same order, same counts, same limits; plus fast deck-tree counts and a parity harness.

---

### P05.01 — Limit tree
**Read:** ANALYSIS §9.2 (RULE), §3.6–3.7 (per-deck overrides).
**Do:** `LimitTreeMap::build(decks, presets, today, new_ignores_review_limit)`: per deck `new`/`review` remaining = (today-only override → deck override → preset) − studied today; parent limits of the selected deck only when `applyAllParentLimits`; `limit_reached(deck, kind)`, `root_limit_reached(kind)`, `decrement_deck_and_parent_limits`; new limit additionally capped by the remaining review limit unless the option is on.
**Tests:** subdeck vs parent limits; today-only overrides; review limit capping new cards; option toggles.
**Commit:** `feat(queue): limit tree (P05.01)`

### P05.02 — Gathering cards
**Read:** ANALYSIS §9.1, §9.3, §10 (sibling skip).
**Do:** SQL + iteration for: intraday learning (queue 1, due < next_day_at, active decks), interday learning (queue 3, due ≤ today), reviews (queue 2, due ≤ today) ordered by every `ReviewCardOrder` (incl. FSRS retrievability and relative overdueness), new cards by every `NewCardGatherPriority` (deck order by position, random notes/cards with a day-based salt). Skip siblings per bury settings while gathering. "Active decks" = selected deck + children.
**Tests:** each order on a fixture collection (snapshots of card id order).
**Commit:** `feat(queue): gather cards (P05.02)`

### P05.03 — Sorting and mixing
**Read:** ANALYSIS §9.3–9.4 (RULE).
**Do:** New-card sort orders (Template, NoSort, TemplateThenRandom, RandomNoteThenTemplate, RandomCard); intraday learning sorted by `(reps == 0, due)`; `Intersperser` (ratio `(a+1)/(b+1)`) and `SizedChain`; `merge_day_learning` then `merge_new` per mix settings; `CardQueues { main, intraday_learning, counts, learn_ahead_secs, current_day, … }`.
**Tests:** intersperser output for lengths (5,2), (2,5), (0,n), (n,0) matches the algorithm; mix modes.
**Commit:** `feat(queue): sorting and mixing (P05.03)`

### P05.04 — Session engine
**Read:** ANALYSIS §9.5, §9.6.
**Do:** `get_queued_cards(fetch_limit, intraday_only)` returning cards with their `SchedulingStates` and rendered context; presentation order now → main → ahead (learn-ahead from config); after answering: pop, update counts, requeue learning cards by due with the "don't show again immediately when the main queue is empty" nudge; learn-ahead cutoff refresh over time; queue invalidation on day rollover, settings change, undo, sync; undo of an answer restores the queue position and counts.
**Tests:** a scripted 30-answer session with a fixed clock (snapshot of the card sequence and counts after each answer); undo mid-session.
**Commit:** `feat(queue): session engine (P05.04)`

### P05.05 — Deck tree with counts
**Do:** `deck_tree_with_counts(today)` computing new/learn/review counts for every deck honouring the limit tree (one pass, grouped SQL; no per-deck queue building), plus `estimated_minutes` from the user's recent average answer time per kind. Budget: < 100 ms for 500 decks / 200k cards.
**Tests:** counts equal the session engine's counts for each deck on fixtures; a criterion benchmark.
**Commit:** `feat(queue): deck tree counts (P05.05)`

### P05.06a — Parity harness: fixture generator (Python side)
**Read:** ARCHITECTURE §8.
**Do:** `tools/parity/`: Python 3.11+ venv with `pip install anki==<release ANALYSIS was verified against: 26.09.4; PyPI may normalise it to 26.9.4>`, env `ANKI_TEST_MODE=1` (disables fuzz). Scenario files (JSON in → JSON out) for: (1) next states for crafted card states across presets (SM-2 and FSRS), (2) full answer sequences with explicit timestamps, (3) queue order for fixture decks under each order/mix option, (4) deck counts, (5) template/cloze renders, (6) search → matching ids, (7) `.apkg` files exported by Anki (legacy + latest) for interop tests. Output to `crates/testkit/fixtures/parity/`. Document regeneration in `tools/parity/README.md`.
**Done when:** fixtures for all seven scenario kinds are generated and committed; the script is reproducible.
**Commit:** `test(parity): fixture generator (P05.06a)`

### P05.06b — Parity harness: Rust replay
**Do:** Rust test suite in `crates/testkit` replaying every scenario through `athena-core` with `FuzzMode::Off`; one test per fixture file with a readable diff on mismatch. `just parity` runs it. Wire it into gate G2.
**Done when:** all scheduler/queue fixtures pass, or every mismatch is a documented, deliberate difference in `OPEN_QUESTIONS.md`. (Template/search/apkg fixtures are enabled as those features land.)
**Commit:** `test(parity): Rust replay of parity fixtures (P05.06b)`
