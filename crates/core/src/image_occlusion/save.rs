//! Saving edited masks into the Occlusion field as it is stored now (IO-KEEP). Only what differs
//! between the note the editor read (`base`) and the one it sends is changed; every other byte
//! stays, also of a shape that was edited: its own `oi`, properties the editor doesn't know.

use std::collections::{BTreeMap, BTreeSet};

use super::format::{prop, properties, shape_from_cloze, shape_text};
use super::{ImageOcclusionNote, OcclusionShape, RawShape};
use crate::cloze::image::{StoredShape, parse_image_cloze, parse_property, stored_shapes};

/// A shape under one of its ordinals.
type Item<'a> = (u16, &'a OcclusionShape);

fn items(note: &ImageOcclusionNote) -> impl Iterator<Item = Item<'_>> {
    note.occlusions
        .iter()
        .flat_map(|o| o.shapes.iter().map(|shape| (o.ordinal, shape)))
}

/// What becomes of a stored shape under one of its ordinals.
#[derive(Clone, Copy)]
enum Fate<'a> {
    /// Nothing known about it here: another window's, or changed there.
    Open,
    /// The editor had it and left it alone.
    Stays,
    Goes,
    /// Edited; `true` if also moved to another ordinal.
    Becomes(Item<'a>, bool),
}

/// The Occlusion field with the edits between `base` and `note`; `None` if there are none.
///
/// Both sides of a change count: a shape another window added or changed stays, and one edited
/// here that isn't in the field any more is added. So a shape that was really moved on both sides is
/// there twice, and one moved there and deleted here stays: which place is meant, no one knows.
pub(super) fn save_occlusions(
    field: &str,
    base: &ImageOcclusionNote,
    note: &ImageOcclusionNote,
) -> Option<String> {
    let mode = (note.occlude_inactive != base.occlude_inactive).then_some(note.occlude_inactive);
    let Diff {
        kept,
        edits,
        mut added,
    } = diff(base, note);
    if edits.is_empty() && added.is_empty() && mode.is_none() {
        return None;
    }
    let stored = stored_shapes(field);
    let read: Vec<Option<OcclusionShape>> = stored
        .iter()
        .map(|s| shape_from_cloze(&parse_image_cloze(s.raw)?))
        .collect();
    let plain: Vec<String> = stored.iter().map(|s| with_oi(s.raw, false)).collect();
    let mut fates: Vec<Vec<Fate>> = stored
        .iter()
        .map(|s| vec![Fate::Open; s.ordinals.len()])
        .collect();
    // Those left alone first, so that an edit of a shape doesn't take one that looks like it.
    for (ordinal, shape) in kept {
        let raw = text_of(shape);
        claim(&stored, &mut fates, Some(ordinal), Fate::Stays, &|i| {
            stored[i].raw == raw
        });
    }
    // The text may have changed since the editor read it: `oi` by the mode, a number's spelling, the
    // ordinal. The closest one is taken, all edits at one level before the next.
    let mut open: Vec<_> = edits
        .into_iter()
        .map(|((ordinal, old), new)| {
            let raw = text_of(old);
            let fate = new.map_or(Fate::Goes, |new| Fate::Becomes(new, new.0 != ordinal));
            (ordinal, old, with_oi(&raw, false), raw, fate)
        })
        .collect();
    for level in 0..4 {
        open.retain(|(ordinal, old, without_oi, raw, fate)| {
            let same = |i: usize| match level {
                0 | 3 => stored[i].raw == *raw,
                1 => plain[i] == *without_oi,
                _ => read[i].as_ref() == Some(*old),
            };
            let ordinal = (level < 3).then_some(*ordinal);
            !claim(&stored, &mut fates, ordinal, *fate, &same)
        });
    }
    for (.., fate) in open {
        if let Fate::Becomes(new @ (ordinal, shape), _) = fate {
            // The other window may have made the same change.
            let same = |i: usize| read[i].as_ref() == Some(shape);
            if !claim(&stored, &mut fates, Some(ordinal), Fate::Stays, &same) {
                added.push(new);
            }
        }
    }
    let renumbered = renumbered(base, note, &stored);
    let number = |ordinal: u16| renumbered.get(&ordinal).copied().unwrap_or(ordinal);

    let mut out = String::with_capacity(field.len());
    let mut end = 0;
    for (shape, fates) in stored.iter().zip(&fates) {
        out.push_str(&field[end..shape.range.start]);
        end = shape.range.end;
        let known = || parse_image_cloze(shape.raw).is_some_and(|s| shape_from_cloze(&s).is_some());
        let raw = match mode {
            Some(on) if known() => with_oi(shape.raw, on),
            _ => shape.raw.to_owned(),
        };
        let stay: Vec<u16> = shape
            .ordinals
            .iter()
            .zip(fates)
            .filter_map(|(&o, fate)| matches!(fate, Fate::Open | Fate::Stays).then_some(o))
            .collect();
        if stay.len() == shape.ordinals.len() && raw == shape.raw {
            out.push_str(&field[shape.range.clone()]);
            continue;
        }
        let mut parts = Vec::new();
        if !stay.is_empty() {
            let ordinals: Vec<String> = stay.iter().map(u16::to_string).collect();
            parts.push(cloze(&ordinals.join(","), &raw));
        }
        for (&at, fate) in shape.ordinals.iter().zip(fates) {
            if let Fate::Becomes((ordinal, edited), regrouped) = fate {
                // On the text as it is stored now, whose `oi` it keeps.
                let mut edited = (*edited).clone();
                *edited.raw_mut() = RawShape(Some(shape.raw.to_owned()));
                let ordinal = if *regrouped { number(*ordinal) } else { at };
                parts.push(written((ordinal, &edited), note, mode));
            }
        }
        out.push_str(&parts.join("<br>"));
        if parts.is_empty() && field[end..].starts_with("<br>") {
            end += "<br>".len();
        }
    }
    out.push_str(&field[end..]);
    if !added.is_empty() && !out.is_empty() && !out.ends_with("<br>") {
        out.push_str("<br>");
    }
    for (ordinal, shape) in added {
        out.push_str(&written((number(ordinal), shape), note, mode));
        out.push_str("<br>");
    }
    Some(out)
}

