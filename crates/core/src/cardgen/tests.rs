//! Card generation tests (ANALYSIS §11.5 RULE).

use super::*;
use crate::cards::CardQueue;
use crate::config::ConfigKey;
use crate::decks::FilteredDeck;
use crate::ids::{NoteId, NotetypeId};
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, NotetypeConfig, NotetypeKind};
use crate::ops::Op;
use crate::time::FixedClock;

fn col() -> Collection {
    Collection::new_in_memory(FixedClock::at_secs(1_710_000_000)).unwrap()
}

fn notetype(kind: NotetypeKind, fields: &[&str], fronts: &[&str]) -> Notetype {
    Notetype {
        name: "Test".into(),
        config: NotetypeConfig {
            kind,
            ..NotetypeConfig::default()
        },
        fields: fields
            .iter()
            .map(|&name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .collect(),
        templates: fronts
            .iter()
            .enumerate()
            .map(|(i, &front)| CardTemplate {
                name: format!("Card {}", i + 1),
                config: CardTemplateConfig {
                    q_format: front.into(),
                    a_format: "{{FrontSide}}<hr id=answer>".into(),
                    ..CardTemplateConfig::default()
                },
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    }
}

fn basic() -> Notetype {
    notetype(NotetypeKind::Normal, &["Front", "Back"], &["{{Front}}"])
}

fn reversed() -> Notetype {
    notetype(
        NotetypeKind::Normal,
        &["Front", "Back"],
        &["{{Front}}", "{{Back}}"],
    )
}

fn optional_reversed() -> Notetype {
    notetype(
        NotetypeKind::Normal,
        &["Front", "Back", "Add Reverse"],
        &["{{Front}}", "{{#Add Reverse}}{{Back}}{{/Add Reverse}}"],
    )
}

fn cloze() -> Notetype {
    notetype(
        NotetypeKind::Cloze,
        &["Text", "Back Extra"],
        &["{{cloze:Text}}"],
    )
}

fn note(fields: &[&str]) -> Note {
    Note {
        fields: fields.iter().map(|&f| f.to_owned()).collect(),
        ..Note::default()
    }
}

/// Ords `cards_required` returns.
fn ords(nt: &Notetype, note: &Note) -> Vec<u16> {
    col()
        .cards_required(nt, note)
        .unwrap()
        .iter()
        .map(|c| c.ord)
        .collect()
}

fn add_notetype(col: &mut Collection, mut nt: Notetype) -> Notetype {
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt
}

/// Saves `fields` as a note of `nt` and generates its cards into `deck`.
fn add_note(col: &mut Collection, nt: &Notetype, fields: &[&str], deck: DeckId) -> (Note, u32) {
    let mut note = note(fields);
    note.notetype_id = nt.id;
    let added = col
        .transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            col.generate_cards_for_note(&note, deck)
        })
        .unwrap()
        .output;
    (note, added)
}

fn regenerate(col: &mut Collection, note: &Note, deck: DeckId) -> u32 {
    col.transact(Op::UpdateNote, |col| {
        col.storage.put_note(note)?;
        col.generate_cards_for_note(note, deck)
    })
    .unwrap()
    .output
}

fn cards(col: &Collection, id: NoteId) -> Vec<(u16, DeckId, i32)> {
    col.get_cards_of_note(id)
        .unwrap()
        .iter()
        .map(|c| (c.template_idx, c.deck_id, c.due))
        .collect()
}

fn next_pos(col: &Collection) -> Option<u32> {
    col.get_config(ConfigKey::NextNewCardPosition).unwrap()
}

fn add_deck(col: &mut Collection, name: &str) -> DeckId {
    col.add_deck(name).unwrap().output
}

fn make_filtered(col: &mut Collection, name: &str) -> DeckId {
    let id = add_deck(col, name);
    let kind = DeckKind::Filtered(FilteredDeck {
        reschedule: true,
        search_terms: Vec::new(),
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    });
    col.storage
        .db()
        .execute(
            "UPDATE decks SET kind = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&kind).unwrap(), id.0],
        )
        .unwrap();
    id
}

// cards_required
//----------------------------------------

#[test]
fn basic_needs_a_card_when_the_front_field_is_filled() {
    assert_eq!(ords(&basic(), &note(&["q", "a"])), [0]);
    assert_eq!(ords(&basic(), &note(&["", "a"])), Vec::<u16>::new());
    // Anki's emptiness: whitespace and bare <br>/<div> are empty; &nbsp; is not.
    assert_eq!(
        ords(&basic(), &note(&[" <br> <div></div>", "a"])),
        Vec::<u16>::new()
    );
    assert_eq!(ords(&basic(), &note(&["&nbsp;", ""])), [0]);
}

#[test]
fn reversed_and_optional_reversed() {
    assert_eq!(ords(&reversed(), &note(&["q", "a"])), [0, 1]);
    assert_eq!(ords(&reversed(), &note(&["", "a"])), [1]);
    assert_eq!(ords(&optional_reversed(), &note(&["q", "a", ""])), [0]);
    assert_eq!(ords(&optional_reversed(), &note(&["q", "a", "y"])), [0, 1]);
    // The conditional is on, but nothing non-empty is inside it.
    assert_eq!(ords(&optional_reversed(), &note(&["q", "", "y"])), [0]);
}

#[test]
fn front_side_and_literal_text_count_as_empty() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[
            "{{FrontSide}}",
            "Static text {{FrontSide}}",
            "{{Back}}{{FrontSide}}",
        ],
    );
    assert_eq!(ords(&nt, &note(&["q", "a"])), [2]);
}

