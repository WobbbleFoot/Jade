//! Building the deck hierarchy (ANALYSIS §2: hierarchy via `::`; sorted unicase).

use std::collections::HashMap;

use unicase::UniCase;

use super::{Deck, DeckTreeNode, NativeDeckName};

/// Builds the tree from all decks sorted by native name (unicase), which is tree order because
/// `\x1f` sorts before every other allowed character.
///
/// The root is a pseudo-node (`deck_id` 0, empty name, level 0); top-level decks are level 0
/// too (contract: depth from the root). Like Anki, a deck whose parent is missing is left out
/// until Check Database repairs it (P12.07a).
pub(super) fn build_deck_tree(decks: Vec<(NativeDeckName, Deck)>) -> DeckTreeNode {
    let mut nodes: Vec<DeckTreeNode> = Vec::with_capacity(decks.len());
    let mut children: Vec<Vec<usize>> = Vec::with_capacity(decks.len());
    let mut top_level = Vec::new();
    let mut index: HashMap<UniCase<String>, usize> = HashMap::with_capacity(decks.len());
    for (name, deck) in decks {
        let parent = match name.parent() {
            None => None,
            Some(parent) => match index.get(&UniCase::new(parent.0)) {
                Some(&i) => Some(i),
                None => continue,
            },
        };
        let i = nodes.len();
        nodes.push(DeckTreeNode {
            deck_id: deck.id,
            name: name.leaf().to_owned(),
            level: u32::try_from(name.component_count().saturating_sub(1)).unwrap_or(u32::MAX),
            collapsed: deck.common.study_collapsed,
            filtered: deck.is_filtered(),
            children: Vec::new(),
        });
        children.push(Vec::new());
        match parent.and_then(|p| children.get_mut(p)) {
            Some(siblings) => siblings.push(i),
            None => top_level.push(i),
        }
        index.insert(UniCase::new(name.0), i);
    }
    let mut slots: Vec<Option<DeckTreeNode>> = nodes.into_iter().map(Some).collect();
    DeckTreeNode {
        deck_id: crate::ids::DeckId(0),
        name: String::new(),
        level: 0,
        collapsed: false,
        filtered: false,
        children: assemble(&top_level, &children, &mut slots),
    }
}

/// Moves the nodes listed in `ids` (and, recursively, their children) out of `slots`.
fn assemble(
    ids: &[usize],
    children: &[Vec<usize>],
    slots: &mut [Option<DeckTreeNode>],
) -> Vec<DeckTreeNode> {
    ids.iter()
        .filter_map(|&i| {
            let mut node = slots.get_mut(i)?.take()?;
            node.children = assemble(children.get(i).map_or(&[], Vec::as_slice), children, slots);
            Some(node)
        })
        .collect()
}
