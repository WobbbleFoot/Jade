//! [`Node`] tree → parameterised SQL (ANALYSIS §16 RULE). Port of Anki's
//! `rslib/src/search/sqlwriter.rs`.
//!
//! Every user-supplied string is a bound parameter (`?N`). The only values written into the SQL
//! text are numbers the parser already validated and ids this module looked up itself, so a
//! search value can never change the shape of the query.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::ops::Range;
use std::rc::Rc;

use regex::Regex;
use rusqlite::OptionalExtension as _;

use super::SearchOrder;
use super::parser::{
    FieldSearchMode, Node, Operator, PropertyKind, RatingKind, SearchNode, StateKind, TemplateKind,
};
use super::sqlfuncs::without_combining;
use crate::browser::BrowserColumn;
use crate::collection::Collection;
use crate::decks::{DeckKind, FilteredSearchOrder};
use crate::error::{AppError, Result};
use crate::scheduler::timing::SchedTimingToday;

/// Which rows the query returns.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SearchMode {
    Cards,
    Notes,
}

impl From<crate::browser::BrowserMode> for SearchMode {
    fn from(mode: crate::browser::BrowserMode) -> Self {
        match mode {
            crate::browser::BrowserMode::Cards => Self::Cards,
            crate::browser::BrowserMode::Notes => Self::Notes,
        }
    }
}

/// Queue/type numbers (ANALYSIS §3.3).
const QUEUE_SUSPENDED: i8 = -1;
const QUEUE_SCHED_BURIED: i8 = -2;
const QUEUE_USER_BURIED: i8 = -3;
const QUEUE_LEARN: i8 = 1;
const QUEUE_REVIEW: i8 = 2;
const QUEUE_DAY_LEARN: i8 = 3;
const QUEUE_PREVIEW: i8 = 4;
const DAY_SECS: i64 = 86_400;

/// Text processing applied to both the sort field and the fields before matching (Anki's
/// `ProcessTextFlags`, anki-ref `rslib/src/search/sqlwriter.rs:219-225`).
#[derive(Debug, Clone, Copy, Default)]
struct TextFlags {
    /// Combining marks removed from the term and the columns (`nc:`, ignore accents).
    no_combining: bool,
    /// Cloze markup replaced by its text (`sc:`).
    strip_clozes: bool,
}

/// The fields unqualified text reads when some field is excluded from search (SEARCH-EXCLUDED-
/// FIELDS; Anki `included_fields_by_notetype`, anki-ref `rslib/src/search/sqlwriter.rs:792-822`).
/// A type with every field excluded is in neither list.
struct ExcludedFields {
    /// Types with no excluded field: searched as with no exclusion, in one `n.mid IN (…)`.
    unaffected: Vec<i64>,
    /// Types with some fields excluded (Anki `UnqualifiedSearchContext`, :1056-1061).
    partial: Vec<PartialType>,
}

struct PartialType {
    ntid: i64,
    /// The type's field count (its `fields` rows).
    total_fields: u32,
    /// The sort field is excluded: `sfld` is not searched.
    sort_field_excluded: bool,
    /// Runs of adjacent included ords.
    ranges: Vec<Range<u32>>,
}

/// One pass over the `fields` rows. `None` when no field is excluded, so the SQL stays as it was.
/// A config that is not valid JSON counts as not excluded (search keeps working).
fn load_excluded_fields(col: &Collection) -> Result<Option<ExcludedFields>> {
    let mut stmt = col.storage.db().prepare_cached(
        "SELECT f.ntid, f.ord, \
         CASE WHEN json_valid(f.config) \
         THEN coalesce(json_extract(f.config, '$.excludeFromSearch'), 0) ELSE 0 END, \
         CASE WHEN json_valid(nt.config) \
         THEN coalesce(json_extract(nt.config, '$.sortFieldIdx'), 0) ELSE 0 END \
         FROM fields f JOIN notetypes nt ON nt.id = f.ntid ORDER BY f.ntid, f.ord",
    )?;
    let mut rows = stmt.query([])?;
    let mut types: Vec<TypeFields> = Vec::new();
    let mut any_excluded = false;
    while let Some(row) = rows.next()? {
        let (ntid, ord, excluded, sort_idx): (i64, i64, i64, i64) =
            (row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?);
        let ord = u32::try_from(ord)
            .map_err(|_| AppError::db(format!("note type {ntid}: bad field ord {ord}")))?;
        let t = match types.last_mut() {
            Some(t) if t.ntid == ntid => t,
            _ => {
                types.push(TypeFields {
                    ntid,
                    sort_idx,
                    total: 0,
                    included: Vec::new(),
                    sort_field_excluded: false,
                });
                let Some(t) = types.last_mut() else { continue };
                t
            }
        };
        t.total += 1;
        if excluded != 0 {
            any_excluded = true;
            t.sort_field_excluded |= i64::from(ord) == t.sort_idx;
        } else {
            t.included.push(ord);
        }
    }
    if !any_excluded {
        return Ok(None);
    }
    let mut out = ExcludedFields {
        unaffected: Vec::new(),
        partial: Vec::new(),
    };
    for t in types {
        if t.included.len() == t.total as usize {
            out.unaffected.push(t.ntid);
        } else if !t.included.is_empty() {
            out.partial.push(PartialType {
                ntid: t.ntid,
                total_fields: t.total,
                sort_field_excluded: t.sort_field_excluded,
                ranges: collect_ranges(&t.included),
            });
        }
    }
    Ok(Some(out))
}

/// [`load_excluded_fields`]' per-type accumulator.
struct TypeFields {
    ntid: i64,
    sort_idx: i64,
    total: u32,
    included: Vec<u32>,
    sort_field_excluded: bool,
}

/// Ascending ords → runs of adjacent ords (Anki `collect_ranges(true)`, sqlwriter.rs:1023-1045).
fn collect_ranges(ords: &[u32]) -> Vec<Range<u32>> {
    let mut out: Vec<Range<u32>> = Vec::new();
    for &ord in ords {
        match out.last_mut() {
            Some(run) if run.end == ord => run.end = ord + 1,
            _ => out.push(ord..ord + 1),
        }
    }
    out
}

/// Builds the full `SELECT` for `nodes` with its bound arguments.
pub(crate) fn build_query(
    col: &Collection,
    nodes: &[Node],
    mode: SearchMode,
    order: &SearchOrder,
) -> Result<(String, Vec<String>)> {
    build_query_with(col, nodes, mode, order, true)
}

/// [`build_query`]; `notes_driven: false` turns off the notes-driven form (R53), so the
/// differential tests can compare it with the join. It does not turn off the one-pass form
/// ([`is_one_pass`]), which is needed for the order, not for speed; `one_pass_matches_join_rows`
/// compares its rows with the join's.
pub(super) fn build_query_with(
    col: &Collection,
    nodes: &[Node],
    mode: SearchMode,
    order: &SearchOrder,
    notes_driven: bool,
) -> Result<(String, Vec<String>)> {
    let mut writer = SqlWriter::new(col)?;
    writer.write_nodes(nodes)?;
    if notes_driven
        && mode == SearchMode::Notes
        && writer.notes_only()
        && let Some(order_sql) = notes_driven_order(order)
    {
        // NOTES-FILTER-ALL-BUDGET (R53): a notes-only term holds for all of a note's cards or
        // none, so reading notes alone (EXISTS drops notes without cards, as the join does)
        // gives the same notes without the join or GROUP BY. The parentheses keep a top-level
        // OR inside the search.
        let sql = format!(
            "SELECT n.id FROM notes n WHERE ({}) \
             AND EXISTS (SELECT 1 FROM cards c WHERE c.nid = n.id){order_sql}",
            writer.sql
        );
        return Ok((sql, writer.args));
    }
    let one_pass = match order {
        SearchOrder::Column { column, .. } => one_pass_form(col, mode, *column, &writer)?,
        _ => None,
    };
    let mut sql = format!(
        "SELECT {} FROM {}",
        id_column(mode),
        if writer.cards_first(mode) && sorts_by_card(order) {
            CARDS_FIRST
        } else {
            from_clause(mode, order)
        }
    );
    // NOTES-DUE-SORT-EXACT: in the one-pass forms the group holds every card of a matching
    // note, so a note's sort key reads all its cards as in Anki.
    match one_pass {
        Some(OnePassForm::Having) => {}
        Some(OnePassForm::MatchingNotes) => {
            sql.push_str(" WHERE ");
            sql.push_str(&notes_with_matching_card(&writer));
        }
        None => {
            sql.push_str(" WHERE ");
            sql.push_str(&writer.sql);
        }
    }
    if mode == SearchMode::Notes {
        sql.push_str(" GROUP BY ");
        sql.push_str(writer.notes_group_key());
        if one_pass == Some(OnePassForm::Having) {
            sql.push_str(" HAVING ");
            sql.push_str(&any_card_matches(&writer));
        }
    }
    let order_sql = match order {
        SearchOrder::Filtered(filtered)
            if mode == SearchMode::Cards
                && is_fsrs_filtered_order(*filtered)
                && col.get_preferences()?.fsrs =>
        {
            let default_dr = col
                .get_deck_config(crate::ids::DeckConfigId::DEFAULT)?
                .map_or(0.9, |c| c.inner.desired_retention);
            fsrs_filtered_order(&mut writer, *filtered, default_dr)
        }
        _ => order_clause(order, mode, &SortContext::new(col, order, writer.timing)?),
    };
    if !order_sql.is_empty() {
        sql.push_str(" ORDER BY ");
        sql.push_str(&order_sql);
    }
    Ok((sql, writer.args))
}

/// The number of rows [`build_query`] finds, as a `SELECT` with its bound arguments.
pub(crate) fn build_count_query(
    col: &Collection,
    nodes: &[Node],
    mode: SearchMode,
) -> Result<(String, Vec<String>)> {
    let mut writer = SqlWriter::new(col)?;
    writer.write_nodes(nodes)?;
    if writer.cards_first(mode) {
        let sql = format!("SELECT COUNT(*) FROM {CARDS_FIRST} WHERE {}", writer.sql);
        return Ok((sql, writer.args));
    }
    let (sql, args) = build_query(col, nodes, mode, &SearchOrder::None)?;
    Ok((format!("SELECT COUNT(*) FROM ({sql})"), args))
}

