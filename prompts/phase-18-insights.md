# Phase 18 — Insights (per-deck KPI dashboard and card map)

_Added 2026-11-28 at the owner's request (confirmed to the master directly). Source spec rev 3._

## Specification
## 0. How to read and use this document

**Audience:** the master agent of Jade. Read the whole document before dispatching anything.

**Status:** specification only. Nothing in it has been implemented. The owner has approved the direction; every decision in section 4 is FINAL.

**Where to save it (verified):** `prompts/phase-18-insights.md`. The highest existing phase file is `phase-16-17-release-mobile.md`, so phase 18 is the next free number. Everywhere this document says `P18`, read `P18` (step ids `P18.01` to `P18.10`). The step layout in `prompts/` is exactly (from `prompts/phase-06-search-browser-stats.md:29-33`):
```
(example) P18.xx — Title
**Read:** <doc sections>
**Do:** <work>
**Tests:** <tests>
**Commit:** `feat(stats): ... (P18.01)`
```
Put each step's "Done when" text from section 10 at the end of its **Tests:** line, because the layout has no separate Done-when field. Keep the full specification (sections 1 to 9 and 11 to 16) in the same file above the steps, under a `## Specification` heading. Section 10 of this document gives the content for every field of every step. Also add one row per step to `docs/orchestration/ASSIGNMENTS.md` (the progress tool fails when a step has no assignment row). Step ids are `P18.01` to `P18.10`; the mapping to this document's step names S1 to S10 is in section 10.