/// Gives the first open stored shape that `matches` (under `ordinal`, if one is asked for) its fate.
fn claim<'a>(
    stored: &[StoredShape],
    fates: &mut [Vec<Fate<'a>>],
    ordinal: Option<u16>,
    fate: Fate<'a>,
    matches: &dyn Fn(usize) -> bool,
) -> bool {
    for (i, shape) in stored.iter().enumerate() {
        let slot = shape.ordinals.iter().zip(&mut fates[i]).find(|(o, slot)| {
            ordinal.is_none_or(|ordinal| ordinal == **o) && matches!(slot, Fate::Open)
        });
        if let Some((_, slot)) = slot
            && matches(i)
        {
            *slot = fate;
            return true;
        }
    }
    false
}

/// The new groups of `note` whose number another window has used meanwhile, with a free one: two
/// groups with one number would share a card.
fn renumbered(
    base: &ImageOcclusionNote,
    note: &ImageOcclusionNote,
    stored: &[StoredShape],
) -> BTreeMap<u16, u16> {
    let ordinals = |note: &ImageOcclusionNote| -> BTreeSet<u16> {
        note.occlusions.iter().map(|o| o.ordinal).collect()
    };
    let used: BTreeSet<u16> = stored.iter().flat_map(|s| &s.ordinals).copied().collect();
    let (before, now) = (ordinals(base), ordinals(note));
    let highest = used.last().max(now.last()).copied().unwrap_or(0);
    // c0 is no card: labels share it.
    now.iter()
        .filter(|&o| *o != 0 && used.contains(o) && !before.contains(o))
        .zip(highest.saturating_add(1)..=u16::MAX)
        .map(|(&taken, free)| (taken, free))
        .collect()
}

/// What an editor did to the shapes of a note.
struct Diff<'a> {
    kept: Vec<Item<'a>>,
    /// A shape of the base and what became of it; `None`: deleted.
    edits: Vec<(Item<'a>, Option<Item<'a>>)>,
    added: Vec<Item<'a>>,
}

fn diff<'a>(base: &'a ImageOcclusionNote, note: &'a ImageOcclusionNote) -> Diff<'a> {
    let mut before: Vec<Option<Item>> = items(base).map(Some).collect();
    let mut take = |matches: &dyn Fn(Item) -> bool| {
        before
            .iter_mut()
            .find(|b| b.is_some_and(matches))
            .and_then(Option::take)
    };
    let same_raw = |a: &OcclusionShape, b: &OcclusionShape| a.raw().is_none() || a.raw() == b.raw();
    let (mut kept, mut changed) = (Vec::new(), Vec::new());
    for item @ (ordinal, shape) in items(note) {
        match take(&|(o, old)| o == ordinal && old == shape && same_raw(shape, old)) {
            Some(old) => kept.push(old),
            None => changed.push(item),
        }
    }
    let (mut edits, mut added) = (Vec::new(), Vec::new());
    for item @ (ordinal, shape) in changed {
        let from = |old: &OcclusionShape| shape.raw().is_some() && shape.raw() == old.raw();
        match take(&|(o, old)| o == ordinal && from(old)).or_else(|| take(&|(_, old)| from(old))) {
            Some(old) => edits.push((old, Some(item))),
            None => added.push(item),
        }
    }
    edits.extend(before.into_iter().flatten().map(|old| (old, None)));
    Diff { kept, edits, added }
}

