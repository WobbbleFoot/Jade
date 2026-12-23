//! Custom Study (ANALYSIS §18): temporary limit bumps or a "Custom Study Session" filtered
//! deck. Port of Anki's `scheduler/filtered/custom_study.rs` (from memory; see the P12.01
//! report for the points that need parity fixtures).

use std::collections::BTreeMap;

use unicase::UniCase;

use super::{CramKind, CustomStudyDefaults, CustomStudyRequest};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::decks::{
    DeckCommon, DeckKind, FilteredDeck, FilteredSearchOrder, FilteredSearchTerm, NativeDeckName,
};
use crate::error::{AppError, Result};
use crate::ids::{DeckId, Usn};
use crate::ops::{Op, OpOutput};
use crate::search::{SearchJoiner, SearchTerm, build_search};

/// Name of the deck Custom Study builds (Anki `custom_study_custom_study_session`).
pub(super) const CUSTOM_STUDY_DECK: &str = "Custom Study Session";
/// Card limit of the non-cram Custom Study searches (Anki `99_999`).
const UNLIMITED: u32 = 99_999;
/// Extend amounts offered when the deck has none stored yet.
const DEFAULT_EXTEND_NEW: u32 = 10;
const DEFAULT_EXTEND_REVIEW: u32 = 50;

impl Collection {
    pub(super) fn custom_study_defaults_inner(
        &self,
        deck_id: DeckId,
    ) -> Result<CustomStudyDefaults> {
        let deck = self.require_deck_row(deck_id)?;
        let (extend_new, extend_review) = match &deck.kind {
            DeckKind::Normal(normal) => (normal.extend_new, normal.extend_review),
            // Anki: `deck.normal()?`.
            DeckKind::Filtered(_) => return Err(needs_normal_deck()),
        };
        let today = self.timing_today()?.days_elapsed;
        let dids = self.deck_and_child_ids(deck_id)?;
        let list = dids
            .iter()
            .map(|d| d.0.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let in_tree = format!("(c.did IN ({list}) OR c.odid IN ({list}))");
        let count = |cond: &str| -> Result<u32> {
            let sql = format!("SELECT COUNT(*) FROM cards c WHERE {in_tree} AND {cond}");
            Ok(self.storage.db().query_row(&sql, [], |row| row.get(0))?)
        };
        let available_new = count("c.queue = 0")?;
        let available_review = count(&format!("c.queue = 2 AND c.due <= {today}"))?;

        let mut tags = BTreeMap::new();
        let sql = format!(
            "SELECT DISTINCT n.tags FROM notes n JOIN cards c ON c.nid = n.id WHERE {in_tree}"
        );
        let mut stmt = self.storage.db().prepare(&sql)?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            for tag in row?.split_whitespace() {
                tags.entry(UniCase::new(tag.to_string()))
                    .or_insert_with(|| tag.to_string());
            }
        }
        Ok(CustomStudyDefaults {
            extend_new: if extend_new == 0 {
                DEFAULT_EXTEND_NEW
            } else {
                extend_new
            },
            extend_review: if extend_review == 0 {
                DEFAULT_EXTEND_REVIEW
            } else {
                extend_review
            },
            available_new,
            available_review,
            tags: tags.into_values().collect(),
        })
    }

    pub(super) fn custom_study_inner(
        &mut self,
        deck_id: DeckId,
        request: CustomStudyRequest,
    ) -> Result<OpOutput<()>> {
        let deck = self.require_deck_row(deck_id)?;
        match request {
            CustomStudyRequest::NewLimitDelta(delta) => {
                self.transact(Op::UpdateDeck, |col| col.extend_limits(deck_id, delta, 0))
            }
            CustomStudyRequest::ReviewLimitDelta(delta) => {
                self.transact(Op::UpdateDeck, |col| col.extend_limits(deck_id, 0, delta))
            }
            other => {
                if deck.is_filtered() {
                    return Err(needs_normal_deck());
                }
                let config = session_config(&deck.name, other)?;
                let name = NativeDeckName::from_human_name(CUSTOM_STUDY_DECK)?;
                self.transact(Op::BuildFilteredDeck, |col| {
                    let id = match col.storage.get_deck_id(&name)? {
                        Some(id) => {
                            if !col.require_deck_row(id)?.is_filtered() {
                                return Err(AppError::invalid_input(format!(
                                    "a normal deck is called '{CUSTOM_STUDY_DECK}'; rename it first"
                                )));
                            }
                            id
                        }
                        None => DeckId(0),
                    };
                    col.save_and_build_filtered_deck(id, name, config)
                        .map(|_| ())
                })
            }
        }
    }

