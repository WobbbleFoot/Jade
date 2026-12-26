//! `{{cN::image-occlusion:…}}` clozes (ANALYSIS §13, §19): shape parsing and the `<div>`
//! markup the card frame's occlusion script reads. Port of Anki's
//! rslib/src/image_occlusion/imageocclusion.rs (`parse_image_cloze`, `get_image_cloze_data`)
//! and cloze.rs (`render_image_occlusion`, `parse_image_occlusions`).
//!
//! Shape text is `shape:name=value:name=value…`; in values, `\:` and `\\` escape `:` and `\`.

#[cfg(test)]
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::ops::Range;

use super::{IMAGE_OCCLUSION_PREFIX, TextOrCloze, ordinals_str, parse_text_with_clozes};
use crate::text::encode_attribute;

/// One parsed occlusion shape, properties in field order (values unescaped).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ImageClozeShape {
    pub(crate) shape: String,
    pub(crate) properties: Vec<(String, String)>,
}

/// Anki's `parse_image_cloze`: `None` if `text` has no `:`. Parsing stops at the first
/// malformed property (no `=`, empty name, empty value before another `:`, bad escape); the
/// properties before it are kept.
pub(crate) fn parse_image_cloze(text: &str) -> Option<ImageClozeShape> {
    let (shape, _) = text.split_once(':')?;
    let mut properties = vec![];
    let mut remaining = &text[shape.len()..];
    while let Some((rest, name, value)) = parse_property(remaining) {
        remaining = rest;
        properties.push((name.to_owned(), value));
    }
    Some(ImageClozeShape {
        shape: shape.to_owned(),
        properties,
    })
}

/// A top-level `{{cN::image-occlusion:…}}` in a field, and where it is.
pub(crate) struct StoredShape<'a> {
    /// The whole cloze, braces included.
    pub(crate) range: Range<usize>,
    pub(crate) ordinals: Vec<u16>,
    /// The text after `image-occlusion:`, as stored.
    pub(crate) raw: &'a str,
}

/// The shapes of `text` in stored order. One with another cloze inside it is left out.
pub(crate) fn stored_shapes(text: &str) -> Vec<StoredShape<'_>> {
    parse_text_with_clozes(text)
        .into_iter()
        .filter_map(|node| {
            let TextOrCloze::Cloze(cloze) = node else {
                return None;
            };
            let [TextOrCloze::Text(inner)] = cloze.nodes.as_slice() else {
                return None;
            };
            let raw = inner.strip_prefix(IMAGE_OCCLUSION_PREFIX)?;
            // `inner` is a part of `text`, right after `{{cN::` and right before `}}`.
            let start = (inner.as_ptr() as usize).checked_sub(text.as_ptr() as usize)?;
            Some(StoredShape {
                range: text.get(..start)?.rfind("{{c")?..start + inner.len() + 2,
                ordinals: cloze.ordinals,
                raw,
            })
        })
        .collect()
}

/// `:name=value` (nom's `preceded(":", is_not("=")) "=" escaped_transform(…)` in Anki).
pub(crate) fn parse_property(text: &str) -> Option<(&str, &str, String)> {
    let text = text.strip_prefix(':')?;
    let eq = text.find('=')?;
    if eq == 0 {
        return None;
    }
    let name = &text[..eq];
    let input = &text[eq + 1..];
    let mut value = String::new();
    let mut chars = input.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            // An empty value is only allowed at the end of the text.
            ':' if i == 0 => return None,
            ':' => return Some((&input[i..], name, value)),
            '\\' => match chars.next() {
                Some((_, escaped @ ('\\' | ':'))) => value.push(escaped),
                _ => return None,
            },
            c => value.push(c),
        }
    }
    Some(("", name, value))
}

/// Anki's `get_image_cloze_data`: `data-*` attributes, each followed by a space.
pub(crate) fn image_cloze_data(text: &str) -> String {
    let mut out = String::new();
    let Some(occlusion) = parse_image_cloze(text) else {
        return out;
    };
    // Writing to a String cannot fail, so the `write!` results below are ignored.
    if matches!(
        occlusion.shape.as_str(),
        "rect" | "ellipse" | "polygon" | "text"
    ) {
        let _ = write!(out, r#"data-shape="{}" "#, occlusion.shape);
    }
    for (name, value) in &occlusion.properties {
        match name.as_str() {
            "left" | "top" | "angle" | "fill" if !value.is_empty() => {
                let _ = write!(out, r#"data-{name}="{value}" "#);
            }
            "width" | "height" | "rx" | "ry" | "scale" if !is_empty_or_zero(value) => {
                let _ = write!(out, r#"data-{name}="{value}" "#);
            }
            "points" if !value.is_empty() => {
                let points: Vec<&str> =
                    value.split(' ').filter(|pair| pair.contains(',')).collect();
                if !points.is_empty() {
                    let _ = write!(out, r#"data-points="{}" "#, points.join(" "));
                }
            }
            "oi" if !value.is_empty() => {
                let _ = write!(out, r#"data-occludeInactive="{value}" "#);
            }
            "text" if !value.is_empty() => {
                let _ = write!(out, r#"data-text="{}" "#, encode_attribute(value));
            }
            "fs" if !value.is_empty() => {
                let _ = write!(out, r#"data-font-size="{value}" "#);
            }
            _ => {}
        }
    }
    out
}

fn is_empty_or_zero(text: &str) -> bool {
    text.is_empty() || text == "0"
}

/// Anki's `render_image_occlusion`: active on the question side (or `c0`) → `cloze`,
/// inactive → `cloze-inactive`, active on the answer side → `cloze-highlight`.
pub(super) fn render_image_occlusion(
    text: &str,
    question: bool,
    active: bool,
    ordinals: &[u16],
) -> String {
    let class = if (question && active) || ordinals.contains(&0) {
        "cloze"
    } else if !active {
        "cloze-inactive"
    } else {
        "cloze-highlight"
    };
    format!(
        r#"<div class="{class}" data-ordinal="{}" {}></div>"#,
        ordinals_str(ordinals),
        image_cloze_data(text)
    )
}

/// Anki's `parse_image_occlusions`: top-level image-occlusion clozes grouped by ordinal
/// (a `c1,2` shape belongs to both). Sorted by ordinal; Anki's order is a HashMap's. The editor
/// reads with [`stored_shapes`]; the tests hold it against this port.
#[cfg(test)]
pub(crate) fn parse_image_occlusions(text: &str) -> Vec<(u16, Vec<ImageClozeShape>)> {
    let mut occlusions: BTreeMap<u16, Vec<ImageClozeShape>> = BTreeMap::new();
    for node in parse_text_with_clozes(text) {
        if let TextOrCloze::Cloze(cloze) = node
            && let Some(shape) = cloze.image_occlusion().and_then(parse_image_cloze)
        {
            for &ordinal in &cloze.ordinals {
                occlusions.entry(ordinal).or_default().push(shape.clone());
            }
        }
    }
    occlusions.into_iter().collect()
}
