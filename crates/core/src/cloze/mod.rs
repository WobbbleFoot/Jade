//! Cloze deletions (ANALYSIS §13 RULE).
//!
//! Owner: templates (P02.04). Contract: master.
//!
//! A port of Anki's rslib/src/cloze.rs; the markup must match byte for byte because shared
//! decks style `.cloze` / `.cloze-inactive` and script against `data-cloze` / `data-ordinal`.
//!
//! - `{{cN::text}}`, `{{cN::text::hint}}`, `{{c1,2::text}}` (ordinals deduplicated and
//!   sorted; unparsable parts such as `c1,,2` or overflow are skipped). Clozes nest up to 10
//!   deep; deeper openings are ignored (their `}}` still closes the innermost cloze).
//! - A stray `}}` outside any cloze is plain text.
//! - Inside a MathJax expression (`\(…\)` / `\[…\]` with a matching closer later in the text),
//!   `}}` only closes a cloze opened in that same expression, so `\frac{1}{\sqrt{2}}` survives.
//! - `cN` with N = 0 is a valid cloze (rendered inactive) but never counts as an ordinal.
//! - The hint is whatever follows the first `::` in a text run of the cloze (the last such
//!   run wins), unless the run starts with `image-occlusion:`.
//! - If the text has no cloze for the requested ordinal, the question/answer render is empty.
//! - `{{c1::image-occlusion:…}}` renders a `<div>` with `data-shape`/`data-left`/… (see
//!   [`image`]) instead of a span.

use std::borrow::Cow;
use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::ops::Range;
use std::sync::LazyLock;

use regex::{Captures, Regex};

use crate::error::Result;
use crate::limits::MAX_RENDERED_BYTES;
use crate::text::{encode_attribute, regex, strip_html_preserving_entities};

pub(crate) mod image;
#[cfg(test)]
mod tests;

/// Distinct cloze numbers in `text` (`{{c1::…}}`, `{{c1,2::…}}`, nested).
pub fn cloze_ordinals(text: &str) -> BTreeSet<u16> {
    let mut set = BTreeSet::new();
    add_ordinals(&parse_text_with_clozes(text), &mut set);
    set
}

/// Question-side HTML for cloze `ord` (exact span markup of §13).
///
/// This is the `{{cloze:Field}}` output on the question side: Anki's `reveal_cloze_text`
/// followed by HTML stripping inside MathJax.
pub fn render_cloze_question(text: &str, ord: u16) -> Result<String> {
    Ok(cloze_filter(text, ord, true))
}

/// Answer-side HTML for cloze `ord`.
pub fn render_cloze_answer(text: &str, ord: u16) -> Result<String> {
    Ok(cloze_filter(text, ord, false))
}

/// Only the active cloze answers (type-in, `cloze-only`).
///
/// The answer-side `{{cloze-only:Field}}` output: the text of every cloze containing `ord`,
/// joined with `", "`. The question side (hints) is [`reveal_cloze_text_only`] with
/// `question = true`; the type-in answer is [`extract_cloze_for_typing`].
pub fn cloze_only(text: &str, ord: u16) -> Result<String> {
    Ok(reveal_cloze_text_only(text, ord, false))
}

// Tokenizer
//----------------------------------------

#[derive(Debug)]
enum Token<'a> {
    /// The ordinals as they appear in the field, deduplicated and sorted.
    OpenCloze(Vec<u16>),
    Text(&'a str),
    CloseCloze,
}

/// `{{c` + digits/commas + `::`; `None` unless at least one ordinal parses as a u16.
fn open_cloze(text: &str) -> Option<(&str, Vec<u16>)> {
    let rest = text.strip_prefix("{{c")?;
    let end = rest
        .find(|c: char| !(c.is_ascii_digit() || c == ','))
        .unwrap_or(rest.len());
    let ordinals: BTreeSet<u16> = rest[..end]
        .split(',')
        .filter_map(|s| s.parse().ok())
        .collect();
    if ordinals.is_empty() {
        return None;
    }
    let rest = rest[end..].strip_prefix("::")?;
    Some((rest, ordinals.into_iter().collect()))
}