    /// Raises today's limits of `deck_id` by lowering its studied counters (which may go
    /// negative). Subdecks stay as they are, and so do the parents unless "apply all parent
    /// limits" is on: their limits then hold the deck back too, so they get the same change
    /// (Anki `decks/stats.rs:46-69`). A positive delta is remembered as the deck's next default.
    fn extend_limits(&mut self, deck_id: DeckId, new_delta: i32, review_delta: i32) -> Result<()> {
        let today = self.timing_today()?.days_elapsed;
        let (name, _) = self
            .storage
            .get_deck(deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?;
        let mut ids = vec![deck_id];
        if self.get_bool(BoolKey::ApplyAllParentLimits)? {
            let mut parent = name.parent();
            while let Some(parent_name) = parent {
                ids.extend(self.storage.get_deck_id(&parent_name)?);
                parent = parent_name.parent();
            }
        }
        for id in ids {
            let Some((native, mut deck)) = self.storage.get_deck(id)? else {
                continue;
            };
            let common = &mut deck.common;
            if common.last_day_studied != today {
                *common = DeckCommon {
                    study_collapsed: common.study_collapsed,
                    browser_collapsed: common.browser_collapsed,
                    last_day_studied: today,
                    ..DeckCommon::default()
                };
            }
            common.new_studied = common.new_studied.saturating_sub(new_delta);
            common.review_studied = common.review_studied.saturating_sub(review_delta);
            if id == deck_id
                && let DeckKind::Normal(normal) = &mut deck.kind
            {
                if let Ok(delta @ 1..) = u32::try_from(new_delta) {
                    normal.extend_new = delta;
                }
                if let Ok(delta @ 1..) = u32::try_from(review_delta) {
                    normal.extend_review = delta;
                }
            }
            deck.mtime = self.now_secs();
            deck.usn = Usn::PENDING;
            self.storage.put_deck(&native, &deck)?;
        }
        Ok(())
    }
}

fn needs_normal_deck() -> AppError {
    AppError::invalid_input("custom study needs a normal deck")
        .with_details(serde_json::json!({ "reason": "normalDeckRequired" }))
}

/// `a b` / `a OR b`, in parentheses when there are two or more terms.
fn grouped(terms: &[SearchTerm], joiner: SearchJoiner) -> Result<String> {
    let text = build_search(terms, joiner)?;
    Ok(if terms.len() > 1 {
        format!("({text})")
    } else {
        text
    })
}

/// The filtered-deck settings of a Custom Study session on deck `deck_name`.
fn session_config(deck_name: &str, request: CustomStudyRequest) -> Result<FilteredDeck> {
    let deck = SearchTerm::Deck(deck_name.to_string());
    let text = |s: String| SearchTerm::Text(s);
    let mut tag_terms: Vec<SearchTerm> = Vec::new();
    let (terms, order, reschedule, limit) = match request {
        CustomStudyRequest::ForgotDays(days) => (
            vec![text(format!("rated:{}:1", days.max(1)))],
            FilteredSearchOrder::Random,
            false,
            UNLIMITED,
        ),
        CustomStudyRequest::ReviewAheadDays(days) => (
            vec![text(format!("prop:due<={days}"))],
            FilteredSearchOrder::Due,
            true,
            UNLIMITED,
        ),
        CustomStudyRequest::PreviewDays(days) => (
            vec![
                SearchTerm::State(crate::search::StateSearch::New),
                SearchTerm::AddedInDays(days.max(1)),
            ],
            FilteredSearchOrder::Added,
            false,
            UNLIMITED,
        ),
        CustomStudyRequest::Cram(cram) => {
            let (state, order, reschedule) = match cram.kind {
                CramKind::New => (Some("is:new"), FilteredSearchOrder::Added, true),
                CramKind::Due => (Some("is:due"), FilteredSearchOrder::Due, true),
                CramKind::Review => (Some("-is:new"), FilteredSearchOrder::Random, true),
                CramKind::All => (None, FilteredSearchOrder::Random, false),
            };
            let terms: Vec<SearchTerm> = state.map(|s| text(s.into())).into_iter().collect();
            // Anki 26.09.4 (P15.07): the deck term follows the kind's own terms, then the tag
            // terms: `is:new deck:D (tag:a OR tag:b) -tag:c`; groups only when there are two or
            // more tags (`(-tag:b -tag:c)`).
            if !cram.tags_to_include.is_empty() {
                let include: Vec<SearchTerm> = cram
                    .tags_to_include
                    .iter()
                    .map(|t| SearchTerm::Tag(t.clone()))
                    .collect();
                tag_terms.push(text(grouped(&include, SearchJoiner::Or)?));
            }
            if !cram.tags_to_exclude.is_empty() {
                let exclude: Vec<SearchTerm> = cram
                    .tags_to_exclude
                    .iter()
                    .map(|t| SearchTerm::Not(Box::new(SearchTerm::Tag(t.clone()))))
                    .collect();
                tag_terms.push(text(grouped(&exclude, SearchJoiner::And)?));
            }
            (terms, order, reschedule, cram.card_limit)
        }
        CustomStudyRequest::NewLimitDelta(_) | CustomStudyRequest::ReviewLimitDelta(_) => {
            return Err(AppError::invalid_input(
                "not a filtered custom study request",
            ));
        }
    };
    let mut all = terms;
    all.push(deck);
    all.extend(tag_terms);
    Ok(FilteredDeck {
        reschedule,
        search_terms: vec![FilteredSearchTerm {
            search: build_search(&all, SearchJoiner::And)?,
            limit,
            order,
        }],
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    })
}
