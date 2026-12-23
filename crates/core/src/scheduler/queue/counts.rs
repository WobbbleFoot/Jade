//! Deck-list counts and the congrats screen (ANALYSIS §9.2 RULE, §9.6; ported from Anki's
//! `decks/tree.rs` `sum_counts_and_apply_limits_v3`).
//!
//! One grouped SQL pass gives each deck's raw due counts; a single walk of the deck tree then
//! sums each node's own counts with its children's *limited* counts and caps the result with
//! the node's own remaining limits (so every ancestor caps its subtree):
//!
//! - interday learning ≤ review limit; reviews ≤ review limit − interday learning;
//! - new ≤ new limit, and ≤ what is left of the review limit unless "new cards ignore review
//!   limit" is on;
//! - learn = intraday learning (no limit) + limited interday learning;
//! - with "apply all parent limits", a node's limits are first capped by its parent's, from the
//!   top down, as the study queue's limit tree does for the deck being studied.

use std::collections::HashMap;

use super::limits::{LimitTreeMap, RemainingLimits};
use super::{CongratsInfo, DeckTreeNodeWithCounts};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::decks::DeckTreeNode;
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId};

/// Revlog history used for `estimated_secs`.
const ESTIMATE_HISTORY_DAYS: i64 = 30;

/// One deck's raw (unlimited) due counts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct RawCounts {
    new: u32,
    review: u32,
    intraday_learning: u32,
    interday_learning: u32,
    /// Every card (any queue).
    total: u32,
}

/// Limited counts of a subtree.
#[derive(Debug, Clone, Copy, Default)]
struct Capped {
    new: u32,
    review: u32,
    intraday_learning: u32,
    interday_learning: u32,
    /// Every card in the subtree, unlimited.
    total: u32,
}

/// Average answer seconds per queue kind, from recent history.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct SecsPerCard {
    pub(crate) new: f64,
    pub(crate) learn: f64,
    pub(crate) review: f64,
}

impl SecsPerCard {
    /// Seconds for these counts; `None` when nothing is due.
    fn secs(&self, new: u32, learn: u32, review: u32) -> Option<u32> {
        if new == 0 && learn == 0 && review == 0 {
            return None;
        }
        let secs = f64::from(new) * self.new
            + f64::from(learn) * self.learn
            + f64::from(review) * self.review;
        // Bounded: counts are u32 and the averages are finite seconds.
        Some(secs.round().clamp(0.0, f64::from(u32::MAX)) as u32)
    }
}

fn to_u32(value: i64) -> u32 {
    u32::try_from(value.max(0)).unwrap_or(u32::MAX)
}

/// Applies a node's limits to its summed counts (Anki `sum_counts_and_apply_limits_v3`).
fn cap(sum: Capped, limits: RemainingLimits) -> Capped {
    let interday_learning = sum.interday_learning.min(limits.review);
    let review_left = limits.review - interday_learning;
    let review = sum.review.min(review_left);
    let mut new = sum.new.min(limits.new);
    if limits.cap_new_to_review {
        new = new.min(review_left - review);
    }
    Capped {
        new,
        review,
        intraday_learning: sum.intraday_learning,
        interday_learning,
        total: sum.total,
    }
}

/// The root pseudo-deck (and a deck missing from the map) adds no limit.
const NO_LIMIT: RemainingLimits = RemainingLimits {
    review: u32::MAX,
    new: u32::MAX,
    cap_new_to_review: false,
};

struct Walk<'a> {
    raw: &'a HashMap<DeckId, RawCounts>,
    limits: &'a HashMap<DeckId, RemainingLimits>,
    apply_all_parent_limits: bool,
    /// `None` without answers in the last 30 days.
    secs: Option<SecsPerCard>,
}

