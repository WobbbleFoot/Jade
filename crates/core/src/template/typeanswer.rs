//! Type-in answer comparison (ANALYSIS §12, §14; Anki's typeanswer.rs).
//!
//! The expected answer is cleaned like Anki's `strip_expected` (AV tags dropped, line breaks →
//! space, HTML stripped, entities decoded, trimmed) and both sides are NFC-normalised. The two
//! texts are diffed character by character with a port of Python's `difflib.SequenceMatcher`
//! (the algorithm of the `difflib` crate Anki uses, autojunk included).
//!
//! Tokens come in opcode order and describe both of Anki's lines at once:
//! - `Good`: equal run (text as in the expected answer),
//! - `Bad`: typed text that is wrong or extra,
//! - `Missed`: expected text the user did not type.
//!
//! The typed line is `Good` + `Bad` (with `-` per `Missed` character, as Anki shows it); the
//! expected line is `Good` + `Missed`. An exact match is one `Good`; an empty answer is one
//! `Missed` holding the whole expected text.
//!
//! `nc` is Anki's `DiffNonCombining`: both sides are NFKD-decomposed (so ligatures and
//! full/half-width forms match their plain forms) and compared on base characters only. Typed
//! marks are dropped (also from display); expected marks stay on their base character for
//! display, and a leading orphan expected mark is dropped. There is no replacement map: `ł`
//! and `ø` stay distinct from `l` and `o`. `ci` compares lower-cased characters.

use std::collections::HashMap;
use std::hash::Hash;
use std::sync::LazyLock;

use regex::Regex;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use super::av::strip_av_tags;
use super::{DiffToken, TypeAnswerOptions};
use crate::text::{normalize_to_nfc, regex, strip_html_exact};

/// Anki `LINEBREAKS`: runs of newlines, `<br>` and `<div>`/`</div>`.
static LINEBREAKS: LazyLock<Regex> = LazyLock::new(|| regex(r"(?six)(\n|<br\s*/?>|</?div>)+"));

pub(super) fn compare(
    expected: &str,
    provided: &str,
    options: TypeAnswerOptions,
) -> Vec<DiffToken> {
    let expected = prepare_expected(expected);
    let provided = normalize_to_nfc(provided).into_owned();
    if provided.is_empty() {
        return if expected.is_empty() {
            Vec::new()
        } else {
            vec![DiffToken::Missed(expected)]
        };
    }
    let exp = units(&expected, options);
    let typed = typed_units(&provided, options);
    let exp_keys: Vec<char> = exp.iter().map(|u| u.0).collect();
    let typed_keys: Vec<char> = typed.iter().map(|u| u.0).collect();
    if exp_keys == typed_keys {
        return vec![DiffToken::Good(expected)];
    }
    let join = |units: &[(char, String)]| units.iter().map(|u| u.1.as_str()).collect::<String>();
    let mut out = Vec::new();
    for op in opcodes(&typed_keys, &exp_keys) {
        let t = join(&typed[op.a.0..op.a.1]);
        let e = join(&exp[op.b.0..op.b.1]);
        match op.tag {
            Tag::Equal => out.push(DiffToken::Good(e)),
            Tag::Delete => out.push(DiffToken::Bad(t)),
            Tag::Insert => out.push(DiffToken::Missed(e)),
            Tag::Replace => {
                out.push(DiffToken::Bad(t));
                out.push(DiffToken::Missed(e));
            }
        }
    }
    out
}

/// Anki's `strip_expected` followed by NFC.
fn prepare_expected(expected: &str) -> String {
    let no_av = strip_av_tags(expected);
    let no_breaks = LINEBREAKS.replace_all(&no_av, " ");
    let stripped = strip_html_exact(&no_breaks);
    normalize_to_nfc(stripped.trim()).into_owned()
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

/// Expected units: (key, display text). With `nc` a unit is an NFKD base character plus its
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
        .into_iter()
        .map(|(k, g)| (k, g.nfc().collect()))
        .collect()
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

/// Python `SequenceMatcher(None, a, b, autojunk=True).get_opcodes()`.
fn opcodes<T: Eq + Hash + Copy>(a: &[T], b: &[T]) -> Vec<Opcode> {
    let mut b2j: HashMap<T, Vec<usize>> = HashMap::new();
    for (j, &x) in b.iter().enumerate() {
        b2j.entry(x).or_default().push(j);
    }
    if b.len() >= 200 {
        let ntest = b.len() / 100 + 1;
        b2j.retain(|_, idxs| idxs.len() <= ntest);
    }

    // get_matching_blocks
    let mut queue = vec![(0, a.len(), 0, b.len())];
    let mut blocks: Vec<(usize, usize, usize)> = Vec::new();
    while let Some((alo, ahi, blo, bhi)) = queue.pop() {
        let (i, j, k) = longest_match(a, b, &b2j, alo, ahi, blo, bhi);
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
    ops
}

/// Python `find_longest_match` without an `isjunk` function (popular elements are only
/// absent from `b2j`, so the extension passes run on plain equality).
#[allow(clippy::too_many_arguments)]
fn longest_match<T: Eq + Hash + Copy>(
    a: &[T],
    b: &[T],
    b2j: &HashMap<T, Vec<usize>>,
    alo: usize,
    ahi: usize,
    blo: usize,
    bhi: usize,
) -> (usize, usize, usize) {
    let (mut besti, mut bestj, mut bestsize) = (alo, blo, 0);
    let mut j2len: HashMap<usize, usize> = HashMap::new();
    for (i, item) in a.iter().enumerate().take(ahi).skip(alo) {
        let mut next: HashMap<usize, usize> = HashMap::new();
        if let Some(js) = b2j.get(item) {
            for &j in js {
                if j < blo {
                    continue;
                }
                if j >= bhi {
                    break;
                }
                let k = j
                    .checked_sub(1)
                    .and_then(|p| j2len.get(&p))
                    .copied()
                    .unwrap_or(0)
                    + 1;
                next.insert(j, k);
                if k > bestsize {
                    besti = i + 1 - k;
                    bestj = j + 1 - k;
                    bestsize = k;
                }
            }
        }
        j2len = next;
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

#[cfg(test)]
pub(super) fn opcodes_for_test(
    a: &str,
    b: &str,
) -> Vec<(&'static str, usize, usize, usize, usize)> {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    opcodes(&a, &b)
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
