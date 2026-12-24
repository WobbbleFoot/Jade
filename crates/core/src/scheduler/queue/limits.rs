//! The limit tree (ANALYSIS §9.2, RULE; ported from Anki's `scheduler/queue/limits.rs`).
//!
//! Each deck under the selected deck gets its remaining new/review limits for today:
//! (today-only override → this-deck override → preset) − studied today. A card may be taken
//! only while its own deck and every ancestor up to the selected deck still have room; taking
//! it decrements all of them. The selected deck's own parents only cap the root when
//! "apply all parent limits" is on. Unless "new cards ignore review limit" is on, new cards
//! also count against the review limit and the new limit is capped by the review limit.

use std::collections::HashMap;

use crate::collection::Collection;
use crate::deckconfig::DeckConfig;
use crate::decks::{DECK_NAME_SEPARATOR, Deck, DeckKind, NormalDeck};
use crate::error::{AppError, Result};
use crate::ids::{DeckConfigId, DeckId};

/// The virtual root of a collection-wide session (no deck has id 0).
pub(crate) const COLLECTION_ROOT: DeckId = DeckId(0);

/// Limit used for filtered decks and decks without a preset (Anki's default).
const UNLIMITED: u32 = 9999;

/// Which limit a card counts against.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LimitKind {
    New,
    Review,
}

/// What is left of a deck's limits today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RemainingLimits {
    pub review: u32,
    pub new: u32,
    /// New cards also consume the review limit.
    pub cap_new_to_review: bool,
}

impl Default for RemainingLimits {
    fn default() -> Self {
        Self {
            review: UNLIMITED,
            new: UNLIMITED,
            cap_new_to_review: false,
        }
    }
}

fn current_review_limit(normal: &NormalDeck, today: u32) -> Option<u32> {
    match normal.review_limit_today {
        Some(day) if day.today == today => Some(day.limit),
        _ => normal.review_limit,
    }
}

fn current_new_limit(normal: &NormalDeck, today: u32) -> Option<u32> {
    match normal.new_limit_today {
        Some(day) if day.today == today => Some(day.limit),
        _ => normal.new_limit,
    }
}

fn to_u32(value: i64) -> u32 {
    u32::try_from(value.max(0)).unwrap_or(u32::MAX)
}

impl RemainingLimits {
    /// Today's remaining limits of `deck`. Studied counters only count when they belong to
    /// `today`; they may be negative after a custom-study limit bump (P12.01), which raises
    /// the remaining limit.
    pub(crate) fn new(
        deck: &Deck,
        config: Option<&DeckConfig>,
        today: u32,
        new_cards_ignore_review_limit: bool,
    ) -> Self {
        let (DeckKind::Normal(normal), Some(config)) = (&deck.kind, config) else {
            return Self::default();
        };
        let (new_today, review_today) = if deck.common.last_day_studied == today {
            (
                i64::from(deck.common.new_studied),
                i64::from(deck.common.review_studied),
            )
        } else {
            (0, 0)
        };
        let mut review =
            i64::from(current_review_limit(normal, today).unwrap_or(config.inner.reviews_per_day))
                - review_today;
        let mut new =
            i64::from(current_new_limit(normal, today).unwrap_or(config.inner.new_per_day))
                - new_today;
        if !new_cards_ignore_review_limit {
            review -= new_today;
            new = new.min(review);
        }
        Self {
            review: to_u32(review),
            new: to_u32(new),
            cap_new_to_review: !new_cards_ignore_review_limit,
        }
    }

    fn get(&self, kind: LimitKind) -> u32 {
        match kind {
            LimitKind::New => self.new,
            LimitKind::Review => self.review,
        }
    }

    /// Lowers both limits to at most `other`'s.
    pub(super) fn cap_to(&mut self, other: RemainingLimits) {
        self.review = self.review.min(other.review);
        self.new = self.new.min(other.new);
    }