impl Walk<'_> {
    /// `parent` caps this node's limits: `NO_LIMIT` unless "apply all parent limits" is on
    /// (Anki `decks/tree.rs:145-154`).
    fn node(
        &self,
        node: &DeckTreeNode,
        parent: RemainingLimits,
    ) -> (DeckTreeNodeWithCounts, Capped) {
        let mut limits = self.limits.get(&node.deck_id).copied().unwrap_or(NO_LIMIT);
        limits.cap_to(parent);
        let for_children = if self.apply_all_parent_limits {
            limits
        } else {
            NO_LIMIT
        };
        let own = self.raw.get(&node.deck_id).copied().unwrap_or_default();
        let mut sum = Capped {
            new: own.new,
            review: own.review,
            intraday_learning: own.intraday_learning,
            interday_learning: own.interday_learning,
            total: own.total,
        };
        let mut children = Vec::with_capacity(node.children.len());
        for child in &node.children {
            let (with_counts, capped) = self.node(child, for_children);
            sum.new = sum.new.saturating_add(capped.new);
            sum.review = sum.review.saturating_add(capped.review);
            sum.intraday_learning = sum
                .intraday_learning
                .saturating_add(capped.intraday_learning);
            sum.interday_learning = sum
                .interday_learning
                .saturating_add(capped.interday_learning);
            sum.total = sum.total.saturating_add(capped.total);
            children.push(with_counts);
        }
        let capped = cap(sum, limits);
        let learn = capped
            .intraday_learning
            .saturating_add(capped.interday_learning);
        let out = DeckTreeNodeWithCounts {
            deck_id: node.deck_id,
            name: node.name.clone(),
            level: node.level,
            collapsed: node.collapsed,
            filtered: node.filtered,
            new_count: capped.new,
            learn_count: learn,
            review_count: capped.review,
            estimated_secs: self
                .secs
                .and_then(|s| s.secs(capped.new, learn, capped.review)),
            total_cards: capped.total,
            children,
        };
        (out, capped)
    }
}

impl Collection {
    /// Every deck with today's counts (see the module docs).
    pub(crate) fn deck_tree_with_counts_inner(&self) -> Result<DeckTreeNodeWithCounts> {
        let tree = self.deck_tree()?;
        let raw = self.raw_deck_counts()?;
        let limits = self.own_limits_of_all_decks(&tree)?;
        let walk = Walk {
            raw: &raw,
            limits: &limits,
            apply_all_parent_limits: self.get_bool(BoolKey::ApplyAllParentLimits)?,
            secs: self.secs_per_card()?,
        };
        Ok(walk.node(&tree, NO_LIMIT).0)
    }

    /// Each deck's own remaining limits, from one limit tree per top-level deck. Parents' limits
    /// are not applied here (`Walk::node` does that on the way down).
    fn own_limits_of_all_decks(
        &self,
        tree: &DeckTreeNode,
    ) -> Result<HashMap<DeckId, RemainingLimits>> {
        let today = self.timing_today()?.days_elapsed;
        let prefs = self.get_preferences()?;
        let decks = self.get_all_decks()?;
        let presets = self
            .get_deck_configs()?
            .into_iter()
            .map(|c| (c.config.id, c.config))
            .collect::<HashMap<DeckConfigId, _>>();
        let mut out = HashMap::with_capacity(decks.len());
        for top in &tree.children {
            let map = LimitTreeMap::build(
                top.deck_id,
                &decks,
                &presets,
                today,
                prefs.new_cards_ignore_review_limit,
                false,
            )?;
            debug_assert_eq!(map.root(), top.deck_id);
            collect_limits(top, &map, &mut out);
        }
        Ok(out)
    }

    /// Raw due counts per deck in one grouped pass.
    fn raw_deck_counts(&self) -> Result<HashMap<DeckId, RawCounts>> {
        let timing = self.timing_today()?;
        let learn_cutoff = timing.now.0 + i64::from(self.learn_ahead_secs()?);
        // Grouping by the covering index's (did, queue) prefix keeps the per-row work to two
        // comparisons (measured ~2x faster than one SUM per kind grouped by did).
        let mut stmt = self.storage.db().prepare_cached(
            "SELECT did, queue, COUNT(*), SUM(due <= ?1), SUM(due < ?2) \
             FROM cards GROUP BY did, queue",
        )?;
        let mut out: HashMap<DeckId, RawCounts> = HashMap::new();
        let mut rows = stmt.query(rusqlite::params![
            i64::from(timing.days_elapsed),
            learn_cutoff
        ])?;
        while let Some(row) = rows.next()? {
            let entry = out.entry(DeckId(row.get(0)?)).or_default();
            let all = to_u32(row.get(2)?);
            let due_today = to_u32(row.get(3)?);
            let due_before_cutoff = to_u32(row.get(4)?);
            entry.total = entry.total.saturating_add(all);
            match row.get::<_, i64>(1)? {
                0 => entry.new += all,
                1 | 4 => entry.intraday_learning += due_before_cutoff,
                2 => entry.review += due_today,
                3 => entry.interday_learning += due_today,
                _ => {}
            }
        }
        Ok(out)
    }