**Precedence when sources disagree (highest first):**
1. Hard rules in the root `CLAUDE.md`.
2. `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (owner answers).
3. This document.
4. Everything else (`prompts/`, other docs).
If you find a conflict, use the higher-ranked source, append one entry to `docs/OPEN_QUESTIONS.md` describing the conflict and your choice, and continue. Do NOT stop work and do NOT ask the owner.

**Keywords:** MUST and MUST NOT are mandatory. SHOULD means required unless you record a reason in `docs/OPEN_QUESTIONS.md`. "Verified" means a read-only code review on 2026-11-26 confirmed it, with the cited path. Items still unconfirmed are listed in section 14 as `VERIFY-n`, each with an exact way to resolve it and a fixed fallback, so no item stays ambiguous.

**What this document never asks you to do:** invent features not listed here, add AI/ML, add telemetry or network access, add new dependencies, or change the existing Statistics screen (P11.14).

## 1. Goal and non-goals

**Goal.** Add a new main-window screen named **Insights**: a minimal, elegant, per-deck scoreboard of real-world study KPIs. The owner can click any deck to open a **Deck screen** that shows that deck's full KPIs and a **Card Map** (one tile per card, coloured by how the owner answered it). Clicking a tile opens a **Card Detail** screen showing the minimal card with its personal right/wrong statistics.

**Everything is computed locally and deterministically in `crates/core`.** No AI, no ML, no network call, no telemetry. This is an owner constraint, verbatim: "all of this statistics dashboard should be locally computable, no AI whatsoever!"

**Non-goals (MUST NOT be built):** deck health score; projections or what-if workload simulation; gamification (badges, flames, confetti); any new window or Window-menu item; changes to P11.14 Statistics or P11.18 Card Info beyond reusing their components; a new charting library.

## 2. Glossary (every term has exactly one meaning in this document)

- **Counted answer:** a `revlog` row with `type IN (0,1,2,3)` AND `ease BETWEEN 1 AND 4` (SQL fragment already exists as `ANSWERS` in `crates/core/src/stats/graphs.rs:33`). Rows of type 4 (manual) and 5 (rescheduled) and rows with ease 0 are never counted.
- **Right answer:** a counted answer with ease 2, 3 or 4 (Hard, Good, Easy). **Wrong answer:** a counted answer with ease 1 (Again). (Matches `graphs.rs:309`.)
- **Review answer:** a counted answer with `type = 1`.
- **Home deck of a card:** `COALESCE(NULLIF(cards.odid, 0), cards.did)`. A card inside a filtered deck belongs to its home deck. Filtered decks never appear in Insights.
- **Subtree of deck D:** D plus all descendant decks, obtained with `deck_and_child_ids(D)` (`crates/core/src/decks/mod.rs:336`). All metrics of a deck are computed over the union of the cards in its subtree. They are never averages of children's values.
- **Study day:** the rollover-aware day number computed by `revlog_day_sql` (`graphs.rs:67-74`); today is 0, yesterday is -1.
- **Week window:** study days -6..0 inclusive (7 days). **Month window:** study days -29..0 inclusive (30 days). **Current window / previous window:** the selected window, and the window of equal length immediately before it (week: -13..-7; month: -59..-30). This matches the existing code's `d > -7` and `d > -30` tests.
- **Period:** the user-selected window length, `Week` (default) or `Month`.
- **Learned card:** a card whose card type is learning, review or relearning (i.e. not new), regardless of queue (suspended and buried cards count).
- **Mature card:** a review card whose interval is at least 21 days (`MATURE_DAYS` in `graphs.rs`).
- **FSRS enabled:** the same boolean that fills `GraphsData.fsrs` in `graphs.rs`.
- **Effective target retention of a card:** the first defined of: the card's own `dr` in `cards.data`; its home deck's `desired_retention` override (`NormalDeck.desired_retention`, `decks/mod.rs:96`); its deck-config preset's `desired_retention` (default 0.9, `deckconfig/mod.rs:145,197`).
- **Last result of a card:** the ease of its most recent counted answer, mapped to `Right`, `Wrong` or `None` (no counted answer ever = "never answered").
- **Inactive card:** a card in queue -1 (suspended) or -2/-3 (buried).
- **Tile:** one square in the Card Map. **Insights:** the whole feature. **Dashboard:** the Insights root screen. **Deck screen:** the drill-down for one deck. **Card Detail:** the drill-down for one card.

## 3. The owner's words (verbatim; this is the source of truth for intent)

Original request: "You know, I would like a separate statistic dashboard that gives me how I am doing in a few KPI metrics measurements per deck of cards. ask my any clarifying questions and think creatively!"

Purpose: "It has to be an elegantly designed board with real world indicators like time taken per question, overall time spent engaged in this deck, And if you can click on the deck itself it goes to a screen with all the questions inside that deck marked green, red, or white depending on if you got it right, wrong, or didnt answer respectively. If possible, inside the elegantly minimalist question card itself, add statistics that mention how many times You got this question right/wrong in the past. ask me anything you feel like. you are clever and insanely creative bro"

KPIs chosen: True retention, Mastery / knowledge, Workload & backlog, Consistency & speed. Extras chosen: Trouble spots, Period comparison. Extras rejected: deck health score, projections. Scope: "Tree with roll-ups, own tab". Time metrics: "Answer time + total study time". Card screen: "New drill-down screen".

Colour: "I like the gradient ratio idea so incorporate that as the secondary theme, for the primary theme, it should be a very pastel type green/red or like whatever scheme fits apple's UI/UX design theory the most"

Per-card stats: "Right/wrong tally, FSRS memory state, Streak on this card, 'Also when you last reviewed this answer would be nice. Except for the right/wrong tally, put all the rest in a menu where they can configure their layout in the settings'"

Delegation: "Think deeply and answer all questions for the owner, leave no open questions behind." Section 4 therefore contains final decisions for every question that arose.

## 4. Final decisions (none are open; do not ask the owner about any of them)

**D1. Name and placement.** The feature is named "Insights". It is a main-window screen only (answer A-Q24). Add a sidebar item directly after Stats and a command-palette entry "Open Insights". MUST NOT add a `WindowKind`, a secondary window or a Window-menu item. (`WindowKind::Stats` and an `openStats` menu item already exist; do not copy them.) Add a link "Detailed charts" on the Deck screen that opens Statistics for the same deck, and a link "Insights" on Statistics only if P11.14 already has a suitable header slot; otherwise skip the second link.

**D2. Local only.** No network, no AI, no telemetry (answer A-P16.01). Insights adds no IPC call other than the five in section 7.

**D3. Roll-ups.** Parent deck values are computed over the whole subtree (section 2). The tree shows every non-filtered deck. The Default deck (id 1) is hidden when its subtree has zero cards, using the same rule as the deck list (VERIFY-8).

**D4. Retention KPI.** "True retention" counts the rows Anki's true retention counts (a rated, non-cram answer that is a Review or whose previous interval was at least a day: rslib/src/stats/graphs/retention.rs:55-61; `TRUE_RETENTION_ROWS`, STATS-TRUE-RETENTION-PARITY), exactly like Anki and the existing P06.05 code, computed by a NEW windowed deck-scoped query (the existing `true_retention` cannot do per-deck or previous-period values). Label it "True retention" with the tooltip: "Share of reviews where you didn't press Again. Answers inside a short learning step aren't counted. Also called true retention." (INSIGHTS-RETENTION-TOOLTIP, 2026-12-17: "Learning steps are excluded" was wrong since a step of a day or more counts.)

**D5. Tally and map colours use all counted answers.** The per-card right/wrong tally and the Card Map colours count every counted answer (types 0 to 3, including learning steps and cram), because the owner's wording is "how many times you got this question right/wrong". The tooltip on the tally says: "Counts every answer, including learning steps."

**D6. Card Map colour rules.** Two selectable themes. Setting key `insights.mapTheme`: `"lastAnswer"` (default) or `"ratio"`.
- `lastAnswer`: last result Right = soft green tile; Wrong = soft red tile; None = white tile.
- `ratio`: for a card with right count R and wrong count W, if R + W > 0 the tile background is the colour interpolated in OKLab between the wrong colour (at R/(R+W) = 0) and the right colour (at 1); if R + W = 0 the tile is white. The ratio is plain R/(R+W) with no smoothing. This is the only calculation React performs for the map, and it is colour rendering only.
- In both themes a tile also carries a glyph, so colour is never the only cue: `lastAnswer`: check mark for Right, cross for Wrong, none for unseen. `ratio`: check mark if R/(R+W) >= 0.5, cross if below 0.5, none for unseen.
- White tiles MUST have a visible 1 px border (token) so they are distinguishable from the page background in light mode.

**D7. Inactive cards on the map.** Always shown. They use reduced opacity (token) plus a diagonal hatch overlay (token) and a tooltip "Suspended" or "Buried", and keep their colour and glyph. A filter chip "Hide inactive" exists (default off).

**D8. Consistency KPI.** Primary measure: **active days** in the window (count of distinct study days with at least one counted answer), shown as "22 of 30 days" or "5 of 7 days", plus reviews per active day. A deck-level study streak exists only as an opt-in row (setting `insights.showDeckStreak`, default false), shown as plain text "12 days". No flame icons, no loss-aversion text, no celebratory motion (DESIGN_SYSTEM Principle 6 and section 5.1: "no gamified noise", "no streak guilt"). The per-card right-streak the owner asked for is a configurable Card Detail row (default on).

**D9. Parent-deck target retention.** Card-weighted mean of effective target retentions over the subtree's learned cards. If all those cards share one value, show it plainly ("90%"); if they differ show "about 90% (mixed)" with tooltip "Decks in this group use different retention targets."

**D10. Time.** Time per question uses `revlog.time` in milliseconds. It is ALREADY capped when written (`scheduler/answering.rs:81-83`); MUST NOT cap again on read. Time engaged = sum of `time` over counted answers.

**D11. Preference persistence (verified 2026-11-26, Opus re-check).** Insights preferences are stored ONLY through `Collection::set_config_json` (`crates/core/src/config/mod.rs:186`, exposed as `config_set_json`). It is an undoable op, and it is the established pattern for UI-only keys (it already stores `savedSearches`). Config writes mark `usn = -1`, so these preferences sync across devices; that is intended. **MUST NOT use `Op::SkipUndo` or `transact` with a non-undoable op:** `Collection::transact` calls `clear_undo()` for non-undoable ops (`crates/core/src/undo/mod.rs:68-69`), so saving a layout preference that way would wipe the user's entire undo history, including just-answered cards. MUST NOT use `transact_no_undo` either; it is for internal writes and reports no `OpChanges`. Writes happen only from the Settings section (section 9), never on every dashboard interaction. The Period toggle is therefore NOT persisted: it is session state that resets to Week on app start. Keys and defaults are in section 9.

**D12. CSP hardening is a separate, non-blocking step (S10).** The Tauri CSP is currently `null` (`app/src-tauri/tauri.conf.json`), so "no network" is true by behaviour but not enforced. S10 sets a strict CSP. It does not block S1 to S9.

**D13. Card Detail reuses P11.18 components** (revlog formatting, FSRS D/S/R display) after P11.18 merges. It does NOT include P11.18's interval timeline or review table; it links to the full Card Info with the text "Full card info".

**D14. Palette is pastel, Apple-fitting, and tokenised.** Owner answer A-Q17 says "no strict Apple emulation", so follow Apple's restraint (soft semantic green and red, generous whitespace, system-like typography from the existing tokens), not a pixel copy. Concrete constraints are in section 8.

**D15. Streak definitions.** Deck streak = number of consecutive study days, ending today (or ending yesterday if today has no counted answer yet), each having at least one counted answer. Card right-streak = number of consecutive right answers ending at the card's latest counted answer (0 if the latest was wrong or there is none).

**D16. Performance budgets (to be written into ARCHITECTURE section 7 by master).** On a fixture with 200,000 cards and 500,000 revlog rows: Dashboard data (`stats_insights_tree`) returns in under 150 ms; `stats_deck_map` for a 50,000-card deck returns in under 200 ms with raw payload under 24 bytes per card; idle CPU stays near 0 percent (no polling). If a query misses budget, first cache aggregates keyed by (deck, period, maximum revlog id, collection modification time) in the style of A-P05.05; only then consider a migration or index, and justify it in the commit.

## 5. Exact metric definitions

All metrics are computed per deck over its subtree (section 2) and over the Period windows unless stated. A value that cannot be computed is `null` (Rust `None`) and the UI shows an em dash with no tooltip claiming a value. Percent values are shown rounded half-up to a whole number. Durations are shown as "1 h 24 min", "24 min", "45 s", or "< 1 min" for under 60 seconds of total time (see VERIFY-2 for the formatter).

**M1. True retention.** passes / (passes + fails) over the true-retention rows (D4) in the window; pass = ease > 1, fail = ease = 1. `current`, `previous`, `delta_pp = current - previous` in percentage points (null if either is null). `reviews_current` and `reviews_previous` are the denominators. When `reviews_current < 20` the UI dims the value and the tooltip says "Based on N reviews." Status text: "Above target" if current >= target, "Below target" if lower, nothing if null. Delta colour: positive token when delta_pp >= +0.5, negative token when <= -0.5, otherwise neutral.

**M2. Target retention.** Per D9.

**M3. Mastery.** Over learned cards of the subtree: if FSRS is enabled, the mean current retrievability (0 to 1) of learned cards that have an FSRS memory state. Compute it with the shared retrievability function from P04.04 (merged at 396a5f4): `Collection::current_retrievability(&self, card: &Card) -> Result<Option<f32>>` in `crates/core/src/scheduler/fsrs/mod.rs:215`, which builds on `retrievability_at` in `scheduler/fsrs/retrievability.rs`. MUST NOT use the local copy `card_retrievability` in `stats/graphs.rs:49`; the master's P06.05 review says that local forgetting curve is being replaced by the shared one (WIRE-R-QS). Cards without a memory state (function returns `None`) are excluded. If FSRS is disabled, the share of learned cards that are mature. Null when there are no qualifying cards. The response carries `mastery_method: Fsrs | Maturity`; the UI labels the value "Remembered now" for Fsrs and "Mature cards" for Maturity. Mastery is a snapshot and has no delta and no sparkline.

**M4. Workload.** Reuse the due-bucketing logic of `future_due` in `graphs.rs` restricted to the subtree. Daily limits are ignored (state this in the tooltip: "Ignores daily limits").
- `due_today`: cards due on study day 0, including learning cards due now.
- `overdue`: review cards due before study day 0.
- `forecast_7`: cards due on study days 1..7. (`forecast_30` is only in the Deck screen.)
- `est_minutes_today`: `due_today` times `secs_per_card` / 60, where `secs_per_card` is the A-P05.05 estimator (`scheduler/queue/counts.rs:226`, a 30-day estimate over all answer types). Null when there are no answers in the last 30 days (A-P05.05). Shown as "About N min", or "< 1 min".

**M5. Speed.** `avg_secs` = sum(time) / count of counted answers in the current window, in seconds with one decimal. `median_secs` (Deck screen only): for odd n the middle value of the ordered `time` values, for even n the mean of the two middle values; compute with a COUNT query and two OFFSET queries, never by loading all rows. Null when the window has no counted answers. The tree shows `avg_secs` only (medians cannot be rolled up cheaply).

**M6. Time engaged.** Sum of `time` over counted answers: `time_today_ms` (day 0), `time_7d_ms`, `time_30d_ms`, `time_total_ms` (all time). The tree shows today and all-time; the Deck screen shows all four.

**M7. Consistency.** `active_days` (D8) and `reviews_per_active_day` (count of counted answers / active days, one decimal), for the current window and the previous window. Optional `streak_days` and `longest_streak_days` (all time), computed only when `insights.showDeckStreak` is true or the Deck screen requests them (the command takes an `include_streak: bool`).

**M8. Series for sparklines (Deck screen only).** Four daily series over the current window, one value per study day -L+1..0, `null` for days with no data: `retention_daily` (pass rate per day), `reviews_daily` (count), `time_daily_ms`, `avg_secs_daily`. Plus `forecast_next_7: [u32; 7]` for study days 1..7. Delta colours: only retention uses positive/negative tokens; delta for time, reviews and speed is always neutral (a faster or slower pace is not "bad").

**M9. Trouble spots (Deck screen only).** Three lists, each element carrying a ready-made Browser search string built with the project's search-string escaping helper (VERIFY-3), never by hand-concatenation:
- `leeches`: up to 10 cards whose note has the tag `leech`, in the subtree, ordered by card lapses descending then card id ascending. Search: `tag:leech` combined with the deck.
- `hardest_cards`: up to 10 cards with at least 5 counted answers, ordered by wrong/(right+wrong) descending, then lapses descending, then card id ascending. Search: the card id search (`cid:<id>`), as supported by the search parser (VERIFY-3).
- `hardest_tags`: up to 5 tags, excluding `leech` and `marked`, with at least 20 counted answers over notes that carry the tag, ordered by wrong rate descending then tag ascending. Search: `tag:<tag>` combined with the deck. Tags are split from `notes.tags` in Rust.

**M10. Per-card insights (Card Detail).** For one card: `right`, `wrong`, `last_result`, `last_answered_ms` (the revlog row id of the latest counted answer, or null), `right_streak` (D15), `lapses` (the card's `lapses` column), `avg_ms` (mean `time` over its counted answers, null if none). FSRS difficulty, stability and retrievability come from the EXISTING `stats_card` command (P06.05/P11.18) and are shown only when FSRS is enabled and the card has a memory state.

## 6. Core data shapes (final Rust definitions; place in `crates/core/src/stats/insights.rs` and re-export from `stats/mod.rs`)

All structs derive `Serialize`, `specta::Type`, `Clone`, `Debug`, `PartialEq` like the existing stats types (copy the derive list from `GraphsData`). Ids are `i64` and stay within +/- 2^53 (answer A-Q6); follow whatever the existing bindings do for ids (VERIFY-5).

```rust
pub enum InsightsPeriod { Week, Month }              // 7 and 30 study days
pub enum MasteryMethod { Fsrs, Maturity }
pub enum LastResult { None, Wrong, Right }
pub enum CardState { Active, Suspended, Buried } // TS name MapCardState (CCR-33)