/// `{{Tags}}` counts as non-empty exactly when the note has tags (Anki 26.09.4
/// rslib/src/notetype/cardgen.rs:120-139 adds `Tags` to the non-empty set only when
/// `!note.tags.is_empty()`). CARDGEN-SPECIAL-FIELDS corrected this expectation from `[1]`,
/// which treated special fields as always empty, to Anki's result.
#[test]
fn tags_conditional_uses_note_fields_only() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front", "Back"],
        &[
            "{{#Tags}}{{Front}}{{/Tags}}",
            "{{^Tags}}{{Back}}{{/Tags}}",
            "{{Tags}}",
        ],
    );
    let mut tagged = note(&["q", "a"]);
    tagged.tags = vec!["tag".into()];
    assert_eq!(ords(&nt, &tagged), [0, 2]);
    assert_eq!(ords(&nt, &note(&["q", "a"])), [1]);
}

/// Anki's cardgen.rs:120-139: every special field except `FrontSide` (and `Tags` on an
/// untagged note) counts as non-empty, so a template that shows only `{{Deck}}`, `{{Card}}`,
/// … makes a card even when every real field is empty. Filters count by key.
#[test]
fn special_fields_count_as_nonempty() {
    let fronts = [
        "{{Card}}",
        "{{CardFlag}}",
        "{{Deck}}",
        "{{Subdeck}}",
        "{{Type}}",
        "{{CardID}}",
        "{{text:Deck}}",
        "{{FrontSide}}",
        "{{Tags}}",
    ];
    let nt = notetype(NotetypeKind::Normal, &["Front"], &fronts);
    assert_eq!(ords(&nt, &note(&[""])), [0, 1, 2, 3, 4, 5, 6]);
}

/// Conditionals on special fields use the same set: `{{#Deck}}` is true and `{{^Deck}}` is
/// skipped (Anki's template.rs:324-358 with `check_negated`).
#[test]
fn special_field_conditionals() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front"],
        &[
            "{{#Deck}}{{Front}}{{/Deck}}",
            "{{^Deck}}{{Front}}{{/Deck}}",
            "{{#FrontSide}}{{Front}}{{/FrontSide}}",
            "{{^FrontSide}}{{Front}}{{/FrontSide}}",
            "{{#Deck}}literal{{/Deck}}",
        ],
    );
    assert_eq!(ords(&nt, &note(&["q"])), [0, 3]);
}

