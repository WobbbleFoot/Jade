//! Search text → [`Node`] tree (ANALYSIS §16 RULE). Mirrors Anki's `rslib/src/search/parser.rs`.
//!
//! Grammar (whitespace = ASCII space or U+3000):
//! ```text
//! search  := node*                      (implicit AND between nodes; `and`/`or` are explicit)
//! node    := '-' (group | text) | group | text
//! group   := '(' node+ ')'
//! text    := '"' quoted '"' | key ':' '"' quoted '"' | unquoted
//! ```
//! Text is then split at the first unescaped `:` into keyword and value. Values keep the
//! "glob escapes" `\\`, `\*`, `\_` (the SQL writer, P06.02, turns them into LIKE/GLOB
//! patterns); the parser-only escapes `\"`, `\:`, `\(`, `\)`, `\-` are removed.
//!
//! The AST is internal (`pub(crate)`); only `normalize_search`/`build_search` are contract.

use std::borrow::Cow;

use nom::Parser;
use nom::branch::alt;
use nom::bytes::complete::{escaped, is_not, tag, tag_no_case};
use nom::character::complete::{alphanumeric1, anychar, char, none_of, one_of};
use nom::combinator::recognize;
use nom::multi::many0;
use nom::sequence::preceded;
use serde_json::json;

use crate::error::AppError;
use crate::limits::MAX_NESTING;

/// A node of the parsed search.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Node {
    And,
    Or,
    Not(Box<Node>),
    Group(Vec<Node>),
    Search(SearchNode),
}