pub struct RetentionKpi {
    pub current: Option<f32>,        // 0.0..=1.0
    pub previous: Option<f32>,
    pub delta_pp: Option<f32>,
    pub target: f32,                 // 0.0..=1.0
    pub target_is_mixed: bool,
    pub reviews_current: u32,
    pub reviews_previous: u32,
}

pub struct InsightsNode {            // one row of the Dashboard tree
    pub deck_id: i64,
    pub name: String,                // last path segment
    pub full_name: String,           // "Parent::Child"
    pub parent_id: Option<i64>,
    pub depth: u32,                  // 0 for top level
    pub card_count: u32,             // whole subtree
    pub retention: RetentionKpi,
    pub mastery: Option<f32>,        // 0.0..=1.0
    pub due_today: u32,
    pub overdue: u32,
    pub forecast_7: u32,
    pub est_minutes_today: Option<f32>,
    pub avg_secs: Option<f32>,
    pub time_today_ms: u64,
    pub time_total_ms: u64,
    pub active_days: u32,
    pub active_days_previous: u32,
}

pub struct InsightsTree {
    pub period: InsightsPeriod,
    pub fsrs_enabled: bool,
    pub mastery_method: MasteryMethod,
    pub nodes: Vec<InsightsNode>,    // depth-first order, a parent always before its children
}