/// A real field named `Deck` shadows the special field (case-sensitive, Anki's
/// cardgen.rs:126-133): when it is empty, `{{Deck}}` is empty; a field named `deck` doesn't
/// shadow it.
#[test]
fn empty_real_field_named_deck_wins() {
    let nt = notetype(NotetypeKind::Normal, &["Front", "Deck"], &["{{Deck}}"]);
    assert_eq!(ords(&nt, &note(&["q", ""])), Vec::<u16>::new());
    assert_eq!(ords(&nt, &note(&["q", "x"])), [0]);
    let lower = notetype(NotetypeKind::Normal, &["Front", "deck"], &["{{Deck}}"]);
    assert_eq!(ords(&lower, &note(&["q", ""])), [0]);
}

/// Cloze note types read cloze numbers only; special fields never make a cloze card.
#[test]
fn cloze_ignores_special_fields() {
    let nt = notetype(
        NotetypeKind::Cloze,
        &["Text", "Back Extra"],
        &["{{cloze:Text}}{{Deck}}{{Card}}"],
    );
    let mut tagged = note(&["no clozes", ""]);
    tagged.tags = vec!["tag".into()];
    assert_eq!(ords(&nt, &tagged), Vec::<u16>::new());
}

/// A real field named like a special field wins (ANALYSIS §12).
#[test]
fn real_field_named_like_a_special_field_counts() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front", "Tags", "FrontSide"],
        &["{{#Tags}}{{Front}}{{/Tags}}", "{{FrontSide}}"],
    );
    assert_eq!(ords(&nt, &note(&["q", "x", "y"])), [0, 1]);
    let mut tagged = note(&["q", "", ""]);
    tagged.tags = vec!["tag".into()];
    assert_eq!(ords(&nt, &tagged), Vec::<u16>::new());
}

/// Q21: the renderer's `c<ord>` pseudo-field is not a field for card generation.
#[test]
fn card_ordinal_pseudo_field_is_not_counted() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front"],
        &["{{#c1}}{{Front}}{{/c1}}", "{{^c2}}{{Front}}{{/c2}}"],
    );
    assert_eq!(ords(&nt, &note(&["q"])), [1]);
}

#[test]
fn broken_template_makes_no_card() {
    let nt = notetype(
        NotetypeKind::Normal,
        &["Front"],
        &["{{#Front}}{{Front}}", "{{Front}}"],
    );
    assert_eq!(ords(&nt, &note(&["q"])), [1]);
}

#[test]
fn template_deck_override_is_reported() {
    let mut nt = reversed();
    nt.templates[1].config.target_deck_id = Some(DeckId(42));
    let required = col().cards_required(&nt, &note(&["q", "a"])).unwrap();
    assert_eq!(
        required,
        [
            CardToGenerate {
                ord: 0,
                target_deck_id: None
            },
            CardToGenerate {
                ord: 1,
                target_deck_id: Some(DeckId(42))
            },
        ]
    );
}

#[test]
fn cloze_makes_one_card_per_number() {
    let text = "{{c1::a}} {{c3::b::hint}} {{c1,2::c}} {{c5::outer {{c4::inner}}}}";
    assert_eq!(ords(&cloze(), &note(&[text, ""])), [0, 1, 2, 3, 4]);
    assert_eq!(ords(&cloze(), &note(&["no clozes", ""])), Vec::<u16>::new());
    // `c0` is not a cloze number.
    assert_eq!(ords(&cloze(), &note(&["{{c0::x}}", ""])), Vec::<u16>::new());
}

/// Every field contributes cloze numbers, not only those the front reads with `cloze:`: Anki's
/// `new_cards_required_cloze` calls `cloze_number_in_fields(note.fields())`
/// (rslib/src/notetype/cardgen.rs:160-181, cloze.rs:482-488). Parity correction
/// (CARDGEN-PARITY-2): this was `cloze_numbers_come_from_cloze_fields_only` expecting `[1]`.
#[test]
fn cloze_numbers_come_from_all_fields() {
    assert_eq!(
        ords(&cloze(), &note(&["{{c2::a}}", "{{c7::not on the front}}"])),
        [1, 6]
    );
    let nt = notetype(
        NotetypeKind::Cloze,
        &["Text", "Extra"],
        &["{{cloze:Text}}{{text:cloze:Extra}}"],
    );
    assert_eq!(ords(&nt, &note(&["{{c2::a}}", "{{c7::b}}"])), [1, 6]);
    // A field the template never mentions counts too.
    let nt = notetype(
        NotetypeKind::Cloze,
        &["Text", "Unused"],
        &["{{cloze:Text}}"],
    );
    assert_eq!(ords(&nt, &note(&["no clozes", "{{c3::x}}"])), [2]);
}

