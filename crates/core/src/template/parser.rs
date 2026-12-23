//! Template parser (ANALYSIS §12; P02.02).
//!
//! Mirrors Anki's rslib/src/template.rs: the template is scanned left to right for the next
//! `{{…}}` handle or `<!--…-->` comment; everything between is text. A handle is classified by
//! its first character (`#` open, `^` negated open, `/` close, else replacement). A replacement's
//! key is the last `:`-separated part and its filters are the rest, right-to-left, so the vector
//! is in application order. A template starting (after whitespace) with `{{=<% %>=}}` uses the
//! legacy `<%…%>` delimiters instead.
//!
//! Anki quirks kept on purpose: unclosed `{{` / `<!--` are plain text; handles shorter than two
//! characters are always replacements (`{{#}}` is the field `#`); only the whole handle is
//! trimmed, not the parts around `:`.

use std::collections::{HashMap, HashSet};
use std::fmt;

use nom::Parser;
use nom::bytes::complete::{tag, take_until};
use nom::sequence::delimited;

use crate::error::AppError;
use crate::limits::{MAX_NESTING, MAX_RENDERED_BYTES};

const COMMENT_START: &str = "<!--";
const COMMENT_END: &str = "-->";
const ALT_HANDLEBAR_DIRECTIVE: &str = "{{=<% %>=}}";

/// How a section opens: `{{#X}}` shows its content when `X` is non-empty, `{{^X}}` when it is
/// empty. Serialised as the sigil itself, so the UI can quote the opener as written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum SectionSigil {
    /// `{{#X}}`.
    #[serde(rename = "#")]
    Conditional,
    /// `{{^X}}`.
    #[serde(rename = "^")]
    Negated,
}

impl SectionSigil {
    /// The sigil character as written in a template.
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Conditional => "#",
            Self::Negated => "^",
        }
    }
}

/// A syntax error in a template. Field names in messages come from the template, never from
/// card content (ADR-0010).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TemplateError {
    /// `{{#X}}` or `{{^X}}` (per `sigil`) without a matching `{{/X}}`.
    ConditionalNotClosed { open: String, sigil: SectionSigil },
    /// `{{/X}}` that doesn't close the innermost open conditional.
    ConditionalNotOpen {
        closed: String,
        currently_open: Option<String>,
    },
    /// `{{}}`: a replacement with no field name and no filter. The parser accepts `{{}}` as an
    /// empty-key replacement (Anki, ANALYSIS §12); the renderer raises this.
    EmptyKey,
    /// A replacement or conditional naming a field the note doesn't have (render time).
    /// `found` is the handle as written, e.g. `{{text:Extra}}` or `{{#Extra}}`.
    NoSuchField { found: String, field: String },
    /// Sections nested more than [`MAX_NESTING`] deep.
    SectionsTooDeep,
    /// The side renders to more than [`MAX_RENDERED_BYTES`] (render time).
    OutputTooLarge,
}

impl TemplateError {
    /// Stable code + parameters, so the UI can show a translated message.
    pub(crate) fn details(&self) -> serde_json::Value {
        match self {
            Self::ConditionalNotClosed { open, sigil } => serde_json::json!({
                "code": "conditionalNotClosed", "missing": open, "sigil": sigil.as_str()
            }),
            Self::ConditionalNotOpen {
                closed,
                currently_open: Some(open),
            } => serde_json::json!({
                "code": "wrongConditionalClosed", "found": closed, "expected": open
            }),
            Self::ConditionalNotOpen {
                closed,
                currently_open: None,
            } => serde_json::json!({ "code": "conditionalNotOpen", "found": closed }),
            Self::EmptyKey => serde_json::json!({ "code": "emptyFieldName" }),
            Self::NoSuchField { found, field } => {
                serde_json::json!({ "code": "noSuchField", "found": found, "field": field })
            }
            Self::SectionsTooDeep => {
                serde_json::json!({ "code": "sectionsTooDeep", "limit": MAX_NESTING })
            }
            Self::OutputTooLarge => {
                serde_json::json!({ "code": "outputTooLarge", "limit": MAX_RENDERED_BYTES })
            }
        }
    }
}