/// The `FROM` of a cards search that filters by cards alone (PERF-CORE): `CROSS JOIN` makes
/// SQLite filter the cards first and look up the notes of the matches only. Left to itself it
/// walks every note and finds its cards one by one (`is:due` at 200k cards: 92 → 31 ms a pass).
const CARDS_FIRST: &str = "cards c CROSS JOIN notes n ON c.nid = n.id";

/// Whether `order` is a browser column whose sort keys are all in `cards`. They end in the card
/// id, so the join order cannot change the result; `SearchOrder::None` has no such promise.
fn sorts_by_card(order: &SearchOrder) -> bool {
    matches!(order, SearchOrder::Column { column, .. } if !matches!(
        column,
        BrowserColumn::SortField
            | BrowserColumn::CardCreated
            | BrowserColumn::NoteModified
            | BrowserColumn::Notetype
            | BrowserColumn::Template
            | BrowserColumn::Tags
    ))
}

/// The `ORDER BY` of a notes-driven search, `None` when `order` needs the cards. Notes mode
/// sorts Created by `n.id, MIN(c.ord), n.id` and Filtered by `n.id`; `n.id` is unique, so
/// `n.id` alone gives the same order.
fn notes_driven_order(order: &SearchOrder) -> Option<&'static str> {
    match order {
        SearchOrder::None => Some(""),
        SearchOrder::Filtered(_) => Some(" ORDER BY n.id"),
        SearchOrder::Column {
            column: BrowserColumn::CardCreated,
            reverse,
        } => Some(if *reverse {
            " ORDER BY n.id DESC"
        } else {
            " ORDER BY n.id ASC"
        }),
        SearchOrder::Column { .. } => None,
    }
}

/// Whether notes mode sorts `column` by a value over all the note's cards, as its cell shows and
/// as Anki's `note_*_order.sql` tables do (anki-ref `rslib/src/search/mod.rs:417-433`): the
/// earliest due, a sum, an average, the latest change, the number of decks or the card count.
fn whole_note_key(column: BrowserColumn) -> bool {
    matches!(
        column,
        BrowserColumn::Deck
            | BrowserColumn::Due
            | BrowserColumn::Interval
            | BrowserColumn::Ease
            | BrowserColumn::Stability
            | BrowserColumn::Retrievability
            | BrowserColumn::Reps
            | BrowserColumn::Lapses
            | BrowserColumn::CardModified
            | BrowserColumn::CardCount
    )
}

/// Notes mode sorted by a [`whole_note_key`] over a search that filters cards: the one-pass form
/// (NOTES-DUE-SORT-EXACT, BROWSER-SORT). The joined form groups only the matched cards, so the
/// key would miss a note's unmatched cards; with no card filter (the empty search, `deck:*`,
/// notes-only terms) every card of a matching note is in its group and the join is exact.
fn is_one_pass(mode: SearchMode, column: BrowserColumn, writer: &SqlWriter<'_>) -> bool {
    mode == SearchMode::Notes && whole_note_key(column) && writer.cards_filtered
}

/// How a one-pass search keeps the notes with a matching card. Both forms give the same
/// rows; they differ in cost (NOTES-DUE-SORT-EXACT r2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OnePassForm {
    /// Group every card and match in `HAVING`: one flat scan of all cards, whatever the search
    /// matches. Cheaper for a dense search.
    Having,
    /// `WHERE c.nid IN (SELECT c.nid … WHERE <search>)`: reads the matching cards first, then
    /// only those notes' cards. Cost grows with the matches; a selective search keeps its index.
    MatchingNotes,
}

/// A search matching at least `DENSE_NUM / DENSE_DEN` of all cards takes the `HAVING` form.
/// Source: the `browser_first_page` bench at 200k cards (NOTES-DUE-SORT-EXACT r1 quiet slot,
/// sqlite3 3.54.1 on the bench database). `HAVING` is a flat scan, about 92 ms whatever the
/// search matches. The `IN` form costs per match: about 146 ms when every card matches, 6.6 ms
/// for 1 card in 1000 and 0.1 ms for one card. They break even near 92 / 146 = 63 % of the
/// cards, rounded down to 3/5.
pub(crate) const DENSE_NUM: i64 = 3;
pub(crate) const DENSE_DEN: i64 = 5;

/// The number of matching cards from which a search counts as dense: `DENSE_NUM / DENSE_DEN`
/// of `cards`, rounded up. It is 0 only for an empty collection.
pub(crate) fn dense_threshold(cards: i64) -> i64 {
    cards
        .saturating_mul(DENSE_NUM)
        .saturating_add(DENSE_DEN - 1)
        / DENSE_DEN
}

#[cfg(test)]
thread_local! {
    static FORCED_ONE_PASS: std::cell::Cell<Option<OnePassForm>> = const { std::cell::Cell::new(None) };
}

/// Tests: while the returned guard lives, every one-pass search on this thread takes `form`
/// (`None` = choose by count), so both forms are tested on every path (query, page, keyed).
/// Dropping the guard, also on a panic, puts back the form it replaced (NOTES-DUE-PROBE).
#[cfg(test)]
pub(crate) fn force_one_pass_form(form: Option<OnePassForm>) -> ForcedOnePass {
    ForcedOnePass {
        previous: FORCED_ONE_PASS.with(|forced| forced.replace(form)),
        _same_thread: std::marker::PhantomData,
    }
}

/// The scope of a [`force_one_pass_form`]. Guards must drop in the reverse order of their
/// creation (as scoped `let` bindings do), since each puts back the form it replaced. It is
/// `!Send`: the form lives in a thread-local, so the guard must drop on its own thread.
#[cfg(test)]
#[must_use = "the form is forced only while the guard lives"]
pub(crate) struct ForcedOnePass {
    previous: Option<OnePassForm>,
    _same_thread: std::marker::PhantomData<*const ()>,
}

#[cfg(test)]
impl Drop for ForcedOnePass {
    fn drop(&mut self) {
        FORCED_ONE_PASS.with(|forced| forced.set(self.previous));
    }
}

#[cfg(test)]
thread_local! {
    static FORCED_TEMPLATE_PAIRS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Tests: while the returned guard lives, `card:<name>` on this thread always takes Anki's
/// `(n.mid, c.ord)` pair form (`false` when no template matches), never the `c.ord` rewrite
/// (CARD-NAME-ORD-REWRITE), so a differential test can compare the two. Dropping the guard puts back the previous setting.
#[cfg(test)]
pub(crate) fn force_template_pairs() -> ForcedTemplatePairs {
    ForcedTemplatePairs {
        previous: FORCED_TEMPLATE_PAIRS.with(|forced| forced.replace(true)),
        _same_thread: std::marker::PhantomData,
    }
}

/// The scope of a [`force_template_pairs`]; `!Send`, like [`ForcedOnePass`].
#[cfg(test)]
#[must_use = "the pair form is forced only while the guard lives"]
pub(crate) struct ForcedTemplatePairs {
    previous: bool,
    _same_thread: std::marker::PhantomData<*const ()>,
}

#[cfg(test)]
impl Drop for ForcedTemplatePairs {
    fn drop(&mut self) {
        FORCED_TEMPLATE_PAIRS.with(|forced| forced.set(self.previous));
    }
}

/// Whether a [`force_template_pairs`] guard is live on this thread.
#[cfg(test)]
fn template_pairs_forced() -> bool {
    FORCED_TEMPLATE_PAIRS.with(std::cell::Cell::get)
}

/// Outside tests, the pair form is never forced.
#[cfg(not(test))]
fn template_pairs_forced() -> bool {
    false
}

/// The one-pass form for this search, `None` when it is not one-pass ([`is_one_pass`]).
/// Counts the matching cards up to the dense threshold. It counts only the matched cards, not
/// every card of their notes that the `IN` form reads: on multi-card notes `IN` can read more
/// (`card:1` on 2-card notes reads them all), but an exact count of those cost more than the
/// form it picks saved (NOTES-DUE-PROBE bench: 81 ms to save 42 ms at 200k cards). The count stops at the threshold, so
/// a dense search reads only part of the table; a sparse one with an index (`cid:`) reads its
/// few rows. The collection caches no card count, so it is read here with
/// `SELECT COUNT(*) FROM cards`, which walks the table's smallest index.
fn one_pass_form(
    col: &Collection,
    mode: SearchMode,
    column: BrowserColumn,
    writer: &SqlWriter<'_>,
) -> Result<Option<OnePassForm>> {
    if !is_one_pass(mode, column, writer) {
        return Ok(None);
    }
    #[cfg(test)]
    if let Some(form) = FORCED_ONE_PASS.with(std::cell::Cell::get) {
        return Ok(Some(form));
    }
    let db = col.storage.db();
    let cards: i64 = db.query_row("SELECT COUNT(*) FROM cards", [], |row| row.get(0))?;
    let threshold = dense_threshold(cards);
    if threshold == 0 {
        return Ok(Some(OnePassForm::MatchingNotes));
    }
    // The threshold is an integer, so it is inlined; the search keeps its `?1..?N`.
    let sql = format!(
        "SELECT COUNT(*) FROM (SELECT 1 FROM {} WHERE ({}) LIMIT {threshold})",
        matching_cards_from(writer),
        writer.sql
    );
    let matched: i64 = db.query_row(
        &sql,
        rusqlite::params_from_iter(writer.args.iter()),
        |row| row.get(0),
    )?;
    Ok(Some(if matched >= threshold {
        OnePassForm::Having
    } else {
        OnePassForm::MatchingNotes
    }))
}

/// The `FROM` of a subquery over the search's cards: notes are joined only when it reads them.
fn matching_cards_from(writer: &SqlWriter<'_>) -> &'static str {
    if writer.notes_referenced {
        "cards c JOIN notes n ON c.nid = n.id"
    } else {
        "cards c"
    }
}

/// The `HAVING` form's match: some card of the group matches. The parentheses keep a top-level
/// `OR` inside the search; `IS TRUE` turns a `NULL` match into 0.
fn any_card_matches(writer: &SqlWriter<'_>) -> String {
    format!("MAX(({}) IS TRUE)", writer.sql)
}

/// The `IN` form's filter: the notes with a matching card, so the group holds all their cards.
/// A selective search (`cid:`, a small deck) keeps its index: SQLite reads the matching cards
/// first, then only those notes' cards through `ix_cards_nid`. The subquery's `c` and `n`
/// shadow the outer ones. The parentheses keep a top-level `OR` inside.
fn notes_with_matching_card(writer: &SqlWriter<'_>) -> String {
    format!(
        "c.nid IN (SELECT c.nid FROM {} WHERE ({}))",
        matching_cards_from(writer),
        writer.sql
    )
}

/// `deck:*`: every deck, written as `true` ([`SqlWriter::write_deck`]), so it filters no
/// card ([`is_one_pass`]).
fn is_every_deck(deck: &str) -> bool {
    deck == "*"
}

/// The row id a search returns.
fn id_column(mode: SearchMode) -> &'static str {
    match mode {
        SearchMode::Cards => "c.id",
        SearchMode::Notes => "n.id",
    }
}

/// The `FROM` body of a search sorted by `order`.
fn from_clause(mode: SearchMode, order: &SearchOrder) -> &'static str {
    match mode {
        // Sorting by sort field: walk `ix_notes_sfld_nocase` (notes first, so LIMIT can stop
        // early; SQLite only partial-sorts the `ord, id` tie-break). `CROSS JOIN` pins the order.
        SearchMode::Cards
            if matches!(
                order,
                SearchOrder::Column {
                    column: BrowserColumn::SortField,
                    ..
                }
            ) =>
        {
            "notes n CROSS JOIN cards c ON c.nid = n.id"
        }
        SearchMode::Cards | SearchMode::Notes => "cards c JOIN notes n ON c.nid = n.id",
    }
}