fn tokenize(mut text: &str) -> impl Iterator<Item = Token<'_>> {
    /// A run of text up to the next open marker or usable close marker.
    fn normal_text<'a>(text: &'a str, state: &mut MathJaxState) -> (&'a str, Token<'a>) {
        let mut i = 0;
        while i < text.len() {
            let rest = &text[i..];
            if open_cloze(rest).is_some() || (state.can_close_cloze() && rest.starts_with("}}")) {
                break;
            }
            i += state
                .consume_delimiter(rest)
                .unwrap_or_else(|| rest.chars().next().map_or(1, char::len_utf8));
        }
        (&text[i..], Token::Text(&text[..i]))
    }

    let mut state = MathJaxState::default();
    std::iter::from_fn(move || {
        if text.is_empty() {
            return None;
        }
        let (rest, token) = if let Some((rest, ordinals)) = open_cloze(text) {
            state.cloze_regions.push(state.region());
            (rest, Token::OpenCloze(ordinals))
        } else if let (true, Some(rest)) = (state.can_close_cloze(), text.strip_prefix("}}")) {
            state.cloze_regions.pop();
            (rest, Token::CloseCloze)
        } else {
            normal_text(text, &mut state)
        };
        text = rest;
        Some(token)
    })
}

/// Tracks MathJax expressions while tokenizing, so that a `}}` inside an expression doesn't
/// end a cloze that was opened outside of it.
#[derive(Default)]
struct MathJaxState {
    /// The closing delimiter and id of the expression we're in, if any.
    current: Option<(&'static str, u32)>,
    next_id: u32,
    /// For each open cloze, the expression it was opened in.
    cloze_regions: Vec<Option<u32>>,
    /// For `\(` and `\[`: no closer follows, so later openers are plain text without looking
    /// for one again.
    unclosed: [bool; 2],
}

impl MathJaxState {
    fn region(&self) -> Option<u32> {
        self.current.map(|(_, id)| id)
    }

    /// Outside MathJax, `}}` always closes a cloze. Inside MathJax, it only closes a cloze
    /// opened in the same expression.
    fn can_close_cloze(&self) -> bool {
        match self.region() {
            None => true,
            Some(id) => self.cloze_regions.last() == Some(&Some(id)),
        }
    }

    /// If `text` starts with a MathJax delimiter, enter or exit the expression and return the
    /// delimiter's length.
    fn consume_delimiter(&mut self, text: &str) -> Option<usize> {
        match self.current {
            None => {
                for (kind, (open, close)) in
                    [(r"\(", r"\)"), (r"\[", r"\]")].into_iter().enumerate()
                {
                    let Some(rest) = text.strip_prefix(open) else {
                        continue;
                    };
                    // An unterminated delimiter is plain text, so it can't swallow the
                    // cloze's closing marker.
                    if !self.unclosed[kind] && rest.contains(close) {
                        self.current = Some((close, self.next_id));
                        self.next_id += 1;
                        return Some(open.len());
                    }
                    self.unclosed[kind] = true;
                }
                None
            }
            Some((close, _)) => text.starts_with(close).then(|| {
                self.current = None;
                close.len()
            }),
        }
    }
}

// Parse tree
//----------------------------------------

#[derive(Debug)]
enum TextOrCloze<'a> {
    Text(&'a str),
    Cloze(ExtractedCloze<'a>),
}

#[derive(Debug)]
struct ExtractedCloze<'a> {
    /// The ordinals as they appear in the field (may include 0).
    ordinals: Vec<u16>,
    nodes: Vec<TextOrCloze<'a>>,
    hint: Option<&'a str>,
}

/// Anki's maximum nesting depth; deeper openings are ignored.
const MAX_OPEN_CLOZES: usize = 10;

const IMAGE_OCCLUSION_PREFIX: &str = "image-occlusion:";

impl ExtractedCloze<'_> {
    /// The hint, or `...` if none was given.
    fn hint(&self) -> &str {
        self.hint.unwrap_or("...")
    }

