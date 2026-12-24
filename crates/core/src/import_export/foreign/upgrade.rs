//! What Anki's upgrade of an old collection changes besides the table layout (OLD-PACKAGES):
//! names made unique, which schema 11 doesn't ask for, and scheduler v1 turned into v2.

use std::collections::{HashMap, HashSet};

use unicase::UniCase;

use super::ImportSet;
use crate::cards::{Card, CardQueue, CardType};
use crate::decks::{DeckKind, NativeDeckName};
use crate::ids::{DeckConfigId, DeckId, Usn};
use crate::import_export::ImportFixKind;
use crate::limits::{MAX_NAME_MARKS as MAX_MARKS, cut_name};
use crate::notetype::Notetype;
use crate::revlog::RevlogReviewKind;
use crate::template::ParsedTemplate;

/// Names taken so far, compared as the database does (unicase).
#[derive(Default)]
struct TakenNames {
    taken: HashSet<UniCase<String>>,
    clashes: HashMap<UniCase<String>, usize>,
}

impl TakenNames {
    /// Takes `name`, with `mark` appended until it is free. True if it had to change.
    fn claim(&mut self, name: &mut String, mark: &str) -> bool {
        let key = UniCase::new(name.clone());
        if self.taken.insert(key.clone()) {
            return false;
        }
        let clashes = self.clashes.entry(key).or_default();
        loop {
            *clashes += 1;
            let candidate = if *clashes <= MAX_MARKS {
                format!("{name}{}", mark.repeat(*clashes))
            } else {
                format!("{name}{mark}{clashes}")
            };
            if self.taken.insert(UniCase::new(candidate.clone())) {
                *name = candidate;
                return true;
            }
        }
    }
}

fn make_unique<'a>(names: impl Iterator<Item = &'a mut String>, mark: &str) {
    let mut taken = TakenNames::default();
    for name in names {
        taken.claim(name, mark);
    }
}

/// Shortens `name` if it is too long. True if it was.
fn cut(name: &mut String) -> bool {
    let cut = cut_name(name);
    let changed = cut.is_some();
    if let Some(cut) = cut {
        *name = cut;
    }
    changed
}

/// Shortens the note type's name, its fields' and its templates', and the fields' in the templates
/// too, so the cards still render. Returns how many names that were.
fn cut_notetype_names(nt: &mut Notetype) -> u32 {
    let mut count = u32::from(cut(&mut nt.name));
    for template in &mut nt.templates {
        count += u32::from(cut(&mut template.name));
    }
    let mut fields = HashMap::new();
    for field in &mut nt.fields {
        if let Some(short) = cut_name(&field.name) {
            fields.insert(
                std::mem::replace(&mut field.name, short.clone()),
                Some(short),
            );
            count += 1;
        }
    }
    if !fields.is_empty() {
        for template in &mut nt.templates {
            let config = &mut template.config;
            for text in [
                &mut config.q_format,
                &mut config.a_format,
                &mut config.q_format_browser,
                &mut config.a_format_browser,
            ] {
                // A side that doesn't parse shows its error, as before.
                if let Ok(mut parsed) = ParsedTemplate::from_text(text) {
                    parsed.rename_and_remove_fields(&fields);
                    *text = parsed.template_to_string();
                }
            }
        }
    }
    count
}

impl ImportSet {
    /// Shortens every name past `limits::MAX_NAME_CHARS` (NAME-CAP), before names are made unique.
    /// A shortened row is a local change; its mtime stays the package's, which decides what an
    /// import updates.
    pub(super) fn cut_long_names(&mut self) {
        let mut count = 0u32;
        for nt in &mut self.notetypes {
            let cut = cut_notetype_names(nt);
            if cut > 0 {
                nt.usn = Usn::PENDING;
                count = count.saturating_add(cut);
            }
        }
        for deck in &mut self.decks {
            if cut(&mut deck.name) {
                // Its levels are limited here too, or the import would count it twice.
                if let Ok(name) = NativeDeckName::from_human_name(&deck.name) {
                    deck.name = name.limit_levels().human_name();
                }
                deck.usn = Usn::PENDING;
                count = count.saturating_add(1);
            }
        }
        for preset in &mut self.presets {
            if cut(&mut preset.name) {
                preset.usn = Usn::PENDING;
                count = count.saturating_add(1);
            }
        }
        self.add_fix(ImportFixKind::NameShortened, count);
    }

    /// [`Self::cut_long_names`] for the tags of the notes and the tag list. Each is counted once.
    pub(super) fn cut_long_tags(&mut self) {
        let mut seen = HashSet::new();
        for note in &mut self.notes {
            for tag in &mut note.tags {
                if cut(tag) {
                    note.usn = Usn::PENDING;
                    seen.insert(tag.clone());
                }
            }
        }
        for (tag, usn, ..) in &mut self.extras.tags {
            if cut(tag) {
                *usn = i64::from(Usn::PENDING.0);
                seen.insert(tag.clone());
            }
        }
        let count = u32::try_from(seen.len()).unwrap_or(u32::MAX);
        self.add_fix(ImportFixKind::NameShortened, count);
    }