/// One `ORDER BY` term of a browser column, before its direction is added.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OrderTerm {
    pub(crate) expr: String,
    /// Compared `COLLATE NOCASE` (the sort field, as Anki).
    pub(crate) nocase: bool,
    /// May be `NULL` (the `cards.data` keys, the notes-mode Due and average keys); SQLite sorts
    /// `NULL` first ascending.
    pub(crate) nullable: bool,
    /// Descending only: on the rows whose first term (`terms[0]`, nullable) is `NULL`, this
    /// integer term is negated, so those rows sort by it ascending. Set only on the notes-mode
    /// id tie-break of a nullable [`whole_note_key`] (NOTES-DUE-SORT-EXACT, BROWSER-SORT): Anki
    /// leaves the order of the notes with no such card to SQLite's sorter, which on the bundled
    /// SQLite lists them in ascending id order (checked against a port of Anki's query on that
    /// build only; ANALYSIS §17).
    pub(crate) flip_desc_when_null: bool,
}

impl OrderTerm {
    fn new(expr: impl Into<String>) -> Self {
        Self {
            expr: expr.into(),
            nocase: false,
            nullable: false,
            flip_desc_when_null: false,
        }
    }
}

/// The term a `flip_desc_when_null` term reads its `NULL` test from: the first one.
pub(crate) const FLIP_KEY: usize = 0;

/// A search that returns each row's id and its sort keys (`id, k0, k1, …`) instead of sorting:
/// the ranking side of `search_positions` (BROWSER-INDEX-OF). Written once (one timing
/// snapshot, one name-rank read); [`KeyedQuery::sql`] gives the whole search or a few ids of it.
pub(crate) struct KeyedQuery {
    /// `SELECT … FROM … WHERE <filter>`, before the id filter and `GROUP BY`. The filter is
    /// `(<search>)` for a plain search, the matching notes (`c.nid IN (SELECT …)`) for the `IN`
    /// one-pass form, or `1` for the `HAVING` form, which matches in `having`.
    head: String,
    mode: SearchMode,
    /// The Notes `GROUP BY` key ([`SqlWriter::notes_group_key`]).
    group_key: &'static str,
    /// The `HAVING` one-pass form's match ([`OnePassForm::Having`]); its head then filters
    /// nothing.
    having: Option<String>,
    /// The search's bound text, `?1..?N` in the SQL.
    pub(crate) args: Vec<String>,
    /// One per key column `k0..`, in sort order; the last is the id tie-break.
    pub(crate) terms: Vec<OrderTerm>,
    /// Some key is computed per row (a name-rank `CASE` or a `cards.data` JSON read) rather
    /// than read from a column.
    computed_keys: bool,
}

impl KeyedQuery {
    /// `<head> [AND <id> IN (<filter>)] [GROUP BY <key> [HAVING <match>]]`. The filter sits
    /// before `GROUP BY`, so a note keeps all its cards. Filter ids are integers, inlined.
    pub(crate) fn sql(&self, filter: Option<&[i64]>) -> String {
        let mut sql = self.head.clone();
        if let Some(ids) = filter {
            let _ = write!(sql, " AND {} IN ({})", id_column(self.mode), join_ids(ids));
        }
        if self.mode == SearchMode::Notes {
            sql.push_str(" GROUP BY ");
            sql.push_str(self.group_key);
            if let Some(having) = &self.having {
                sql.push_str(" HAVING ");
                sql.push_str(having);
            }
        }
        sql
    }

    /// Every matching row as a `FROM` source `r` for a pass that reads each key several times
    /// (once per target). SQLite flattens a plain subquery into the outer query, which then
    /// re-evaluates a computed key at every reference; `LIMIT -1` (no limit) stops that, since
    /// a subquery with a `LIMIT` is never flattened into an aggregate (flattener restriction 9,
    /// `sqlite3.c` 3.54.1), so it runs as a co-routine and computes each key once per row.
    /// Only computed Cards keys pay for that: plain columns are cheaper to re-read than to copy,
    /// and a Notes search's `GROUP BY` subquery is never flattened.
    pub(crate) fn rows_source(&self) -> String {
        let limit = if self.computed_keys && self.mode == SearchMode::Cards {
            " LIMIT -1"
        } else {
            ""
        };
        format!("({}{limit}) r", self.sql(None))
    }
}

/// The keyed form of `nodes` over `column`'s sort terms. Unsorted and joined cards-first
/// whatever the column, so a small id filter reads its rows by primary key.
pub(crate) fn build_keyed_query(
    col: &Collection,
    nodes: &[Node],
    mode: SearchMode,
    column: BrowserColumn,
) -> Result<KeyedQuery> {
    let mut writer = SqlWriter::new(col)?;
    writer.write_nodes(nodes)?;
    let order = SearchOrder::Column {
        column,
        reverse: false,
    };
    let ctx = SortContext::new(col, &order, writer.timing)?;
    let terms = column_order_terms(column, mode, &ctx);
    let mut head = format!("SELECT {} AS id", id_column(mode));
    for (i, term) in terms.iter().enumerate() {
        let _ = write!(head, ", {} AS k{i}", term.expr);
    }
    let one_pass = one_pass_form(col, mode, column, &writer)?;
    let (filter, having) = match one_pass {
        // The `HAVING` form filters nothing before `GROUP BY`; `1` keeps the id filter's `AND`.
        Some(OnePassForm::Having) => ("1".to_string(), Some(any_card_matches(&writer))),
        Some(OnePassForm::MatchingNotes) => (notes_with_matching_card(&writer), None),
        None => (format!("({})", writer.sql), None),
    };
    let _ = write!(
        head,
        " FROM {} WHERE {filter}",
        from_clause(mode, &SearchOrder::None),
    );
    Ok(KeyedQuery {
        head,
        mode,
        having,
        group_key: writer.notes_group_key(),
        args: writer.args,
        computed_keys: ctx.rank.is_some() || terms.iter().any(|t| t.nullable),
        terms,
    })
}

struct SqlWriter<'a> {
    col: &'a Collection,
    timing: SchedTimingToday,
    sql: String,
    args: Vec<String>,
    /// Some term reads a notes column: [`term_side`], narrowed by the SQL a term actually
    /// wrote (`card:<name>` may read cards only, [`SqlWriter::write_template`]).
    notes_referenced: bool,
    /// Some term reads a cards column, or is `true` ([`term_side`]).
    cards_referenced: bool,
    /// Some term reads a cards column and is not the whole collection, so it may match only
    /// some of a note's cards ([`is_one_pass`]).
    cards_filtered: bool,
    /// `ignoreAccentsInSearch` (read once per query): unqualified text, `sc:` and `w:` compare
    /// with combining marks stripped from both sides (anki-ref `rslib/src/search/sqlwriter.rs:
    /// 133-140, 152-156, 949-955`).
    ignore_accents: bool,
    /// [`load_excluded_fields`], read on the first unqualified, `nc:`, `sc:`, `re:` or `w:` term.
    excluded_fields: Option<Option<Rc<ExcludedFields>>>,
}

impl<'a> SqlWriter<'a> {
    fn new(col: &'a Collection) -> Result<Self> {
        Ok(Self {
            col,
            ignore_accents: col.get_bool(crate::config::BoolKey::IgnoreAccentsInSearch)?,
            timing: col.timing_today()?,
            sql: String::new(),
            args: Vec::new(),
            notes_referenced: false,
            cards_referenced: false,
            cards_filtered: false,
            excluded_fields: None,
        })
    }

    fn excluded_fields(&mut self) -> Result<Option<Rc<ExcludedFields>>> {
        if let Some(loaded) = &self.excluded_fields {
            return Ok(loaded.clone());
        }
        let loaded = load_excluded_fields(self.col)?.map(Rc::new);
        self.excluded_fields = Some(loaded.clone());
        Ok(loaded)
    }

    /// Every term reads notes columns only: the notes-driven form applies.
    fn notes_only(&self) -> bool {
        self.notes_referenced && !self.cards_referenced
    }

    /// Whether [`CARDS_FIRST`] fits: a cards search with a filter that reads no notes column.
    fn cards_first(&self, mode: SearchMode) -> bool {
        mode == SearchMode::Cards && self.cards_filtered && !self.notes_referenced
    }