/// English messages follow Anki's `card-template-rendering-*` strings.
impl fmt::Display for TemplateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            // Anki's message names only the close, whatever the opener's sigil.
            Self::ConditionalNotClosed { open, .. } => write!(f, "Missing '{{{{/{open}}}}}'"),
            Self::ConditionalNotOpen {
                closed,
                currently_open: Some(open),
            } => write!(
                f,
                "Found '{{{{/{closed}}}}}', but expected '{{{{/{open}}}}}'"
            ),
            Self::ConditionalNotOpen {
                closed,
                currently_open: None,
            } => write!(
                f,
                "Found '{{{{/{closed}}}}}', but missing '{{{{#{closed}}}}}' or '{{{{^{closed}}}}}'"
            ),
            Self::EmptyKey => f.write_str("Found '{{}}', but it does not name a field"),
            Self::NoSuchField { found, field } => {
                write!(f, "Found '{found}', but there is no field called '{field}'")
            }
            Self::SectionsTooDeep => write!(
                f,
                "Sections like '{{{{#Field}}}}' can be nested at most {MAX_NESTING} deep"
            ),
            Self::OutputTooLarge => write!(
                f,
                "The card is too large to show (more than {} MB)",
                MAX_RENDERED_BYTES / (1024 * 1024)
            ),
        }
    }
}

impl From<TemplateError> for AppError {
    fn from(err: TemplateError) -> Self {
        AppError::template(err.to_string()).with_details(err.details())
    }
}

/// A node of the parse tree.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ParsedNode {
    Text(String),
    /// The text between `<!--` and `-->`; rendered back verbatim.
    Comment(String),
    /// `{{filters…:key}}`; `filters` in application order (nearest the key first).
    Replacement {
        key: String,
        filters: Vec<String>,
    },
    /// `{{#key}}children{{/key}}`.
    Conditional {
        key: String,
        children: Vec<ParsedNode>,
    },
    /// `{{^key}}children{{/key}}`.
    NegatedConditional {
        key: String,
        children: Vec<ParsedNode>,
    },
}

/// A parsed template.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedTemplate(Vec<ParsedNode>);

impl ParsedTemplate {
    /// Parses `template`.
    pub(crate) fn from_text(template: &str) -> Result<Self, TemplateError> {
        let mut tokens = Tokenizer::new(template);
        parse_inner(&mut tokens, None, 0).map(Self)
    }

    /// Top-level nodes.
    pub(crate) fn nodes(&self) -> &[ParsedNode] {
        &self.0
    }