    /// Average answer time per kind over the last 30 days (revlog `type`: 0 learn, 1 review,
    /// 2 relearn, 3 filtered). New cards use the learn average, learning cards the learn and
    /// relearn average, reviews the review average; a kind without history uses the overall
    /// average; `None` with no answers at all in the window. One indexed range aggregate over
    /// the revlog primary key, run once per deck-list build (not per deck).
    pub(crate) fn secs_per_card(&self) -> Result<Option<SecsPerCard>> {
        let timing = self.timing_today()?;
        let since_ms = (timing.next_day_at.0 - ESTIMATE_HISTORY_DAYS * 86_400) * 1000;
        let mut stmt = self.storage.db().prepare_cached(
            "SELECT type, SUM(time), COUNT(*) FROM revlog \
             WHERE id >= ?1 AND time > 0 AND ease > 0 GROUP BY type",
        )?;
        let mut totals: HashMap<i64, (f64, f64)> = HashMap::new();
        let rows = stmt.query_map([since_ms], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
            ))
        })?;
        for row in rows {
            let (kind, ms, count) = row?;
            totals.insert(kind, (ms, count));
        }
        let avg = |kinds: &[i64]| -> Option<f64> {
            let (ms, n) = kinds
                .iter()
                .filter_map(|k| totals.get(k))
                .fold((0.0, 0.0), |(a, b), (ms, n)| (a + ms, b + n));
            (n > 0.0).then(|| ms / n / 1000.0)
        };
        let Some(overall) = avg(&[0, 1, 2, 3]) else {
            return Ok(None);
        };
        Ok(Some(SecsPerCard {
            new: avg(&[0]).unwrap_or(overall),
            learn: avg(&[0, 2]).unwrap_or(overall),
            review: avg(&[1]).unwrap_or(overall),
        }))
    }

    /// Congrats-screen info for `deck_id` (default: the current deck) and its children.
    pub(crate) fn congrats_info_inner(&self, deck_id: Option<DeckId>) -> Result<CongratsInfo> {
        let deck_id = match deck_id {
            Some(id) => id,
            None => self.current_deck_id()?,
        };
        let deck = self
            .get_deck(deck_id)?
            .ok_or_else(|| crate::error::AppError::not_found(format!("deck {deck_id}")))?;
        let timing = self.timing_today()?;
        let active: Vec<i64> = self
            .deck_and_child_ids(deck_id)?
            .into_iter()
            .map(|d| d.0)
            .collect();
        let active_json = serde_json::to_string(&active)
            .map_err(|err| crate::error::AppError::internal(err.to_string()))?;
        let mut stmt = self.storage.db().prepare_cached(
            "SELECT \
               SUM(queue IN (1, 4) AND due < ?2), \
               MIN(CASE WHEN queue IN (1, 4) AND due < ?2 THEN due END), \
               SUM(queue IN (2, 3) AND due <= ?3), \
               SUM(queue = 0), \
               SUM(queue = -2), \
               SUM(queue = -3) \
             FROM cards WHERE did IN (SELECT value FROM json_each(?1))",
        )?;
        let (learn, next_learn, review, new, sched_buried, user_buried) = stmt.query_row(
            rusqlite::params![
                active_json,
                timing.next_day_at.0,
                i64::from(timing.days_elapsed)
            ],
            |row| {
                Ok((
                    row.get::<_, Option<i64>>(0)?.unwrap_or(0),
                    row.get::<_, Option<i64>>(1)?,
                    row.get::<_, Option<i64>>(2)?.unwrap_or(0),
                    row.get::<_, Option<i64>>(3)?.unwrap_or(0),
                    row.get::<_, Option<i64>>(4)?.unwrap_or(0),
                    row.get::<_, Option<i64>>(5)?.unwrap_or(0),
                ))
            },
        )?;
        Ok(CongratsInfo {
            learn_remaining: to_u32(learn),
            secs_until_next_learn: next_learn.map_or(0, |due| to_u32(due - timing.now.0)),
            review_remaining: review > 0,
            new_remaining: new > 0,
            have_sched_buried: sched_buried > 0,
            have_user_buried: user_buried > 0,
            is_filtered_deck: deck.is_filtered(),
            next_day_at: timing.next_day_at,
            next_day_when: self.next_day_when(&timing),
        })
    }
}

fn collect_limits(
    node: &DeckTreeNode,
    map: &LimitTreeMap,
    out: &mut HashMap<DeckId, RemainingLimits>,
) {
    if map.contains(node.deck_id)
        && let Some(limits) = map.own_limits(node.deck_id)
    {
        out.insert(node.deck_id, limits);
    }
    for child in &node.children {
        collect_limits(child, map, out);
    }
}

#[cfg(test)]
#[path = "counts_tests.rs"]
mod tests;