    /// The notes-mode `GROUP BY` key (NOTES-FIRSTPAGE-BUDGET, R52). The join makes
    /// `c.nid = n.id`, so both keys form the same groups. `c.nid` lets SQLite walk the covering
    /// `ix_cards_nid` instead of scanning every wide notes row (200k notes: count 60 → 27 ms,
    /// Due page 104 → 70 ms). A note-side term keeps `n.id`: with it SQLite can drive from a
    /// notes index, and `c.nid` would add a temp B-tree (`note:Basic` over every note:
    /// 108 → 160 ms). `card:<name>` reads notes only in Anki's pair form; its `c.ord` rewrite
    /// keeps `c.nid` (CARD-NAME-ORD-REWRITE, [`Self::write_template`]).
    fn notes_group_key(&self) -> &'static str {
        if self.notes_referenced {
            "n.id"
        } else {
            "c.nid"
        }
    }

    /// Binds `value` and returns its placeholder (`?N`).
    fn arg(&mut self, value: String) -> String {
        self.args.push(value);
        format!("?{}", self.args.len())
    }

    fn write_nodes(&mut self, nodes: &[Node]) -> Result<()> {
        for node in nodes {
            self.write_node(node)?;
        }
        Ok(())
    }

    fn write_node(&mut self, node: &Node) -> Result<()> {
        match node {
            Node::And => self.sql.push_str(" AND "),
            Node::Or => self.sql.push_str(" OR "),
            Node::Not(inner) => {
                self.sql.push_str("NOT ");
                self.write_node(inner)?;
            }
            Node::Group(nodes) => {
                self.sql.push('(');
                self.write_nodes(nodes)?;
                self.sql.push(')');
            }
            Node::Search(search) => {
                // Parenthesised so `NOT` and operator precedence apply to the whole term.
                self.sql.push('(');
                self.write_search(search)?;
                self.sql.push(')');
            }
        }
        Ok(())
    }

    fn today(&self) -> i64 {
        i64::from(self.timing.days_elapsed)
    }

    fn next_day_at(&self) -> i64 {
        self.timing.next_day_at.0
    }

    /// One term. Its text is NFC-normalised first, as Anki (anki-ref
    /// `rslib/src/search/sqlwriter.rs:118-184`): `norm()` on the field name, `card:`, `deck:`,
    /// `note:` and `tag:` (incl. `re:`); `norm_note()` on unqualified text, the field value,
    /// `dupe:`, `re:`, `nc:`, `sc:` and `w:`. Anki's `norm_note()` is off when
    /// `NormalizeNoteText` is off; Jade has no such setting and always saves NFC, so it is
    /// always on (Anki's default, `config/bool.rs:71`). Not normalised, as Anki: `preset:`,
    /// id lists, `prop:`, `has-cd:`. Stored text stays as it is: only the search is normalised.
    fn write_search(&mut self, node: &SearchNode) -> Result<()> {
        use crate::text::normalize_to_nfc as nfc;
        // `card:<name>` may read cards only ([`Self::write_template`]); `term_side` is its
        // upper bound.
        let mut side = term_side(node);
        match node {
            SearchNode::WholeCollection => self.sql.push_str("true"),
            SearchNode::UnqualifiedText(text) => {
                let flags = TextFlags {
                    no_combining: self.ignore_accents,
                    strip_clozes: false,
                };
                self.write_sfld_or_flds(&nfc(text), flags)?;
            }
            SearchNode::SingleField { field, text, mode } => {
                self.write_single_field(&nfc(field), &nfc(text), *mode)?;
            }
            SearchNode::AddedInDays(days) => {
                // Relative cutoffs (`next_day_at − n days`), not absolute study days, so these
                // three stay inline rather than going through `SchedTimingToday::day_start`.
                let cutoff = (self.next_day_at() - DAY_SECS * i64::from(*days)) * 1000;
                write!(self.sql, "c.id > {cutoff}").ok();
            }
            SearchNode::EditedInDays(days) => {
                let cutoff = self.next_day_at() - DAY_SECS * i64::from(*days);
                write!(self.sql, "n.mod > {cutoff}").ok();
            }
            SearchNode::IntroducedInDays(days) => {
                let cutoff = (self.next_day_at() - DAY_SECS * i64::from(*days)) * 1000;
                write!(
                    self.sql,
                    "c.id IN (SELECT cid FROM revlog WHERE ease > 0 \
                     GROUP BY cid HAVING MIN(id) > {cutoff})"
                )
                .ok();
            }
            SearchNode::Rated { days, ease } => {
                self.write_rated(Operator::Greater, -i64::from(*days), *ease);
            }
            SearchNode::CardTemplate(kind) => side = self.write_template(kind)?,
            SearchNode::Deck(deck) => self.write_deck(&nfc(deck))?,
            SearchNode::DeckIdsWithoutChildren(ids) => {
                write!(
                    self.sql,
                    "c.did IN ({ids}) OR (c.odid != 0 AND c.odid IN ({ids}))"
                )
                .ok();
            }
            SearchNode::NotetypeId(id) => {
                write!(self.sql, "n.mid = {id}").ok();
            }
            SearchNode::Notetype(name) => self.write_notetype(&nfc(name))?,
            SearchNode::Tag { tag, is_re } => self.write_tag(&nfc(tag), *is_re)?,
            SearchNode::Duplicates { notetype_id, text } => {
                self.write_dupe(*notetype_id, &nfc(text))?;
            }
            SearchNode::State(state) => self.write_state(*state)?,
            SearchNode::Flag(flag) => {
                write!(self.sql, "(c.flags & 7) = {flag}").ok();
            }
            SearchNode::NoteIds(ids) => {
                write!(self.sql, "n.id IN ({ids})").ok();
            }
            SearchNode::CardIds(ids) => {
                write!(self.sql, "c.id IN ({ids})").ok();
            }
            SearchNode::Property { operator, kind } => self.write_prop(*operator, kind)?,
            SearchNode::Regex(re) => {
                let pattern = user_regex(&nfc(re))?;
                self.write_flds_regex(pattern, "n.flds")?;
            }
            SearchNode::NoCombining(text) => {
                let flags = TextFlags {
                    no_combining: true,
                    strip_clozes: false,
                };
                self.write_sfld_or_flds(&nfc(text), flags)?;
            }
            SearchNode::WordBoundary(word) => {
                let word = nfc(word);
                let (word, flds) = if self.ignore_accents {
                    (without_combining(&word), "strip_combining(n.flds)")
                } else {
                    (word, "n.flds")
                };
                self.write_flds_regex(format!(r"(?i)\b{}\b", glob_to_re(&word)), flds)?;
            }
            SearchNode::StripClozes(text) => self.write_strip_clozes(&nfc(text))?,
            SearchNode::CustomData(key) => {
                let k = self.arg(json_key_path(key));
                write!(self.sql, "{} IS NOT NULL", custom_data_expr(&k)).ok();
            }
            SearchNode::Preset(name) => self.write_preset(name)?,
        }
        self.notes_referenced |= side != TermSide::Cards;
        self.cards_referenced |= side != TermSide::Notes;
        // `deck:*` writes `true`, like the whole collection.
        let whole = matches!(node, SearchNode::WholeCollection)
            || matches!(node, SearchNode::Deck(deck) if is_every_deck(deck));
        self.cards_filtered |= side != TermSide::Notes && !whole;
        Ok(())
    }

    /// `re:` and `w:`: `pattern` against the note's fields (Anki `write_regex`, anki-ref
    /// `rslib/src/search/sqlwriter.rs:910-946`; no sort-field term). With a field excluded from
    /// search anywhere: unaffected types match the whole `flds` in one `n.mid IN (…)`, a partly
    /// excluded type matches its included fields one by one through `regexp_fields`, a fully
    /// excluded type is left out. With no type left Anki writes `regexp_fields(…, )`, invalid
    /// SQL; Jade writes `false`.
    fn write_flds_regex(&mut self, pattern: String, flds: &str) -> Result<()> {
        let Some(ex) = self.excluded_fields()? else {
            let p = self.arg(pattern);
            write!(self.sql, "regexp({p}, {flds})").ok();
            return Ok(());
        };
        if ex.unaffected.is_empty() && ex.partial.is_empty() {
            // Before binding: an unused parameter would fail to bind.
            self.sql.push_str("false");
            return Ok(());
        }
        let p = self.arg(pattern);
        let mut clauses = Vec::with_capacity(ex.partial.len() + 1);
        if !ex.unaffected.is_empty() {
            let ids = join_ids(&ex.unaffected);
            clauses.push(format!("(n.mid IN ({ids}) AND regexp({p}, {flds}))"));
        }
        for t in &ex.partial {
            let ords: Vec<String> = t
                .ranges
                .iter()
                .flat_map(Clone::clone)
                .map(|o| o.to_string())
                .collect();
            clauses.push(format!(
                "(n.mid = {} AND regexp_fields({p}, {flds}, {}))",
                t.ntid,
                ords.join(", ")
            ));
        }
        write!(self.sql, "({})", clauses.join(" OR ")).ok();
        Ok(())
    }

    /// `sc:` (anki-ref `rslib/src/search/sqlwriter.rs:152-156`): `write_unqualified` with
    /// clozes stripped, on cloze note types only (:243-252). Anki joins no ids into an empty
    /// `()`, invalid SQL; with no cloze note type Jade writes `false` (no rows).
    fn write_strip_clozes(&mut self, text: &str) -> Result<()> {
        let mut ids = Vec::new();
        for nt in self.col.storage.get_notetype_names_with_use()? {
            if let Some(nt) = self.col.storage.get_notetype(nt.id)?
                && nt.is_cloze()
            {
                ids.push(nt.id.0);
            }
        }
        if ids.is_empty() {
            self.sql.push_str("false");
            return Ok(());
        }
        write!(self.sql, "n.mid IN ({}) AND (", join_ids(&ids)).ok();
        let flags = TextFlags {
            no_combining: self.ignore_accents,
            strip_clozes: true,
        };
        self.write_sfld_or_flds(text, flags)?;
        self.sql.push(')');
        Ok(())
    }

    /// Anki's `write_unqualified` with `ProcessTextFlags` (anki-ref
    /// `rslib/src/search/sqlwriter.rs:206-299`): unqualified text, `nc:` and `sc:`. The term,
    /// wrapped in `*…*`, against the sort field or the fields, each passed through the same text
    /// processing (none: the plain `n.sfld`, as Anki). ASCII uses `LIKE`; anything else a
    /// `(?is)` regex. Written as `A OR B`: the caller parenthesises.
    ///
    /// With a field excluded from search anywhere ([`load_excluded_fields`]): the unaffected
    /// types in one `n.mid IN (…)`; per partly excluded type Anki's clause (:254-290), a
    /// positional `LIKE` per run of included fields (a regex over `field_range`), plus the sort
    /// field unless it is excluded; fully excluded types are left out. With no type left Anki
    /// joins nothing into `()`, invalid SQL; Jade writes `false`.
    fn write_sfld_or_flds(&mut self, text: &str, flags: TextFlags) -> Result<()> {
        let process = |column: &str| {
            let mut expr = column.to_string();
            if flags.strip_clozes {
                expr = format!("strip_clozes({expr})");
            }
            if flags.no_combining {
                expr = format!("strip_combining({expr})");
            }
            expr
        };
        let sfld = if flags.strip_clozes || flags.no_combining {
            // SQLite's text form of a numeric sort field, as Anki's `cast(n.sfld as text)`.
            process("cast(n.sfld as text)")
        } else {
            "n.sfld".to_string()
        };
        let flds = process("n.flds");
        let text = if flags.no_combining {
            without_combining(text)
        } else {
            std::borrow::Cow::Borrowed(text)
        };
        let excluded = self.excluded_fields()?;
        if let Some(ex) = &excluded
            && ex.unaffected.is_empty()
            && ex.partial.is_empty()
        {
            // Before binding: an unused parameter would fail to bind.
            self.sql.push_str("false");
            return Ok(());
        }
        let ascii = text.is_ascii();
        let p = if ascii {
            self.arg(format!("%{}%", glob_to_like(&text)))
        } else {
            self.arg(format!("(?is){}", glob_to_re(&text)))
        };
        let matches = |column: &str| {
            if ascii {
                format!("{column} LIKE {p} ESCAPE '\\'")
            } else {
                format!("regexp({p}, {column})")
            }
        };
        let both = format!("{} OR {}", matches(&sfld), matches(&flds));
        let Some(ex) = excluded else {
            self.sql.push_str(&both);
            return Ok(());
        };
        let mut clauses = Vec::with_capacity(ex.partial.len() + 1);
        if !ex.unaffected.is_empty() {
            clauses.push(format!(
                "(n.mid IN ({}) AND ({both}))",
                join_ids(&ex.unaffected)
            ));
        }
        for t in &ex.partial {
            let mut parts: Vec<String> = t
                .ranges
                .iter()
                .map(|range| {
                    if ascii {
                        // Anki: `%` per field outside the run, the term at the run's start.
                        let pattern = (0..t.total_fields)
                            .filter_map(|i| {
                                if i == range.start {
                                    Some(format!("' || {p} || '"))
                                } else if range.contains(&i) {
                                    None
                                } else {
                                    Some("%".to_string())
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\x1f");
                        format!("{flds} LIKE '{pattern}' ESCAPE '\\'")
                    } else {
                        let run = format!("field_range(n.flds, {}, {})", range.start, range.end);
                        matches(&process(&run))
                    }
                })
                .collect();
            if ascii {
                // Prefilter: a positional match contains the term, so the plain `LIKE` (one
                // scan) drops most notes before the multi-`%` patterns run. Same rows.
                parts = vec![format!("({} AND ({}))", matches(&flds), parts.join(" OR "))];
            }
            if !t.sort_field_excluded {
                parts.push(matches(&sfld));
            }
            clauses.push(format!("(n.mid = {} AND ({}))", t.ntid, parts.join(" OR ")));
        }
        write!(self.sql, "({})", clauses.join(" OR ")).ok();
        Ok(())
    }

    fn write_single_field(&mut self, field: &str, text: &str, mode: FieldSearchMode) -> Result<()> {
        let field_re = unicase_glob_regex(field);
        let mut by_notetype: Vec<(i64, Vec<i64>)> = Vec::new();
        // Field count per note type (the `fields` rows of every type, matching or not).
        let mut field_counts: std::collections::HashMap<i64, usize> =
            std::collections::HashMap::new();
        {
            let mut stmt = self
                .col
                .storage
                .db()
                .prepare_cached("SELECT ntid, ord, name FROM fields ORDER BY ntid, ord")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let (ntid, ord, name): (i64, i64, String) = (row.get(0)?, row.get(1)?, row.get(2)?);
                *field_counts.entry(ntid).or_default() += 1;
                if field_re.is_match(&name) {
                    match by_notetype.last_mut() {
                        Some((id, ords)) if *id == ntid => ords.push(ord),
                        _ => by_notetype.push((ntid, vec![ord])),
                    }
                }
            }
        }
        if by_notetype.is_empty() {
            self.sql.push_str("false");
            return Ok(());
        }
        // One bound pattern shared by every field comparison.
        let mut positional = false;
        let (pattern_sql, pattern_is_regex) = match mode {
            FieldSearchMode::Regex => (self.arg(user_regex(text)?), true),
            FieldSearchMode::Normal | FieldSearchMode::NoCombining => {
                let glob = if mode == FieldSearchMode::NoCombining {
                    without_combining(text).into_owned()
                } else {
                    text.to_string()
                };
                if glob.is_ascii() {
                    let like = glob_to_like(&glob);
                    // Anki's positional prefilter (`write_single_field`): ASCII, plain mode,
                    // not the match-all `%` (kept as an always-true comparison), and no
                    // separator in the pattern (it could straddle two fields; per-field path).
                    positional =
                        mode == FieldSearchMode::Normal && like != "%" && !glob.contains('\x1f');
                    (self.arg(like), false)
                } else {
                    (self.arg(format!("(?is)^{}$", glob_to_re(&glob))), true)
                }
            }
        };
        let clauses: Vec<String> = by_notetype
            .iter()
            .map(|(ntid, ords)| {
                let total = field_counts.get(ntid).copied().unwrap_or(0);
                let fields: Vec<String> = ords
                    .iter()
                    .map(|ord| {
                        let mut value = format!("field_at_index(n.flds, {ord})");
                        if mode == FieldSearchMode::NoCombining {
                            value = format!("strip_combining({value})");
                        }
                        if pattern_is_regex {
                            return format!("regexp({pattern_sql}, {value})");
                        }
                        let exact = format!("{value} LIKE {pattern_sql} ESCAPE '\\'");
                        let ord = usize::try_from(*ord).unwrap_or(usize::MAX);
                        if !positional || ord >= total {
                            return exact;
                        }
                        // `%` for the other fields, the pattern at this field's position:
                        // one LIKE over `flds`, no per-row string.
                        let slots = (0..total)
                            .map(|i| {
                                if i == ord {
                                    format!("' || {pattern_sql} || '")
                                } else {
                                    "%".to_string()
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\x1f");
                        // With exactly `total` fields the `total - 1` separators are all spoken
                        // for, so a wildcard cannot reach across one: exact, as in Anki.
                        format!("n.flds LIKE '{slots}' ESCAPE '\\'")
                    })
                    .collect();
                format!("(n.mid = {ntid} AND ({}))", fields.join(" OR "))
            })
            .collect();
        self.sql.push_str(&clauses.join(" OR "));
        Ok(())
    }

    /// `rated`/`resched`/`prop:rated`: revlog entries in a day range relative to today.
    fn write_rated(&mut self, op: Operator, days: i64, ease: RatingKind) {
        let today_cutoff = self.next_day_at();
        let target_cutoff_ms = (today_cutoff + DAY_SECS * days) * 1000;
        let day_before_cutoff_ms = (today_cutoff + DAY_SECS * (days - 1)) * 1000;
        self.sql
            .push_str("c.id IN (SELECT cid FROM revlog WHERE id");
        match op {
            Operator::Greater => write!(self.sql, " >= {target_cutoff_ms}"),
            Operator::GreaterOrEqual => write!(self.sql, " >= {day_before_cutoff_ms}"),
            Operator::Less => write!(self.sql, " < {day_before_cutoff_ms}"),
            Operator::LessOrEqual => write!(self.sql, " < {target_cutoff_ms}"),
            Operator::Equal => write!(
                self.sql,
                " BETWEEN {day_before_cutoff_ms} AND {}",
                target_cutoff_ms - 1
            ),
            Operator::NotEqual => write!(
                self.sql,
                " NOT BETWEEN {day_before_cutoff_ms} AND {}",
                target_cutoff_ms - 1
            ),
        }
        .ok();
        match ease {
            RatingKind::AnswerButton(b) => write!(self.sql, " AND ease = {b})"),
            RatingKind::AnyAnswerButton => write!(self.sql, " AND ease > 0)"),
            RatingKind::ManualReschedule => write!(self.sql, " AND ease = 0)"),
        }
        .ok();
    }

    /// `card:<n>` is `c.ord = n`. `card:<name>` is Anki's `(n.mid, c.ord) IN (the templates
    /// whose name matches)` (anki-ref `rslib/src/search/sqlwriter.rs:553-573`), written as one
    /// `(n.mid = … AND c.ord = …)` pair per matching template. CARD-NAME-ORD-REWRITE: when every
    /// notetype the notes use has template rows and gives the same matching ords, the pairs
    /// reduce to `c.ord = o` / `c.ord IN (…)` on cards alone, with the same rows (`notes.mid`
    /// and `cards.ord` are `NOT NULL`, and the join drops cards without a note). Reading no
    /// notes column lets a notes-mode search group by `c.nid` and its one-pass subquery skip
    /// the notes join. Returns the table the SQL reads, which narrows [`term_side`]'s `Both`.
    /// The name is NFC-normalised first, as Anki's `norm(name)` (anki-ref
    /// `rslib/src/search/sqlwriter.rs:163-166`), then matched case-insensitively in Rust with
    /// [`unicase_glob_regex`], as Anki's `name = ?` (`templates.name` is `COLLATE unicase`,
    /// anki-ref `rslib/src/storage/upgrades/schema15_upgrade.sql:12`) and its `(?i)` regexp.
    /// Only integers reach the SQL, never the name.
    fn write_template(&mut self, kind: &TemplateKind) -> Result<TermSide> {
        let name = match kind {
            TemplateKind::Ordinal(ord) => {
                write!(self.sql, "c.ord = {ord}").ok();
                return Ok(TermSide::Cards);
            }
            TemplateKind::Name(name) => name,
        };
        let re = unicase_glob_regex(&crate::text::normalize_to_nfc(name));
        // Every notetype with a template row, with its matching ords (maybe none), by id.
        let mut matched: BTreeMap<i64, Vec<i64>> = BTreeMap::new();
        {
            let mut stmt = self
                .col
                .storage
                .db()
                .prepare_cached("SELECT ntid, ord, name FROM templates ORDER BY ntid, ord")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let (ntid, ord, name): (i64, i64, String) = (row.get(0)?, row.get(1)?, row.get(2)?);
                let ords = matched.entry(ntid).or_default();
                if re.is_match(&name) {
                    ords.push(ord);
                }
            }
        }
        let uniform = if template_pairs_forced() {
            None
        } else if matched.values().all(Vec::is_empty) {
            // No template matches: `false` either way.
            Some(&[][..])
        } else {
            self.uniform_ords(&matched)?
        };
        if let Some(ords) = uniform {
            match ords {
                [] => self.sql.push_str("false"),
                [ord] => {
                    write!(self.sql, "c.ord = {ord}").ok();
                }
                [first, rest @ ..] => {
                    write!(self.sql, "c.ord IN ({first}").ok();
                    for ord in rest {
                        write!(self.sql, ",{ord}").ok();
                    }
                    self.sql.push(')');
                }
            }
            return Ok(TermSide::Cards);
        }
        let mut any = false;
        for (ntid, ord) in matched
            .iter()
            .flat_map(|(ntid, ords)| ords.iter().map(move |ord| (ntid, ord)))
        {
            if any {
                self.sql.push_str(" OR ");
            }
            any = true;
            write!(self.sql, "(n.mid = {ntid} AND c.ord = {ord})").ok();
        }
        if !any {
            self.sql.push_str("false");
        }
        Ok(TermSide::Both)
    }

    /// The matching ords shared by every notetype the notes use, `None` when two differ or a
    /// note's notetype has no row (its cards never match the pair form). Walks the distinct
    /// `notes.mid` through `idx_notes_mid`, one seek per notetype in use, and stops at the
    /// first that differs. `matched` holds every notetype with a template row; a `mid` missing
    /// from it has no template, so the pair form never matches its cards and the rewrite must
    /// not either.
    fn uniform_ords<'m>(&self, matched: &'m BTreeMap<i64, Vec<i64>>) -> Result<Option<&'m [i64]>> {
        let db = self.col.storage.db();
        let mut first = db.prepare_cached("SELECT mid FROM notes ORDER BY mid LIMIT 1")?;
        let mut next =
            db.prepare_cached("SELECT mid FROM notes WHERE mid > ?1 ORDER BY mid LIMIT 1")?;
        let mut mid: Option<i64> = first.query_row([], |row| row.get(0)).optional()?;
        let mut shared: Option<&[i64]> = None;
        while let Some(m) = mid {
            let Some(ords) = matched.get(&m) else {
                return Ok(None);
            };
            match shared {
                Some(s) if s != ords.as_slice() => return Ok(None),
                _ => shared = Some(ords),
            }
            mid = next.query_row([m], |row| row.get(0)).optional()?;
        }
        // No notes: nothing matches either way.
        Ok(Some(shared.unwrap_or(&[])))
    }

    fn write_deck(&mut self, deck: &str) -> Result<()> {
        if is_every_deck(deck) {
            self.sql.push_str("true");
            return Ok(());
        }
        if deck == "filtered" {
            self.sql.push_str("c.odid != 0");
            return Ok(());
        }
        let ids: Vec<i64> = if deck == "current" {
            let current = self.col.current_deck_id()?;
            self.col
                .deck_and_child_ids(current)?
                .into_iter()
                .map(|id| id.0)
                .collect()
        } else {
            // Human `A::B*` → native `A\x1fB.*`; a match also takes in the deck's children.
            let native = glob_to_re(deck).replace("::", "\x1f");
            let re = case_insensitive_regex(&format!("^{native}($|\x1f)"));
            self.col
                .storage
                .get_all_decks()?
                .into_iter()
                .filter(|(name, _)| re.is_match(&name.0))
                .map(|(_, d)| d.id.0)
                .collect()
        };
        let ids = join_ids(&ids);
        if ids.is_empty() {
            self.sql.push_str("false");
        } else {
            write!(
                self.sql,
                "c.did IN ({ids}) OR (c.odid != 0 AND c.odid IN ({ids}))"
            )
            .ok();
        }
        Ok(())
    }

    fn write_notetype(&mut self, name: &str) -> Result<()> {
        let re = unicase_glob_regex(name);
        let ids: Vec<i64> = self
            .col
            .storage
            .get_notetype_names_with_use()?
            .into_iter()
            .filter(|nt| re.is_match(&nt.name))
            .map(|nt| nt.id.0)
            .collect();
        let ids = join_ids(&ids);
        if ids.is_empty() {
            self.sql.push_str("false");
        } else {
            write!(self.sql, "n.mid IN ({ids})").ok();
        }
        Ok(())
    }

    fn write_preset(&mut self, name: &str) -> Result<()> {
        let re = unicase_glob_regex(name);
        let presets: Vec<i64> = self
            .col
            .storage
            .get_all_deck_configs()?
            .into_iter()
            .filter(|c| re.is_match(&c.name))
            .map(|c| c.id.0)
            .collect();
        let ids: Vec<i64> = self
            .col
            .storage
            .get_all_decks()?
            .into_iter()
            .filter_map(|(_, d)| match &d.kind {
                DeckKind::Normal(normal) if presets.contains(&normal.config_id.0) => Some(d.id.0),
                _ => None,
            })
            .collect();
        let ids = join_ids(&ids);
        if ids.is_empty() {
            self.sql.push_str("false");
        } else {
            write!(
                self.sql,
                "c.did IN ({ids}) OR (c.odid != 0 AND c.odid IN ({ids}))"
            )
            .ok();
        }
        Ok(())
    }

    /// Tags are stored padded (`" a b "`); a tag matches itself and its `::` children.
    fn write_tag(&mut self, tag: &str, is_re: bool) -> Result<()> {
        if !is_re {
            match tag {
                "none" => {
                    self.sql.push_str("n.tags = ''");
                    return Ok(());
                }
                "*" => {
                    self.sql.push_str("true");
                    return Ok(());
                }
                _ => {}
            }
        }
        if is_re {
            let p = self.arg(user_regex(tag)?);
            write!(self.sql, "regexp_tags({p}, n.tags)").ok();
        } else {
            let body = glob_to_custom_re(tag, r"\S");
            let p = self.arg(format!("(?i).* {body}(::| ).*"));
            write!(self.sql, "regexp({p}, n.tags)").ok();
        }
        Ok(())
    }

    /// Notes of `notetype_id` whose stripped first field equals the stripped `text`.
    fn write_dupe(&mut self, notetype_id: i64, text: &str) -> Result<()> {
        let stripped = crate::text::strip_html_preserving_media_filenames(text).into_owned();
        let csum = crate::text::checksum_of_stripped(&stripped);
        let mut ids = Vec::new();
        {
            let mut stmt = self.col.storage.db().prepare_cached(
                "SELECT id, field_at_index(flds, 0) FROM notes WHERE mid = ?1 AND csum = ?2",
            )?;
            let mut rows = stmt.query(rusqlite::params![notetype_id, i64::from(csum)])?;
            while let Some(row) = rows.next()? {
                let (id, first): (i64, String) = (row.get(0)?, row.get(1)?);
                if crate::text::strip_html_preserving_media_filenames(&first) == stripped {
                    ids.push(id);
                }
            }
        }
        let ids = join_ids(&ids);
        if ids.is_empty() {
            self.sql.push_str("false");
        } else {
            write!(self.sql, "n.id IN ({ids})").ok();
        }
        Ok(())
    }

    fn write_state(&mut self, state: StateKind) -> Result<()> {
        let today = self.today();
        match state {
            StateKind::New => write!(self.sql, "c.type = 0"),
            StateKind::Review => write!(self.sql, "c.type IN (2, 3)"),
            StateKind::Learning => {
                // By type, as Anki (sqlwriter.rs:470-475): suspending or burying changes only the
                // queue, so such a card is still learning.
                write!(self.sql, "c.type IN (1, 3)")
            }
            StateKind::Due => {
                let learn_cutoff = self.timing.now.0 + i64::from(self.col.learn_ahead_secs()?);
                // The current `due`, also in a filtered deck (Anki, sqlwriter.rs:483-497);
                // `prop:due` reads the original one.
                write!(
                    self.sql,
                    "(c.queue IN ({QUEUE_REVIEW}, {QUEUE_DAY_LEARN}) AND c.due <= {today}) OR \
                     (c.queue IN ({QUEUE_LEARN}, {QUEUE_PREVIEW}) AND c.due <= {learn_cutoff})"
                )
            }
            StateKind::Suspended => write!(self.sql, "c.queue = {QUEUE_SUSPENDED}"),
            StateKind::Buried => write!(
                self.sql,
                "c.queue IN ({QUEUE_SCHED_BURIED}, {QUEUE_USER_BURIED})"
            ),
            StateKind::SchedBuried => write!(self.sql, "c.queue = {QUEUE_SCHED_BURIED}"),
            StateKind::UserBuried => write!(self.sql, "c.queue = {QUEUE_USER_BURIED}"),
        }
        .ok();
        Ok(())
    }

    fn write_prop(&mut self, op: Operator, kind: &PropertyKind) -> Result<()> {
        let o = op.as_str();
        match kind {
            PropertyKind::Due(days) => {
                let day = self.today() + i64::from(*days);
                let next_day_at = self.next_day_at();
                write!(
                    self.sql,
                    "(c.queue IN ({QUEUE_REVIEW}, {QUEUE_DAY_LEARN}) AND \
                     (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END) {o} {day}) OR \
                     (c.queue IN ({QUEUE_LEARN}, {QUEUE_PREVIEW}) AND \
                     (((CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END) - {next_day_at}) \
                     / {DAY_SECS}) {o} {days})"
                )
                .ok();
            }
            PropertyKind::Interval(n) => {
                write!(self.sql, "c.ivl {o} {n}").ok();
            }
            PropertyKind::Reps(n) => {
                write!(self.sql, "c.reps {o} {n}").ok();
            }
            PropertyKind::Lapses(n) => {
                write!(self.sql, "c.lapses {o} {n}").ok();
            }
            PropertyKind::Ease(ease) => {
                // Stored permille; rounding as Anki (`(ease * 1000.0) as u32`).
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let factor = (ease * 1000.0) as u32;
                write!(self.sql, "c.factor {o} {factor}").ok();
            }
            PropertyKind::Position(pos) => {
                write!(self.sql, "(c.type = 0 AND {HOME_DUE} {o} {pos})").ok();
            }
            PropertyKind::Rated(days, ease) => self.write_rated(op, i64::from(*days), *ease),
            PropertyKind::Stability(s) => {
                write!(self.sql, "{} {o} {s}", data_expr("s")).ok();
            }
            PropertyKind::Difficulty(d) => {
                // Stored on the 1–10 scale; searched on 0–1 (Anki).
                let stored = d * 9.0 + 1.0;
                write!(self.sql, "{} {o} {stored}", data_expr("d")).ok();
            }
            PropertyKind::Retrievability(value) => {
                // Anki (sqlwriter.rs:436-447): false for a new card, so `-prop:r` keeps it; NULL
                // (a studied card with no memory state) never matches, negated or not.
                let r = retrievability_expr("extract_fsrs_retrievability", &self.timing);
                let value = self.arg(value.to_string());
                write!(
                    self.sql,
                    "CASE WHEN c.type = 0 THEN false ELSE {r} {o} CAST({value} AS REAL) END"
                )
                .ok();
            }
            PropertyKind::CustomDataNumber { key, value } => {
                let k = self.arg(json_key_path(key));
                write!(self.sql, "{} {o} {value}", custom_data_expr(&k)).ok();
            }
            PropertyKind::CustomDataString { key, value } => {
                let k = self.arg(json_key_path(key));
                let v = self.arg(value.clone());
                write!(self.sql, "{} {o} {v}", custom_data_expr(&k)).ok();
            }
        }
        Ok(())
    }
}

/// Which table the SQL of a search term reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TermSide {
    Notes,
    Cards,
    Both,
}