/// Anki caps the card ord at 499 (`cloze_ord.saturating_sub(1).min(499)`, cardgen.rs:170).
/// Anki would add one card per number above 500, all at ord 499 (Check Database later deletes
/// the duplicates); Jade de-duplicates and never writes a duplicate ord (master,
/// CARDGEN-PARITY-2 answer 1; recorded in ANALYSIS §11.5).
#[test]
fn cloze_ord_is_capped_at_499_without_duplicates() {
    let text = "{{c499::a}} {{c500::b}} {{c501::c}} {{c9000::d}}";
    assert_eq!(ords(&cloze(), &note(&[text, ""])), [498, 499]);

    let mut col = col();
    let nt = add_notetype(&mut col, cloze());
    let (note, added) = add_note(&mut col, &nt, &[text, ""], DeckId::DEFAULT);
    assert_eq!(added, 2);
    let ords: Vec<_> = cards(&col, note.id).iter().map(|c| c.0).collect();
    assert_eq!(ords, [498, 499]);
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 0);
}

/// Cloze cards never take the template's deck override: Anki's cloze path sets
/// `did: extracted.deck_id` (cardgen.rs:172-178). Parity correction (CARDGEN-PARITY-2): this was
/// `cloze_cards_use_the_template_override` expecting `Some(DeckId(9))`.
#[test]
fn cloze_cards_ignore_the_template_override() {
    let mut nt = cloze();
    nt.templates[0].config.target_deck_id = Some(DeckId(9));
    let required = col()
        .cards_required(&nt, &note(&["{{c2::a}}", ""]))
        .unwrap();
    assert_eq!(
        required,
        [CardToGenerate {
            ord: 1,
            target_deck_id: None
        }]
    );
}

#[test]
fn cloze_cards_go_to_the_requested_deck_despite_an_override() {
    let mut col = col();
    let chosen = add_deck(&mut col, "Chosen");
    let override_deck = add_deck(&mut col, "Override");
    let mut nt = cloze();
    nt.templates[0].config.target_deck_id = Some(override_deck);
    let nt = add_notetype(&mut col, nt);
    let (note, added) = add_note(&mut col, &nt, &["{{c1::a}} {{c2::b}}", ""], chosen);
    assert_eq!(added, 2);
    assert_eq!(cards(&col, note.id), [(0, chosen, 1), (1, chosen, 1)]);
}

/// The forced card 0 (`ensure_not_empty`) ignores the template deck override: Anki gives it
/// `did: extracted.deck_id` (cardgen.rs:107-114), which is `None` for a note without cards.
#[test]
fn forced_card_zero_ignores_the_template_override() {
    let mut col = col();
    let chosen = add_deck(&mut col, "Chosen");
    let override_deck = add_deck(&mut col, "Override");
    let mut nt = basic();
    nt.templates[0].config.target_deck_id = Some(override_deck);
    let nt = add_notetype(&mut col, nt);
    let (note, added) = add_note(&mut col, &nt, &["", "a"], chosen);
    assert_eq!(added, 1);
    assert_eq!(cards(&col, note.id), [(0, chosen, 1)]);
    // A front that renders still takes the override.
    let (note, _) = add_note(&mut col, &nt, &["q", ""], chosen);
    assert_eq!(cards(&col, note.id), [(0, override_deck, 2)]);
}