    fn decrement(&mut self, kind: LimitKind) {
        match kind {
            LimitKind::Review => self.review = self.review.saturating_sub(1),
            LimitKind::New => {
                self.new = self.new.saturating_sub(1);
                if self.cap_new_to_review {
                    self.review = self.review.saturating_sub(1);
                }
            }
        }
        if self.cap_new_to_review {
            self.new = self.new.min(self.review);
        }
    }
}

#[derive(Debug, Clone)]
struct Node {
    parent: Option<DeckId>,
    limits: RemainingLimits,
}

/// Remaining limits of the selected deck and all its descendants.
#[derive(Debug, Clone)]
pub(crate) struct LimitTreeMap {
    root: DeckId,
    nodes: HashMap<DeckId, Node>,
}

impl LimitTreeMap {
    /// Builds the tree for `selected` from all decks and presets.
    pub(crate) fn build(
        selected: DeckId,
        decks: &[Deck],
        presets: &HashMap<DeckConfigId, DeckConfig>,
        today: u32,
        new_cards_ignore_review_limit: bool,
        apply_all_parent_limits: bool,
    ) -> Result<Self> {
        let by_name: HashMap<&str, &Deck> = decks.iter().map(|d| (d.name.as_str(), d)).collect();
        let root_deck = decks
            .iter()
            .find(|d| d.id == selected)
            .ok_or_else(|| AppError::not_found(format!("deck {selected:?}")))?;
        let limits_of = |deck: &Deck| {
            let config = match &deck.kind {
                DeckKind::Normal(n) => presets
                    .get(&n.config_id)
                    .or_else(|| presets.get(&DeckConfigId::DEFAULT)),
                DeckKind::Filtered(_) => None,
            };
            RemainingLimits::new(deck, config, today, new_cards_ignore_review_limit)
        };

        let mut root_limits = limits_of(root_deck);
        if apply_all_parent_limits {
            let mut name = root_deck.name.as_str();
            while let Some((parent, _)) = name.rsplit_once(DECK_NAME_SEPARATOR) {
                if let Some(parent_deck) = by_name.get(parent) {
                    root_limits.cap_to(limits_of(parent_deck));
                }
                name = parent;
            }
        }

        let mut nodes = HashMap::new();
        nodes.insert(
            selected,
            Node {
                parent: None,
                limits: root_limits,
            },
        );
        let prefix = format!("{}{DECK_NAME_SEPARATOR}", root_deck.name);
        let mut descendants: Vec<&Deck> = decks
            .iter()
            .filter(|d| d.name.starts_with(&prefix))
            .collect();
        // Parents before children.
        descendants.sort_by_cached_key(|d| d.name.matches(DECK_NAME_SEPARATOR).count());
        for deck in descendants {
            let parent = deck
                .name
                .rsplit_once(DECK_NAME_SEPARATOR)
                .and_then(|(p, _)| by_name.get(p))
                .map(|p| p.id)
                .filter(|id| nodes.contains_key(id));
            nodes.insert(
                deck.id,
                Node {
                    parent,
                    limits: limits_of(deck),
                },
            );
        }
        Ok(Self {
            root: selected,
            nodes,
        })
    }

    /// The whole collection (A-P11.01): a virtual unlimited root (`COLLECTION_ROOT`) with every
    /// top-level deck as a child keeping its own limits; nothing is added on top.
    pub(crate) fn build_collection(
        decks: &[Deck],
        presets: &HashMap<DeckConfigId, DeckConfig>,
        today: u32,
        new_cards_ignore_review_limit: bool,
    ) -> Self {
        let by_name: HashMap<&str, &Deck> = decks.iter().map(|d| (d.name.as_str(), d)).collect();
        let mut nodes = HashMap::new();
        nodes.insert(
            COLLECTION_ROOT,
            Node {
                parent: None,
                limits: RemainingLimits {
                    review: u32::MAX,
                    new: u32::MAX,
                    cap_new_to_review: false,
                },
            },
        );
        let mut sorted: Vec<&Deck> = decks.iter().collect();
        // Parents before children.
        sorted.sort_by_cached_key(|d| d.name.matches(DECK_NAME_SEPARATOR).count());
        for deck in sorted {
            let config = match &deck.kind {
                DeckKind::Normal(n) => presets
                    .get(&n.config_id)
                    .or_else(|| presets.get(&DeckConfigId::DEFAULT)),
                DeckKind::Filtered(_) => None,
            };
            let parent = match deck.name.rsplit_once(DECK_NAME_SEPARATOR) {
                Some((p, _)) => by_name
                    .get(p)
                    .map(|p| p.id)
                    .filter(|id| nodes.contains_key(id)),
                None => Some(COLLECTION_ROOT),
            };
            nodes.insert(
                deck.id,
                Node {
                    parent,
                    limits: RemainingLimits::new(
                        deck,
                        config,
                        today,
                        new_cards_ignore_review_limit,
                    ),
                },
            );
        }
        Self {
            root: COLLECTION_ROOT,
            nodes,
        }
    }