fn cloze(ordinals: &str, raw: &str) -> String {
    format!("{{{{c{ordinals}::image-occlusion:{raw}}}}}")
}

/// An edited or new shape as it is stored. An edited one keeps its own `oi` unless the note's mode
/// was changed; a new one gets the mode's.
fn written((ordinal, shape): Item, note: &ImageOcclusionNote, mode: Option<bool>) -> String {
    let mode = mode.or(stored_text(shape)
        .is_none()
        .then_some(note.occlude_inactive));
    let raw = text_of(shape);
    cloze(
        &ordinal.to_string(),
        &mode.map_or_else(|| raw.clone(), |on| with_oi(&raw, on)),
    )
}

/// The parts of a stored shape: its kind, each property (name, as stored) and what follows the
/// first one that can't be read.
fn split(raw: &str) -> (&str, Vec<(&str, &str)>, &str) {
    let kind = raw.split_once(':').map_or(raw, |(kind, _)| kind);
    let mut rest = &raw[kind.len()..];
    let mut parts = Vec::new();
    while let Some((next, name, _)) = parse_property(rest) {
        parts.push((name, &rest[..rest.len() - next.len()]));
        rest = next;
    }
    (kind, parts, rest)
}

/// `parts` with `added` behind them, but before what can't be read and before an empty last value
/// (`:fill=`), behind which nothing would be read either.
fn joined(kind: &str, mut parts: Vec<String>, added: String, rest: &str) -> String {
    let empty = parts.last().is_some_and(|part| part.ends_with('='));
    parts.insert(parts.len() - usize::from(empty), added);
    format!("{kind}{}{rest}", parts.concat())
}

fn with_oi(raw: &str, on: bool) -> String {
    let (kind, parts, rest) = split(raw);
    if on && parts.iter().any(|&(_, part)| part == ":oi=1") {
        return raw.to_owned();
    }
    let kept = parts.iter().filter(|(name, _)| *name != "oi");
    let kept = kept.map(|&(_, part)| part.to_owned()).collect();
    joined(kind, kept, if on { ":oi=1" } else { "" }.into(), rest)
}

/// The text `shape` was read from. It comes back from the page, so it counts only if it makes one
/// cloze and nothing more: text that would end the cloze early is never written.
fn stored_text(shape: &OcclusionShape) -> Option<&str> {
    let raw = shape.raw().as_deref()?;
    let text = cloze("1", raw);
    matches!(&stored_shapes(&text)[..], [one] if one.raw == raw && one.range == (0..text.len()))
        .then_some(raw)
}

/// The text of `shape`: the one it was read from, with only the edited properties written anew.
fn text_of(shape: &OcclusionShape) -> String {
    let read = stored_text(shape).and_then(|raw| {
        let old = shape_from_cloze(&parse_image_cloze(raw)?)?;
        Some((raw, old))
    });
    let Some((raw, old)) = read else {
        return shape_text(shape);
    };
    if old == *shape {
        return raw.to_owned();
    }
    let ((old_kind, old), (new_kind, new)) = (properties(&old), properties(shape));
    if old_kind != new_kind {
        return shape_text(shape);
    }
    let value = |of: &[(&str, String)], name: &str| {
        of.iter().find(|(n, _)| *n == name).map(|(_, v)| v.clone())
    };
    let (kind, parts, rest) = split(raw);
    let mut out = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for (name, part) in parts {
        let (before, after) = (value(&old, name), value(&new, name));
        if before == after || seen.contains(&name) {
            out.push(part.to_owned());
        } else if let Some(after) = after {
            out.push(prop(name, &after));
        }
        seen.push(name);
    }
    let added = new
        .iter()
        .filter(|(name, after)| !seen.contains(name) && value(&old, name).as_ref() != Some(after))
        .map(|(name, after)| prop(name, after))
        .collect();
    joined(kind, out, added, rest)
}