pub struct DailySeries { pub first_day: i32, pub values: Vec<Option<f32>> }  // first_day = -(L-1)

pub struct DeckInsights {
    pub node: InsightsNode,
    pub median_secs: Option<f32>,
    pub time_7d_ms: u64,
    pub time_30d_ms: u64,
    pub reviews_per_active_day: Option<f32>,
    pub forecast_30: u32,
    pub forecast_next_7: Vec<u32>,   // length 7
    pub streak_days: Option<u32>,
    pub longest_streak_days: Option<u32>,
    pub retention_daily: DailySeries,
    pub reviews_daily: DailySeries,
    pub time_daily_ms: DailySeries,
    pub avg_secs_daily: DailySeries,
}

pub struct TroubleItem { pub card_id: Option<i64>, pub label: String, pub wrong_rate: Option<f32>, pub lapses: Option<u32>, pub search: String }
pub struct TroubleSpots { pub leeches: Vec<TroubleItem>, pub hardest_cards: Vec<TroubleItem>, pub hardest_tags: Vec<TroubleItem> }

pub struct DeckMap {                 // columnar: every Vec has exactly the same length
    pub deck_id: i64,
    pub card_ids: Vec<i64>,          // ascending card id (= order added)
    pub right: Vec<u32>,
    pub wrong: Vec<u32>,
    pub last_result: Vec<LastResult>,
    pub state: Vec<CardState>,
    pub due_day: Vec<i32>,           // study-day offset; i32::MAX for new cards
}

pub struct CardInsights {
    pub card_id: i64,
    pub right: u32,
    pub wrong: u32,
    pub last_result: LastResult,
    pub last_answered_ms: Option<i64>,
    pub right_streak: u32,
    pub lapses: u32,
    pub avg_ms: Option<u32>,
}
```

Rules: `InsightsTree` and `DeckInsights.node` MUST be consistent: the node for deck D in the tree equals `DeckInsights(D).node` for the same period (a test asserts this). Roll-ups in the tree are produced by one grouped pass per metric over home decks, then summed up the tree in Rust using sums and counts (never averages of averages). Time is read only through the injected `Clock`/`col.timing_today()`; MUST NOT call `SystemTime::now()` or `Utc::now()`. No `unwrap()` or `expect()` in non-test code. Errors use `AppError` kinds.

## 7. IPC contract (five commands, names final)

Defined in `app/src-tauri/src/commands/stats.rs` (function bodies are owned by the queues-search agent), registered by the master in `app/src-tauri/src/commands/mod.rs` inside `tauri_specta::collect_commands!`:

| Command | Arguments | Returns |
|---|---|---|
| `stats_insights_tree` | `period: InsightsPeriod` | `InsightsTree` |
| `stats_insights_deck` | `deck_id: i64, period: InsightsPeriod, include_streak: bool` | `DeckInsights` |
| `stats_trouble_spots` | `deck_id: i64` | `TroubleSpots` |
| `stats_deck_map` | `deck_id: i64` | `DeckMap` |
| `stats_card_insights` | `card_id: i64` | `CardInsights` |

Each is `#[tauri::command]` plus `#[specta::specta]`, runs through the collection helper from P09.02 (`AppState::run_blocking` / `with_col`, which uses `spawn_blocking`), and contains no business logic. Master then runs `just bindings` and commits the regenerated `app/src/ipc/bindings.ts` (CI job `bindings-drift` fails otherwise). Each command needs a mock in `app/src/ipc/mock/scenarios/stats.ts` (the mock handler type is checked, so a missing mock breaks the build). Document all five in `docs/contracts/ipc.md`. Verified fact: the existing `stats_graphs` and `stats_card` commands are currently stubs (`jade_core::stub!("P06.05")`) waiting for P09.02. Insights UI work that needs live data is blocked on P09.02 (section 11).

Frontend data access MUST use the query/invalidation hooks that P09.02 provides (VERIFY-6). Do NOT add TanStack Query or any other dependency, and do NOT create parallel hooks. The Insights screens refresh on `OpChanges` and on window focus; they never poll.

## 8. UI specification

### 8.1 Routes and navigation
Add `ScreenId` `insights` (`app/src/features/app-frame/navigation.ts`), an icon (`screens.tsx`), strings (`strings.ts`), a sidebar entry after Stats and a palette entry (`AppFrame.tsx`). Deck screen and Card Detail are sub-views of this screen kept in the app frame's existing screen-state mechanism (follow how P11.14 and P11.18 do it after they merge); the browser-style "Back" control returns one level and restores sort, filter and scroll position.

### 8.2 Dashboard (screen `insights`)
- Header: title "Insights", Period segmented control ("This week" / "This month"; default week; session state shared by the Dashboard and Deck screen, not persisted, see D11).
- Body: expandable deck tree. One row per `InsightsNode`. The chevron button (separate hit target) expands or collapses children; every other part of the row is one button that opens that deck's Deck screen. Default state: top-level decks visible, all collapsed.
- Columns per row (in this order): Deck name; True retention (percent, status text, delta badge); Remembered now / Mature cards (percent); Due (`due_today`, with `overdue` as "N overdue" text if above zero) and "next 7 days" (`forecast_7`); Avg per card (seconds); Time today and Time total; Active days ("5 of 7"). On narrow widths columns drop in this order: Time total, Active days, Avg per card, Mastery; the first three data columns never drop.
- No sparklines on the Dashboard rows.
- Required states: loading (skeleton rows), empty (no decks with cards: text "No cards yet. Study some cards and your Insights will appear here."), error (message plus "Try again" button), worst case (200,000 cards, 500 decks, depth 8; the tree list uses the existing fixed-row-height virtualiser `useVirtualRows` from `app/src/design/primitives/virtual.ts`).

