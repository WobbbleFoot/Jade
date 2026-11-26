# Phase 06 — Search, browser backend & statistics

**Outcome:** Anki's full search language compiled to SQL, a fast browser table backend with bulk operations, and every statistic the stats screen needs.

---

### P06.01 — Search parser
**Read:** ANALYSIS §16 (RULE).
**Do:** `nom` parser → `SearchNode` AST: implicit AND, `or`, `-`, parentheses, quotes, escapes (`\"`, `\*`, `\_`, `\\`, `\:` …), wildcards; every keyword in §16; unknown `key:value` = field search. Errors carry a position and a friendly message ("Unclosed quote at position 12"). `write_search(node) -> String` (normalised round-trip, used for saved searches and the UI).
**Tests:** ~80 table-driven cases (parse → normalised string), error cases.
**Commit:** `feat(search): parser (P06.01)`

### P06.02 — SQL writer
**Do:** AST → parameterised SQL for **cards** and **notes** modes. Register SQLite functions: `regexp` (fancy-regex/regex, case-insensitive default), `strip_combining` (for `nc:`), `field_at_index`, `fsrs_r`/`fsrs_var` (from P04.04). Field searches resolve field names per notetype (unicase) to ordinals; text searches ignore HTML (search the stripped text via a function or `sfld`/`flds` with wildcards as Anki does); `deck:` includes children and filtered `odid`; `tag:` hierarchical with `::*`; `added/edited/rated/introduced/resched` relative to study-day timing; `prop:` comparisons incl. `due` relative to today.
**Tests:** each keyword against a fixture collection (expected id sets); SQL-injection attempts in values are inert.
**Commit:** `feat(search): SQL writer (P06.02)`

### P06.03 — Browser table backend
**Read:** ANALYSIS §17.
**Do:** `BrowserColumn` enum (sort field, question, answer, deck, due, interval, ease/difficulty, stability, retrievability, reps, lapses, card created, card modified, note modified, notetype, template, tags, position, flag, original position); `search_ids(query, mode, sort_column, desc) -> Vec<Id>` with ORDER BY per column; `browser_rows(ids_slice, columns) -> Vec<Row>` (question/answer via browser templates when present, stripped & truncated); due column shows dates or "(filtered)/(learning)"; notes mode aggregates.
**Tests:** sorting per column; 200k-card benchmark < 150 ms to first page.
**Commit:** `feat(browser): table backend (P06.03)`

### P06.04 — Bulk operations
**Do:** set deck (incl. moving out of filtered decks rules), set flag, toggle mark, add/remove/clear/replace tags, find & replace (literal or regex, selected fields or all, match case), find duplicates (field + optional search, grouped), delete notes, export selection hook. All undoable, return OpChanges with `browser_table` set.
**Tests:** each op + undo; regex replace with capture groups.
**Commit:** `feat(browser): bulk operations (P06.04)`

### P06.05 — Statistics backend
**Read:** ANALYSIS §22.
**Do:** `graphs(search, days) -> GraphsData` in one call: today summary, future due (with backlog), calendar (reviews per day), reviews (count/time by kind per day), card counts (new/learning/relearning/young/mature/suspended/buried), intervals histogram, ease histogram or FSRS difficulty/stability/retrievability histograms, hourly breakdown (by hour of answer, local time, success rate), answer buttons by kind, added per day, true retention table (young/mature × today/yesterday/week/month/year/all), plus `card_stats(card_id)` (card info with revlog). All computed with SQL aggregates, respecting rollover.
**Tests:** fixtures with known revlogs → snapshot of GraphsData.
**Commit:** `feat(stats): statistics backend (P06.05)`

### P06.06 — Collection-wide study queue
**Read:** ANSWERS A-P11.01
**Do:** One queue over all top-level decks, each keeping its own limits, no extra limit on top (owner answer A-P11.01).
**Tests:** Per-deck limits respected; incremental session over the whole collection.
**Commit:** `feat(queue): collection-wide queue (P06.06)`

### P06.07 — Typed browser cells
**Read:** ANSWERS A-P06.03
**Do:** Browser cells become {kind, value} so the UI formats them through i18n (CCR, owner answer A-P06.03).
**Tests:** Typed values per column; wire format pinned.
**Commit:** `feat(browser): typed cells (P06.07)`