/// A single search term.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum SearchNode {
    /// Text in any field (`dog`). Glob-escaped.
    UnqualifiedText(String),
    /// `field:text`, `field:re:text`, `field:nc:text`. Field name and text glob-escaped
    /// (the text is a raw regex in [`FieldSearchMode::Regex`]).
    SingleField {
        field: String,
        text: String,
        mode: FieldSearchMode,
    },
    /// `added:n` (n ≥ 1).
    AddedInDays(u32),
    /// `edited:n` (n ≥ 1).
    EditedInDays(u32),
    /// `introduced:n` (n ≥ 1).
    IntroducedInDays(u32),
    /// `card:n` (stored 0-based) or `card:Name`.
    CardTemplate(TemplateKind),
    /// `deck:Name` (glob-escaped; children included; `*`, `filtered`, `current` are special).
    Deck(String),
    /// `did:1,2,3` (validated id list).
    DeckIdsWithoutChildren(String),
    /// `mid:n`.
    NotetypeId(i64),
    /// `note:Name` (glob-escaped).
    Notetype(String),
    /// `rated:n`, `rated:n:b`, `resched:n` (n ≥ 1).
    Rated { days: u32, ease: RatingKind },
    /// `tag:name` / `tag:re:regex`.
    Tag { tag: String, is_re: bool },
    /// `dupe:ntid,text` (text fully unescaped).
    Duplicates { notetype_id: i64, text: String },
    /// `is:…`.
    State(StateKind),
    /// `flag:0..7`.
    Flag(u8),
    /// `nid:1,2,3` (validated id list).
    NoteIds(String),
    /// `cid:1,2,3` (validated id list).
    CardIds(String),
    /// `prop:<kind><op><value>`.
    Property {
        operator: Operator,
        kind: PropertyKind,
    },
    /// Empty search.
    WholeCollection,
    /// `re:regex` (any field).
    Regex(String),
    /// `nc:text` (ignore combining characters).
    NoCombining(String),
    /// `w:word` (word boundary).
    WordBoundary(String),
    /// `sc:text` (strip clozes).
    StripClozes(String),
    /// `has-cd:key`.
    CustomData(String),
    /// `preset:Name`.
    Preset(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FieldSearchMode {
    Normal,
    Regex,
    NoCombining,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TemplateKind {
    Ordinal(u16),
    Name(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RatingKind {
    AnswerButton(u8),
    AnyAnswerButton,
    ManualReschedule,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StateKind {
    New,
    Review,
    Learning,
    Due,
    Buried,
    UserBuried,
    SchedBuried,
    Suspended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Operator {
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
    Equal,
    NotEqual,
}

impl Operator {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Operator::Less => "<",
            Operator::LessOrEqual => "<=",
            Operator::Greater => ">",
            Operator::GreaterOrEqual => ">=",
            Operator::Equal => "=",
            Operator::NotEqual => "!=",
        }
    }

    fn from_str(s: &str) -> Option<Self> {
        Some(match s {
            "<" => Operator::Less,
            "<=" => Operator::LessOrEqual,
            ">" => Operator::Greater,
            ">=" => Operator::GreaterOrEqual,
            "=" => Operator::Equal,
            "!=" => Operator::NotEqual,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum PropertyKind {
    /// Days relative to today (may be negative).
    Due(i32),
    Interval(u32),
    Reps(u32),
    Lapses(u32),
    Ease(f32),
    Position(u32),
    /// Days relative to today (≤ 0) and which answers count.
    Rated(i32, RatingKind),
    Stability(f32),
    Difficulty(f32),
    Retrievability(f32),
    CustomDataNumber {
        key: String,
        value: f32,
    },
    CustomDataString {
        key: String,
        value: String,
    },
}

// ---------------------------------------------------------------------------------------------
// Errors

/// Why a search failed to parse. Mapped to `AppError::search` with `details.reason`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum FailKind {
    MisplacedAnd,
    MisplacedOr,
    EmptyGroup,
    UnopenedGroup,
    UnclosedGroup,
    /// Groups nested more than [`MAX_NESTING`] deep.
    NestedTooDeep,
    EmptyQuote,
    UnclosedQuote,
    MissingKey,
    UnknownEscape {
        provided: String,
    },
    InvalidIdList {
        keyword: String,
    },
    InvalidState {
        provided: String,
    },
    InvalidFlag,
    InvalidPropProperty {
        provided: String,
    },
    InvalidPropOperator {
        property: String,
    },
    InvalidNumber {
        keyword: String,
    },
    InvalidWholeNumber {
        keyword: String,
    },
    InvalidPositiveWholeNumber {
        keyword: String,
    },
    InvalidNegativeWholeNumber {
        keyword: String,
    },
    InvalidAnswerButton {
        keyword: String,
    },
    InvalidDupe,
    /// A nom-level failure that no rule above explains (should not reach users).
    Unexpected,
}

impl FailKind {
    fn reason(&self) -> &'static str {
        match self {
            FailKind::MisplacedAnd => "misplacedAnd",
            FailKind::MisplacedOr => "misplacedOr",
            FailKind::EmptyGroup => "emptyGroup",
            FailKind::UnopenedGroup => "unopenedGroup",
            FailKind::UnclosedGroup => "unclosedGroup",
            FailKind::NestedTooDeep => "nestedTooDeep",
            FailKind::EmptyQuote => "emptyQuote",
            FailKind::UnclosedQuote => "unclosedQuote",
            FailKind::MissingKey => "missingKey",
            FailKind::UnknownEscape { .. } => "unknownEscape",
            FailKind::InvalidIdList { .. } => "invalidIdList",
            FailKind::InvalidState { .. } => "invalidState",
            FailKind::InvalidFlag => "invalidFlag",
            FailKind::InvalidPropProperty { .. } => "invalidPropProperty",
            FailKind::InvalidPropOperator { .. } => "invalidPropOperator",
            FailKind::InvalidNumber { .. } => "invalidNumber",
            FailKind::InvalidWholeNumber { .. } => "invalidWholeNumber",
            FailKind::InvalidPositiveWholeNumber { .. } => "invalidPositiveWholeNumber",
            FailKind::InvalidNegativeWholeNumber { .. } => "invalidNegativeWholeNumber",
            FailKind::InvalidAnswerButton { .. } => "invalidAnswerButton",
            FailKind::InvalidDupe => "invalidDupe",
            FailKind::Unexpected => "unexpected",
        }
    }

    fn message(&self, pos: usize) -> String {
        match self {
            FailKind::MisplacedAnd => format!(
                "`and` at position {pos} is not between two search terms; \
                 use \"and\" to search for the word"
            ),
            FailKind::MisplacedOr => format!(
                "`or` at position {pos} is not between two search terms; \
                 use \"or\" to search for the word"
            ),
            FailKind::EmptyGroup => format!("Empty parentheses at position {pos}"),
            FailKind::UnopenedGroup => {
                format!("Closing parenthesis without an opening one at position {pos}")
            }
            FailKind::UnclosedGroup => format!("Unclosed parenthesis at position {pos}"),
            FailKind::NestedTooDeep => {
                format!("More than {MAX_NESTING} nested parentheses at position {pos}")
            }
            FailKind::EmptyQuote => format!("Empty quotes at position {pos}"),
            FailKind::UnclosedQuote => format!("Unclosed quote at position {pos}"),
            FailKind::MissingKey => format!(
                "Missing keyword or field name before `:` at position {pos}; \
                 use `\\:` to search for a colon"
            ),
            FailKind::UnknownEscape { provided } => {
                format!("Unknown escape `{provided}` at position {pos}; use `\\\\` for a backslash")
            }
            FailKind::InvalidIdList { keyword } => {
                format!("`{keyword}:` at position {pos} needs a comma-separated list of numbers")
            }
            FailKind::InvalidState { provided } => format!(
                "Unknown state `is:{provided}` at position {pos}; use new, learn, review, due, \
                 suspended, buried, buried-manually or buried-sibling"
            ),
            FailKind::InvalidFlag => {
                format!("`flag:` at position {pos} needs a number from 0 to 7")
            }
            FailKind::InvalidPropProperty { provided } => {
                format!("Unknown property `prop:{provided}` at position {pos}")
            }
            FailKind::InvalidPropOperator { property } => {
                format!("`prop:{property}` at position {pos} needs one of <, <=, >, >=, =, !=")
            }
            FailKind::InvalidNumber { keyword } => {
                format!("`{keyword}` at position {pos} needs a number")
            }
            FailKind::InvalidWholeNumber { keyword } => {
                format!("`{keyword}` at position {pos} needs a whole number")
            }
            FailKind::InvalidPositiveWholeNumber { keyword } => {
                format!("`{keyword}` at position {pos} needs a whole number of 0 or more")
            }
            FailKind::InvalidNegativeWholeNumber { keyword } => {
                format!("`{keyword}` at position {pos} needs a whole number of 0 or less")
            }
            FailKind::InvalidAnswerButton { keyword } => {
                format!("`{keyword}` at position {pos} needs an answer button from 1 to 4")
            }
            FailKind::InvalidDupe => {
                format!("`dupe:` at position {pos} needs a note type id, a comma and the text")
            }
            FailKind::Unexpected => format!("Could not read the search at position {pos}"),
        }
    }

    fn extra_details(&self) -> Option<(&'static str, &str)> {
        match self {
            FailKind::UnknownEscape { provided }
            | FailKind::InvalidState { provided }
            | FailKind::InvalidPropProperty { provided } => Some(("provided", provided)),
            FailKind::InvalidIdList { keyword }
            | FailKind::InvalidNumber { keyword }
            | FailKind::InvalidWholeNumber { keyword }
            | FailKind::InvalidPositiveWholeNumber { keyword }
            | FailKind::InvalidNegativeWholeNumber { keyword }
            | FailKind::InvalidAnswerButton { keyword } => Some(("keyword", keyword)),
            FailKind::InvalidPropOperator { property } => Some(("property", property)),
            _ => None,
        }
    }
}

/// A parse failure: the reason and the input slice where it happened (always a sub-slice
/// of the original search text, so the position can be recovered).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParseError<'a> {
    pub(crate) kind: FailKind,
    pub(crate) at: &'a str,
}

impl<'a> nom::error::ParseError<&'a str> for ParseError<'a> {
    fn from_error_kind(input: &'a str, _kind: nom::error::ErrorKind) -> Self {
        ParseError {
            kind: FailKind::Unexpected,
            at: input,
        }
    }

    fn append(_input: &'a str, _kind: nom::error::ErrorKind, other: Self) -> Self {
        other
    }
}

impl ParseError<'_> {
    /// Converts to `AppError::search` with `details { position, reason, … }`. `position` is a
    /// 0-based character (Unicode scalar) offset into `input`.
    pub(crate) fn into_app_error(self, input: &str) -> AppError {
        let pos = char_position(input, self.at);
        let mut details = json!({ "position": pos, "reason": self.kind.reason() });
        if let (Some((key, value)), Some(map)) =
            (self.kind.extra_details(), details.as_object_mut())
        {
            map.insert(key.to_string(), json!(value));
        }
        AppError::search(self.kind.message(pos)).with_details(details)
    }
}

/// Character offset of the sub-slice `at` inside `input` (0 if `at` is not a sub-slice).
fn char_position(input: &str, at: &str) -> usize {
    let start = input.as_ptr() as usize;
    let here = at.as_ptr() as usize;
    if here < start || here > start + input.len() {
        return 0;
    }
    input
        .get(..here - start)
        .map_or(0, |prefix| prefix.chars().count())
}

type IResult<'a, O> = nom::IResult<&'a str, O, ParseError<'a>>;
type ParseResult<'a, O> = std::result::Result<O, nom::Err<ParseError<'a>>>;

fn failure(at: &str, kind: FailKind) -> nom::Err<ParseError<'_>> {
    nom::Err::Failure(ParseError { kind, at })
}

fn soft_error(at: &str) -> nom::Err<ParseError<'_>> {
    nom::Err::Error(ParseError {
        kind: FailKind::Unexpected,
        at,
    })
}

// ---------------------------------------------------------------------------------------------
// Structure

/// Whitespace that separates terms (Anki: ASCII space and the ideographic space).
const SEPARATORS: &str = " \u{3000}";

/// Parses a search. Empty (or all-whitespace) input is [`SearchNode::WholeCollection`].
pub(crate) fn parse(input: &str) -> std::result::Result<Vec<Node>, ParseError<'_>> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Ok(vec![Node::Search(SearchNode::WholeCollection)]);
    }
    match group_inner(trimmed, 0) {
        Ok(("", nodes)) => Ok(nodes),
        // An unmatched `)` is the only thing no node parser consumes.
        Ok((remaining, _)) => Err(ParseError {
            kind: FailKind::UnopenedGroup,
            at: remaining,
        }),
        Err(nom::Err::Error(err) | nom::Err::Failure(err)) => Err(err),
        Err(nom::Err::Incomplete(_)) => Err(ParseError {
            kind: FailKind::Unexpected,
            at: trimmed,
        }),
    }
}