### 8.3 Deck screen
- Header: breadcrumb (full deck path), Period segmented control, links "Detailed charts" and "Open in Browser" (search `deck:` for this deck).
- KPI tile row (one tile per KPI): True retention (value, target, status, delta, sparkline `retention_daily`); Remembered now or Mature cards; Workload (due today, overdue, next-7 bars from `forecast_next_7`, estimated minutes); Speed (avg and median seconds, sparkline `avg_secs_daily`); Time engaged (today, 7 days, 30 days, all time; sparkline `time_daily_ms`); Consistency (active days, reviews per active day, sparkline `reviews_daily`, plus streak text only when `insights.showDeckStreak` is true).
- Trouble spots panel: three titled lists (Leeches, Hardest cards, Hardest tags); each item is a link that opens the Browser with its `search` string; empty list shows "Nothing here. Nice."
- Card Map: legend, filter chips ("Wrong only", "Never answered", "Hide inactive"), sort control (Added, Due, Most wrong), theme control (Last answer / Ratio), then the tile grid. Sort "Most wrong" orders by wrong/(right+wrong) descending, never-answered last; "Due" orders by `due_day` ascending; "Added" is the order delivered by the server.
- Tile grid is ONE composite widget: roving tabindex, arrow keys move by one tile, Home/End jump to first/last, PageUp/PageDown move by one visible page, Enter opens Card Detail. Each tile has the accessible name "{state}, right {N}, wrong {M}" (state is "Right last time", "Wrong last time", "Not answered", plus ", suspended" or ", buried" when inactive). Tiles are plain elements. NO iframe, NO card HTML in the grid. Rows are virtualised with `useVirtualRows` using a row-chunking wrapper (the existing primitive is one-dimensional); column count comes from the container width via ResizeObserver.
- A "Show as table" toggle renders the same data as an accessible table (card id, state, right, wrong); this is the data-table fallback every chart in the kit has.
- Required states: loading, empty ("This deck has no cards."), error, worst case (50,000 cards).

### 8.4 Card Detail
- Shows the card question rendered with `CardFrame` (`app/src/features/card-frame/CardFrame.tsx`, sandboxed iframe, `CARD_SANDBOX="allow-scripts"`, ADR-0006), a "Show answer" toggle, and below it the stats block. Card HTML MUST NOT be injected into the app DOM.
- Stats block order and rules: (1) Right/wrong tally, always visible, not configurable: large "Right N", "Wrong M". (2) Configurable rows from `insights.cardStatRows` in the saved order, only those with `visible: true`: "Last reviewed" (relative text like "3 days ago" plus the absolute date in a tooltip), "Memory (FSRS)" (Difficulty, Stability, Retrievability from `stats_card`; hidden when FSRS is off or the card has no memory state), "Right in a row", "Lapses", "Average time".
- Controls: Back; previous/next card within the current sorted and filtered Card Map list (also Left/Right arrow keys); link "Full card info" (opens P11.18).
- Required states: loading, error, card deleted since the map loaded (message "This card no longer exists." and Back).

### 8.5 Tokens (all new tokens go in `app/src/design/tokens.css`; MUST NOT use raw hex, rgb(), hsl() or px values anywhere else)
New token names (exact): `--insights-right-bg`, `--insights-right-fg`, `--insights-wrong-bg`, `--insights-wrong-fg`, `--insights-unseen-bg`, `--insights-unseen-border`, `--insights-inactive-opacity`, `--insights-inactive-hatch`, `--insights-tile-size`, `--insights-tile-gap`. The ratio theme interpolates with `color-mix(in oklab, ...)` between the two `-bg` tokens. Reuse existing tokens for text, surfaces, spacing and motion.
Value constraints for the design-system agent (light mode / dark mode): right hue family green (OKLCH hue 140 to 160), wrong hue family red (OKLCH hue 20 to 30); light mode backgrounds lightness 0.88 to 0.93 and chroma 0.04 to 0.08, dark mode lightness 0.30 to 0.38; glyph/text on tile backgrounds contrast >= 4.5:1; tile border and focus ring contrast >= 3:1 against neighbours; a deuteranopia and protanopia simulation of the tile grid MUST still let a viewer tell right from wrong by glyph. `--insights-tile-size` is 24 px-equivalent and `--insights-tile-gap` 4 px-equivalent expressed through the existing spacing scale tokens.
Motion: only hover/focus feedback and row expand/collapse, springs on transform and opacity, and all of it off under Reduce Motion (`useReducedMotion`, `app/src/design/motion.ts:114`); honour Reduce Transparency.

### 8.6 Exact user-visible strings (English, via the `STRINGS` pattern in `app-frame/strings.ts`; migrate with i18next in P15.05)
Screen "Insights"; period "This week", "This month"; "True retention"; "Above target"; "Below target"; "Remembered now"; "Mature cards"; "Due today"; "overdue"; "Next 7 days"; "About {n} min"; "< 1 min"; "Avg per card"; "Median per card"; "Time today"; "Time total"; "Active days"; "{a} of {b} days"; "Right"; "Wrong"; "Not answered"; "Last reviewed"; "Memory (FSRS)"; "Difficulty"; "Stability"; "Retrievability"; "Right in a row"; "Lapses"; "Average time"; "Show answer"; "Full card info"; "Detailed charts"; "Open in Browser"; "Leeches"; "Hardest cards"; "Hardest tags"; "Nothing here. Nice."; "Hide inactive"; "Wrong only"; "Never answered"; "Show as table"; "Try again". Copy MUST stay plain and neutral; no exclamation marks, no gamified phrasing. The word "Anki" MUST NOT appear in the UI.

## 9. Settings specification
Location: Settings, tab **Appearance**, new section titled "Insights" (no new tab). Requires P11.15 (Settings screen) to be merged. Master updates `docs/DESIGN_SYSTEM.md` section 5.9 to list the new section.

Controls: (1) "Card map colours": radio group, "Last answer" (default) / "Ratio". (2) "Card statistics": an ordered list of the five configurable rows (Last reviewed, Memory (FSRS), Right in a row, Lapses, Average time); each row has a visibility checkbox and "Move up"/"Move down" buttons (drag and drop MAY be added but MUST NOT be the only way). (3) "Show study streak on deck screens": switch (default off). Right/wrong tally is not listed because it is always shown.

Keys and defaults (stored via D11; the Period toggle is session state and has NO key): `insights.mapTheme` = `"lastAnswer"`; `insights.showDeckStreak` = `false`; `insights.cardStatRows` = `[{"id":"lastReviewed","visible":true},{"id":"fsrsState","visible":true},{"id":"rightStreak","visible":true},{"id":"lapses","visible":true},{"id":"avgTime","visible":false}]`. Unknown ids in stored data are dropped; missing ids are appended with their default visibility.

## 10. Steps (master assigns real ids `P18.01`..`P18.10`; each step is at most about 500 changed lines, otherwise split into `a`/`b`)

Every dispatch for every step MUST include: `PLAN FILE: prompts/phase-P18-insights.md`, and `OWNER ANSWERS: A-Q24, A-Q10, A-Q6, A-Q8, A-Q13, A-Q17, A-P05.05, A-P16.01`. Every commit follows Conventional Commits, includes the step id, and contains no AI attribution lines. Core steps write tests first. Each agent works only inside its allowed paths on branch `agent/<name>/<STEP>` and never edits `docs/PROGRESS.md`.