    /// Every key referenced by a replacement or conditional, deduplicated, in order of first
    /// appearance. Includes special fields (`FrontSide`, `Tags`, …); excludes the empty key
    /// (`{{}}`, filter-only handles like `{{tts en_US:}}`).
    pub(crate) fn field_refs(&self) -> Vec<&str> {
        fn walk<'a>(nodes: &'a [ParsedNode], out: &mut Vec<&'a str>) {
            for node in nodes {
                match node {
                    ParsedNode::Text(_) | ParsedNode::Comment(_) => {}
                    ParsedNode::Replacement { key, .. } => push_unique(out, key),
                    ParsedNode::Conditional { key, children }
                    | ParsedNode::NegatedConditional { key, children } => {
                        push_unique(out, key);
                        walk(children, out);
                    }
                }
            }
        }
        fn push_unique<'a>(out: &mut Vec<&'a str>, key: &'a str) {
            if !key.is_empty() && !out.contains(&key) {
                out.push(key);
            }
        }
        let mut out = Vec::new();
        walk(&self.0, &mut out);
        out
    }

    /// Anki's `all_referenced_field_names` (template checks on save, ANALYSIS §11.7): keys of
    /// replacements and conditionals, deduplicated, in order of first appearance. Unlike
    /// [`Self::field_refs`] it keeps the empty key (`{{}}`) and skips cloze conditionals
    /// (`{{#c1}}`), as Anki does.
    pub(crate) fn referenced_field_names(&self) -> Vec<&str> {
        fn walk<'a>(nodes: &'a [ParsedNode], out: &mut Vec<&'a str>) {
            for node in nodes {
                match node {
                    ParsedNode::Text(_) | ParsedNode::Comment(_) => {}
                    ParsedNode::Replacement { key, .. } => push_unique(out, key),
                    ParsedNode::Conditional { key, children }
                    | ParsedNode::NegatedConditional { key, children } => {
                        if !is_cloze_conditional(key) {
                            push_unique(out, key);
                        }
                        walk(children, out);
                    }
                }
            }
        }
        fn push_unique<'a>(out: &mut Vec<&'a str>, key: &'a str) {
            if !out.contains(&key) {
                out.push(key);
            }
        }
        let mut out = Vec::new();
        walk(&self.0, &mut out);
        out
    }

    /// Anki's `renders_with_fields`: true if some replacement of a field in `nonempty` would be
    /// reached when rendering (card generation, ANALYSIS §11.5). Literal text never counts;
    /// conditionals and negated conditionals are evaluated against `nonempty`, so keys missing
    /// from it (`FrontSide`, `c1`) are empty. Card generation puts the special fields in it.
    pub(crate) fn renders_with_fields(&self, nonempty: &HashSet<&str>) -> bool {
        !template_is_empty(nonempty, &self.0)
    }

    /// Keys of replacements that use the `cloze` filter (anywhere in the chain), deduplicated,
    /// in order of first appearance. Anki's `all_referenced_cloze_field_names`.
    pub(crate) fn cloze_field_names(&self) -> Vec<&str> {
        fn walk<'a>(nodes: &'a [ParsedNode], out: &mut Vec<&'a str>) {
            for node in nodes {
                match node {
                    ParsedNode::Text(_) | ParsedNode::Comment(_) => {}
                    ParsedNode::Replacement { key, filters } => {
                        if filters.iter().any(|f| f == "cloze") && !out.contains(&key.as_str()) {
                            out.push(key);
                        }
                    }
                    ParsedNode::Conditional { children, .. }
                    | ParsedNode::NegatedConditional { children, .. } => walk(children, out),
                }
            }
        }
        let mut out = Vec::new();
        walk(&self.0, &mut out);
        out
    }
}

// Renaming and removing fields (Anki template.rs:727-822; used by note type saves, ANALYSIS
// §11.7).
impl ParsedTemplate {
    /// Anki's `rename_and_remove_fields`: `fields` maps an old field name (case-sensitive) to
    /// its new name (`Some`) or to removal (`None`). Removed replacements are dropped; a removed
    /// conditional is replaced by its children.
    pub(crate) fn rename_and_remove_fields(&mut self, fields: &HashMap<String, Option<String>>) {
        let nodes = std::mem::take(&mut self.0);
        self.0 = rename_nodes(nodes, fields);
    }

    /// Anki's `contains_field_replacement`: some `{{…}}` replacement (any key, special fields
    /// and `{{}}` included) anywhere, conditionals' children included; conditional keys don't
    /// count.
    pub(crate) fn contains_field_replacement(&self) -> bool {
        fn any(nodes: &[ParsedNode]) -> bool {
            nodes.iter().any(|node| match node {
                ParsedNode::Text(_) | ParsedNode::Comment(_) => false,
                ParsedNode::Replacement { .. } => true,
                ParsedNode::Conditional { children, .. }
                | ParsedNode::NegatedConditional { children, .. } => any(children),
            })
        }
        any(&self.0)
    }

    /// Anki's `contains_cloze_replacement`: some replacement uses the `cloze` filter.
    pub(crate) fn contains_cloze_replacement(&self) -> bool {
        !self.cloze_field_names().is_empty()
    }

    /// Anki's `add_missing_field_replacement`: appends `{{field}}`, or `{{cloze:field}}` for a
    /// cloze note type.
    pub(crate) fn add_missing_field_replacement(&mut self, field: &str, is_cloze: bool) {
        let filters = if is_cloze {
            vec!["cloze".to_owned()]
        } else {
            Vec::new()
        };
        self.0.push(ParsedNode::Replacement {
            key: field.to_owned(),
            filters,
        });
    }

    /// Anki's `template_to_string`: the template in standard `{{ }}` syntax (handles without
    /// inner spacing; a legacy `<% %>` template loses its directive).
    pub(crate) fn template_to_string(&self) -> String {
        let mut buf = String::new();
        nodes_to_string(&mut buf, &self.0);
        buf
    }
}