    /// The answer text with nested cloze markers removed.
    fn clozed_text(&self) -> Cow<'_, str> {
        if let [TextOrCloze::Text(text)] = self.nodes.as_slice() {
            return Cow::Borrowed(text);
        }
        let mut buf = String::new();
        for node in &self.nodes {
            match node {
                TextOrCloze::Text(text) => buf.push_str(text),
                TextOrCloze::Cloze(cloze) => buf.push_str(&cloze.clozed_text()),
            }
        }
        Cow::Owned(buf)
    }

    fn contains_ordinal(&self, ordinal: u16) -> bool {
        self.ordinals.contains(&ordinal)
    }

    /// The text after `image-occlusion:` if the cloze starts with it.
    fn image_occlusion(&self) -> Option<&str> {
        let TextOrCloze::Text(text) = self.nodes.first()? else {
            return None;
        };
        text.strip_prefix(IMAGE_OCCLUSION_PREFIX)
    }
}

fn parse_text_with_clozes(text: &str) -> Vec<TextOrCloze<'_>> {
    let mut open_clozes: Vec<ExtractedCloze> = vec![];
    let mut output = vec![];
    for token in tokenize(text) {
        match token {
            Token::OpenCloze(ordinals) => {
                if open_clozes.len() < MAX_OPEN_CLOZES {
                    open_clozes.push(ExtractedCloze {
                        ordinals,
                        nodes: Vec::with_capacity(1),
                        hint: None,
                    });
                }
            }
            Token::Text(mut text) => {
                if let Some(cloze) = open_clozes.last_mut() {
                    if !text.starts_with(IMAGE_OCCLUSION_PREFIX)
                        && let Some((head, tail)) = text.split_once("::")
                    {
                        text = head;
                        cloze.hint = Some(tail);
                    }
                    cloze.nodes.push(TextOrCloze::Text(text));
                } else {
                    output.push(TextOrCloze::Text(text));
                }
            }
            Token::CloseCloze => match open_clozes.pop() {
                Some(cloze) => {
                    let target = match open_clozes.last_mut() {
                        Some(outer) => &mut outer.nodes,
                        None => &mut output,
                    };
                    target.push(TextOrCloze::Cloze(cloze));
                }
                // A closing marker outside any cloze.
                None => output.push(TextOrCloze::Text("}}")),
            },
        }
    }
    // Clozes still open at the end are dropped, as in Anki.
    output
}

fn add_ordinals(nodes: &[TextOrCloze], set: &mut BTreeSet<u16>) {
    for node in nodes {
        if let TextOrCloze::Cloze(cloze) = node {
            set.extend(cloze.ordinals.iter().copied().filter(|&o| o != 0));
            add_ordinals(&cloze.nodes, set);
        }
    }
}

// Rendering
//----------------------------------------

/// `1,2,3` for `data-ordinal`.
fn ordinals_str(ordinals: &[u16]) -> String {
    let mut out = String::new();
    for (i, ordinal) in ordinals.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let _ = write!(out, "{ordinal}"); // Writing to a String cannot fail.
    }
    out
}

fn open_cloze_span(class: &str, ordinals: &[u16], buf: &mut String) {
    let ordinals = ordinals_str(ordinals);
    // Writing to a String cannot fail.
    let _ = write!(buf, r#"<span class="{class}" data-ordinal="{ordinals}">"#);
}

/// The hidden content is escaped once more on every level of nesting, so the output has a limit:
/// past [`MAX_RENDERED_BYTES`] nothing more is built, and the template renderer refuses `buf`.
fn reveal_cloze(
    cloze: &ExtractedCloze,
    cloze_ord: u16,
    question: bool,
    active_found: &mut bool,
    buf: &mut String,
) {
    let active = cloze.contains_ordinal(cloze_ord);
    *active_found |= active;
    if buf.len() > MAX_RENDERED_BYTES {
        return;
    }

    if let Some(shape) = cloze.image_occlusion() {
        buf.push_str(&image::render_image_occlusion(
            shape,
            question,
            active,
            &cloze.ordinals,
        ));
        return;
    }
    if question && active {
        // All inner content is elided; it is kept (escaped) in `data-cloze`.
        let mut content = String::new();
        for node in &cloze.nodes {
            match node {
                TextOrCloze::Text(text) => content.push_str(text),
                TextOrCloze::Cloze(inner) => {
                    reveal_cloze(inner, cloze_ord, question, active_found, &mut content);
                }
            }
        }
        if content.len() > MAX_RENDERED_BYTES {
            buf.push_str(&content);
            return;
        }
        // Writing to a String cannot fail.
        let _ = write!(
            buf,
            r#"<span class="cloze" data-cloze="{}" data-ordinal="{}">[{}]</span>"#,
            encode_attribute(&content),
            ordinals_str(&cloze.ordinals),
            cloze.hint(),
        );
        return;
    }
    let class = if active { "cloze" } else { "cloze-inactive" };
    open_cloze_span(class, &cloze.ordinals, buf);
    for node in &cloze.nodes {
        match node {
            TextOrCloze::Text(text) => buf.push_str(text),
            TextOrCloze::Cloze(inner) => {
                reveal_cloze(inner, cloze_ord, question, active_found, buf)
            }
        }
    }
    buf.push_str("</span>");
}

/// Anki's `reveal_cloze_text`: the field with cloze `cloze_ord` hidden (question) or shown
/// (answer); empty if the text has no such cloze.
pub(crate) fn reveal_cloze_text(text: &str, cloze_ord: u16, question: bool) -> String {
    ClozeField::new(text).side(cloze_ord, question)
}

/// A field whose clozes are read once, to look at several of its card sides.
pub(crate) struct ClozeField<'t> {
    nodes: Vec<TextOrCloze<'t>>,
}