/// The table `node`'s SQL may read: a notes column picks the notes-mode group key
/// ([`SqlWriter::notes_group_key`]), notes only allows the notes-driven form
/// ([`build_query_with`]). An upper bound: `card:<name>` is `Both` here, but
/// [`SqlWriter::write_template`] narrows it to `Cards` when it writes the `c.ord` rewrite.
/// Exhaustive on purpose: a new search term must decide.
pub(super) fn term_side(node: &SearchNode) -> TermSide {
    match node {
        SearchNode::UnqualifiedText(_)
        | SearchNode::SingleField { .. }
        | SearchNode::EditedInDays(_)
        | SearchNode::NotetypeId(_)
        | SearchNode::Notetype(_)
        | SearchNode::Tag { .. }
        | SearchNode::Duplicates { .. }
        | SearchNode::NoteIds(_)
        | SearchNode::Regex(_)
        | SearchNode::NoCombining(_)
        | SearchNode::WordBoundary(_)
        | SearchNode::StripClozes(_) => TermSide::Notes,
        // `(n.mid = … AND c.ord = …)`, or `c.ord …` alone (CARD-NAME-ORD-REWRITE).
        SearchNode::CardTemplate(TemplateKind::Name(_)) => TermSide::Both,
        // `true` (and `deck:*`) count as cards, so the empty search keeps the `c.nid` path.
        SearchNode::WholeCollection
        | SearchNode::AddedInDays(_)
        | SearchNode::IntroducedInDays(_)
        | SearchNode::Rated { .. }
        | SearchNode::CardTemplate(TemplateKind::Ordinal(_))
        | SearchNode::Deck(_)
        | SearchNode::DeckIdsWithoutChildren(_)
        | SearchNode::State(_)
        | SearchNode::Flag(_)
        | SearchNode::CardIds(_)
        | SearchNode::Property { .. }
        | SearchNode::CustomData(_)
        | SearchNode::Preset(_) => TermSide::Cards,
    }
}

