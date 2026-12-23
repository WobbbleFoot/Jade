//! Shapes ↔ occlusion cloze text (ANALYSIS §19). Port of the writer in Anki's
//! ts/routes/image-occlusion (`exportShapesToClozeDeletions`, `floatToDisplay`); the reader is
//! `cloze::image::parse_image_cloze`.
//!
//! Each shape becomes `{{cN::image-occlusion:<shape>:<name>=<value>…[:oi=1]}}<br>`: the `<br>` is a
//! terminator after every shape, including the last (verified against the 26.09.4 editor bundle,
//! PARITY-IO). Numbers are written with 4 decimals and leading/trailing zeros trimmed
//! (`0.5` → `.5`, `0` → `.0000`). Property order:
//! rect `left top width height`; ellipse `left top rx ry`; polygon `left top points`
//! (`x,y x,y …`, left/top = bounding-box corner); text `left top text scale`. An ellipse's left/top
//! are its box's corner too, never its centre.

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

/// `:name=value` with the value escaped, as the editor's `k()` does.
fn prop(out: &mut String, name: &str, value: &str) {
    out.push(':');
    out.push_str(name);
    out.push('=');
    out.push_str(&escape_value(value));
}

fn base(out: &mut String, left: f32, top: f32, angle: &Option<String>) {
    prop(out, "left", &float_to_display(left));
    prop(out, "top", &float_to_display(top));
    if let Some(angle) = angle {
        prop(out, "angle", angle);
    }
}

fn fill_prop(out: &mut String, fill: &Option<String>) {
    if let Some(fill) = fill {
        prop(out, "fill", fill);
    }
}

/// Properties in the editor's `toDataForCloze` order: left, top, [angle], shape-specific, [fill].
fn shape_text(shape: &OcclusionShape) -> String {
    let f = float_to_display;
    let mut out = String::new();
    let kind = match shape {
        OcclusionShape::Rect {
            left,
            top,
            width,
            height,
            angle,
            fill,
        } => {
            base(&mut out, *left, *top, angle);
            prop(&mut out, "width", &f(*width));
            prop(&mut out, "height", &f(*height));
            fill_prop(&mut out, fill);
            "rect"
        }
        OcclusionShape::Ellipse {
            left,
            top,
            rx,
            ry,
            angle,
            fill,
        } => {
            base(&mut out, *left, *top, angle);
            prop(&mut out, "rx", &f(*rx));
            prop(&mut out, "ry", &f(*ry));
            fill_prop(&mut out, fill);
            "ellipse"
        }
        OcclusionShape::Polygon {
            points,
            angle,
            fill,
        } => {
            let (left, top) = if points.is_empty() {
                (0.0, 0.0)
            } else {
                corner(points)
            };
            base(&mut out, left, top, angle);
            let pts: Vec<String> = points
                .iter()
                .map(|(x, y)| format!("{},{}", f(*x), f(*y)))
                .collect();
            prop(&mut out, "points", &pts.join(" "));
            fill_prop(&mut out, fill);
            "polygon"
        }
        OcclusionShape::Text {
            left,
            top,
            text,
            scale,
            angle,
            fs,
            fill,
        } => {
            base(&mut out, *left, *top, angle);
            prop(&mut out, "text", text);
            prop(&mut out, "scale", &f(*scale));
            if let Some(fs) = fs {
                prop(&mut out, "fs", &f(*fs));
            }
            fill_prop(&mut out, fill);
            "text"
        }
    };
    format!("{kind}{out}")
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

/// The top-left corner of the box around `points` (infinite for none).
fn corner(points: &[(f32, f32)]) -> (f32, f32) {
    (
        points.iter().map(|p| p.0).fold(f32::INFINITY, f32::min),
        points.iter().map(|p| p.1).fold(f32::INFINITY, f32::min),
    )
}

/// The points moved to the shape's own left/top, where Anki draws them (review.ts
/// `getPolygonOffset`): moving a group in Anki updates left/top and leaves the points stale.
/// Moved points get the 4 decimals they are written with, so a save changes nothing more.
fn placed_points(points: Vec<(f32, f32)>, left: f32, top: f32) -> Vec<(f32, f32)> {
    let (x0, y0) = corner(&points);
    if (x0, y0) == (left, top) {
        return points;
    }
    let shift = |v: f32, from: f32, to: f32| ((v - from + to) * 10_000.0).round() / 10_000.0;
    points
        .iter()
        .map(|&(x, y)| (shift(x, x0, left), shift(y, y0, top)))
        .collect()
}

/// A parsed cloze shape as an editor shape; `None` for unknown shape kinds.
pub(crate) fn shape_from_cloze(shape: &ImageClozeShape) -> Option<OcclusionShape> {
    let n = |name| number(shape, name);
    let opt = |name: &str| {
        shape
            .properties
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    };
    Some(match shape.shape.as_str() {
        "rect" => OcclusionShape::Rect {
            left: n("left"),
            top: n("top"),
            width: n("width"),
            height: n("height"),
            angle: opt("angle"),
            fill: opt("fill"),
        },
        "ellipse" => OcclusionShape::Ellipse {
            left: n("left"),
            top: n("top"),
            rx: n("rx"),
            ry: n("ry"),
            angle: opt("angle"),
            fill: opt("fill"),
        },
        "polygon" => OcclusionShape::Polygon {
            points: placed_points(
                string(shape, "points")
                    .split(' ')
                    .filter_map(|pair| {
                        let (x, y) = pair.split_once(',')?;
                        Some((x.parse().ok()?, y.parse().ok()?))
                    })
                    .collect(),
                n("left"),
                n("top"),
            ),
            angle: opt("angle"),
            fill: opt("fill"),
        },
        "text" => OcclusionShape::Text {
            left: n("left"),
            top: n("top"),
            text: string(shape, "text").to_owned(),
            scale: n("scale"),
            angle: opt("angle"),
            fs: opt("fs").and_then(|v| v.parse().ok()),
            fill: opt("fill"),
        },
        _ => return None,
    })
}