/// A cloze in [`ClozeField::shown`].
pub(crate) struct ClozePlace<'f> {
    /// The cloze with its markup and everything in it.
    pub(crate) range: Range<usize>,
    pub(crate) ordinals: &'f [u16],
    /// What its question side shows between `[` and `]`.
    pub(crate) hint: &'f str,
    /// An image occlusion, which looks the same on both sides but for its class.
    pub(crate) image: bool,
}

impl<'t> ClozeField<'t> {
    pub(crate) fn new(text: &'t str) -> Self {
        Self {
            nodes: parse_text_with_clozes(text),
        }
    }

    /// The cloze numbers above 0.
    pub(crate) fn ordinals(&self) -> BTreeSet<u16> {
        let mut set = BTreeSet::new();
        add_ordinals(&self.nodes, &mut set);
        set
    }

    /// See [`reveal_cloze_text`].
    pub(crate) fn side(&self, cloze_ord: u16, question: bool) -> String {
        let mut buf = String::new();
        let mut active_found = false;
        for node in &self.nodes {
            match node {
                TextOrCloze::Text(text) => buf.push_str(text),
                TextOrCloze::Cloze(cloze) => {
                    reveal_cloze(cloze, cloze_ord, question, &mut active_found, &mut buf);
                }
            }
        }
        // Past the limit the rest wasn't looked at, so the caller has to see the size.
        if active_found || buf.len() > MAX_RENDERED_BYTES {
            buf
        } else {
            String::new()
        }
    }

    /// The field with every cloze shown and none active, and where each one is, an outer cloze
    /// before those in it.
    pub(crate) fn shown(&self) -> (String, Vec<ClozePlace<'_>>) {
        fn show<'f>(
            nodes: &'f [TextOrCloze<'_>],
            buf: &mut String,
            places: &mut Vec<ClozePlace<'f>>,
        ) {
            for node in nodes {
                let cloze = match node {
                    TextOrCloze::Text(text) => {
                        buf.push_str(text);
                        continue;
                    }
                    TextOrCloze::Cloze(cloze) => cloze,
                };
                let shape = cloze.image_occlusion();
                let (start, place) = (buf.len(), places.len());
                places.push(ClozePlace {
                    range: start..start,
                    ordinals: &cloze.ordinals,
                    hint: cloze.hint(),
                    image: shape.is_some(),
                });
                if let Some(shape) = shape {
                    let ordinals = &cloze.ordinals;
                    buf.push_str(&image::render_image_occlusion(
                        shape, false, false, ordinals,
                    ));
                } else {
                    open_cloze_span("cloze-inactive", &cloze.ordinals, buf);
                    show(&cloze.nodes, buf, places);
                    buf.push_str("</span>");
                }
                places[place].range.end = buf.len();
            }
        }
        let (mut buf, mut places) = (String::new(), Vec::new());
        show(&self.nodes, &mut buf, &mut places);
        (buf, places)
    }
}