fn whitespace0(s: &str) -> IResult<'_, Vec<char>> {
    many0(one_of(SEPARATORS)).parse(s)
}

/// Nodes up to the end of input or an unmatched `)`, with implicit ANDs inserted. `depth` counts
/// the open groups; everything that walks the parsed search relies on its limit.
fn group_inner(input: &str, depth: usize) -> IResult<'_, Vec<Node>> {
    let mut remaining = input;
    let mut nodes: Vec<Node> = vec![];
    let mut last_bool_at = input;

    loop {
        let (start, _) = whitespace0(remaining)?;
        match node(start, depth) {
            Ok((rest, node)) => {
                remaining = rest;
                let is_bool = matches!(node, Node::And | Node::Or);
                if nodes.len().is_multiple_of(2) {
                    // Even position: must be a term, not a boolean.
                    if node == Node::And {
                        return Err(failure(start, FailKind::MisplacedAnd));
                    } else if node == Node::Or {
                        return Err(failure(start, FailKind::MisplacedOr));
                    }
                } else if !is_bool {
                    nodes.push(Node::And);
                }
                if is_bool {
                    last_bool_at = start;
                }
                nodes.push(node);
            }
            Err(nom::Err::Error(_)) => break,
            Err(e) => return Err(e),
        }
    }

    match nodes.last() {
        Some(Node::And) => return Err(failure(last_bool_at, FailKind::MisplacedAnd)),
        Some(Node::Or) => return Err(failure(last_bool_at, FailKind::MisplacedOr)),
        _ => {}
    }
    let (remaining, _) = whitespace0(remaining)?;
    Ok((remaining, nodes))
}