| Step | P18 id | Owner agent | Allowed paths | Work | Done when | Depends on |
|---|---|---|---|---|---|---|
| S0 | n/a | master | `prompts/`, `docs/orchestration/*`, `docs/PROGRESS.md` | Save this document as `prompts/phase-18-insights.md`, register steps, add ASSIGNMENTS rows, record section 4 decisions in `docs/OPEN_QUESTIONS.md`, write the five commands and their types into `docs/contracts/ipc.md` (contract first, see section 14), grant `app/src/features/insights/` to ui-study in the dispatch text | rows exist; contract written; `tools/progress.ts` passes | none |
| S1 | .01 | queues-search | `crates/core/src/stats/` (new `insights.rs`, `insights_tree.rs`, edits to `graphs.rs` visibility only), `crates/core/benches/` | Make `ANSWERS`, `revlog_day_sql`, `MATURE_DAYS`, `to_u32` `pub(crate)`. Implement `insights_tree`, `deck_insights` (M1 to M8) per sections 5 and 6, with caching per D16. Add a bench with a 200k-card / 500k-revlog fixture | all section 5 formulas covered by unit and `insta` golden tests; `proptest` proves tree node == deck_insights node and roll-up == direct union; edge cases from section 12 pass; bench meets D16; `tools/gates/run.sh --level quick` green | P06.05 (done); sequence AFTER P15.01 (same agent and benches folder) |
| S2 | .02 | queues-search | `crates/core/src/stats/` (new `deck_map.rs`, `trouble.rs`, `card_insights.rs`) | `deck_map`, `trouble_spots`, `card_insights` (M9, M10, section 6) | tests for every rule in M9/M10, columnar vectors equal length, map payload under D16, search strings parse with the real search parser | S1 |
| S3 | .03 | queues-search (command bodies), ui-study (mocks) | `app/src-tauri/src/commands/stats.rs` (bodies), `app/src/ipc/mock/scenarios/stats.ts` | Implement the five commands from section 7; add mocks with realistic data including worst-case sizes | commands compile and return core data; mocks typecheck | S1, S2, **P09.02 merged** |
| S3m | n/a | master | `commands/mod.rs`, `lib.rs`, `app/src/ipc/bindings.ts`, `docs/contracts/ipc.md` | Register the five commands, run `just bindings`, commit the regenerated bindings, document the contract | `bindings-drift` CI check clean | S3 |
| S4 | .04 | design-system | `app/src/design/` (tokens, new components), `features/dev-gallery/` | Tokens (section 8.5); components `KpiCard`, `Sparkline` (reuse `design/charts` scales), `DeltaBadge`, `InsightsTile`, `TileGrid` (virtualised composite widget); gallery entries; Vitest tests; `no-raw-values.test.ts` passes | all components have gallery entries in both themes and both colour modes; axe has no violations; contrast and colour-blind checks from 8.5 pass | P10.07 (done); may run in parallel with S1 to S3 |
| S5 | .05 | ui-study (explicit grant of `app/src/features/insights/`) | `app/src/features/insights/` | Dashboard, Deck screen, Card Detail per section 8 using P09.02 hooks and P11.14/P11.18 components | every state in 8.2 to 8.4 implemented; component and interaction tests; Playwright flows run against mocks | S3m, S4, **P09.02, P11.14, P11.18 and P02.09 (real `render_card`) merged** |
| S5r | .06 | design-system | `app/src/features/app-frame/` | Sidebar, palette, `ScreenId`, icon, strings per 8.1 (the same pattern as FRAME-WIRE-3) | navigation works by mouse, keyboard and palette | S5 |
| S6 | .07 | ui-authoring | `app/src/features/settings/` | Section from section 9, persistence per D11 | toggling any control changes the Deck screen and Card Detail immediately and survives restart | S5, **P11.15 and P11.12 merged** |
| S7 | .08 | design-system and ui-study | `app/e2e/`, gallery | Playwright e2e on mocks, axe scans (DESIGN_SYSTEM section 9), visual baselines (light, dark, both themes), `/design-review` on every UI step | all green; findings fixed | S5, S5r, S6 |
| S8 | n/a | master | docs | Update DESIGN_SYSTEM (Insights, KPI card pattern, settings section 5.9), ANKI_ANALYSIS (right/wrong and retention window semantics), ARCHITECTURE section 7 (D16 budgets), `docs/OPEN_QUESTIONS.md`, LOG, BOARD | docs match behaviour | S1 to S7 |
| S9 | .09 | master with owner agents | n/a | Integration: full `just check`, `just parity` if revlog helpers changed, real-app run (section 13) | section 13 checklist all green | S1 to S8 |
| S10 | .10 | platform | `app/src-tauri/tauri.conf.json`, `app/src-tauri/capabilities/` | Strict CSP (D12): `default-src 'self'`, no remote connect-src, dev-server allowance only in the dev config; verify the card iframe, fonts and HMR still work; add a test or doc line proving the main window makes no outbound requests | app runs and card rendering works under the CSP | none (schedule when platform is free; non-blocking) |

**Ownership facts verified in code:** queues-search owns `crates/core/src/stats/` and the stats command bodies; platform owns `app/src-tauri/` except command bodies; design-system owns `tokens.css`, `design/charts`, `features/dev-gallery`, `app-frame/screens.tsx`; ui-study owns `features/stats` and `features/card-info`; ui-authoring owns `features/settings`; master alone owns `commands/mod.rs`, `lib.rs`, `bindings.ts`, `docs/orchestration/*`, `docs/PROGRESS.md`. `app/src/features/insights/` currently belongs to no agent; S0 grants it to ui-study.

## 11. Sequencing, blockers and collisions (state on 2026-11-26/28; re-check `docs/orchestration/LOG.md`, which is authoritative; BOARD.md was last regenerated 2025-11-25 and is stale)

- **Can start now:** S1 (after P15.01), S4, S10.
- **Blocked on P09.02** (collection-access helper and query/invalidation hooks; not done): S3, S5.
- **Blocked on merges:** P11.14 (Statistics) and P11.18 (Card Info) are complete but unmerged (branches `082ded1`/`506bc5e` and `ad921ba`, in the merge queue); P11.15 (Settings) is in the merge queue; P11.12 is in flight. S5 needs P11.14 and P11.18; S6 needs P11.15 and P11.12. S5 also needs `render_card` (P02.09) to be real; it was a stub when verified.
- **In flight now:** P11.12 (ui-authoring), P12.02 (ui-study), P15.01 (queues-search), STORAGE-PERF, PARITY-PKG, P13.08, P14.01, PARITY-IO/IO-WRITE, PARITY-FSRS2, FRAME-WIRE-3. Do not dispatch S1 to queues-search until P15.01 finishes. Shared hot files: `commands/stats.rs`, `design/tokens.css`, `app-frame/screens.tsx`; serialise edits to them.

## 12. Required test matrix