    /// Makes names unique as Anki's schema 15 upgrade does: templates and fields of a note type
    /// with `+` (`notetype/mod.rs:271-297`), note types with `_` (`storage/notetype/mod.rs:
    /// 358-367`), decks with `_`, a deck without a name being "blank" (`storage/deck/mod.rs:
    /// 377-401`, `decks/name.rs:194-207`). Anki takes them in random order, Jade by id. Deck
    /// names are compared as Jade stores them (A-Q20), so this also runs on schema 18, where
    /// nothing else clashes.
    pub(super) fn make_names_unique(&mut self) {
        for nt in &mut self.notetypes {
            make_unique(nt.templates.iter_mut().map(|t| &mut t.name), "+");
            make_unique(nt.fields.iter_mut().map(|f| &mut f.name), "+");
        }
        make_unique(self.notetypes.iter_mut().map(|nt| &mut nt.name), "_");
        let mut taken = TakenNames::default();
        let mut renamed = 0;
        for deck in &mut self.decks {
            let (mut name, blank) = match NativeDeckName::from_human_name(&deck.name) {
                Ok(name) => (name, false),
                Err(_) => (NativeDeckName("blank".into()), true),
            };
            if taken.claim(&mut name.0, "_") || blank {
                deck.name = name.human_name();
                deck.usn = Usn::PENDING;
                renamed += 1;
            }
        }
        self.add_fix(ImportFixKind::DeckNameNormalized, renamed);
    }

    /// Anki `upgrade_to_v2_scheduler` (`scheduler/upgrade.rs`): answers of learning and
    /// relearning cards move from three buttons to four (`storage/revlog/v2_upgrade.sql`),
    /// relearning cards get their own type, and cards in filtered decks the queue v2 keeps them
    /// in. Does nothing on v2. `sched_v1` stays set: the caller still has the config to update.
    pub(crate) fn upgrade_to_v2_scheduler(&mut self) {
        if !self.sched_v1 {
            return;
        }
        for entry in &mut self.revlog {
            let learning = matches!(
                entry.review_kind,
                RevlogReviewKind::Learning | RevlogReviewKind::Relearning
            );
            if learning && matches!(entry.button_chosen, 2 | 3) {
                entry.button_chosen += 1;
            }
        }
        let decks: HashMap<DeckId, &DeckKind> =
            self.decks.iter().map(|d| (d.id, &d.kind)).collect();
        // Learning and relearning steps per preset.
        let steps: HashMap<DeckConfigId, (usize, usize)> = self
            .presets
            .iter()
            .map(|p| {
                let inner = &p.inner;
                (p.id, (inner.learn_steps.len(), inner.relearn_steps.len()))
            })
            .collect();
        for card in &mut self.cards {
            let filtered = match decks.get(&card.deck_id) {
                Some(DeckKind::Filtered(deck)) if card.original_deck_id.0 != 0 => {
                    let step_cap = self.custom_steps.contains(&card.deck_id).then(|| {
                        let preset = match decks.get(&card.original_deck_id) {
                            Some(DeckKind::Normal(home)) => home.config_id,
                            _ => DeckConfigId::DEFAULT,
                        };
                        let (learn, relearn) = steps.get(&preset).copied().unwrap_or_default();
                        let cap = if card.ctype == CardType::Review {
                            relearn
                        } else {
                            learn
                        };
                        u32::try_from(cap).unwrap_or(u32::MAX)
                    });
                    Some(V1Filtered {
                        reschedule: deck.reschedule,
                        step_cap,
                    })
                }
                _ => None,
            };
            upgrade_card(card, filtered);
        }
    }
}

/// What the upgrade needs of a card's filtered deck.
struct V1Filtered {
    reschedule: bool,
    /// The home deck's step count, when the filtered deck had its own steps.
    step_cap: Option<u32>,
}

/// Anki `Card::upgrade_to_v2` (`scheduler/upgrade.rs:22-60`).
fn upgrade_card(card: &mut Card, filtered: Option<V1Filtered>) {
    if card.ctype == CardType::Review
        && matches!(card.queue, CardQueue::Learn | CardQueue::DayLearn)
    {
        card.ctype = CardType::Relearn;
    }
    let Some(filtered) = filtered else {
        return;
    };
    if let Some(cap) = filtered.step_cap {
        card.remaining_steps = card.remaining_steps.min(cap);
    }
    if filtered.reschedule {
        // Only new cards belong in the new queue.
        if card.queue == CardQueue::New && card.ctype != CardType::New {
            card.restore_queue_from_type();
        }
        return;
    }
    // Previewed cards start in the review queue; learning cards become new now, so that leaving
    // the deck resets them.
    if card.queue == CardQueue::New {
        card.queue = CardQueue::Review;
    }
    if card.ctype == CardType::Learn {
        card.queue = CardQueue::PreviewRepeat;
        card.ctype = CardType::New;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_stored_thousands_of_times_stays_short_and_unique() {
        let mut names = vec!["Field".to_owned(), "field+".to_owned()];
        names.extend(std::iter::repeat_n("FIELD".to_owned(), 5000));
        make_unique(names.iter_mut(), "+");
        assert_eq!(names[..4], ["Field", "field+", "FIELD++", "FIELD+++"]);
        assert!(names.iter().all(|n| n.len() <= "FIELD".len() + MAX_MARKS));
        let unique: HashSet<_> = names.iter().map(|n| UniCase::new(n.as_str())).collect();
        assert_eq!(unique.len(), names.len());
    }
}