/// A (negated) group or text. Leading whitespace has been skipped.
fn node(s: &str, depth: usize) -> IResult<'_, Node> {
    alt((|s| negated_node(s, depth), |s| group(s, depth), text)).parse(s)
}

fn negated_node(s: &str, depth: usize) -> IResult<'_, Node> {
    let (rest, _) = char('-').parse(s)?;
    let (rest, inner) = alt((|s| group(s, depth), text)).parse(rest)?;
    // `-and` / `-or` negate the word, not the operator.
    let inner = match inner {
        Node::And => Node::Search(SearchNode::UnqualifiedText("and".into())),
        Node::Or => Node::Search(SearchNode::UnqualifiedText("or".into())),
        other => other,
    };
    Ok((rest, Node::Not(Box::new(inner))))
}

/// `( node+ )`.
fn group(s: &str, depth: usize) -> IResult<'_, Node> {
    let (opened, _) = char('(').parse(s)?;
    if depth >= MAX_NESTING {
        return Err(failure(s, FailKind::NestedTooDeep));
    }
    let (tail, inner) = group_inner(opened, depth + 1)?;
    if let Some(remaining) = tail.strip_prefix(')') {
        if inner.is_empty() {
            Err(failure(s, FailKind::EmptyGroup))
        } else {
            Ok((remaining, Node::Group(inner)))
        }
    } else {
        Err(failure(s, FailKind::UnclosedGroup))
    }
}

/// Quoted, partially quoted (`key:"value"`) or unquoted text.
fn text(s: &str) -> IResult<'_, Node> {
    alt((quoted_term, partially_quoted_term, unquoted_term)).parse(s)
}

/// `"…"`, including the quotes.
fn quoted_term(s: &str) -> IResult<'_, Node> {
    let (remaining, term) = quoted_term_str(s)?;
    Ok((remaining, Node::Search(search_node_for_text(term)?)))
}