Core (`crates/core`): empty deck; deck with only new cards; deck with only suspended or buried cards; card in a filtered deck (counted under its home deck, filtered deck absent from tree); nested decks to depth 8 (parent equals direct union; total time equals the sum over every card); deck whose subdecks use different presets (mixed target per D9); rollover-hour boundary (answer at 03:59 vs 04:01 with rollover 4); DST day, asserting the existing fixed-offset behaviour (`scheduler/timing.rs:8-10`); revlog rows of type 4 and 5 and ease 0 excluded; rows with `time = 0`; FSRS on and off, including cards without memory state; windows (current vs previous boundaries: study days -6/-7, -29/-30); median with odd and even counts and with a single row; streak across a gap and with no answers today; tag aggregation with tags excluded; all results reproducible under `FixedClock`. Property tests: tree node == deck insights node; parent == union. Bench: D16.
Frontend: component and interaction tests for every new component; keyboard navigation of the tile grid; theme switch; each required state; settings persistence round trip. Playwright against mocks; axe scans; visual baselines for light/dark, both map themes, and Reduce Motion.

## 13. Final acceptance (run in the real app: `/run` or `just dev`, never on type-check alone)
1. Seed a collection: nested decks (3 levels), mixed FSRS and non-FSRS presets, suspended/buried cards, a filtered deck, 20k cards in one deck with revlog history.
2. Dashboard: tree roll-ups correct (spot-check one parent against its children), week/month toggle changes deltas, rows open the Deck screen, chevrons only expand.
3. Deck screen: every KPI tile shows a value or an em dash; Trouble spot links open Browser with the right search; Card Map shows green, red and white tiles correctly in the Last answer theme; switch to Ratio and see the gradient; inactive tiles are hatched; filter chips work; keyboard navigation works; "Show as table" works.
4. Card Detail: card renders in the sandboxed iframe only; tally always shown; toggling rows in Settings changes this screen on next view; "Full card info" opens P11.18.
5. No network request occurs while using Insights (verify in dev tools or, after S10, by CSP).
6. Light and dark mode, Reduce Motion on, screen-reader labels spot-checked, window resized to narrow width.
7. `tools/gates/run.sh --level merge`, `just check`, `/design-review`, `/review` all pass.

## 14. Items to verify in code before relying on them (each has a fixed resolution; none requires asking the owner)

**Already resolved by the Opus re-check on 2026-11-26 (treat as facts):**
- VERIFY-1 RESOLVED → D11. Always use undoable `set_config_json`. `Op::SkipUndo` clears the undo stack.
- VERIFY-3 RESOLVED in part. The parser supports `cid:` and `nid:` (`crates/core/src/search/parser.rs:647-648`), as well as `deck:`, `tag:`, `prop:lapses>N`, `is:suspended` and `is:buried`. The wildcard escaping helper is `escape_wildcards` in `crates/core/src/search/builder.rs:64`. Hardest-card links use `cid:<id>`. Still to check at implementation: whether `builder.rs` exposes a public builder for whole `deck:"…"` and `tag:…` terms. If it does, use it. If not, wrap names in double quotes after `escape_wildcards`, and prove every generated string parses in a unit test that calls the real parser.
- VERIFY-4 RESOLVED. P02.09 (core render pipeline) is merged (f01134f). The Tauri `render_card` command (`app/src-tauri/src/commands/render.rs:10`) is still a stub until P09.02. So the Card Detail render is blocked only on P09.02 and the `render_card` wiring that follows it.
- VERIFY-5 RESOLVED. `bindings.ts` types `CardId`, `DeckId` and `NoteId` as `number`. Use the `CardId` and `DeckId` newtypes (`jade_core::ids`) in all Rust Insights types instead of raw `i64`, so they bind to these existing TS types.
- VERIFY-8 RESOLVED. `decks/tree.rs` has no rule that hides the Default deck. Insights applies its own rule: hide deck id 1 when its subtree has zero cards and it has no children. Filtered decks are flagged by `deck.is_filtered()` (`decks/tree.rs:34`). Exclude them.
- VERIFY-9 RESOLVED. "FSRS enabled" means `prefs.fsrs` (the collection Preferences), exactly as `graphs.rs:147` reads it.
- P18 RESOLVED → P18 (section 0).
- Status RESOLVED. P04.04 is merged (396a5f4), so it is not a blocker. P09.02 and P09.02b are reported done but are not merged yet (merge queue). P11.14 (reported done at 082ded1), P11.18 (reported done at ad921ba) and P11.15 are not ticked in PROGRESS and sit in the "UI chain" near the end of the merge queue (LOG 2026-11-28T00:12Z). FRAME-WIRE-3 already added a `card-info` route, and its report says that passing the selected card needs a bus payload ("later CCR"). Card Detail's "Full card info" link depends on that CCR.
- Contract rule. `commands/stats.rs` says its signatures are contract (`docs/contracts/ipc.md`), and changing them is a CCR. The five new commands are therefore a contract addition: master writes them into `docs/contracts/ipc.md` in S0, BEFORE S1 is dispatched, so the queues-search agent implements against a fixed contract.

**Still to verify at implementation (fixed fallbacks):**
- **VERIFY-2 (duration formatter):** `grep -rn "formatDuration\|formatTime" app/src`. Reuse an existing formatter if present (P11.14/P11.18 likely have one); otherwise add one in `app/src/design/` with unit tests, owned by design-system.
- **VERIFY-3 (search strings):** find the search-string escaping helper in `crates/core/src/search/` (`grep -n "escape" crates/core/src/search/*.rs`) and confirm the syntax for `deck:`, `tag:`, `cid:` and `prop:lapses`. Build all `search` strings with that helper. Known-valid: `tag:`, `deck:`, `prop:lapses>N`, `is:suspended`, `is:buried`; there is NO `is:leech` (use `tag:leech`). If `cid:` is unsupported use `nid:` of the card's note.
- **VERIFY-6 (P09.02 hooks):** read what P09.02 delivers (collection access helper in `app/src-tauri/src/profile/state.rs`, frontend query/invalidation hooks). Use exactly those; if P09.02 does not provide frontend hooks, add them in the P09.02 follow-up, not in Insights.
- **VERIFY-7 (tokens):** open `app/src/design/tokens.css` and reuse existing neutral/surface/border/text tokens by their real names; only the ten `--insights-*` tokens in 8.5 are new.
- **VERIFY-10 (query plans):** run `EXPLAIN QUERY PLAN` for the windowed revlog queries; confirm `ix_revlog_cid` (and `ix_cards_sched`, partial `idx_cards_odid`) are used. If a full scan appears and D16 is missed, follow D16's ordering (cache first, index/migration last).
- **VERIFY-11 (step layout):** per section 0, copy the heading/field layout of an existing step.

## 15. Guardrails: things that MUST NOT happen
- No business logic in React except the single ratio-colour interpolation in D6 and trivial display formatting; no scheduling, search or stats math.
- No card HTML outside the sandboxed iframe; no iframe per tile.
- No raw colour or size values outside `tokens.css`; no hard-coded strings outside the strings module.
- No new dependency; no network; no telemetry; no `unwrap`/`expect` in non-test Rust; no `SystemTime::now()`/`Utc::now()` in core.
- No re-capping of `revlog.time`; no counting of revlog types 4/5 or ease 0; no averaging of averages in roll-ups.
- No streak flames or gamified copy; no health score; no projections; no new window.
- Do not weaken or skip failing tests; do not edit `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`; do not edit shared master-owned files from sub-agent branches.
- No Claude attribution lines in commits or docs.