/// A top-level key of `cards.data` (`NULL` when the column is not valid JSON).
fn data_expr(key: &str) -> String {
    format!("(CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.{key}') END)")
}

/// The due a card has at home: `odue` while it is in a filtered deck.
const HOME_DUE: &str = "(CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END)";

/// `function` over the card's data, home due and interval: its retrievability now, `NULL`
/// without a memory state (Anki, `rslib/src/search/mod.rs:381-388`). The timing values are
/// integers, so they are inlined.
fn retrievability_expr(function: &str, timing: &SchedTimingToday) -> String {
    format!(
        "{function}(c.data, {HOME_DUE}, c.ivl, {}, {}, {})",
        timing.days_elapsed, timing.next_day_at.0, timing.now.0
    )
}

/// A key of the custom-data object (`cd`, itself JSON text inside `cards.data`); `path` is the
/// placeholder of the bound JSON path.
fn custom_data_expr(path: &str) -> String {
    let cd = data_expr("cd");
    format!("(CASE WHEN json_valid({cd}) THEN json_extract({cd}, {path}) END)")
}

/// A user-written regex made case-insensitive; invalid patterns are a `SearchError`.
fn user_regex(re: &str) -> Result<String> {
    let pattern = format!("(?i){re}");
    Regex::new(&pattern).map_err(|err| {
        AppError::search(format!("Invalid regular expression: {err}"))
            .with_details(serde_json::json!({ "reason": "invalidRegex" }))
    })?;
    Ok(pattern)
}