    /// The selected deck.
    #[cfg(test)]
    pub(crate) fn root(&self) -> DeckId {
        self.root
    }

    /// True when `deck` is in the tree.
    #[cfg(test)]
    pub(crate) fn contains(&self, deck: DeckId) -> bool {
        self.nodes.contains_key(&deck)
    }

    /// The deck's own remaining limits (not capped by its ancestors).
    pub(crate) fn own_limits(&self, deck: DeckId) -> Option<RemainingLimits> {
        self.nodes.get(&deck).map(|n| n.limits)
    }

    /// How many more `kind` cards `deck` can take: the minimum over the deck and its
    /// ancestors up to the root. 0 for decks outside the tree.
    pub(crate) fn remaining(&self, deck: DeckId, kind: LimitKind) -> u32 {
        let mut current = Some(deck);
        let mut remaining = None::<u32>;
        while let Some(id) = current {
            let Some(node) = self.nodes.get(&id) else {
                return 0;
            };
            let value = node.limits.get(kind);
            remaining = Some(remaining.map_or(value, |r| r.min(value)));
            current = node.parent;
        }
        remaining.unwrap_or(0)
    }

    /// True when `deck` (or an ancestor up to the root) has no room for `kind`.
    pub(crate) fn limit_reached(&self, deck: DeckId, kind: LimitKind) -> bool {
        self.remaining(deck, kind) == 0
    }

    /// True when the selected deck has no room for `kind`.
    pub(crate) fn root_limit_reached(&self, kind: LimitKind) -> bool {
        self.remaining(self.root, kind) == 0
    }

    /// Takes one `kind` card from `deck`: decrements it and every ancestor up to the root.
    pub(crate) fn decrement_deck_and_parent_limits(&mut self, deck: DeckId, kind: LimitKind) {
        let mut current = Some(deck);
        while let Some(id) = current {
            let Some(node) = self.nodes.get_mut(&id) else {
                return;
            };
            node.limits.decrement(kind);
            current = node.parent;
        }
    }
}

impl Collection {
    /// The limit tree for studying `selected` today, using the collection's preferences.
    pub(crate) fn limit_tree(&self, selected: DeckId) -> Result<LimitTreeMap> {
        let today = self.timing_today()?.days_elapsed;
        let prefs = self.get_preferences()?;
        let decks = self.get_all_decks()?;
        let presets = self
            .get_deck_configs()?
            .into_iter()
            .map(|c| (c.config.id, c.config))
            .collect();
        LimitTreeMap::build(
            selected,
            &decks,
            &presets,
            today,
            prefs.new_cards_ignore_review_limit,
            prefs.apply_all_parent_limits,
        )
    }

    /// The limit tree for a collection-wide session (A-P11.01).
    pub(crate) fn collection_limit_tree(&self) -> Result<LimitTreeMap> {
        let today = self.timing_today()?.days_elapsed;
        let prefs = self.get_preferences()?;
        let decks = self.get_all_decks()?;
        let presets = self
            .get_deck_configs()?
            .into_iter()
            .map(|c| (c.config.id, c.config))
            .collect();
        Ok(LimitTreeMap::build_collection(
            &decks,
            &presets,
            today,
            prefs.new_cards_ignore_review_limit,
        ))
    }
}

#[cfg(test)]
#[path = "limits_tests.rs"]
mod tests;