fn rename_nodes(
    nodes: Vec<ParsedNode>,
    fields: &HashMap<String, Option<String>>,
) -> Vec<ParsedNode> {
    let mut out = Vec::with_capacity(nodes.len());
    for node in nodes {
        match node {
            ParsedNode::Text(_) | ParsedNode::Comment(_) => out.push(node),
            ParsedNode::Replacement { key, filters } => match fields.get(&key) {
                Some(Some(new)) => out.push(ParsedNode::Replacement {
                    key: new.clone(),
                    filters,
                }),
                Some(None) => {}
                None => out.push(ParsedNode::Replacement { key, filters }),
            },
            ParsedNode::Conditional { key, children } => {
                let children = rename_nodes(children, fields);
                match fields.get(&key) {
                    Some(Some(new)) => out.push(ParsedNode::Conditional {
                        key: new.clone(),
                        children,
                    }),
                    Some(None) => out.extend(children),
                    None => out.push(ParsedNode::Conditional { key, children }),
                }
            }
            ParsedNode::NegatedConditional { key, children } => {
                let children = rename_nodes(children, fields);
                match fields.get(&key) {
                    Some(Some(new)) => out.push(ParsedNode::NegatedConditional {
                        key: new.clone(),
                        children,
                    }),
                    Some(None) => out.extend(children),
                    None => out.push(ParsedNode::NegatedConditional { key, children }),
                }
            }
        }
    }
    out
}

/// True when a standard `{{` in `template` is never closed (outside comments): Anki renders it as
/// text, so a typo like `{{Front` shows up literally on the card. Jade's lint hint; false for
/// a template in the legacy `{{=<% %>=}}` syntax, where `{{` is ordinary text. Works on templates
/// that don't parse. Pass `parsed` (this template's own tree) when it parsed: its text nodes are
/// searched instead of tokenizing again.
pub(crate) fn has_unclosed_handle(template: &str, parsed: Option<&ParsedTemplate>) -> bool {
    fn in_text(nodes: &[ParsedNode]) -> bool {
        nodes.iter().any(|node| match node {
            ParsedNode::Text(text) => text.contains("{{"),
            ParsedNode::Comment(_) | ParsedNode::Replacement { .. } => false,
            ParsedNode::Conditional { children, .. }
            | ParsedNode::NegatedConditional { children, .. } => in_text(children),
        })
    }
    let mut tokens = Tokenizer::new(template);
    if tokens.start_tag != "{{" {
        return false;
    }
    match parsed {
        Some(tree) => in_text(&tree.0),
        None => tokens.any(|token| matches!(token, Token::Text(text) if text.contains("{{"))),
    }
}

/// Anki's `is_cloze_conditional`: `c` followed by anything `u32::from_str` accepts (so `c+1`
/// counts too). Shared with the renderer.
pub(super) fn is_cloze_conditional(key: &str) -> bool {
    key.strip_prefix('c')
        .is_some_and(|n| n.parse::<u32>().is_ok())
}

/// Serialises nodes in `{{ }}` syntax (Anki `nodes_to_string`).
fn nodes_to_string(buf: &mut String, nodes: &[ParsedNode]) {
    for node in nodes {
        match node {
            ParsedNode::Text(text) => buf.push_str(text),
            ParsedNode::Comment(text) => {
                buf.push_str(COMMENT_START);
                buf.push_str(text);
                buf.push_str(COMMENT_END);
            }
            ParsedNode::Replacement { key, filters } => {
                buf.push_str("{{");
                for filter in filters.iter().rev() {
                    buf.push_str(filter);
                    buf.push(':');
                }
                buf.push_str(key);
                buf.push_str("}}");
            }
            ParsedNode::Conditional { key, children }
            | ParsedNode::NegatedConditional { key, children } => {
                let open = if matches!(node, ParsedNode::Conditional { .. }) {
                    "{{#"
                } else {
                    "{{^"
                };
                buf.push_str(open);
                buf.push_str(key);
                buf.push_str("}}");
                nodes_to_string(buf, children);
                buf.push_str("{{/");
                buf.push_str(key);
                buf.push_str("}}");
            }
        }
    }
}

