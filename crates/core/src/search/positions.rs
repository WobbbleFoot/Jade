//! Positions of a few ids within a search's sort order (BROWSER-INDEX-OF), so the Browser can
//! find a card or note without the full id list crossing IPC.
//!
//! Two paths give the same answer as the row index in `build_query`'s sorted output:
//! - **rank** (few ids): read each target's sort keys, then one unsorted pass over the matches
//!   counts, per target, the rows that sort before it (a row-value comparison of the keys).
//!   No 200k-row sort, which is what makes an unpaged ordered search cost ~250 ms.
//! - **walk** (many ids): step through the sorted search once, counting, without collecting it.

use std::collections::HashMap;

use rusqlite::types::Value;

use super::SearchOrder;
use super::parser;
use super::sqlwriter::{self, FLIP_KEY, OrderTerm, SearchMode};
use crate::browser::BrowserColumn;
use crate::collection::Collection;
use crate::error::{AppError, Result};

/// Up to this many distinct ids use the rank path (one counting expression per id); more ids
/// walk the sorted search once. Set from the `browser_first_page` bench.
pub(crate) const RANK_MAX_IDS: usize = 8;

/// How `search_positions` finds the positions. Callers pass `None` (pick by id count); tests
/// force one path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PositionPath {
    Rank,
    Walk,
}

impl PositionPath {
    /// `forced`, or the path for `distinct` target ids.
    pub(crate) fn resolve(forced: Option<Self>, distinct: usize) -> Self {
        match forced {
            Some(path) => path,
            None if distinct <= RANK_MAX_IDS => Self::Rank,
            None => Self::Walk,
        }
    }
}

/// Found targets (id → 0-based position) and the match count.
type Found = (HashMap<i64, u32>, u32);

impl Collection {
    /// For each of `ids`, its 0-based position in `search` sorted by `column` (as
    /// `browser_search` orders it), or `None` when it does not match; plus the match count.
    /// Duplicate ids get the same answer; unknown ids are `None`, never an error.
    pub(crate) fn search_positions(
        &self,
        search: &str,
        mode: SearchMode,
        column: BrowserColumn,
        reverse: bool,
        ids: &[i64],
        forced: Option<PositionPath>,
    ) -> Result<(Vec<Option<u32>>, u32)> {
        let nodes = parser::parse(search).map_err(|err| err.into_app_error(search))?;
        let mut distinct = ids.to_vec();
        distinct.sort_unstable();
        distinct.dedup();
        let ranked = match PositionPath::resolve(forced, distinct.len()) {
            PositionPath::Walk => None,
            PositionPath::Rank => self.rank_positions(&nodes, mode, column, reverse, &distinct)?,
        };
        // The rank path gives up on a key it cannot bind as the sort compares it.
        let (found, total) = match ranked {
            Some(ranked) => ranked,
            None => self.walk_positions(&nodes, mode, column, reverse, &distinct)?,
        };
        let positions = ids.iter().map(|id| found.get(id).copied()).collect();
        Ok((positions, total))
    }

    fn rank_positions(
        &self,
        nodes: &[parser::Node],
        mode: SearchMode,
        column: BrowserColumn,
        reverse: bool,
        distinct: &[i64],
    ) -> Result<Option<Found>> {
        let db = self.storage.db();
        let keyed = sqlwriter::build_keyed_query(self, nodes, mode, column)?;
        // 1. The targets that match, with their sort keys (as stored: storage class kept).
        let mut targets: Vec<(i64, Vec<Value>)> = Vec::new();
        if !distinct.is_empty() {
            let width = keyed.terms.len();
            let mut stmt = db.prepare(&keyed.sql(Some(distinct)))?;
            let mut rows = stmt.query(rusqlite::params_from_iter(keyed.args.iter()))?;
            while let Some(row) = rows.next()? {
                let id: i64 = row.get(0)?;
                let keys = (1..=width)
                    .map(|i| row.get::<_, Value>(i))
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                targets.push((id, keys));
            }
        }
        // 2. One unsorted pass: the match count and, per target, the rows sorting before it.
        let mut params: Vec<Value> = keyed.args.iter().cloned().map(Value::Text).collect();
        let lhs = row_value(&keyed.terms, reverse);
        let op = if reverse { ">" } else { "<" };
        let mut sql = String::from("SELECT COUNT(*)");
        for (_, keys) in &targets {
            let Some(rhs) = bound_row_value(&keyed.terms, keys, reverse, &mut params) else {
                return Ok(None);
            };
            sql.push_str(&format!(
                ", SUM(CASE WHEN ({lhs}) {op} ({rhs}) THEN 1 ELSE 0 END)"
            ));
        }
        sql.push_str(" FROM ");
        sql.push_str(&keyed.rows_source());
        let counts: Vec<i64> = db.query_row(&sql, rusqlite::params_from_iter(params), |row| {
            (0..=targets.len())
                .map(|i| row.get::<_, Option<i64>>(i).map(Option::unwrap_or_default))
                .collect()
        })?;
        let total = to_u32(counts.first().copied().unwrap_or_default())?;
        let mut found = HashMap::with_capacity(targets.len());
        for ((id, _), before) in targets.iter().zip(counts.iter().skip(1)) {
            found.insert(*id, to_u32(*before)?);
        }
        Ok(Some((found, total)))
    }

