//! Structured [`SearchTerm`]s (sidebar clicks, filters) → normalised search text.
//! Mirrors Anki's `SearchNode::from_deck_name` & co. plus `SearchBuilder`.

use super::parser::{self, Node, RatingKind, SearchNode, StateKind};
use super::writer::write_nodes;
use super::{SearchJoiner, SearchTerm, StateSearch};
use crate::error::Result;

pub(crate) fn build_search(terms: &[SearchTerm], joiner: SearchJoiner) -> Result<String> {
    if terms.is_empty() {
        return Ok(write_nodes(&[Node::Search(SearchNode::WholeCollection)]));
    }
    let separator = match joiner {
        SearchJoiner::And => Node::And,
        SearchJoiner::Or => Node::Or,
    };
    let mut nodes = Vec::with_capacity(terms.len() * 2);
    for term in terms {
        if !nodes.is_empty() {
            nodes.push(separator.clone());
        }
        nodes.push(term_to_node(term)?);
    }
    Ok(write_nodes(&nodes))
}

fn term_to_node(term: &SearchTerm) -> Result<Node> {
    Ok(match term {
        SearchTerm::Text(text) => {
            let mut nodes = parser::parse(text).map_err(|err| err.into_app_error(text))?;
            if nodes.len() == 1 {
                nodes.remove(0)
            } else {
                Node::Group(nodes)
            }
        }
        SearchTerm::Deck(name) => Node::Search(SearchNode::Deck(escape_wildcards(name))),
        SearchTerm::Tag(name) => Node::Search(SearchNode::Tag {
            tag: escape_wildcards(name),
            is_re: false,
        }),
        SearchTerm::Notetype(name) => Node::Search(SearchNode::Notetype(escape_wildcards(name))),
        SearchTerm::Flag(flag) => Node::Search(SearchNode::Flag(*flag as u8)),
        SearchTerm::State(state) => Node::Search(SearchNode::State(match state {
            StateSearch::New => StateKind::New,
            StateSearch::Learn => StateKind::Learning,
            StateSearch::Review => StateKind::Review,
            StateSearch::Due => StateKind::Due,
            StateSearch::Suspended => StateKind::Suspended,
            StateSearch::Buried => StateKind::Buried,
        })),
        SearchTerm::AddedInDays(days) => Node::Search(SearchNode::AddedInDays((*days).max(1))),
        SearchTerm::RatedInDays(days) => Node::Search(SearchNode::Rated {
            days: (*days).max(1),
            ease: RatingKind::AnyAnswerButton,
        }),
        SearchTerm::Not(inner) => Node::Not(Box::new(term_to_node(inner)?)),
    })
}

/// Escapes the glob wildcards `*`, `_` and the escape character `\` so a name matches
/// literally (Anki `escape_anki_wildcards`). Quotes, colons and brackets are handled by the
/// writer.
fn escape_wildcards(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if matches!(c, '\\' | '*' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}
