//! [`Node`] tree → normalised search text (ANALYSIS §16). Mirrors Anki's
//! `rslib/src/search/writer.rs`: `parse(write(nodes)) == nodes` for any parsed tree, and
//! `write(parse(write(parse(s)))) == write(parse(s))`.

use super::parser::{
    FieldSearchMode, Node, PropertyKind, RatingKind, SearchNode, StateKind, TemplateKind,
};

/// Writes nodes back to search text.
pub(crate) fn write_nodes(nodes: &[Node]) -> String {
    nodes.iter().map(write_node).collect()
}

fn write_node(node: &Node) -> String {
    match node {
        Node::And => " ".to_string(),
        Node::Or => " OR ".to_string(),
        // `--x` would re-parse as the text "-x", so a double negation keeps its parentheses.
        Node::Not(inner) => match inner.as_ref() {
            Node::Not(_) => format!("-({})", write_node(inner)),
            _ => format!("-{}", write_node(inner)),
        },
        Node::Group(nodes) => format!("({})", write_nodes(nodes)),
        Node::Search(node) => write_search_node(node),
    }
}

fn write_search_node(node: &SearchNode) -> String {
    use SearchNode::*;
    match node {
        UnqualifiedText(s) => maybe_quote(&s.replace(':', "\\:")),
        SingleField { field, text, mode } => write_single_field(field, text, *mode),
        AddedInDays(n) => format!("added:{n}"),
        EditedInDays(n) => format!("edited:{n}"),
        IntroducedInDays(n) => format!("introduced:{n}"),
        CardTemplate(TemplateKind::Ordinal(ord)) => format!("card:{}", u32::from(*ord) + 1),
        CardTemplate(TemplateKind::Name(name)) => maybe_quote(&format!("card:{name}")),
        Deck(s) => maybe_quote(&format!("deck:{s}")),
        DeckIdsWithoutChildren(ids) => format!("did:{ids}"),
        NotetypeId(id) => format!("mid:{id}"),
        Notetype(s) => maybe_quote(&format!("note:{s}")),
        Rated { days, ease } => match ease {
            RatingKind::AnswerButton(b) => format!("rated:{days}:{b}"),
            RatingKind::AnyAnswerButton => format!("rated:{days}"),
            RatingKind::ManualReschedule => format!("resched:{days}"),
        },
        Tag { tag, is_re } => write_single_field(
            "tag",
            tag,
            if *is_re {
                FieldSearchMode::Regex
            } else {
                FieldSearchMode::Normal
            },
        ),
        Duplicates { notetype_id, text } => maybe_quote(&format!(
            "dupe:{notetype_id},{}",
            text.replace('\\', "\\\\")
        )),
        State(kind) => format!("is:{}", state_name(*kind)),
        Flag(f) => format!("flag:{f}"),
        NoteIds(ids) => format!("nid:{ids}"),
        CardIds(ids) => format!("cid:{ids}"),
        Property { operator, kind } => write_property(operator.as_str(), kind),
        WholeCollection => "deck:*".to_string(),
        Regex(s) => maybe_quote(&format!("re:{s}")),
        NoCombining(s) => maybe_quote(&format!("nc:{s}")),
        WordBoundary(s) => maybe_quote(&format!("w:{s}")),
        StripClozes(s) => maybe_quote(&format!("sc:{s}")),
        CustomData(key) => maybe_quote(&format!("has-cd:{key}")),
        Preset(name) => maybe_quote(&format!("preset:{name}")),
    }
}

fn state_name(kind: StateKind) -> &'static str {
    match kind {
        StateKind::New => "new",
        StateKind::Review => "review",
        StateKind::Learning => "learn",
        StateKind::Due => "due",
        StateKind::Buried => "buried",
        StateKind::UserBuried => "buried-manually",
        StateKind::SchedBuried => "buried-sibling",
        StateKind::Suspended => "suspended",
    }
}

/// `field:text` (also `tag:`). A plain text that starts with a mode prefix (`re:`, `nc:`)
/// gets its colon escaped so it is not read back as that mode.
fn write_single_field(field: &str, text: &str, mode: FieldSearchMode) -> String {
    let prefix = match mode {
        FieldSearchMode::Normal => "",
        FieldSearchMode::Regex => "re:",
        FieldSearchMode::NoCombining => "nc:",
    };
    let text = if mode == FieldSearchMode::Normal
        && (text.starts_with("re:") || text.starts_with("nc:"))
    {
        text.replacen(':', "\\:", 1)
    } else {
        text.to_string()
    };
    maybe_quote(&format!("{}:{prefix}{text}", field.replace(':', "\\:")))
}

fn write_property(op: &str, kind: &PropertyKind) -> String {
    use PropertyKind::*;
    match kind {
        Due(n) => format!("prop:due{op}{n}"),
        Interval(n) => format!("prop:ivl{op}{n}"),
        Reps(n) => format!("prop:reps{op}{n}"),
        Lapses(n) => format!("prop:lapses{op}{n}"),
        Ease(n) => format!("prop:ease{op}{n}"),
        Position(n) => format!("prop:pos{op}{n}"),
        Stability(n) => format!("prop:s{op}{n}"),
        Difficulty(n) => format!("prop:d{op}{n}"),
        Retrievability(n) => format!("prop:r{op}{n}"),
        Rated(n, RatingKind::AnswerButton(b)) => format!("prop:rated{op}{n}:{b}"),
        Rated(n, RatingKind::AnyAnswerButton) => format!("prop:rated{op}{n}"),
        Rated(n, RatingKind::ManualReschedule) => format!("prop:resched{op}{n}"),
        CustomDataNumber { key, value } => format!("prop:cdn:{key}{op}{value}"),
        CustomDataString { key, value } => maybe_quote(&format!("prop:cds:{key}{op}{value}")),
    }
}

/// Escapes double quotes, and wraps in double quotes when the text would otherwise be read
/// as an operator (`and`, `or`), a negation (leading `-`), or split (whitespace, brackets).
pub(crate) fn maybe_quote(txt: &str) -> String {
    let escaped = txt.replace('"', "\\\"");
    if needs_quotation(txt) {
        format!("\"{escaped}\"")
    } else {
        escaped
    }
}

fn needs_quotation(txt: &str) -> bool {
    txt.eq_ignore_ascii_case("and")
        || txt.eq_ignore_ascii_case("or")
        || (txt.starts_with('-') && txt.chars().count() > 1)
        // Any whitespace: the separators split terms and the ends are trimmed on parse.
        || txt.chars().any(|c| c.is_whitespace() || c == '(' || c == ')')
}