/// `key:"value with spaces"`: the quotes come after the colon.
fn partially_quoted_term(s: &str) -> IResult<'_, Node> {
    let (rest, key) = escaped(is_not("\"(): \u{3000}\\"), '\\', none_of(SEPARATORS)).parse(s)?;
    if key.is_empty() {
        return Err(soft_error(s));
    }
    let (rest, _) = char(':').parse(rest)?;
    let (remaining, val) = quoted_term_str(rest)?;
    Ok((
        remaining,
        Node::Search(search_node_for_text_with_argument(key, val)?),
    ))
}

/// Text up to whitespace or an unescaped `"`, `(` or `)`. `and`/`or` become operators.
fn unquoted_term(s: &str) -> IResult<'_, Node> {
    match escaped(is_not("\"() \u{3000}\\"), '\\', none_of(SEPARATORS)).parse(s) {
        Ok((tail, term)) => {
            if term.is_empty() {
                Err(soft_error(s))
            } else if term.eq_ignore_ascii_case("and") {
                Ok((tail, Node::And))
            } else if term.eq_ignore_ascii_case("or") {
                Ok((tail, Node::Or))
            } else {
                Ok((tail, Node::Search(search_node_for_text(term)?)))
            }
        }
        Err(nom::Err::Error(_)) => match s.chars().next() {
            Some(c) if c != '\\' && "\"()".contains(c) || SEPARATORS.contains(c) => {
                Err(soft_error(s))
            }
            None => Err(soft_error(s)),
            // A backslash followed by whitespace or the end of input.
            _ => Err(failure(
                dangling_backslash(s),
                FailKind::UnknownEscape {
                    provided: "\\".into(),
                },
            )),
        },
        Err(e) => Err(e),
    }
}

/// The first backslash in the unquoted term `s` that escapes nothing (followed by a separator
/// or the end of input). Falls back to `s`.
fn dangling_backslash(s: &str) -> &str {
    let mut iter = s.char_indices().peekable();
    while let Some((i, c)) = iter.next() {
        if c == '\\' {
            match iter.next() {
                Some((_, next)) if !SEPARATORS.contains(next) => {}
                _ => return &s[i..],
            }
        } else if SEPARATORS.contains(c) || "\"()".contains(c) {
            break;
        }
    }
    s
}

/// Non-empty text between unescaped double quotes (returned without the quotes).
fn quoted_term_str(s: &str) -> IResult<'_, &str> {
    let (opened, _) = char('"').parse(s)?;
    match escaped(is_not("\"\\"), '\\', anychar::<&str, ParseError<'_>>).parse(opened) {
        Ok((tail, inner)) if !inner.is_empty() => {
            match char::<&str, ParseError<'_>>('"').parse(tail) {
                Ok((remaining, _)) => Ok((remaining, inner)),
                Err(_) => Err(failure(s, FailKind::UnclosedQuote)),
            }
        }
        _ => Err(failure(
            s,
            if opened.starts_with('"') {
                FailKind::EmptyQuote
            } else {
                // No closing quote, or a trailing backslash.
                FailKind::UnclosedQuote
            },
        )),
    }
}

// ---------------------------------------------------------------------------------------------
// Terms

/// Splits `s` at the first unescaped `:` and dispatches on the keyword.
fn search_node_for_text(s: &str) -> ParseResult<'_, SearchNode> {
    let (tail, head) = match escaped(is_not(":\\"), '\\', anychar::<&str, ParseError<'_>>).parse(s)
    {
        Ok((tail, head)) if !head.is_empty() => (tail, head),
        _ => return Err(failure(s, FailKind::MissingKey)),
    };
    match tail.strip_prefix(':') {
        None => Ok(SearchNode::UnqualifiedText(unescape(head)?)),
        Some(val) => search_node_for_text_with_argument(head, val),
    }
}