    fn walk_positions(
        &self,
        nodes: &[parser::Node],
        mode: SearchMode,
        column: BrowserColumn,
        reverse: bool,
        distinct: &[i64],
    ) -> Result<Found> {
        let order = SearchOrder::Column { column, reverse };
        let (sql, args) = sqlwriter::build_query(self, nodes, mode, &order)?;
        let mut stmt = self.storage.db().prepare(&sql)?;
        let mut rows = stmt.query(rusqlite::params_from_iter(args.iter()))?;
        let mut found = HashMap::with_capacity(distinct.len());
        let mut position: u32 = 0;
        while let Some(row) = rows.next()? {
            let id: i64 = row.get(0)?;
            if distinct.binary_search(&id).is_ok() {
                found.insert(id, position);
            }
            position = position
                .checked_add(1)
                .ok_or_else(|| AppError::internal("search has more than u32::MAX matches"))?;
        }
        Ok((found, position))
    }
}

/// The left-hand row value over the keyed rows `r`, comparing like `ORDER BY`. Each key is
/// `+r.kj`: unary `+` drops the column affinity (`notes.sfld` is declared integer and holds
/// INTEGER, REAL and TEXT), so a bound key compares by storage class as the sort does. The
/// sort-field key is `COLLATE NOCASE` (SQLite takes the left operand's collation), and a
/// nullable key becomes `(k IS NOT NULL), COALESCE(k, 0)`, so `NULL` sorts first ascending and
/// last descending. Descending, a term with `flip_desc_when_null` is negated on the rows whose
/// key is `NULL`, as in `order_clause`.
fn row_value(terms: &[OrderTerm], reverse: bool) -> String {
    let mut parts = Vec::with_capacity(terms.len() + 1);
    for (j, term) in terms.iter().enumerate() {
        let k = format!("+r.k{j}");
        let nocase = if term.nocase { " COLLATE NOCASE" } else { "" };
        if term.flip_desc_when_null && reverse {
            parts.push(format!(
                "(CASE WHEN +r.k{FLIP_KEY} IS NULL THEN -({k}) ELSE {k} END){nocase}"
            ));
        } else if term.nullable {
            parts.push(format!("({k} IS NOT NULL)"));
            parts.push(format!("COALESCE({k}, 0){nocase}"));
        } else {
            parts.push(format!("{k}{nocase}"));
        }
    }
    parts.join(", ")
}

/// The right-hand row value for one target: its keys as bound parameters, same shape as the
/// left (`row_value`), numbered after the ones already in `params`. `None` when a key cannot
/// be bound as the left side computes it: a flipped id of `i64::MIN`, which SQLite negates to
/// a REAL (2^63) and Rust cannot negate as an integer. The caller then walks the sorted search.
fn bound_row_value(
    terms: &[OrderTerm],
    keys: &[Value],
    reverse: bool,
    params: &mut Vec<Value>,
) -> Option<String> {
    let mut parts = Vec::with_capacity(terms.len() + 1);
    for (term, value) in terms.iter().zip(keys) {
        if term.flip_desc_when_null && reverse {
            // The flipped term is the integer id tie-break.
            let null_key = matches!(keys.get(FLIP_KEY), Some(Value::Null));
            params.push(match value {
                Value::Integer(id) if null_key => Value::Integer(id.checked_neg()?),
                other => other.clone(),
            });
            parts.push(format!("?{}", params.len()));
        } else if term.nullable {
            let present = !matches!(value, Value::Null);
            params.push(Value::Integer(i64::from(present)));
            parts.push(format!("?{}", params.len()));
            params.push(if present {
                value.clone()
            } else {
                Value::Integer(0)
            });
            parts.push(format!("?{}", params.len()));
        } else {
            params.push(value.clone());
            parts.push(format!("?{}", params.len()));
        }
    }
    Some(parts.join(", "))
}

fn to_u32(count: i64) -> Result<u32> {
    u32::try_from(count).map_err(|_| AppError::internal(format!("count {count} out of range")))
}