## 16. Text to append to `docs/OPEN_QUESTIONS.md` and `docs/orchestration/LOG.md`
OPEN_QUESTIONS (one entry, owner may veto): "Insights planning session decisions D1 to D16 (prompts/phase-P18-insights.md section 4), decided on the owner's delegation: Hard counts as right; never-answered includes unseen new cards; suspended/buried shown as inactive; filtered-deck cards counted under home deck; parent target retention is card-weighted mean; mastery is retrievability with FSRS else mature share; streak is secondary and off by default; Insights prefs use the config path (undo behaviour per VERIFY-1); CSP hardening split into a non-blocking step."
LOG: "<date>: Owner requested per-deck KPI dashboard 'Insights' (deck-tree roll-ups, time per question and time engaged, green/red/white card map with ratio-gradient alternate theme, per-card right/wrong stats with configurable extras). Local-only, no AI. Spec: prompts/phase-P18-insights.md. Steps S0 to S10 registered. Blocked on P09.02, P11.14/P11.18/P11.15 merges, P02.09 render_card."

---

## Steps

### P18.01 — Insights core: tree and deck KPIs
**Read:** sections 2, 4–6, 12, D16; crates/core/src/stats/graphs.rs
**Do:** Make `ANSWERS`, `revlog_day_sql`, `MATURE_DAYS`, `to_u32` `pub(crate)`. Implement `insights_tree` and `deck_insights` (M1–M8) per sections 5–6 in new `stats/insights.rs`/`insights_tree.rs`, with caching per D16; add a 200k-card / 500k-revlog bench in `crates/core/benches/`. Owner: queues-search, after P15.01.
**Tests:** All section 5 formulas covered by unit and `insta` golden tests; `proptest` proves tree node == deck_insights node and roll-up == direct union; section 12 edge cases pass; bench meets D16. Done when: the above and quick gates green.
**Commit:** `feat(stats): insights tree and deck KPIs (P18.01)`

### P18.02 — Insights core: card map, trouble spots, card insights
**Read:** sections 5 (M9, M10), 6
**Do:** `deck_map`, `trouble_spots`, `card_insights` in new `stats/deck_map.rs`, `trouble.rs`, `card_insights.rs`; search strings built with the search builder/escaping helper (VERIFY-3).
**Tests:** Tests for every M9/M10 rule; columnar vectors equal length; map payload under D16; every search string parses with the real parser. Done when: all pass.
**Commit:** `feat(stats): card map, trouble spots, card insights (P18.02)`

### P18.03 — Insights IPC commands and mocks
**Read:** section 7; docs/contracts/ipc.md
**Do:** Implement the five `stats_*` command bodies (queues-search) in `commands/stats.rs` via the P09.02 collection helper; ui-study adds realistic mocks incl. worst-case sizes in `app/src/ipc/mock/scenarios/stats.ts`. Master registers commands and regenerates bindings (S3m).
**Tests:** Commands compile and return core data; mocks typecheck; bindings-drift clean. Done when: the above.
**Commit:** `feat(stats): insights commands (P18.03)`

### P18.04 — Insights design components and tokens
**Read:** section 8.5; DESIGN_SYSTEM
**Do:** Ten `--insights-*` tokens in tokens.css; components `KpiCard`, `Sparkline` (reuse design/charts scales), `DeltaBadge`, `InsightsTile`, `TileGrid` (virtualised composite widget); gallery entries; Vitest.
**Tests:** All components have gallery entries in both themes and colour modes; axe 0 violations; contrast and colour-blind checks from 8.5 pass; no-raw-values passes. Done when: the above.
**Commit:** `feat(design): insights components and tokens (P18.04)`

### P18.05 — Insights screens
**Read:** sections 8.1–8.4, 8.6
**Do:** Dashboard, Deck screen, Card Detail in `app/src/features/insights/` (granted to ui-study) using P09.02 hooks and P11.14/P11.18 components.
**Tests:** Every state in 8.2–8.4; component and interaction tests; Playwright flows against mocks. Done when: the above.
**Commit:** `feat(insights): dashboard, deck screen, card detail (P18.05)`

### P18.06 — Insights navigation
**Read:** section 8.1
**Do:** Sidebar entry after Stats, palette entry, `ScreenId` insights, icon and strings (FRAME-WIRE-3 pattern).
**Tests:** Navigation works by mouse, keyboard and palette. Done when: the above.
**Commit:** `feat(app-frame): insights navigation (P18.06)`

### P18.07 — Insights settings
**Read:** sections 9, D11
**Do:** Settings → Appearance → Insights section; persistence only via undoable `set_config_json` (never Op::SkipUndo).
**Tests:** Toggling any control changes the Deck screen and Card Detail immediately and survives restart; undo history intact. Done when: the above.
**Commit:** `feat(settings): insights settings (P18.07)`

### P18.08 — Insights e2e, axe and visual baselines
**Read:** sections 12, 13; DESIGN_SYSTEM §9
**Do:** Playwright e2e on mocks, axe scans, visual baselines (light/dark, both map themes, Reduce Motion), design review findings fixed.
**Tests:** All green; findings fixed. Done when: the above.
**Commit:** `test(insights): e2e, axe and visual baselines (P18.08)`

### P18.09 — Insights integration and acceptance
**Read:** sections 13, S8
**Do:** Master with owners: docs updates (DESIGN_SYSTEM, ANKI_ANALYSIS, ARCHITECTURE §7 budgets), full `just check`, `just parity` if revlog helpers changed, real-app run per section 13.
**Tests:** Section 13 checklist all green. Done when: the above.
**Commit:** `chore(insights): integration and acceptance (P18.09)`

### P18.10 — Strict CSP
**Read:** D12
**Do:** Strict CSP in tauri.conf.json/capabilities: `default-src 'self'`, no remote connect-src, dev-server allowance only in dev config; verify card iframe, fonts, HMR; test or doc line proving no outbound requests.
**Tests:** App runs and card rendering works under the CSP. Done when: the above.
**Commit:** `feat(security): strict CSP (P18.10)`

### P18.11 — Insights on/off toggle (default off; persists once on)
**Read:** D11; docs/ANSWERS_FOR_OPEN_QUESTIONS.md A-P18 (owner, 2026-12-01)
**Do:** A setting that switches the whole Insights feature on and off. Default **off**: no sidebar or palette entry, no Insights tiles, no stats_insights_* calls. Once the user turns it on, the choice persists for every later session. Store it only through the undoable config path (`set_config_json`, D11), never `Op::SkipUndo`. Place it in Settings → Appearance → Insights (P18.07's section).
**Tests:** Default off on a fresh profile (nothing Insights-related rendered or requested); turning it on shows navigation and screens immediately and survives restart; turning it off hides them again; undo history intact. Done when: the above.
**Commit:** `feat(settings): insights on/off toggle (P18.11)`