/// One `nextPos` per note, taken lazily, and each card applies its own deck's preset insert
/// order to it (Anki `due_for_deck`, cardgen.rs:315-342; `add_generated_cards` :299-313).
#[test]
fn insert_order_follows_each_cards_deck_preset() {
    let mut col = col();
    let random_preset = col
        .add_deck_config(
            "Random",
            Some(crate::deckconfig::DeckConfigInner {
                new_card_insert_order: NewCardInsertOrder::Random,
                ..Default::default()
            }),
        )
        .unwrap()
        .output;
    let random_deck = add_deck(&mut col, "Random");
    let mut deck = col.get_deck(random_deck).unwrap().unwrap();
    match &mut deck.kind {
        DeckKind::Normal(normal) => normal.config_id = random_preset,
        DeckKind::Filtered(_) => panic!("filtered"),
    }
    col.update_deck(deck).unwrap();
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::NextNewCardPosition, &5u32)
    })
    .unwrap();
    let random = i32::try_from(random_position(5)).unwrap();
    assert_ne!(random, 5);

    // Card 1 goes to the Random deck: only it is randomised.
    let mut nt = reversed();
    nt.templates[1].config.target_deck_id = Some(random_deck);
    let nt = add_notetype(&mut col, nt);
    let (note, _) = add_note(&mut col, &nt, &["q", "a"], DeckId::DEFAULT);
    assert_eq!(
        cards(&col, note.id),
        [(0, DeckId::DEFAULT, 5), (1, random_deck, random)]
    );
    assert_eq!(next_pos(&col), Some(6));

    // Card 0 goes to the Random deck: card 1 still gets the plain position.
    let random = i32::try_from(random_position(6)).unwrap();
    let mut nt = reversed();
    nt.name = "Random first".into();
    nt.templates[0].config.target_deck_id = Some(random_deck);
    let nt = add_notetype(&mut col, nt);
    let (note, _) = add_note(&mut col, &nt, &["q", "a"], DeckId::DEFAULT);
    assert_eq!(
        cards(&col, note.id),
        [(0, random_deck, random), (1, DeckId::DEFAULT, 6)]
    );
    assert_eq!(next_pos(&col), Some(7));
}

// generate_cards_for_note
//----------------------------------------

#[test]
fn generated_cards_are_new_and_share_one_position() {
    let mut col = col();
    let nt = add_notetype(&mut col, reversed());
    let deck = add_deck(&mut col, "Spanish");
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::NextNewCardPosition, &7u32)
    })
    .unwrap();
    let (note, added) = add_note(&mut col, &nt, &["q", "a"], deck);
    assert_eq!(added, 2);
    assert_eq!(cards(&col, note.id), [(0, deck, 7), (1, deck, 7)]);
    assert_eq!(next_pos(&col), Some(8));
    for card in col.get_cards_of_note(note.id).unwrap() {
        assert_eq!(card.ctype, CardType::New);
        assert_eq!(card.queue, CardQueue::New);
    }
    let (second, _) = add_note(&mut col, &nt, &["q2", ""], deck);
    assert_eq!(cards(&col, second.id), [(0, deck, 8)]);
}

#[test]
fn existing_ords_are_skipped_and_siblings_follow_existing_cards() {
    let mut col = col();
    let nt = add_notetype(&mut col, optional_reversed());
    let first = add_deck(&mut col, "First");
    let other = add_deck(&mut col, "Other");
    let (mut note, added) = add_note(&mut col, &nt, &["q", "a", ""], first);
    assert_eq!(added, 1);
    assert_eq!(regenerate(&mut col, &note, other), 0);

    note.fields[2] = "y".into();
    assert_eq!(regenerate(&mut col, &note, other), 1);
    // The new sibling joins the existing card's deck and position; nextPos is not consumed.
    assert_eq!(cards(&col, note.id), [(0, first, 1), (1, first, 1)]);
    assert_eq!(next_pos(&col), Some(2));
}

#[test]
fn generation_is_additive() {
    let mut col = col();
    let nt = add_notetype(&mut col, reversed());
    let (mut note, _) = add_note(&mut col, &nt, &["q", "a"], DeckId::DEFAULT);
    note.fields = vec![String::new(), "a".into()];
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 0);
    assert_eq!(cards(&col, note.id).len(), 2);
}

