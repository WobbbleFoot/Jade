//! Browser bulk operations (P06.04, ANALYSIS §17).
//!
//! Each public op in `browser/mod.rs` is one `transact` (one undo entry). Flags, suspend/bury,
//! due dates, forget, reposition, note type change and note deletion reuse the existing ops
//! (`set_card_flag`, `bury_or_suspend_cards`, `change_notetype`, `remove_notes`, …).

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};

use regex::{NoExpand, Regex, RegexBuilder};
use unicase::UniCase;

use super::FindReplaceRequest;
use crate::cards::{Card, CardType};
use crate::collection::Collection;
use crate::config::BoolKey;
use crate::deckconfig::DeckConfigInner;
use crate::decks::DeckKind;
use crate::error::{AppError, Result};
use crate::ids::Usn;
use crate::ids::{CardId, DeckId, NoteId};
use crate::limits::check_name_length;
use crate::notes::Note;
use crate::scheduler::answering::remove_from_filtered_deck_restoring_queue;
use crate::scheduler::fsrs::model::Fsrs;
use crate::scheduler::states::steps::remaining_after_change;
use crate::tags::tag_matches_prefix;

/// The tag toggled by "Toggle Mark".
pub(crate) const MARKED_TAG: &str = "marked";

/// Builds the find regex: literal text is escaped; `match_case = false` adds `(?i)`.
/// An empty search matches the whole value (Anki `find_and_replace`).
pub(crate) fn find_regex(search: &str, regex: bool, match_case: bool) -> Result<Regex> {
    let pattern = if search.is_empty() {
        "^(.*)$".to_owned()
    } else if regex {
        search.to_owned()
    } else {
        regex::escape(search)
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!match_case)
        .build()
        .map_err(|err| AppError::invalid_input(format!("invalid regex: {err}")))
}

/// Replaces every match; `$1` / `${name}` expand only in regex mode.
fn replace_all(re: &Regex, text: &str, replacement: &str, regex: bool) -> String {
    if regex {
        re.replace_all(text, replacement).into_owned()
    } else {
        re.replace_all(text, NoExpand(replacement)).into_owned()
    }
}

/// Space-separated tag patterns (`*` wildcard) matching a tag or its `::` children,
/// ignoring case (Anki `TagMatcher`).
fn tag_matcher(patterns: &str) -> Result<Option<Regex>> {
    let parts: Vec<String> = patterns
        .split_whitespace()
        .map(|p| regex::escape(p).replace(r"\*", ".*"))
        .collect();
    if parts.is_empty() {
        return Ok(None);
    }
    let pattern = format!("^(?:{})(?:::.*)?$", parts.join("|"));
    RegexBuilder::new(&pattern)
        .case_insensitive(true)
        .build()
        .map(Some)
        .map_err(|err| AppError::invalid_input(format!("invalid tag: {err}")))
}

/// Unique ids, first occurrence order.
fn unique<T: Copy + Eq + std::hash::Hash>(ids: &[T]) -> Vec<T> {
    let mut seen = HashSet::new();
    ids.iter().copied().filter(|id| seen.insert(*id)).collect()
}

