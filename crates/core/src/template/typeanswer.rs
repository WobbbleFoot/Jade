//! Type-in answer comparison (ANALYSIS §12, §14; Anki's typeanswer.rs).
//!
//! The expected answer is cleaned like Anki's `strip_expected` (AV tags dropped, line breaks →
//! space, HTML stripped, entities decoded, trimmed) and both sides are NFC-normalised. The two
//! texts are diffed character by character as the `difflib` crate 0.4.0 does, which Anki uses. It is
//! Python's `difflib.SequenceMatcher`, except from 200 expected characters on: Python then ignores
//! popular characters, the crate looks up nothing else.
//!
//! Tokens come in opcode order and describe both of Anki's lines at once:
//! - `Good`: equal run (text as in the expected answer),
//! - `Bad`: typed text that is wrong or extra,
//! - `Missed`: expected text the user did not type.
//!
//! An exact match is one `Good`; an empty answer is one `Missed` holding the whole expected text.
//! The HTML is Anki's: typed line, arrow, expected line. The typed line has one `-` per left-out
//! character, only where nothing was typed instead.
//!
//! `nc` is Anki's `DiffNonCombining`: both sides are NFKD-decomposed (so ligatures and
//! full/half-width forms match their plain forms) and compared on base characters only. Typed
//! marks are dropped (also from display); expected marks stay on their base character for
//! display, and a leading orphan expected mark is dropped. There is no replacement map: `ł`
//! and `ø` stay distinct from `l` and `o`. `ci` compares lower-cased characters.

use std::borrow::Cow;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::LazyLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use super::DiffToken;
use super::av::strip_av_tags;
use crate::text::{normalize_to_nfc, regex, strip_html_exact};

/// Anki `LINEBREAKS`: runs of newlines, `<br>` and `<div>`/`</div>`.
static LINEBREAKS: LazyLock<Regex> = LazyLock::new(|| regex(r"(?six)(\n|<br\s*/?>|</?div>)+"));

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct TypeAnswerOptions {
    /// `nc`: ignore combining characters.
    pub(super) ignore_combining: bool,
    /// `ci`: ignore case (Jade's extension).
    pub(super) case_insensitive: bool,
}

/// One comparison, as Anki's HTML and as tokens.
pub(super) struct Comparison {
    /// `<code id=typeans>…</code>`, byte for byte Anki's `compare_answer`.
    pub(super) html: String,
    pub(super) tokens: Vec<DiffToken>,
}

/// Most characters on either side that are diffed. The diff grows about cubically on repetitive
/// text, and a deck controls both sides (it can forge the typed one). Anki has no limit.
const MAX_DIFF_CHARS: usize = 2000;

/// Most lookups one diff makes, a fraction of a second; past it the answer is shown as above
/// [`MAX_DIFF_CHARS`]. Prose at that length needs under a million, random text of four letters
/// about two million; built text can need 800 million.
const MAX_STEPS: usize = 20_000_000;

/// Anki's `compare_answer` (typeanswer.rs:37-46), except above [`MAX_DIFF_CHARS`]: then a wrong
/// answer is one `Bad` and one `Missed` run.
pub(super) fn compare(expected: &str, provided: &str, options: TypeAnswerOptions) -> Comparison {
    let stripped = strip_expected(expected);
    let expected = normalize_to_nfc(&stripped).into_owned();
    let provided = normalize_to_nfc(provided).into_owned();
    if provided.is_empty() {
        return Comparison {
            html: format_typeans(&escape(&stripped)),
            tokens: if expected.is_empty() {
                Vec::new()
            } else {
                vec![DiffToken::Missed(expected)]
            },
        };
    }
    let exp = units(&expected, options);
    let typed = typed_units(&provided, options);
    let exp_keys: Vec<char> = exp.iter().map(|u| u.0).collect();
    let typed_keys: Vec<char> = typed.iter().map(|u| u.0).collect();
    if exp_keys == typed_keys {
        // Anki `get_expected_original`: with `nc` the text as stored, otherwise its NFC form.
        let shown = if options.ignore_combining {
            &stripped
        } else {
            &expected
        };
        return Comparison {
            html: format_typeans(&format!("<span class=typeGood>{}</span>", escape(shown))),
            tokens: vec![DiffToken::Good(expected)],
        };
    }

    let mut tokens = Vec::new();
    let (mut typed_line, mut expected_line) = (String::new(), String::new());
    let expected_span = |line: &mut String, class: &str, text: &str| {
        // Anki isolates marks everywhere except on the `nc` expected line (typeanswer.rs:218-232).
        if options.ignore_combining {
            push_span(line, class, text);
        } else {
            push_span(line, class, &isolate_leading_mark(text));
        }
    };
    let diff = if typed_keys.len().max(exp_keys.len()) > MAX_DIFF_CHARS {
        None
    } else {
        opcodes(&typed_keys, &exp_keys)
    };
    let ops = diff.unwrap_or_else(|| {
        vec![Opcode {
            tag: Tag::Replace,
            a: (0, typed_keys.len()),
            b: (0, exp_keys.len()),
        }]
    });
    for op in ops {
        let missing = op.b.1 - op.b.0;
        let t: String = typed[op.a.0..op.a.1].iter().map(|u| u.1.as_str()).collect();
        let exp = &exp[op.b.0..op.b.1];
        let e: String = exp.iter().map(|u| u.1.as_str()).collect();
        // Tokens hold composed text; Anki's `nc` line holds the decomposed one.
        let composed = || exp.iter().flat_map(|u| u.1.nfc()).collect::<String>();
        if op.tag == Tag::Equal {
            push_span(&mut typed_line, "typeGood", &isolate_leading_mark(&t));
            expected_span(&mut expected_line, "typeGood", &e);
            tokens.push(DiffToken::Good(composed()));
            continue;
        }
        if !t.is_empty() {
            push_span(&mut typed_line, "typeBad", &isolate_leading_mark(&t));
            tokens.push(DiffToken::Bad(t));
        }
        if missing > 0 {
            if op.tag == Tag::Insert {
                push_span(&mut typed_line, "typeMissed", &"-".repeat(missing));
            }
            expected_span(&mut expected_line, "typeMissed", &e);
            tokens.push(DiffToken::Missed(composed()));
        }
    }
    Comparison {
        html: format_typeans(&format!(
            "{typed_line}<br><span id=typearrow>&darr;</span><br>{expected_line}"
        )),
        tokens,
    }
}