#[test]
fn template_override_wins_and_bad_targets_fall_back_to_default() {
    let mut col = col();
    let chosen = add_deck(&mut col, "Chosen");
    let override_deck = add_deck(&mut col, "Override");
    let filtered = make_filtered(&mut col, "Filtered");

    let mut nt = reversed();
    nt.templates[1].config.target_deck_id = Some(override_deck);
    let nt = add_notetype(&mut col, nt);
    let (note, _) = add_note(&mut col, &nt, &["q", "a"], chosen);
    assert_eq!(
        cards(&col, note.id),
        [(0, chosen, 1), (1, override_deck, 1)]
    );

    let plain = add_notetype(&mut col, basic());
    let (note, _) = add_note(&mut col, &plain, &["q", ""], filtered);
    assert_eq!(cards(&col, note.id), [(0, DeckId::DEFAULT, 2)]);
    let (note, _) = add_note(&mut col, &plain, &["q", ""], DeckId(999));
    assert_eq!(cards(&col, note.id), [(0, DeckId::DEFAULT, 3)]);

    let mut nt = basic();
    nt.name = "Override to filtered".into();
    nt.templates[0].config.target_deck_id = Some(filtered);
    let nt = add_notetype(&mut col, nt);
    let (note, _) = add_note(&mut col, &nt, &["q", ""], chosen);
    assert_eq!(cards(&col, note.id), [(0, DeckId::DEFAULT, 4)]);
}

#[test]
fn multi_cloze_note_gets_a_card_per_number() {
    let mut col = col();
    let nt = add_notetype(&mut col, cloze());
    let (mut note, added) = add_note(&mut col, &nt, &["{{c1::a}} {{c3::b}}", ""], DeckId::DEFAULT);
    assert_eq!(added, 2);
    assert_eq!(
        cards(&col, note.id),
        [(0, DeckId::DEFAULT, 1), (2, DeckId::DEFAULT, 1)]
    );
    note.fields[0] = "{{c1::a}} {{c2::b}}".into();
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 1);
    let ords: Vec<_> = cards(&col, note.id).iter().map(|c| c.0).collect();
    assert_eq!(ords, [0, 1, 2]);
}

/// Anki's `ensure_not_empty`: a note that would get no cards still gets card 0.
#[test]
fn note_without_any_card_gets_card_zero() {
    let mut col = col();
    let nt = add_notetype(&mut col, cloze());
    let (note, added) = add_note(&mut col, &nt, &["no clozes", ""], DeckId::DEFAULT);
    assert_eq!(added, 1);
    assert_eq!(cards(&col, note.id), [(0, DeckId::DEFAULT, 1)]);
    let basic = add_notetype(&mut col, basic());
    let (note, added) = add_note(&mut col, &basic, &["", "a"], DeckId::DEFAULT);
    assert_eq!(added, 1);
    assert_eq!(cards(&col, note.id), [(0, DeckId::DEFAULT, 2)]);
}

/// A `{{Deck}}`-only template makes a card for a note whose real fields leave the other
/// template empty, and Empty Cards keeps it (Anki's emptycards.rs:26-36 uses the same
/// `new_cards_required`). Before CARDGEN-SPECIAL-FIELDS Jade made card 0 instead and Empty
/// Cards offered to delete the `{{Deck}}` card with its note.
#[test]
fn deck_only_template_card_is_generated_and_kept_by_empty_cards() {
    let mut col = col();
    let nt = add_notetype(
        &mut col,
        notetype(
            NotetypeKind::Normal,
            &["Front", "Back"],
            &["{{Back}}", "{{Deck}}"],
        ),
    );
    let (note, added) = add_note(&mut col, &nt, &["q", ""], DeckId::DEFAULT);
    assert_eq!(added, 1);
    let ords: Vec<_> = cards(&col, note.id).iter().map(|c| c.0).collect();
    assert_eq!(ords, [1]);
    assert!(col.empty_cards_report_inner().unwrap().is_empty());
}

#[test]
fn random_insert_order_randomises_the_position() {
    let mut col = col();
    let mut config = col.get_deck_config(DeckConfigId::DEFAULT).unwrap().unwrap();
    config.inner.new_card_insert_order = NewCardInsertOrder::Random;
    col.update_deck_config(config).unwrap();
    col.transact(Op::UpdateConfig, |col| {
        col.set_config(ConfigKey::NextNewCardPosition, &5u32)
    })
    .unwrap();
    let nt = add_notetype(&mut col, reversed());
    let (note, _) = add_note(&mut col, &nt, &["q", "a"], DeckId::DEFAULT);
    let expected = i32::try_from(random_position(5)).unwrap();
    assert_eq!(
        cards(&col, note.id),
        [
            (0, DeckId::DEFAULT, expected),
            (1, DeckId::DEFAULT, expected)
        ]
    );
    assert_eq!(next_pos(&col), Some(6));
}