/// `key:val` → node. Unknown keys are field names.
fn search_node_for_text_with_argument<'a>(
    key: &'a str,
    val: &'a str,
) -> ParseResult<'a, SearchNode> {
    Ok(match key.to_ascii_lowercase().as_str() {
        "deck" => SearchNode::Deck(unescape(val)?),
        "note" => SearchNode::Notetype(unescape(val)?),
        "tag" => parse_tag(val)?,
        "card" => parse_template(val)?,
        "flag" => parse_flag(val)?,
        "resched" => SearchNode::Rated {
            days: parse_u32(val, "resched:")?.max(1),
            ease: RatingKind::ManualReschedule,
        },
        "prop" => parse_prop(val)?,
        "added" => SearchNode::AddedInDays(parse_u32(val, "added:")?.max(1)),
        "edited" => SearchNode::EditedInDays(parse_u32(val, "edited:")?.max(1)),
        "introduced" => SearchNode::IntroducedInDays(parse_u32(val, "introduced:")?.max(1)),
        "rated" => parse_rated(val)?,
        "is" => parse_state(val)?,
        "did" => SearchNode::DeckIdsWithoutChildren(check_id_list(val, "did")?),
        "mid" => SearchNode::NotetypeId(parse_i64(val, "mid:")?),
        "nid" => SearchNode::NoteIds(check_id_list(val, "nid")?),
        "cid" => SearchNode::CardIds(check_id_list(val, "cid")?),
        "re" => SearchNode::Regex(unescape_quotes(val)),
        "nc" => SearchNode::NoCombining(unescape(val)?),
        "w" => SearchNode::WordBoundary(unescape(val)?),
        "sc" => SearchNode::StripClozes(unescape(val)?),
        "dupe" => parse_dupe(val)?,
        "has-cd" => SearchNode::CustomData(unescape(val)?),
        "preset" => SearchNode::Preset(unescape(val)?),
        _ => parse_single_field(key, val)?,
    })
}

fn parse_tag(s: &str) -> ParseResult<'_, SearchNode> {
    Ok(match s.strip_prefix("re:") {
        Some(re) => SearchNode::Tag {
            tag: unescape_quotes(re),
            is_re: true,
        },
        None => SearchNode::Tag {
            tag: unescape(s)?,
            is_re: false,
        },
    })
}

/// `card:2` (1-based; 0 is treated as 1) or `card:Reverse`.
fn parse_template(s: &str) -> ParseResult<'_, SearchNode> {
    Ok(SearchNode::CardTemplate(
        match western_digits(s).parse::<u16>() {
            Ok(n) => TemplateKind::Ordinal(n.max(1) - 1),
            Err(_) => TemplateKind::Name(unescape(s)?),
        },
    ))
}

fn parse_flag(s: &str) -> ParseResult<'_, SearchNode> {
    match western_digits(s).parse::<u8>() {
        Ok(flag) if flag <= 7 => Ok(SearchNode::Flag(flag)),
        _ => Err(failure(s, FailKind::InvalidFlag)),
    }
}

/// `rated:n` or `rated:n:button`.
fn parse_rated(s: &str) -> ParseResult<'_, SearchNode> {
    let (days, button) = match s.split_once(':') {
        Some((days, button)) => (days, Some(button)),
        None => (s, None),
    };
    let days = parse_u32_at(days, s, "rated:")?.max(1);
    let ease = match button {
        None => RatingKind::AnyAnswerButton,
        Some(b) => RatingKind::AnswerButton(parse_answer_button(b, s, "rated:")?),
    };
    Ok(SearchNode::Rated { days, ease })
}

fn parse_answer_button<'a>(b: &str, at: &'a str, keyword: &str) -> ParseResult<'a, u8> {
    match western_digits(b).as_ref() {
        "1" => Ok(1),
        "2" => Ok(2),
        "3" => Ok(3),
        "4" => Ok(4),
        _ => Err(failure(
            at,
            FailKind::InvalidAnswerButton {
                keyword: keyword.into(),
            },
        )),
    }
}

fn parse_state(s: &str) -> ParseResult<'_, SearchNode> {
    use StateKind::*;
    Ok(SearchNode::State(match s.to_ascii_lowercase().as_str() {
        "new" => New,
        "review" => Review,
        "learn" => Learning,
        "due" => Due,
        "buried" => Buried,
        "buried-manually" => UserBuried,
        "buried-sibling" => SchedBuried,
        "suspended" => Suspended,
        _ => return Err(failure(s, FailKind::InvalidState { provided: s.into() })),
    }))
}

/// `1,2,3`: digits separated by single commas.
fn check_id_list<'a>(s: &'a str, keyword: &str) -> ParseResult<'a, String> {
    let ids = western_digits(s);
    let valid = !ids.is_empty()
        && ids
            .split(',')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
    if valid {
        Ok(ids.into_owned())
    } else {
        Err(failure(
            s,
            FailKind::InvalidIdList {
                keyword: keyword.into(),
            },
        ))
    }
}

/// `dupe:ntid,text`.
fn parse_dupe(s: &str) -> ParseResult<'_, SearchNode> {
    match s.split_once(',') {
        Some((ntid, text)) => match western_digits(ntid).parse::<i64>() {
            Ok(notetype_id) => Ok(SearchNode::Duplicates {
                notetype_id,
                text: unescape_quotes_and_backslashes(text),
            }),
            Err(_) => Err(failure(s, FailKind::InvalidDupe)),
        },
        None => Err(failure(s, FailKind::InvalidDupe)),
    }
}