fn format_typeans(inner: &str) -> String {
    format!("<code id=typeans>{inner}</code>")
}

fn push_span(line: &mut String, class: &str, text: &str) {
    line.push_str(&format!("<span class={class}>{}</span>", escape(text)));
}

/// Anki `isolate_leading_mark`: a no-break space keeps a leading mark off the previous token.
fn isolate_leading_mark(text: &str) -> Cow<'_, str> {
    if text.chars().next().is_some_and(is_combining_mark) {
        Cow::Owned(format!("\u{a0}{text}"))
    } else {
        Cow::Borrowed(text)
    }
}

/// `htmlescape::encode_minimal` (0.3.1), plus: a literal `[anki:play:…]` stays text. The card
/// frame turns that marker into a replay button; Anki does so before the comparison is inserted.
fn escape(text: &str) -> String {
    escape_html(text).replace("[anki:play:", "&#91;anki:play:")
}

pub(super) fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '"' => out.push_str("&quot;"),
            '&' => out.push_str("&amp;"),
            '\'' => out.push_str("&#x27;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

/// Anki's `strip_expected`.
fn strip_expected(expected: &str) -> String {
    let no_av = strip_av_tags(expected);
    let no_breaks = LINEBREAKS.replace_all(&no_av, " ");
    strip_html_exact(&no_breaks).trim().to_owned()
}

/// Comparison key of a character: lower-cased (when it lower-cases to one character) with `ci`.
fn key(c: char, options: TypeAnswerOptions) -> char {
    if options.case_insensitive {
        let mut lower = c.to_lowercase();
        match (lower.next(), lower.next()) {
            (Some(l), None) => l,
            _ => c,
        }
    } else {
        c
    }
}

/// Typed units: with `nc` the NFKD text without combining marks, one unit per character
/// (Anki `DiffNonCombining::new`, typeanswer.rs:200); otherwise every character is a unit.
fn typed_units(text: &str, options: TypeAnswerOptions) -> Vec<(char, String)> {
    if !options.ignore_combining {
        return units(text, options);
    }
    text.nfkd()
        .filter(|&c| !is_combining_mark(c))
        .map(|c| (key(c, options), c.to_string()))
        .collect()
}

/// Expected units: (key, display text, decomposed with `nc`). With `nc` a unit is an NFKD base character plus its
/// combining marks and the key is the base; a leading orphan mark is dropped (Anki
/// `DiffNonCombining::new`, typeanswer.rs:201-213). Otherwise every character is a unit.
fn units(text: &str, options: TypeAnswerOptions) -> Vec<(char, String)> {
    if !options.ignore_combining {
        return text
            .chars()
            .map(|c| (key(c, options), c.to_string()))
            .collect();
    }
    let mut groups: Vec<(char, String)> = Vec::new();
    for c in text.nfkd() {
        if is_combining_mark(c) {
            if let Some(last) = groups.last_mut() {
                last.1.push(c);
            }
        } else {
            groups.push((key(c, options), c.to_string()));
        }
    }
    groups
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tag {
    Equal,
    Delete,
    Insert,
    Replace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Opcode {
    tag: Tag,
    a: (usize, usize),
    b: (usize, usize),
}

/// `SequenceMatcher::get_opcodes` of the `difflib` crate 0.4.0, or `None` past [`MAX_STEPS`].
fn opcodes<T: Eq + Hash + Copy>(a: &[T], b: &[T]) -> Option<Vec<Opcode>> {
    let mut b2j: HashMap<T, Vec<usize>> = HashMap::new();
    for (j, &x) in b.iter().enumerate() {
        b2j.entry(x).or_default().push(j);
    }
    // The crate's `chain_second_seq`: from 200 elements on, only the popular ones are looked up
    // (Python drops those and keeps the rest). The others are found by extending a match.
    if b.len() >= 200 {
        let test_len = b.len() / 100 + 1;
        b2j.retain(|_, indexes| indexes.len() > test_len);
    }
    let mut finder = MatchFinder {
        a,
        b,
        rows: a
            .iter()
            .map(|x| b2j.get(x).map_or(&[][..], Vec::as_slice))
            .collect(),
        previous: vec![(0, 0); b.len()],
        current: vec![(0, 0); b.len()],
        row: 0,
        steps: 0,
    };

    // get_matching_blocks
    let mut queue = vec![(0, a.len(), 0, b.len())];
    let mut blocks: Vec<(usize, usize, usize)> = Vec::new();
    while let Some((alo, ahi, blo, bhi)) = queue.pop() {
        let (i, j, k) = finder.longest_match(alo, ahi, blo, bhi);
        if finder.steps > MAX_STEPS {
            return None;
        }
        if k > 0 {
            blocks.push((i, j, k));
            if alo < i && blo < j {
                queue.push((alo, i, blo, j));
            }
            if i + k < ahi && j + k < bhi {
                queue.push((i + k, ahi, j + k, bhi));
            }
        }
    }
    blocks.sort_unstable();
    let mut collapsed: Vec<(usize, usize, usize)> = Vec::new();
    for (i, j, k) in blocks {
        match collapsed.last_mut() {
            Some(last) if last.0 + last.2 == i && last.1 + last.2 == j => last.2 += k,
            _ => collapsed.push((i, j, k)),
        }
    }
    collapsed.push((a.len(), b.len(), 0));

    let mut ops = Vec::new();
    let (mut i, mut j) = (0, 0);
    for (ai, bj, size) in collapsed {
        let tag = match (i < ai, j < bj) {
            (true, true) => Some(Tag::Replace),
            (true, false) => Some(Tag::Delete),
            (false, true) => Some(Tag::Insert),
            (false, false) => None,
        };
        if let Some(tag) = tag {
            ops.push(Opcode {
                tag,
                a: (i, ai),
                b: (j, bj),
            });
        }
        i = ai + size;
        j = bj + size;
        if size > 0 {
            ops.push(Opcode {
                tag: Tag::Equal,
                a: (ai, i),
                b: (bj, j),
            });
        }
    }
    Some(ops)
}

/// The crate's `find_longest_match`. It keeps match lengths in a hash map per element of `a`;
/// here they are in two arrays, each entry marked with the row that wrote it.
struct MatchFinder<'a, T> {
    a: &'a [T],
    b: &'a [T],
    /// For each element of `a`, where it is in `b`.
    rows: Vec<&'a [usize]>,
    /// (row, length of the match ending at this element of `b`).
    previous: Vec<(usize, usize)>,
    current: Vec<(usize, usize)>,
    /// Counts up over all calls, by 2 between calls, so no entry of an earlier call is read.
    row: usize,
    steps: usize,
}

impl<T: Eq> MatchFinder<'_, T> {
    fn longest_match(
        &mut self,
        alo: usize,
        ahi: usize,
        blo: usize,
        bhi: usize,
    ) -> (usize, usize, usize) {
        let (a, b) = (self.a, self.b);
        let (mut besti, mut bestj, mut bestsize) = (alo, blo, 0);
        self.row += 1;
        for i in alo..ahi {
            self.row += 1;
            std::mem::swap(&mut self.previous, &mut self.current);
            let js = self.rows[i];
            let js = &js[js.partition_point(|&j| j < blo)..];
            let js = &js[..js.partition_point(|&j| j < bhi)];
            self.steps += js.len() + 1;
            for &j in js {
                let k = match j.checked_sub(1).map(|p| self.previous[p]) {
                    Some((row, len)) if row + 1 == self.row => len + 1,
                    _ => 1,
                };
                self.current[j] = (self.row, k);
                if k > bestsize {
                    besti = i + 1 - k;
                    bestj = j + 1 - k;
                    bestsize = k;
                }
            }
        }
        while besti > alo && bestj > blo && a[besti - 1] == b[bestj - 1] {
            besti -= 1;
            bestj -= 1;
            bestsize += 1;
        }
        while besti + bestsize < ahi
            && bestj + bestsize < bhi
            && a[besti + bestsize] == b[bestj + bestsize]
        {
            bestsize += 1;
        }
        (besti, bestj, bestsize)
    }
}

#[cfg(test)]
pub(super) fn opcodes_for_test(
    a: &str,
    b: &str,
) -> Vec<(&'static str, usize, usize, usize, usize)> {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    opcodes(&a, &b)
        .unwrap()
        .into_iter()
        .map(|o| {
            let tag = match o.tag {
                Tag::Equal => "equal",
                Tag::Delete => "delete",
                Tag::Insert => "insert",
                Tag::Replace => "replace",
            };
            (tag, o.a.0, o.a.1, o.b.0, o.b.1)
        })
        .collect()
}
