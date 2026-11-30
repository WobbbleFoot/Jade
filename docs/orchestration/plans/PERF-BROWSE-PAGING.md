# PERF-BROWSE-PAGING — plan (queues-search, a0bad4b8ac08ea299, 2026-11-30) — PLAN-OK for -a; -b next; -c deferred

## Findings
- **Paging:** `search_ids_page` runs `LIMIT/OFFSET` and then re-runs `SELECT COUNT(*) FROM (sql)` on every page.
- **Field search:** it runs `field_at_index(n.flds, ord) LIKE ?` row by row, allocating a string per row. Anki's `write_single_field` (`rslib/src/search/sqlwriter.rs:690-725`) instead binds the pattern once and uses positional `n.flds like '%\x1f' || ?N || '\x1f%'` clauses for each field range.
- **Sort order:** Anki's sort has no id tie-break (`search/mod.rs:357-389`). Athena appends `c.id`/`n.id`, and that stays.

## Sub-steps
- **-a, positional field LIKE** (≈120 lines; no IPC change).
  - Why: `back:*explanation*` takes 306 ms against the 150 ms budget, the only budget breach.
  - Regex and non-ASCII paths are unchanged, and so is NoCombining.
  - Tests first:
    - golden SQL for the new clauses;
    - a differential property test, old vs new id sets, over `*x*`, `x*`, `*x`, `x`, `_`, `*` and escaped `%`, `_`, `\`, plus `\x1f`-adjacent wildcards, an empty field, and same-named fields across notetypes;
    - an injection test;
    - G2 search fixtures replay unchanged.
  - Bench: `benches/browser_first_page.rs` with `back:*explanation*`, under 150 ms at 200k.
- **-b, total once per search** (≈100 lines + CCR).
  - `browser_search_page` gains an additive `known_total: Option<u32>` hint; core skips the COUNT when it's given.
  - The UI (ui-authoring) passes it after the first page and drops it on OpChanges. A stale hint can only affect scroll length, never ids.
- **-c, keyset paging** (≈300–350 lines; parity-risky; helps only sequential scrolling; offset stays as the fallback).

## Master's answers (PLAN-OK for -a)
1. **The split is approved.** Build **-a now**. **-b follows -a** as its own step, with CCR-BROWSE-TOTAL: the master reviews the additive contract and regenerates bindings, and ui-authoring gets a WIRE step.
2. **The client hint is accepted** over a core cache, for the reason given: it reuses the UI's existing invalidation, with no second invalidation path.
3. **-c is deferred.** Re-evaluate it from measured numbers after -a and -b merge: does deep-offset paging still miss a budget in real scrolling? So no decision yet on which columns fall back to offset.
4. **Machine:** the -a build waits until the WARMUP-SCREENS proof slot ends (07:45Z). Its timings need a QUIET SLOT, ~10 min.