fn parse_single_field<'a>(key: &'a str, val: &'a str) -> ParseResult<'a, SearchNode> {
    let field = unescape(key)?;
    Ok(if let Some(re) = val.strip_prefix("re:") {
        SearchNode::SingleField {
            field,
            text: unescape_quotes(re),
            mode: FieldSearchMode::Regex,
        }
    } else if let Some(nc) = val.strip_prefix("nc:") {
        SearchNode::SingleField {
            field,
            text: unescape(nc)?,
            mode: FieldSearchMode::NoCombining,
        }
    } else {
        SearchNode::SingleField {
            field,
            text: unescape(val)?,
            mode: FieldSearchMode::Normal,
        }
    })
}

// ---------------------------------------------------------------------------------------------
// prop:

/// `prop:ivl>=3`, `prop:rated=-1:3`, `prop:cdn:key>1`, `prop:cds:key=text`.
fn parse_prop(clause: &str) -> ParseResult<'_, SearchNode> {
    let property = alt((
        recognize(preceded(tag_no_case("cdn:"), alphanumeric1)),
        recognize(preceded(tag_no_case("cds:"), alphanumeric1)),
        tag_no_case("ivl"),
        tag_no_case("due"),
        tag_no_case("reps"),
        tag_no_case("lapses"),
        tag_no_case("ease"),
        tag_no_case("pos"),
        tag_no_case("rated"),
        tag_no_case("resched"),
        tag_no_case("s"),
        tag_no_case("d"),
        tag_no_case("r"),
    ))
    .parse(clause);
    let invalid_property = || {
        failure(
            clause,
            FailKind::InvalidPropProperty {
                provided: clause.into(),
            },
        )
    };
    let (tail, prop): (&str, &str) =
        property.map_err(|_: nom::Err<ParseError<'_>>| invalid_property())?;
    // A known prefix followed by more letters (`prop:dx>1`) is an unknown property.
    if !tail.starts_with(['<', '>', '=', '!']) {
        return Err(
            if tail.is_empty() || !tail.starts_with(char::is_alphanumeric) {
                failure(
                    clause,
                    FailKind::InvalidPropOperator {
                        property: prop.to_ascii_lowercase(),
                    },
                )
            } else {
                invalid_property()
            },
        );
    }
    let (num, op) = alt((
        tag::<&str, &str, ParseError<'_>>("<="),
        tag(">="),
        tag("!="),
        tag("="),
        tag("<"),
        tag(">"),
    ))
    .parse(tail)
    .map_err(|_| {
        failure(
            clause,
            FailKind::InvalidPropOperator {
                property: prop.to_ascii_lowercase(),
            },
        )
    })?;
    let operator = Operator::from_str(op).ok_or_else(|| {
        failure(
            clause,
            FailKind::InvalidPropOperator {
                property: prop.to_ascii_lowercase(),
            },
        )
    })?;

    let lower = prop.to_ascii_lowercase();
    let keyword = format!("prop:{lower}");
    let kind = match lower.as_str() {
        "ivl" => PropertyKind::Interval(parse_u32_at(num, clause, &keyword)?),
        "due" => PropertyKind::Due(parse_i32_at(num, clause, &keyword)?),
        "reps" => PropertyKind::Reps(parse_u32_at(num, clause, &keyword)?),
        "lapses" => PropertyKind::Lapses(parse_u32_at(num, clause, &keyword)?),
        "ease" => PropertyKind::Ease(parse_f32_at(num, clause, &keyword)?),
        "pos" => PropertyKind::Position(parse_u32_at(num, clause, &keyword)?),
        "s" => PropertyKind::Stability(parse_f32_at(num, clause, &keyword)?),
        "d" => PropertyKind::Difficulty(parse_f32_at(num, clause, &keyword)?),
        "r" => PropertyKind::Retrievability(parse_f32_at(num, clause, &keyword)?),
        "rated" => {
            let (days, button) = match num.split_once(':') {
                Some((days, button)) => (days, Some(button)),
                None => (num, None),
            };
            let days = parse_non_positive_i32(days, clause, &keyword)?;
            let ease = match button {
                None => RatingKind::AnyAnswerButton,
                Some(b) => RatingKind::AnswerButton(parse_answer_button(b, clause, &keyword)?),
            };
            PropertyKind::Rated(days, ease)
        }
        "resched" => PropertyKind::Rated(
            parse_non_positive_i32(num, clause, &keyword)?,
            RatingKind::ManualReschedule,
        ),
        _ => {
            // `cdn:key` / `cds:key` (the key keeps its case).
            let key = prop.get(4..).unwrap_or_default().to_string();
            if lower.starts_with("cdn:") {
                PropertyKind::CustomDataNumber {
                    key,
                    value: parse_f32_at(num, clause, "prop:cdn")?,
                }
            } else {
                PropertyKind::CustomDataString {
                    key,
                    value: unescape(num)?,
                }
            }
        }
    };
    Ok(SearchNode::Property { operator, kind })
}

