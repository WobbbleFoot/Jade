//! Building the deck hierarchy (ANALYSIS §2: hierarchy via `::`; sorted unicase).

use std::collections::HashMap;

use unicase::UniCase;

use super::{DECK_NAME_SEPARATOR, Deck, DeckTreeNode, NATIVE_DECK_NAME_SEPARATOR, NativeDeckName};
use crate::ids::DeckId;
use crate::limits::{MAX_NESTING, is_long_name, shown_name as shown};

/// Builds the tree from all decks sorted by native name (unicase), which is tree order because
/// `\x1f` sorts before every other allowed character.
///
/// The root is a pseudo-node (`deck_id` 0, empty name, level 0); top-level decks are level 0
/// too (contract: depth from the root). Like Anki, a deck whose parent is missing is left out
/// until Check Database repairs it (P12.07a).
///
/// The tree is never deeper than [`MAX_NESTING`], so code that recurses over it (here, the
/// counts, serialising, dropping, the UI) can't run out of stack: a deck stored deeper is shown
/// next to its parent, as in Anki, until Check Database flattens its name (see [`shown_name`]).
pub(super) fn build_deck_tree(decks: Vec<(NativeDeckName, Deck)>) -> DeckTreeNode {
    let mut nodes: Vec<DeckTreeNode> = Vec::with_capacity(decks.len());
    let mut parents: Vec<Option<usize>> = Vec::with_capacity(decks.len());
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
        // Levels count from 0, so a parent on the last one has its own parent take the deck.
        let level_of = |i: usize| nodes.get(i).map_or(0, |node| node.level);
        let parent = match parent {
            Some(p) if level_of(p) as usize + 1 >= MAX_NESTING => parents.get(p).copied().flatten(),
            other => other,
        };
        let level = parent.map_or(0, |p| level_of(p) + 1);
        let i = nodes.len();
        parents.push(parent);
        nodes.push(DeckTreeNode {
            deck_id: deck.id,
            name: shown_name(&name, deck.id),
            level,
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
        deck_id: DeckId(0),
        name: String::new(),
        level: 0,
        collapsed: false,
        filtered: false,
        children: assemble(&top_level, &children, &mut slots),
    }
}

/// The name of a deck's node: the last level, or, for a deck shown next to its parent, every level
/// below the node it hangs from. The names joined along the tree are then the stored name, which
/// is how the UI and Insights find and search for a deck (Anki shows only the last level).
///
/// In a chain of thousands of levels those names would be hundreds of MB. Past another
/// [`MAX_NESTING`] levels, or [`MAX_NAME_CHARS`](crate::limits::MAX_NAME_CHARS) characters, the id
/// stands for all but the last, so no deck looks like another one. A single level that is too long
/// is shortened (NAME-CAP).
fn shown_name(name: &NativeDeckName, id: DeckId) -> String {
    let below = name
        .0
        .splitn(MAX_NESTING, NATIVE_DECK_NAME_SEPARATOR)
        .last();
    let below = below.unwrap_or(&name.0);
    let levels = below.split(NATIVE_DECK_NAME_SEPARATOR).count();
    if levels == 1 {
        return shown(below).into_owned();
    }
    if levels > MAX_NESTING || is_long_name(below) {
        return format!("…{id}{DECK_NAME_SEPARATOR}{}", shown(name.leaf()));
    }
    below.replace(NATIVE_DECK_NAME_SEPARATOR, DECK_NAME_SEPARATOR)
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