/// `$."key"` (quoted so any key is a single path step).
fn json_key_path(key: &str) -> String {
    format!("$.\"{}\"", key.replace('"', ""))
}

fn join_ids(ids: &[i64]) -> String {
    ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",")
}

/// Splits glob-escaped text into tokens: `Some(c)` literal, `None` for a wildcard marker.
enum GlobToken {
    Literal(char),
    AnyRun,
    AnyOne,
}

fn glob_tokens(text: &str) -> Vec<GlobToken> {
    let mut out = Vec::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some(next) => out.push(GlobToken::Literal(next)),
                None => out.push(GlobToken::Literal('\\')),
            },
            '*' => out.push(GlobToken::AnyRun),
            '_' => out.push(GlobToken::AnyOne),
            other => out.push(GlobToken::Literal(other)),
        }
    }
    out
}

/// Search glob → `LIKE` pattern with `\` as escape character.
pub(crate) fn glob_to_like(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for token in glob_tokens(text) {
        match token {
            GlobToken::AnyRun => out.push('%'),
            GlobToken::AnyOne => out.push('_'),
            GlobToken::Literal(c @ ('%' | '_' | '\\')) => {
                out.push('\\');
                out.push(c);
            }
            GlobToken::Literal(c) => out.push(c),
        }
    }
    out
}

/// Search glob → regex body (`*` → `.*`, `_` → `.`, everything else literal).
pub(crate) fn glob_to_re(text: &str) -> String {
    glob_to_custom_re(text, ".")
}

/// Like [`glob_to_re`] with `wildcard` as the one-character class.
fn glob_to_custom_re(text: &str, wildcard: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for token in glob_tokens(text) {
        match token {
            GlobToken::AnyRun => {
                out.push_str(wildcard);
                out.push('*');
            }
            GlobToken::AnyOne => out.push_str(wildcard),
            GlobToken::Literal(c) => out.push_str(&regex::escape(c.encode_utf8(&mut [0; 4]))),
        }
    }
    out
}

/// A whole-string, case-insensitive matcher for a glob name (field, template, note type…).
fn unicase_glob_regex(glob: &str) -> Regex {
    case_insensitive_regex(&format!("^{}$", glob_to_re(glob)))
}

fn case_insensitive_regex(body: &str) -> Regex {
    // Bodies are built from escaped literals and fixed wildcards, so they always compile;
    // fall back to a never-matching pattern rather than panicking.
    Regex::new(&format!("(?is){body}")).unwrap_or_else(|_| crate::text::regex(r"[^\s\S]"))
}

/// What the sort keys read besides the row, loaded once per query.
pub(super) struct SortContext {
    pub(super) timing: SchedTimingToday,
    /// FSRS is on, so the Ease column shows the difficulty.
    pub(super) fsrs: bool,
    /// The Deck / Notetype rank expression ([`name_ranks`]).
    pub(super) rank: Option<String>,
}

impl SortContext {
    fn new(col: &Collection, order: &SearchOrder, timing: SchedTimingToday) -> Result<Self> {
        Ok(Self {
            timing,
            fsrs: col.get_bool(crate::config::BoolKey::Fsrs)?,
            rank: name_ranks(col, order)?,
        })
    }
}

/// The `ORDER BY` body for `order` (empty: database order).
pub(super) fn order_clause(order: &SearchOrder, mode: SearchMode, ctx: &SortContext) -> String {
    match order {
        SearchOrder::None => String::new(),
        SearchOrder::Column { column, reverse } => {
            let terms = column_order_terms(*column, mode, ctx);
            let dir = if *reverse { " DESC" } else { " ASC" };
            terms
                .iter()
                .map(|t| {
                    let collate = if t.nocase { " COLLATE NOCASE" } else { "" };
                    let flip_key = terms.get(FLIP_KEY).filter(|_| t.flip_desc_when_null);
                    match flip_key {
                        Some(key) if *reverse => format!(
                            "(CASE WHEN {} IS NULL THEN -{e} ELSE {e} END){collate}{dir}",
                            key.expr,
                            e = t.expr
                        ),
                        _ => format!("{}{collate}{dir}", t.expr),
                    }
                })
                .collect::<Vec<_>>()
                .join(", ")
        }
        SearchOrder::Filtered(order) => match mode {
            SearchMode::Cards => filtered_order(*order, ctx.timing.days_elapsed, ctx.timing.now.0),
            SearchMode::Notes => "n.id".to_string(),
        },
    }
}

/// For the Deck / Notetype columns: a `CASE id WHEN … THEN rank` expression ranking ids by
/// unicase name, computed once in Rust (a per-row `COLLATE unicase` subquery made a 200k-card
/// sort take seconds). Ids are integers from the collection, so inlining them is safe.
fn name_ranks(col: &Collection, order: &SearchOrder) -> Result<Option<String>> {
    let SearchOrder::Column { column, .. } = order else {
        return Ok(None);
    };
    let (key, mut named): (&str, Vec<(i64, String)>) = match column {
        BrowserColumn::Deck => (
            "c.did",
            col.get_all_decks()?
                .into_iter()
                .map(|d| (d.id.0, d.name))
                .collect(),
        ),
        BrowserColumn::Notetype => (
            "n.mid",
            col.get_notetype_names()?
                .into_iter()
                .map(|n| (n.id.0, n.name))
                .collect(),
        ),
        _ => return Ok(None),
    };
    named.sort_by(|a, b| {
        unicase::UniCase::new(&a.1)
            .cmp(&unicase::UniCase::new(&b.1))
            .then(a.0.cmp(&b.0))
    });
    let mut case = format!("(CASE {key}");
    for (rank, (id, _)) in named.iter().enumerate() {
        case.push_str(&format!(" WHEN {id} THEN {rank}"));
    }
    case.push_str(&format!(" ELSE {} END)", named.len()));
    Ok(Some(case))
}