impl Collection {
    /// Change Deck, as Anki `Collection::set_deck` (card/mod.rs:370-424): the steps left on a
    /// (re)learning card follow the new preset, and FSRS data worked out with the old one is
    /// replaced. Anki then also fills in cards of the target deck that had no state; here only the
    /// moved ones, since the others get theirs when answered.
    pub(crate) fn set_deck_inner(&mut self, card_ids: &[CardId], deck_id: DeckId) -> Result<u32> {
        let deck = self
            .get_deck(deck_id)?
            .ok_or_else(|| AppError::not_found(format!("deck {deck_id} not found")))?;
        if deck.is_filtered() {
            return Err(AppError::invalid_input(
                "cards can't be moved into a filtered deck",
            ));
        }
        let now = self.now_secs();
        let config = self.config_for_deck(deck_id)?.inner;
        let fsrs = if self.get_bool(BoolKey::Fsrs)? {
            Some(Fsrs::new(Fsrs::preset_params(&config))?)
        } else {
            None
        };
        let retention = match &deck.kind {
            DeckKind::Normal(n) => n.desired_retention,
            DeckKind::Filtered(_) => None,
        }
        .unwrap_or(config.desired_retention);
        let mut old_configs: HashMap<DeckId, DeckConfigInner> = HashMap::new();
        let mut count = 0u32;
        for id in unique(card_ids) {
            let Some(mut card) = self.storage.get_card(id)? else {
                continue;
            };
            if card.deck_id == deck_id && card.original_deck_id.0 == 0 {
                continue;
            }
            if matches!(card.ctype, CardType::Learn | CardType::Relearn) {
                let old = match old_configs.entry(card.home_deck_id()) {
                    Entry::Occupied(e) => e.into_mut(),
                    // Anki `deck_config_for_card`: the defaults for a card whose deck is gone.
                    Entry::Vacant(e) => e.insert(match self.get_deck(card.home_deck_id())? {
                        Some(home) => self.config_for_deck(home.id)?.inner,
                        None => DeckConfigInner::default(),
                    }),
                };
                let (old, new) = if card.ctype == CardType::Learn {
                    (&old.learn_steps, &config.learn_steps)
                } else {
                    (&old.relearn_steps, &config.relearn_steps)
                };
                card.remaining_steps = remaining_after_change(card.remaining_steps, old, new);
            }
            // Leaving a filtered deck first restores the home deck, due and queue.
            remove_from_filtered_deck_restoring_queue(&mut card);
            card.deck_id = deck_id;
            card.data.clear_fsrs();
            if let Some(fsrs) = &fsrs {
                self.refresh_fsrs_data(&mut card, &config, fsrs, retention)?;
            }
            touch_card(&mut card, now);
            self.storage.put_card(&card)?;
            count += 1;
        }
        Ok(count)
    }

    /// Rewrites the tags of each note with `rewrite`; writes only changed notes.
    fn rewrite_tags_of_notes(
        &mut self,
        note_ids: &[NoteId],
        mut rewrite: impl FnMut(&mut Collection, &[String]) -> Result<Vec<String>>,
    ) -> Result<u32> {
        let now = self.now_secs();
        let mut count = 0u32;
        for id in unique(note_ids) {
            let Some(mut note) = self.storage.get_note(id)? else {
                continue;
            };
            let new_tags = rewrite(self, &note.tags)?;
            if new_tags == note.tags {
                continue;
            }
            note.tags = new_tags;
            note.mtime = now;
            note.usn = Usn::PENDING;
            self.update_note_only(&note)?;
            count += 1;
        }
        Ok(count)
    }

    pub(crate) fn add_tags_inner(&mut self, note_ids: &[NoteId], tags: &str) -> Result<u32> {
        let tags = self.typed_tags(&[tags.to_owned()], None)?;
        let (to_add, _) = self.canonify_tags(&tags)?;
        if to_add.is_empty() {
            return Ok(0);
        }
        self.rewrite_tags_of_notes(note_ids, |_, existing| {
            let have: HashSet<UniCase<&str>> =
                existing.iter().map(|t| UniCase::new(t.as_str())).collect();
            let mut out = existing.to_vec();
            out.extend(
                to_add
                    .iter()
                    .filter(|t| !have.contains(&UniCase::new(t.as_str())))
                    .cloned(),
            );
            Ok(out)
        })
    }

