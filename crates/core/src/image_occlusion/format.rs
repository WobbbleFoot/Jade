//! Shapes ↔ occlusion cloze text (ANALYSIS §19). Port of the writer in Anki's
//! ts/routes/image-occlusion (`exportShapesToClozeDeletions`, `floatToDisplay`); the reader is
//! `cloze::image::parse_image_cloze`.
//!
//! Each shape becomes `{{cN::image-occlusion:<shape>:<name>=<value>…[:oi=1]}}<br>`: the `<br>` is a
//! terminator after every shape, including the last (verified against the 26.09.4 editor bundle,
//! PARITY-IO). Numbers are written with 4 decimals and leading/trailing zeros trimmed
//! (`0.5` → `.5`, `0` → `.0000`). Property order:
//! rect `left top width height`; ellipse `left top rx ry`; polygon `left top points`
//! (`x,y x,y …`, left/top = bounding-box corner); text `left top text scale`.

use super::{Occlusion, OcclusionShape};
use crate::cloze::image::ImageClozeShape;

/// Anki's `floatToDisplay`.
pub(super) fn float_to_display(n: f32) -> String {
    if n.is_nan() || n == 0.0 {
        return ".0000".into();
    }
    let fixed = format!("{n:.4}");
    // `/^0+|0+$/g` in Anki: strip leading zeros, then trailing zeros.
    let (sign, digits) = match fixed.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", fixed.as_str()),
    };
    let trimmed = digits.trim_start_matches('0').trim_end_matches('0');
    if sign.is_empty() {
        trimmed.to_owned()
    } else {
        // Anki's regex leaves `-0.5000` as `-0.5`; keep its output.
        format!("-{}", fixed[1..].trim_end_matches('0'))
    }
}

/// `\` and `:` are escaped in values (read back by `parse_image_cloze`).
fn escape_value(text: &str) -> String {
    text.replace('\\', "\\\\").replace(':', "\\:")
}

fn shape_text(shape: &OcclusionShape) -> String {
    let f = float_to_display;
    match shape {
        OcclusionShape::Rect {
            left,
            top,
            width,
            height,
        } => format!(
            "rect:left={}:top={}:width={}:height={}",
            f(*left),
            f(*top),
            f(*width),
            f(*height)
        ),
        OcclusionShape::Ellipse { left, top, rx, ry } => format!(
            "ellipse:left={}:top={}:rx={}:ry={}",
            f(*left),
            f(*top),
            f(*rx),
            f(*ry)
        ),
        OcclusionShape::Polygon { points } => {
            let left = points.iter().map(|p| p.0).fold(f32::INFINITY, f32::min);
            let top = points.iter().map(|p| p.1).fold(f32::INFINITY, f32::min);
            let (left, top) = if points.is_empty() {
                (0.0, 0.0)
            } else {
                (left, top)
            };
            let pts: Vec<String> = points
                .iter()
                .map(|(x, y)| format!("{},{}", f(*x), f(*y)))
                .collect();
            format!(
                "polygon:left={}:top={}:points={}",
                f(left),
                f(top),
                pts.join(" ")
            )
        }
        OcclusionShape::Text {
            left,
            top,
            text,
            scale,
        } => format!(
            "text:left={}:top={}:text={}:scale={}",
            f(*left),
            f(*top),
            escape_value(text),
            f(*scale)
        ),
    }
}

/// The Occlusion field text for `occlusions`.
pub(crate) fn occlusions_to_text(occlusions: &[Occlusion], occlude_inactive: bool) -> String {
    let oi = if occlude_inactive { ":oi=1" } else { "" };
    let mut parts = Vec::new();
    for occlusion in occlusions {
        for shape in &occlusion.shapes {
            parts.push(format!(
                "{{{{c{}::image-occlusion:{}{oi}}}}}<br>",
                occlusion.ordinal,
                shape_text(shape)
            ));
        }
    }
    parts.concat()
}

fn number(shape: &ImageClozeShape, name: &str) -> f32 {
    shape
        .properties
        .iter()
        .find(|(n, _)| n == name)
        .and_then(|(_, v)| v.parse().ok())
        .unwrap_or(0.0)
}

fn string<'a>(shape: &'a ImageClozeShape, name: &str) -> &'a str {
    shape
        .properties
        .iter()
        .find(|(n, _)| n == name)
        .map_or("", |(_, v)| v.as_str())
}

/// A parsed cloze shape as an editor shape; `None` for unknown shape kinds.
pub(crate) fn shape_from_cloze(shape: &ImageClozeShape) -> Option<OcclusionShape> {
    let n = |name| number(shape, name);
    Some(match shape.shape.as_str() {
        "rect" => OcclusionShape::Rect {
            left: n("left"),
            top: n("top"),
            width: n("width"),
            height: n("height"),
        },
        "ellipse" => OcclusionShape::Ellipse {
            left: n("left"),
            top: n("top"),
            rx: n("rx"),
            ry: n("ry"),
        },
        "polygon" => OcclusionShape::Polygon {
            points: string(shape, "points")
                .split(' ')
                .filter_map(|pair| {
                    let (x, y) = pair.split_once(',')?;
                    Some((x.parse().ok()?, y.parse().ok()?))
                })
                .collect(),
        },
        "text" => OcclusionShape::Text {
            left: n("left"),
            top: n("top"),
            text: string(shape, "text").to_owned(),
            scale: n("scale"),
        },
        _ => return None,
    })
}