/// Anki's `template_is_empty` with negated conditionals checked (`renders_with_fields`).
fn template_is_empty(nonempty: &HashSet<&str>, nodes: &[ParsedNode]) -> bool {
    for node in nodes {
        match node {
            ParsedNode::Text(_) | ParsedNode::Comment(_) => {}
            ParsedNode::Replacement { key, .. } => {
                if nonempty.contains(key.as_str()) {
                    return false;
                }
            }
            ParsedNode::Conditional { key, children } => {
                if nonempty.contains(key.as_str()) && !template_is_empty(nonempty, children) {
                    return false;
                }
            }
            ParsedNode::NegatedConditional { key, children } => {
                if !nonempty.contains(key.as_str()) && !template_is_empty(nonempty, children) {
                    return false;
                }
            }
        }
    }
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Token<'a> {
    Text(&'a str),
    Comment(&'a str),
    Replacement(&'a str),
    OpenConditional(&'a str),
    OpenNegated(&'a str),
    CloseConditional(&'a str),
}

/// Splits a template into tokens (Anki's `TemplateMode::next_token`).
struct Tokenizer<'a> {
    rest: &'a str,
    start_tag: &'static str,
    end_tag: &'static str,
    /// Set once the end tag no longer occurs in `rest`: no later handle can close, so stop
    /// trying (keeps long runs of unclosed `{{` linear; same result as Anki's rescans).
    handles_exhausted: bool,
    /// Same for `-->`.
    comments_exhausted: bool,
    /// Whether the two flags above may be set (tests turn this off to compare with Anki's
    /// plain rescanning).
    shortcuts: bool,
}

impl<'a> Tokenizer<'a> {
    fn new(template: &'a str) -> Self {
        let trimmed = template.trim_start();
        let (rest, start_tag, end_tag) = if trimmed.starts_with(ALT_HANDLEBAR_DIRECTIVE) {
            (
                trimmed.trim_start_matches(ALT_HANDLEBAR_DIRECTIVE),
                "<%",
                "%>",
            )
        } else {
            (template, "{{", "}}")
        };
        Self {
            rest,
            start_tag,
            end_tag,
            handles_exhausted: false,
            comments_exhausted: false,
            shortcuts: true,
        }
    }

    /// `start_tag body end_tag` at the very start of `s`, if the end tag occurs.
    /// `Err(())` means the end tag occurs nowhere in `s`.
    fn delimited_at<'s>(
        s: &'s str,
        start: &'static str,
        end: &'static str,
    ) -> Result<Option<(&'s str, &'s str)>, ()> {
        if !s.starts_with(start) {
            return Ok(None);
        }
        let parsed: nom::IResult<&str, &str> =
            delimited(tag(start), take_until(end), tag(end)).parse(s);
        match parsed {
            Ok((after, body)) => Ok(Some((after, body))),
            Err(_) => Err(()),
        }
    }

    /// The handle or comment starting exactly at `s`, with the input after it.
    fn token_at(&mut self, s: &'a str) -> Option<(&'a str, Token<'a>)> {
        if !self.handles_exhausted {
            match Self::delimited_at(s, self.start_tag, self.end_tag) {
                Ok(Some((after, body))) => return Some((after, classify_handle(body))),
                Ok(None) => {}
                Err(()) => self.handles_exhausted = self.shortcuts,
            }
        }
        if !self.comments_exhausted {
            match Self::delimited_at(s, COMMENT_START, COMMENT_END) {
                Ok(Some((after, body))) => return Some((after, Token::Comment(body))),
                Ok(None) => {}
                Err(()) => self.comments_exhausted = self.shortcuts,
            }
        }
        None
    }
}

impl<'a> Iterator for Tokenizer<'a> {
    type Item = Token<'a>;

    fn next(&mut self) -> Option<Token<'a>> {
        let input = self.rest;
        if input.is_empty() {
            return None;
        }
        for (i, _) in input.char_indices() {
            if self.handles_exhausted && self.comments_exhausted {
                break;
            }
            let remaining = &input[i..];
            if let Some((after, token)) = self.token_at(remaining) {
                return Some(if i == 0 {
                    self.rest = after;
                    token
                } else {
                    // Text before the handle comes first; the handle is re-found next call.
                    self.rest = remaining;
                    Token::Text(&input[..i])
                });
            }
        }
        self.rest = "";
        Some(Token::Text(input))
    }
}

/// Classifies a handle body by its leading character (Anki's `classify_handle`).
fn classify_handle(body: &str) -> Token<'_> {
    let start = body.trim_start_matches('{').trim();
    if start.len() < 2 {
        return Token::Replacement(start);
    }
    if let Some(key) = start.strip_prefix('#') {
        Token::OpenConditional(key.trim_start())
    } else if let Some(key) = start.strip_prefix('/') {
        Token::CloseConditional(key.trim_start())
    } else if let Some(key) = start.strip_prefix('^') {
        Token::OpenNegated(key.trim_start())
    } else {
        Token::Replacement(start)
    }
}

/// Builds nodes until the matching close of `open_tag` (or the end, at top level). The close
/// matches by name only (Anki); the sigil is kept for the not-closed error. `depth` counts the
/// open sections; everything that walks the parsed tree relies on its limit.
fn parse_inner<'a>(
    tokens: &mut Tokenizer<'a>,
    open_tag: Option<(&'a str, SectionSigil)>,
    depth: usize,
) -> Result<Vec<ParsedNode>, TemplateError> {
    if depth > MAX_NESTING {
        return Err(TemplateError::SectionsTooDeep);
    }
    let open_name = open_tag.map(|(name, _)| name);
    let mut nodes = Vec::new();
    while let Some(token) = tokens.next() {
        nodes.push(match token {
            Token::Text(t) => ParsedNode::Text(t.to_owned()),
            Token::Comment(t) => ParsedNode::Comment(t.to_owned()),
            Token::Replacement(t) => {
                let mut parts = t.rsplit(':');
                // `rsplit` always yields at least one item.
                let key = parts.next().unwrap_or_default();
                // An empty key (`{{}}`, `{{ }}`) parses, as in Anki; the renderer reports it.
                let filters: Vec<String> = parts.map(str::to_owned).collect();
                ParsedNode::Replacement {
                    key: key.to_owned(),
                    filters,
                }
            }
            Token::OpenConditional(t) => ParsedNode::Conditional {
                key: t.to_owned(),
                children: parse_inner(tokens, Some((t, SectionSigil::Conditional)), depth + 1)?,
            },
            Token::OpenNegated(t) => ParsedNode::NegatedConditional {
                key: t.to_owned(),
                children: parse_inner(tokens, Some((t, SectionSigil::Negated)), depth + 1)?,
            },
            Token::CloseConditional(t) => {
                if open_name == Some(t) {
                    return Ok(nodes);
                }
                return Err(TemplateError::ConditionalNotOpen {
                    closed: t.to_owned(),
                    currently_open: open_name.map(str::to_owned),
                });
            }
        });
    }
    match open_tag {
        Some((open, sigil)) => Err(TemplateError::ConditionalNotClosed {
            open: open.to_owned(),
            sigil,
        }),
        None => Ok(nodes),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The exhaustion shortcuts never change the token stream: compare against plain
    /// rescanning on every string of up to 4 pieces from a delimiter-heavy alphabet.
    #[test]
    fn shortcuts_match_plain_rescanning() {
        const PIECES: &[&str] = &[
            "{{", "}}", "{", "}", "<!--", "-->", "<", "-", "#", "/", "a", ":", " ", "<%", "%>",
        ];
        let mut inputs = vec![String::new()];
        let mut frontier = vec![String::new()];
        for _ in 0..4 {
            let mut next = Vec::new();
            for prefix in &frontier {
                for piece in PIECES {
                    next.push(format!("{prefix}{piece}"));
                }
            }
            inputs.extend(next.iter().cloned());
            frontier = next;
        }
        let legacy: Vec<String> = inputs
            .iter()
            .take(2_000)
            .map(|s| format!("{ALT_HANDLEBAR_DIRECTIVE}{s}"))
            .collect();
        for input in inputs.iter().chain(&legacy) {
            let fast: Vec<Token<'_>> = Tokenizer::new(input).collect();
            let mut plain = Tokenizer::new(input);
            plain.shortcuts = false;
            let plain: Vec<Token<'_>> = plain.collect();
            assert_eq!(fast, plain, "input {input:?}");
        }
    }
}