    pub(crate) fn remove_tags_inner_notes(
        &mut self,
        note_ids: &[NoteId],
        tags: &str,
    ) -> Result<u32> {
        // A shortened name stands for the real one (NAME-CAP), which may be too long for a regex.
        let (mut long, mut patterns) = (Vec::new(), Vec::new());
        for part in tags.split_whitespace() {
            let stored = self.stored_tag_name(part)?;
            if stored == part {
                patterns.push(part);
            } else {
                long.push(stored);
            }
        }
        let matcher = tag_matcher(&patterns.join(" "))?;
        if matcher.is_none() && long.is_empty() {
            return Ok(0);
        }
        let removed = |tag: &str| {
            matcher.as_ref().is_some_and(|m| m.is_match(tag))
                || long.iter().any(|name| tag_matches_prefix(tag, name))
        };
        self.rewrite_tags_of_notes(note_ids, |_, existing| {
            Ok(existing.iter().filter(|t| !removed(t)).cloned().collect())
        })
    }

    pub(crate) fn clear_tags_inner(&mut self, note_ids: &[NoteId]) -> Result<u32> {
        self.rewrite_tags_of_notes(note_ids, |_, _| Ok(Vec::new()))
    }

    pub(crate) fn find_and_replace_tag_inner(
        &mut self,
        note_ids: &[NoteId],
        search: &str,
        replacement: &str,
        regex: bool,
        match_case: bool,
    ) -> Result<u32> {
        let re = find_regex(search, regex, match_case)?;
        self.rewrite_tags_of_notes(note_ids, |col, existing| {
            let replaced: Vec<String> = existing
                .iter()
                .map(|t| replace_all(&re, t, replacement, regex))
                .collect();
            if replaced == existing {
                return Ok(existing.to_vec());
            }
            for (new, old) in replaced.iter().zip(existing) {
                check_name_length(new, Some(old))?;
            }
            // Re-canonify: a tag may have become empty, split or a duplicate.
            Ok(col.canonify_tags(&replaced)?.0)
        })
    }

    pub(crate) fn toggle_mark_inner(&mut self, note_ids: &[NoteId]) -> Result<u32> {
        let mut all_marked = true;
        for &id in note_ids {
            if let Some(note) = self.storage.get_note(id)?
                && !note
                    .tags
                    .iter()
                    .any(|t| UniCase::new(t.as_str()) == UniCase::new(MARKED_TAG))
            {
                all_marked = false;
                break;
            }
        }
        if all_marked {
            self.remove_tags_inner_notes(note_ids, MARKED_TAG)
        } else {
            self.add_tags_inner(note_ids, MARKED_TAG)
        }
    }

    pub(crate) fn find_and_replace_inner(&mut self, request: &FindReplaceRequest) -> Result<u32> {
        let re = find_regex(&request.search, request.regex, request.match_case)?;
        let mut count = 0u32;
        for id in unique(&request.note_ids) {
            let Some(mut note) = self.storage.get_note(id)? else {
                continue;
            };
            let field_idx = match &request.field_name {
                None => None,
                Some(name) => {
                    let Some(nt) = self.get_notetype(note.notetype_id)? else {
                        continue;
                    };
                    match nt.fields.iter().position(|f| &f.name == name) {
                        Some(idx) => Some(idx),
                        // This note type has no such field: nothing to replace.
                        None => continue,
                    }
                }
            };
            if replace_in_fields(
                &mut note,
                field_idx,
                &re,
                &request.replacement,
                request.regex,
            ) {
                // Reuses the note save (normalisation, sfld/csum, card generation); nested in
                // this op, so it adds no extra undo entry.
                self.update_note(&mut note)?;
                count += 1;
            }
        }
        Ok(count)
    }
}

fn replace_in_fields(
    note: &mut Note,
    field_idx: Option<usize>,
    re: &Regex,
    replacement: &str,
    regex: bool,
) -> bool {
    let mut changed = false;
    for (i, field) in note.fields.iter_mut().enumerate() {
        if field_idx.is_some_and(|idx| idx != i) {
            continue;
        }
        let new = replace_all(re, field, replacement, regex);
        if new != *field {
            *field = new;
            changed = true;
        }
    }
    changed
}

fn touch_card(card: &mut Card, now: crate::time::TimestampSecs) {
    card.mtime = now;
    card.usn = Usn::PENDING;
}