// ---------------------------------------------------------------------------------------------
// Numbers

/// A number as typed, with Arabic-Indic, Persian and Bengali digits as `0`-`9` and the Arabic
/// decimal sign as `.`. For numeric values only, never for text (A-I18N-DIGITS, an owner rule:
/// Anki reads ASCII digits only, see `search_for_anki`).
pub(super) fn western_digits(num: &str) -> Cow<'_, str> {
    if num.is_ascii() {
        return Cow::Borrowed(num);
    }
    let western = |c: char| {
        let zero = match c {
            '٠'..='٩' => '٠',
            '۰'..='۹' => '۰',
            '০'..='৯' => '০',
            '٫' => return '.',
            _ => return c,
        };
        char::from_digit(u32::from(c) - u32::from(zero), 10).unwrap_or(c)
    };
    Cow::Owned(num.chars().map(western).collect())
}

fn parse_u32<'a>(num: &'a str, keyword: &str) -> ParseResult<'a, u32> {
    parse_u32_at(num, num, keyword)
}

fn parse_u32_at<'a>(num: &str, at: &'a str, keyword: &str) -> ParseResult<'a, u32> {
    western_digits(num).parse().map_err(|_| {
        failure(
            at,
            FailKind::InvalidPositiveWholeNumber {
                keyword: keyword.into(),
            },
        )
    })
}

fn parse_i64<'a>(num: &'a str, keyword: &str) -> ParseResult<'a, i64> {
    western_digits(num).parse().map_err(|_| {
        failure(
            num,
            FailKind::InvalidWholeNumber {
                keyword: keyword.into(),
            },
        )
    })
}

fn parse_i32_at<'a>(num: &str, at: &'a str, keyword: &str) -> ParseResult<'a, i32> {
    western_digits(num).parse().map_err(|_| {
        failure(
            at,
            FailKind::InvalidWholeNumber {
                keyword: keyword.into(),
            },
        )
    })
}

fn parse_non_positive_i32<'a>(num: &str, at: &'a str, keyword: &str) -> ParseResult<'a, i32> {
    match western_digits(num).parse::<i32>() {
        Ok(n) if n <= 0 => Ok(n),
        _ => Err(failure(
            at,
            FailKind::InvalidNegativeWholeNumber {
                keyword: keyword.into(),
            },
        )),
    }
}

/// A finite number (`inf`/`NaN` are rejected so the written form re-parses).
fn parse_f32_at<'a>(num: &str, at: &'a str, keyword: &str) -> ParseResult<'a, f32> {
    match western_digits(num).parse::<f32>() {
        Ok(n) if n.is_finite() => Ok(n),
        _ => Err(failure(
            at,
            FailKind::InvalidNumber {
                keyword: keyword.into(),
            },
        )),
    }
}

// ---------------------------------------------------------------------------------------------
// Unescaping

/// Removes the parser escapes `\"`, `\:`, `\(`, `\)`, `\-` and keeps the glob escapes `\\`,
/// `\*`, `\_`. Any other `\x` (or a trailing `\`) is an error.
fn unescape(txt: &str) -> ParseResult<'_, String> {
    let mut out = String::with_capacity(txt.len());
    let mut chars = txt.char_indices();
    while let Some((i, c)) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some((_, next @ ('"' | ':' | '(' | ')' | '-'))) => out.push(next),
            Some((_, next @ ('\\' | '*' | '_'))) => {
                out.push('\\');
                out.push(next);
            }
            other => {
                let provided = match other {
                    Some((_, next)) => format!("\\{next}"),
                    None => "\\".to_string(),
                };
                return Err(failure(&txt[i..], FailKind::UnknownEscape { provided }));
            }
        }
    }
    Ok(out)
}

/// For regexes: only `\"` → `"`.
fn unescape_quotes(s: &str) -> String {
    if s.contains('"') {
        s.replace("\\\"", "\"")
    } else {
        s.to_string()
    }
}

/// For literal text (`dupe:`): `\"` → `"` and `\\` → `\`.
fn unescape_quotes_and_backslashes(s: &str) -> String {
    if s.contains('"') || s.contains('\\') {
        s.replace("\\\"", "\"").replace("\\\\", "\\")
    } else {
        s.to_string()
    }
}