/// The Due sort key, one timeline as Anki (ANALYSIS §17): a new card by its position, an
/// intraday learning card by its timestamp, a day-based card at `(due - today) * 86400 + now`.
/// A card in a filtered deck keeps its raw `c.due` (Anki rslib/src/search/mod.rs:367).
/// Notes mode: the earliest key over all the note's cards that are not new, filtered or
/// suspended/buried, `NULL` when none is (Anki note_due_order.sql, mod.rs:430-433). The MIN
/// reads the grouped cards, so a search that filters cards takes the one-pass form
/// ([`is_one_pass`]), which groups every card of the notes with a matching card: the key is
/// Anki's exactly (NOTES-DUE-SORT-EXACT). Descending, the notes with no key come last in
/// ascending id order (the id tie-break's `flip_desc_when_null`): Anki leaves their order to
/// SQLite's sorter, and that is the order a port of its query gives on the bundled SQLite
/// (checked there only; ANALYSIS §17).
/// `today` and `now` come from the collection's clock and are integers, so they are inlined.
fn due_order_term(mode: SearchMode, today: u32, now: i64) -> OrderTerm {
    let key = |c: &str| {
        format!(
            "(CASE WHEN {c}.due > 1000000000 OR {c}.type = 0 THEN {c}.due \
             ELSE ({c}.due - {today}) * 86400 + {now} END)"
        )
    };
    match mode {
        SearchMode::Cards => OrderTerm::new(key("c")),
        SearchMode::Notes => OrderTerm {
            nullable: true,
            ..OrderTerm::new(format!(
                "MIN(CASE WHEN c.odid = 0 AND c.type != 0 AND c.queue > 0 THEN {} END)",
                key("c")
            ))
        },
    }
}

/// Per-column sort terms: the value the column's cell shows. Cards mode as Anki
/// (`card_order_from_sort_column`, anki-ref `rslib/src/search/mod.rs:355-391`). Notes mode
/// aggregates over the note's cards as Anki's `note_*_order.sql` (BROWSER-SORT): the sum of reps
/// and lapses, the average interval of its review and relearning cards, the average ease of its
/// studied cards, the latest change; Deck by the number of decks, then by name. Anki has no notes-mode sort for the FSRS columns; Jade
/// shows their average over the studied cards and sorts by it. The FSRS keys use the Rust
/// functions of `sqlfuncs.rs`, which cost less per card than SQLite's JSON functions or a full
/// `CardData` parse.
fn column_order_terms(
    column: BrowserColumn,
    mode: SearchMode,
    ctx: &SortContext,
) -> Vec<OrderTerm> {
    let timing = &ctx.timing;
    let rank = ctx.rank.as_deref();
    // `func` over the note's cards in notes mode, the card's own value in cards mode.
    let over = |func: &str, expr: &str| -> OrderTerm {
        OrderTerm::new(match mode {
            SearchMode::Cards => expr.to_string(),
            SearchMode::Notes => format!("{func}({expr})"),
        })
    };
    let card = |expr: &str| over("MIN", expr);
    // The average over the note's cards of the given types, `NULL` when it has none.
    let average = |types: &str, expr: &str| OrderTerm {
        nullable: true,
        ..OrderTerm::new(format!("AVG(CASE WHEN {types} THEN {expr} END)"))
    };
    // A key that may be `NULL`: the card's own, or the average over the studied cards.
    let memory = |expr: &str| match mode {
        SearchMode::Cards => OrderTerm {
            nullable: true,
            ..OrderTerm::new(expr)
        },
        SearchMode::Notes => average("c.type != 0", expr),
    };
    let mut terms: Vec<OrderTerm> = match column {
        // Anki's browser sorts the sort field `collate nocase` (ASCII case folding).
        BrowserColumn::SortField => vec![
            OrderTerm {
                nocase: true,
                ..OrderTerm::new("n.sfld")
            },
            card("c.ord"),
        ],
        BrowserColumn::Question | BrowserColumn::Answer => vec![],
        BrowserColumn::Deck => {
            let name = card(rank.unwrap_or("c.did"));
            match mode {
                SearchMode::Cards => vec![name],
                // As the cell: "(2)" for two decks, else the name (Anki note_decks_order.sql).
                SearchMode::Notes => vec![OrderTerm::new("COUNT(DISTINCT c.did)"), name],
            }
        }
        BrowserColumn::Due => vec![due_order_term(mode, timing.days_elapsed, timing.now.0)],
        BrowserColumn::Interval => vec![match mode {
            SearchMode::Cards => OrderTerm::new("c.ivl"),
            SearchMode::Notes => average("c.type IN (2, 3)", "c.ivl"),
        }],
        // Anki's Difficulty column with FSRS on, its Ease column otherwise.
        BrowserColumn::Ease if ctx.fsrs => vec![memory("fsrs_variable(c.data, 'd')")],
        BrowserColumn::Ease => match mode {
            SearchMode::Cards => vec![card("(c.type = 0)"), card("c.factor")],
            SearchMode::Notes => vec![average("c.type != 0", "c.factor")],
        },
        BrowserColumn::Stability => vec![memory("fsrs_variable(c.data, 's')")],
        BrowserColumn::Retrievability => {
            vec![memory(&retrievability_expr("fsrs_retrievability", timing))]
        }
        BrowserColumn::Reps => vec![over("SUM", "c.reps")],
        BrowserColumn::Lapses => vec![over("SUM", "c.lapses")],
        BrowserColumn::CardCreated => vec![OrderTerm::new("n.id"), card("c.ord")],
        BrowserColumn::CardModified => vec![over("MAX", "c.mod")],
        BrowserColumn::NoteModified => vec![OrderTerm::new("n.mod")],
        BrowserColumn::Notetype => vec![OrderTerm::new(rank.unwrap_or("n.mid"))],
        BrowserColumn::Template => vec![OrderTerm::new("n.mid"), card("c.ord")],
        BrowserColumn::Tags => vec![OrderTerm::new("n.tags")],
        BrowserColumn::Position => vec![card("(c.type != 0)"), card("c.due")],
        BrowserColumn::Flag => vec![card("(c.flags & 7)")],
        BrowserColumn::OriginalPosition => vec![OrderTerm {
            nullable: true,
            ..card(&data_expr("pos"))
        }],
        BrowserColumn::CardCount => match mode {
            SearchMode::Cards => vec![],
            SearchMode::Notes => vec![OrderTerm::new("COUNT(c.id)")],
        },
    };
    // Stable tie-break. Notes mode, descending: the notes with no card that has the value (key
    // `NULL`) keep ascending id order, the order Anki's query gives on the bundled SQLite
    // (ANALYSIS §17).
    let flip = mode == SearchMode::Notes
        && whole_note_key(column)
        && terms.get(FLIP_KEY).is_some_and(|t| t.nullable);
    terms.push(OrderTerm {
        flip_desc_when_null: flip,
        ..OrderTerm::new(id_column(mode))
    });
    terms
}

fn is_fsrs_filtered_order(order: FilteredSearchOrder) -> bool {
    matches!(
        order,
        FilteredSearchOrder::RetrievabilityAscending
            | FilteredSearchOrder::RetrievabilityDescending
            | FilteredSearchOrder::RelativeOverdueness
    )
}

/// The FSRS filtered-deck orders (Anki: `extract_fsrs_retrievability` /
/// relative retrievability). Cards without a memory state (NULL) sort last. Relative
/// overdueness sorts by `(1/R − 1) / (1/DR − 1)` descending, with DR the card's own desired
/// retention or the default preset's. Timing values are bound parameters.
fn fsrs_filtered_order(
    writer: &mut SqlWriter<'_>,
    order: FilteredSearchOrder,
    default_dr: f32,
) -> String {
    let days = writer.arg(writer.timing.days_elapsed.to_string());
    let next_day_at = writer.arg(writer.timing.next_day_at.0.to_string());
    let now = writer.arg(writer.timing.now.0.to_string());
    let r = format!(
        "extract_fsrs_retrievability(c.data, \
         CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END, c.ivl, CAST({days} AS INTEGER), \
         CAST({next_day_at} AS INTEGER), CAST({now} AS INTEGER))"
    );
    match order {
        FilteredSearchOrder::RetrievabilityDescending => {
            format!("({r} IS NULL), {r} DESC, c.id")
        }
        FilteredSearchOrder::RelativeOverdueness => {
            let dr_default = writer.arg(default_dr.to_string());
            let dr = format!(
                "COALESCE(CASE WHEN json_valid(c.data) THEN json_extract(c.data, '$.dr') END, \
                 CAST({dr_default} AS REAL))"
            );
            let key = format!("((1.0 / {r} - 1.0) / (1.0 / {dr} - 1.0))");
            format!("({key} IS NULL), {key} DESC, c.id")
        }
        _ => format!("({r} IS NULL), {r} ASC, c.id"),
    }
}

/// Filtered-deck orders. The retrievability orders here are Anki's SM-2 fallback (overdue
/// relative to the interval); with FSRS on, `fsrs_filtered_order` is used instead.
fn filtered_order(order: FilteredSearchOrder, today: u32, now: i64) -> String {
    let overdue = format!(
        "(CASE WHEN c.queue = {QUEUE_REVIEW} \
         THEN CAST({today} - (CASE WHEN c.odue != 0 THEN c.odue ELSE c.due END) AS REAL) \
         / MAX(c.ivl, 1) ELSE 0 END)"
    );
    match order {
        FilteredSearchOrder::OldestReviewedFirst => {
            "(SELECT MAX(id) FROM revlog WHERE cid = c.id), c.id".into()
        }
        FilteredSearchOrder::Random => "random()".into(),
        FilteredSearchOrder::IntervalsAscending => "c.ivl, c.id".into(),
        FilteredSearchOrder::IntervalsDescending => "c.ivl DESC, c.id".into(),
        FilteredSearchOrder::Lapses => "c.lapses DESC, c.id".into(),
        FilteredSearchOrder::Added => "n.id, c.ord".into(),
        FilteredSearchOrder::ReverseAdded => "n.id DESC, c.ord".into(),
        // Anki: intraday learning dues are epoch seconds; day dues (and new positions) are
        // converted to a timestamp (days from today past now) so both kinds sort together. Ties: ord, then id.
        FilteredSearchOrder::Due => format!(
            "(CASE WHEN c.due > 1000000000 THEN c.due \
             ELSE (c.due - {today}) * 86400 + {now} END), c.ord, c.id"
        ),
        FilteredSearchOrder::RetrievabilityAscending | FilteredSearchOrder::RelativeOverdueness => {
            format!("{overdue} DESC, c.id")
        }
        FilteredSearchOrder::RetrievabilityDescending => format!("{overdue} ASC, c.id"),
    }
}