#[test]
fn random_position_is_deterministic_and_in_range() {
    for highest in [0, 1, 5, 999, 1000, 5000, u32::MAX] {
        let pos = random_position(highest);
        assert_eq!(pos, random_position(highest));
        assert!(pos >= 1 && pos < highest.max(1000), "{highest} -> {pos}");
    }
    assert_ne!(random_position(5), random_position(6));
}

#[test]
fn unsaved_note_or_missing_notetype_is_an_error() {
    let mut col = col();
    let unsaved = note(&["q"]);
    let err = col
        .transact(Op::AddNote, |col| {
            col.generate_cards_for_note(&unsaved, DeckId::DEFAULT)
        })
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::InvalidInput);
    let mut orphan = note(&["q"]);
    orphan.id = NoteId(5);
    orphan.notetype_id = NotetypeId(12345);
    let err = col
        .transact(Op::AddNote, |col| {
            col.generate_cards_for_note(&orphan, DeckId::DEFAULT)
        })
        .unwrap_err();
    assert_eq!(err.kind, crate::error::AppErrorKind::NotFound);
}

// Shared new position: Anki's row order and odue rule (CARDGEN-POSITION-PARITY)
//----------------------------------------

/// Fields A, B, C with one template per field: a note with A and B gets cards 0 and 1.
fn three_templates() -> Notetype {
    notetype(
        NotetypeKind::Normal,
        &["A", "B", "C"],
        &["{{A}}", "{{B}}", "{{C}}"],
    )
}

/// Sets columns of the note's card `ord` directly (states Anki can reach: repositioned cards,
/// imported card ids, cards moved to a filtered deck).
fn set_card(col: &Collection, nid: NoteId, ord: u16, assignments: &str) {
    col.storage
        .db()
        .execute(
            &format!("UPDATE cards SET {assignments} WHERE nid = ?1 AND ord = ?2"),
            rusqlite::params![nid.0, ord],
        )
        .unwrap();
}

/// A note of `three_templates` whose card 1 has a lower id than card 0, card 1 at new position
/// 7 and card 0 at 3. Anki reads a note's cards in card id order (existing_cards.sql has no
/// ORDER BY; the lookup walks ix_cards_nid, whose equal keys go by rowid), so its first new
/// card is card 1.
fn note_with_ids_out_of_ord_order(col: &mut Collection, nt: &Notetype) -> Note {
    let (note, added) = add_note(col, nt, &["a", "b", ""], DeckId::DEFAULT);
    assert_eq!(added, 2);
    set_card(col, note.id, 1, "id = 1, due = 7");
    set_card(col, note.id, 0, "due = 3");
    note
}

#[test]
fn reveals_bug_sibling_takes_position_of_lowest_card_id_not_lowest_ord() {
    let mut col = col();
    let nt = add_notetype(&mut col, three_templates());
    let mut note = note_with_ids_out_of_ord_order(&mut col, &nt);
    let next = next_pos(&col);
    note.fields[2] = "c".into();
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 1);
    assert_eq!(
        cards(&col, note.id),
        [
            (0, DeckId::DEFAULT, 3),
            (1, DeckId::DEFAULT, 7),
            (2, DeckId::DEFAULT, 7)
        ]
    );
    assert_eq!(next_pos(&col), next);
}

#[test]
fn reveals_bug_notetype_query_lists_cards_in_card_id_order() {
    let mut col = col();
    let nt = add_notetype(&mut col, three_templates());
    let note = note_with_ids_out_of_ord_order(&mut col, &nt);
    let grouped = col.existing_cards_for_notetype(nt.id).unwrap();
    assert_eq!(grouped.len(), 1);
    assert_eq!(grouped[0].0, note.id);
    let ords: Vec<u16> = grouped[0].1.iter().map(|c| c.ord).collect();
    assert_eq!(ords, [1, 0]);
}