/// Hints (question) or texts (answer) of every cloze containing `cloze_ord`, outer before
/// inner, in field order.
fn active_cloze_texts<'a>(
    node: &'a TextOrCloze,
    cloze_ord: u16,
    question: bool,
    out: &mut Vec<Cow<'a, str>>,
) {
    if let TextOrCloze::Cloze(cloze) = node {
        if cloze.contains_ordinal(cloze_ord) {
            out.push(if question {
                Cow::Borrowed(cloze.hint())
            } else {
                cloze.clozed_text()
            });
        }
        for node in &cloze.nodes {
            active_cloze_texts(node, cloze_ord, question, out);
        }
    }
}

/// Anki's `reveal_cloze_text_only` (the `cloze-only` filter): active hints or answers joined
/// with `", "`.
pub(crate) fn reveal_cloze_text_only(text: &str, cloze_ord: u16, question: bool) -> String {
    let nodes = parse_text_with_clozes(text);
    let mut out = Vec::new();
    for node in &nodes {
        active_cloze_texts(node, cloze_ord, question, &mut out);
    }
    out.join(", ")
}

/// Anki's `extract_cloze_for_typing`: the expected answer of `{{type:cloze:…}}`. Like the
/// answer-side `cloze-only`, but identical answers collapse into one.
pub(crate) fn extract_cloze_for_typing(text: &str, cloze_ord: u16) -> String {
    let nodes = parse_text_with_clozes(text);
    let mut out = Vec::new();
    for node in &nodes {
        active_cloze_texts(node, cloze_ord, false, &mut out);
    }
    match out.split_first() {
        None => String::new(),
        Some((first, rest)) if rest.iter().all(|t| t == first) => first.to_string(),
        Some(_) => out.join(", "),
    }
}

/// Whether `text` has a cloze with an ordinal above 0 (Anki's `contains_cloze`).
pub(crate) fn contains_cloze(text: &str) -> bool {
    parse_text_with_clozes(text)
        .iter()
        .any(|node| matches!(node, TextOrCloze::Cloze(c) if c.ordinals.iter().any(|&o| o != 0)))
}

/// Anki's `expand_clozes_to_reveal_latex` (`rslib/src/cloze.rs:434-446`): the question side,
/// then the answer side, of every cloze number, joined. Empty if `text` has no LaTeX; the text
/// itself if it has `{{c` but no numbered cloze. `latex::latex_of_field` reads the sides one at a
/// time instead; the tests compare the two.
#[cfg(test)]
pub(crate) fn expand_clozes_to_reveal_latex(text: &str) -> String {
    if !crate::latex::contains_latex(text) {
        return String::new();
    }
    let ordinals = cloze_ordinals(text);
    if ordinals.is_empty() {
        return text.to_owned();
    }
    let mut buf = String::new();
    for ord in ordinals {
        buf.push_str(&reveal_cloze_text(text, ord, true));
        buf.push_str(&reveal_cloze_text(text, ord, false));
    }
    buf
}

/// Anki's `strip_clozes`:`{{c1::text::hint}}` → `text` (regex-based, not nesting-aware).
pub(crate) fn strip_clozes(text: &str) -> Cow<'_, str> {
    CLOZE.replace_all(text, "$1")
}

static CLOZE: LazyLock<Regex> = LazyLock::new(|| regex(r"(?s)\{\{c[\d,]+::(.*?)(::.*?)?\}\}"));

static MATHJAX: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?xsi)
            (\\[(\[])       # 1 = mathjax opening tag
            (.*?)           # 2 = inner content
            (\\[])])        # 3 = mathjax closing tag
           ",
    )
});

/// Removes HTML tags (keeping entities) inside `\(…\)` / `\[…\]` so MathJax sees plain TeX.
fn strip_html_inside_mathjax(text: &str) -> Cow<'_, str> {
    MATHJAX.replace_all(text, |caps: &Captures| {
        format!(
            "{}{}{}",
            &caps[1],
            strip_html_preserving_entities(&caps[2]),
            &caps[3]
        )
    })
}

/// Anki's `cloze_filter`.
fn cloze_filter(text: &str, cloze_ord: u16, question: bool) -> String {
    let revealed = reveal_cloze_text(text, cloze_ord, question);
    match strip_html_inside_mathjax(&revealed) {
        Cow::Borrowed(_) => revealed,
        Cow::Owned(stripped) => stripped,
    }
}