#[test]
fn reveals_bug_template_change_sibling_takes_position_of_lowest_card_id() {
    let mut col = col();
    let nt = add_notetype(&mut col, three_templates());
    let note = note_with_ids_out_of_ord_order(&mut col, &nt);
    let next = next_pos(&col);
    // Card 3's front now also renders with A, so the note needs it.
    let mut edited = col.get_notetype(nt.id).unwrap().unwrap();
    edited.templates[2].config.q_format = "{{A}}{{C}}".into();
    col.transact(Op::UpdateNotetype, |col| col.update_notetype_inner(&edited))
        .unwrap();
    assert_eq!(
        cards(&col, note.id),
        [
            (0, DeckId::DEFAULT, 3),
            (1, DeckId::DEFAULT, 7),
            (2, DeckId::DEFAULT, 7)
        ]
    );
    assert_eq!(next_pos(&col), next);
}

/// existing_cards.sql:16-22: a new card's position is `max(0, due)`, so a negative due still
/// gives a shared position (0) and `nextPos` is not consumed.
#[test]
fn reveals_bug_negative_due_new_card_shares_position_zero() {
    let mut col = col();
    let nt = add_notetype(&mut col, optional_reversed());
    let (mut note, _) = add_note(&mut col, &nt, &["q", "a", ""], DeckId::DEFAULT);
    set_card(&col, note.id, 0, "due = -5");
    let next = next_pos(&col);
    note.fields[2] = "y".into();
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 1);
    assert_eq!(
        cards(&col, note.id),
        [(0, DeckId::DEFAULT, -5), (1, DeckId::DEFAULT, 0)]
    );
    assert_eq!(next_pos(&col), next);
}

/// existing_cards.sql:17-20 picks by `odue`, not `odid`: a card in a filtered deck whose `odue`
/// is 0 gives its `due`. Its home deck is still `odid` (:5-11).
#[test]
fn reveals_bug_filtered_card_with_zero_odue_gives_its_due() {
    let mut col = col();
    let nt = add_notetype(&mut col, optional_reversed());
    let home = add_deck(&mut col, "Home");
    let filtered = make_filtered(&mut col, "Filtered");
    let (mut note, _) = add_note(&mut col, &nt, &["q", "a", ""], home);
    set_card(
        &col,
        note.id,
        0,
        &format!(
            "did = {}, odid = {}, due = 12, odue = 0",
            filtered.0, home.0
        ),
    );
    let next = next_pos(&col);
    note.fields[2] = "y".into();
    assert_eq!(regenerate(&mut col, &note, DeckId::DEFAULT), 1);
    assert_eq!(cards(&col, note.id), [(0, filtered, 12), (1, home, 12)]);
    assert_eq!(next_pos(&col), next);
}

/// `from_parts` against existing_cards.sql:5-25, row by row.
#[test]
fn from_parts_follows_existing_cards_sql() {
    let (none, one, two) = (DeckId(0), DeckId(1), DeckId(2));
    // (type, did, odid, due, odue) -> (home deck, position if new)
    let rows = [
        ((CardType::New, one, none, 5, 0), (one, Some(5))),
        ((CardType::New, one, none, -3, 0), (one, Some(0))),
        ((CardType::New, one, none, 2, 6), (one, Some(6))),
        ((CardType::New, two, one, 12, 0), (one, Some(12))),
        ((CardType::New, two, one, -100_000, 9), (one, Some(9))),
        ((CardType::New, two, one, 4, -4), (one, Some(0))),
        ((CardType::Review, two, one, 4, 9), (one, None)),
        ((CardType::Learn, one, none, 4, 0), (one, None)),
        ((CardType::Relearn, one, none, 4, 0), (one, None)),
    ];
    for ((ctype, did, odid, due, odue), (home, position)) in rows {
        let info = ExistingCardInfo::from_parts(3, ctype, did, odid, due, odue);
        assert_eq!(
            (info.ord, info.home_deck_id, info.position_if_new),
            (3, home, position),
            "{ctype:?} did {did:?} odid {odid:?} due {due} odue {odue}"
        );
    }
}
