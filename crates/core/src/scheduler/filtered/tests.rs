//! Filtered decks and Custom Study (P12.01). ANALYSIS §18 (RULE), §3.3, §6.5, §10.

use super::*;
use crate::cards::CardType;
use crate::decks::RemoveDeckCards;
use crate::error::AppErrorKind;
use crate::ids::{CardId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::scheduler::answering::CardAnswer;
use crate::scheduler::queue::StudyScope;
use crate::scheduler::states::{CardState, Rating, SchedulingStates};
use crate::time::FixedClock;

/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover.
const NOW: i64 = 1_710_084_600;

fn col() -> Collection {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    // SM-2 fixture: FSRS defaults to on for new collections (Q10).
    col.set_bool(crate::config::BoolKey::Fsrs, false).unwrap();
    col
}

fn today(col: &Collection) -> i32 {
    i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap()
}

fn add_notetype(col: &mut Collection) -> NotetypeId {
    let mut nt = Notetype {
        name: "Basic".into(),
        fields: ["Front", "Back"]
            .map(|name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .to_vec(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

/// One note per card, tagged `tag`, in `deck`.
fn add_card(
    col: &mut Collection,
    deck: DeckId,
    ctype: CardType,
    queue: CardQueue,
    due: i32,
    tag: &str,
) -> Card {
    let ntid = add_notetype(col);
    let mut note = Note {
        notetype_id: ntid,
        fields: vec!["front".into(), "back".into()],
        tags: vec![tag.into()],
        ..Note::default()
    };
    let mut card = Card::default();
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        col.register_tags(&note.tags)?;
        let review = ctype != CardType::New;
        card = Card {
            note_id: note.id,
            deck_id: deck,
            ctype,
            queue,
            due,
            interval: if review { 10 } else { 0 },
            ease_factor: if review { 2500 } else { 0 },
            reps: if review { 5 } else { 0 },
            lapses: if review { 1 } else { 0 },
            remaining_steps: if ctype == CardType::Learn { 1 } else { 0 },
            ..Card::default()
        };
        col.add_card(&mut card)
    })
    .unwrap();
    card
}

fn card(col: &Collection, id: CardId) -> Card {
    col.get_card(id).unwrap().unwrap()
}

/// Everything but `mtime`/`usn` (which a write always stamps).
fn sched_fields(card: &Card) -> Card {
    Card {
        mtime: Default::default(),
        usn: Default::default(),
        ..card.clone()
    }
}

fn config(search: &str, limit: u32, order: FilteredSearchOrder, reschedule: bool) -> FilteredDeck {
    FilteredDeck {
        reschedule,
        search_terms: vec![FilteredSearchTerm {
            search: search.into(),
            limit,
            order,
        }],
        preview_again_secs: 60,
        preview_hard_secs: 600,
        preview_good_secs: 0,
    }
}

fn create(col: &mut Collection, name: &str, config: FilteredDeck) -> DeckId {
    col.add_or_update_filtered_deck(FilteredDeckForUpdate {
        id: DeckId(0),
        name: name.into(),
        config,
    })
    .unwrap()
    .output
}

fn answer(col: &mut Collection, id: CardId, rating: Rating) {
    let states: SchedulingStates = col.get_scheduling_states(id).unwrap();
    let new_state: CardState = match rating {
        Rating::Again => states.again,
        Rating::Hard => states.hard,
        Rating::Good => states.good,
        Rating::Easy => states.easy,
    };
    col.answer_card(&CardAnswer {
        card_id: id,
        current_state: states.current,
        new_state,
        rating,
        answered_at: col.now_millis(),
        milliseconds_taken: 1000,
        custom_data: None,
    })
    .unwrap();
}

/// A home deck with a new, a review (due today), a learning, a suspended and a buried card.
struct Fixture {
    col: Collection,
    home: DeckId,
    new: Card,
    review: Card,
    learn: Card,
    suspended: Card,
    buried: Card,
}

fn fixture() -> Fixture {
    let mut col = col();
    let home = col.add_deck("Home").unwrap().output;
    let t = today(&col);
    let stamp = i32::try_from(NOW - 60).unwrap();
    let new = add_card(&mut col, home, CardType::New, CardQueue::New, 7, "a");
    let review = add_card(&mut col, home, CardType::Review, CardQueue::Review, t, "b");
    let learn = add_card(
        &mut col,
        home,
        CardType::Learn,
        CardQueue::Learn,
        stamp,
        "a",
    );
    let suspended = add_card(
        &mut col,
        home,
        CardType::Review,
        CardQueue::Suspended,
        t,
        "a",
    );
    let buried = add_card(&mut col, home, CardType::New, CardQueue::UserBuried, 8, "a");
    Fixture {
        col,
        home,
        new,
        review,
        learn,
        suspended,
        buried,
    }
}

/// ANALYSIS §18: building moves matching cards in (`odid` = home, `odue` = original due,
/// `did` = filtered deck), skipping suspended and buried cards; positive dues become build
/// positions from −100 000 (Anki `move_into_filtered_deck`).
#[test]
fn build_moves_matching_cards_and_skips_suspended_and_buried() {
    let mut f = fixture();
    let did = create(
        &mut f.col,
        "Cram",
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    let in_deck = f
        .col
        .storage
        .card_ids_by_deck(did, CardDeckColumn::Current)
        .unwrap();
    assert_eq!(in_deck.len(), 3);
    for original in [&f.new, &f.review, &f.learn] {
        let c = card(&f.col, original.id);
        assert_eq!(c.deck_id, did);
        assert_eq!(c.original_deck_id, f.home);
        assert_eq!(c.original_due, original.due);
        assert_eq!(c.queue, original.queue, "reschedule on keeps queues");
    }
    // Added order: new (pos 0), review (1), learn (2). The review card is due on day 0 of a
    // fresh collection, and Anki only replaces a positive due, so it keeps 0.
    assert_eq!(card(&f.col, f.new.id).due, FIRST_POSITION);
    assert_eq!(card(&f.col, f.review.id).due, 0);
    assert_eq!(card(&f.col, f.learn.id).due, FIRST_POSITION + 2);
    assert_eq!(
        sched_fields(&card(&f.col, f.suspended.id)),
        sched_fields(&f.suspended)
    );
    assert_eq!(
        sched_fields(&card(&f.col, f.buried.id)),
        sched_fields(&f.buried)
    );
}

/// ANALYSIS §18: per-term limit; the second term continues the positions and never takes
/// cards already pulled in; cards in another filtered deck are excluded.
#[test]
fn two_terms_limits_and_other_filtered_decks() {
    let mut f = fixture();
    let mut cfg = config("tag:a", 1, FilteredSearchOrder::Added, true);
    cfg.search_terms.push(FilteredSearchTerm {
        search: "deck:Home".into(),
        limit: 10,
        order: FilteredSearchOrder::Added,
    });
    let first = create(&mut f.col, "One", cfg);
    assert_eq!(card(&f.col, f.new.id).due, FIRST_POSITION);
    assert_eq!(card(&f.col, f.review.id).due, 0);
    assert_eq!(card(&f.col, f.learn.id).due, FIRST_POSITION + 2);
    // Everything eligible is taken, so a second deck over the same cards finds nothing.
    let err = f
        .col
        .add_or_update_filtered_deck(FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Two".into(),
            config: config("deck:Home", 100, FilteredSearchOrder::Due, true),
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(
        f.col.get_deck_by_name("Two").unwrap().is_none(),
        "rolled back"
    );
    assert_eq!(f.col.rebuild_filtered_deck(first).unwrap().output, 3);
}

/// ANALYSIS §18: rebuild then empty restores every card exactly (bar mtime/usn); undo of the empty
/// build restores the rows byte-for-byte.
#[test]
fn rebuild_empty_round_trip_and_undo() {
    for reschedule in [true, false] {
        let mut f = fixture();
        let did = create(
            &mut f.col,
            "Cram",
            config("", 100, FilteredSearchOrder::Random, reschedule),
        );
        assert_eq!(f.col.rebuild_filtered_deck(did).unwrap().output, 3);
        f.col.empty_filtered_deck(did).unwrap();
        for original in [&f.new, &f.review, &f.learn, &f.suspended, &f.buried] {
            assert_eq!(
                sched_fields(&card(&f.col, original.id)),
                sched_fields(original)
            );
        }
        // Undo the empty: cards are back in the deck.
        f.col.undo().unwrap();
        for original in [&f.new, &f.review, &f.learn] {
            assert_eq!(card(&f.col, original.id).deck_id, did);
        }
    }
}

/// ANALYSIS §10/§18: undoing a build restores the original card rows byte-for-byte.
#[test]
fn undo_of_build_restores_rows_exactly() {
    let mut f = fixture();
    let did = create(
        &mut f.col,
        "Cram",
        config("deck:Home", 100, FilteredSearchOrder::Due, true),
    );
    f.col.undo().unwrap();
    assert!(f.col.get_deck(did).unwrap().is_none());
    for original in [&f.new, &f.review, &f.learn] {
        assert_eq!(&card(&f.col, original.id), original);
    }
}

/// ANALYSIS §18: with rescheduling off every card goes to the review queue; answers are
/// previews (queue 4 with a seconds delay) and leave scheduling untouched; a 0-second delay
/// (Good) returns the card home in its original state.
#[test]
fn preview_answers_do_not_touch_scheduling() {
    let mut f = fixture();
    let did = create(
        &mut f.col,
        "Preview",
        config("deck:Home", 100, FilteredSearchOrder::Added, false),
    );
    for original in [&f.new, &f.review, &f.learn] {
        assert_eq!(card(&f.col, original.id).queue, CardQueue::Review);
    }
    answer(&mut f.col, f.review.id, Rating::Again);
    let c = card(&f.col, f.review.id);
    assert_eq!(c.queue, CardQueue::PreviewRepeat);
    assert_eq!(c.deck_id, did);
    assert_eq!(c.due, i32::try_from(NOW + 60).unwrap());
    assert_eq!(
        (c.interval, c.ease_factor, c.reps, c.lapses),
        (10, 2500, 5, 1)
    );

    answer(&mut f.col, f.new.id, Rating::Good);
    assert_eq!(sched_fields(&card(&f.col, f.new.id)), sched_fields(&f.new));
}

/// ANALYSIS §18/§6.5: with rescheduling on, answering a review card counts normally and
/// sends it home.
#[test]
fn rescheduling_answer_moves_review_card_home() {
    let mut f = fixture();
    create(
        &mut f.col,
        "Cram",
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    answer(&mut f.col, f.review.id, Rating::Good);
    let c = card(&f.col, f.review.id);
    assert_eq!(c.deck_id, f.home);
    assert_eq!(c.original_deck_id, DeckId(0));
    assert_eq!(c.original_due, 0);
    assert_eq!(c.reps, 6);
    assert!(c.interval > 10);
}

/// ANALYSIS §18: deleting a filtered deck empties it first.
#[test]
fn deleting_a_filtered_deck_returns_cards_home() {
    let mut f = fixture();
    let did = create(
        &mut f.col,
        "Cram",
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    f.col.remove_decks(&[did], RemoveDeckCards::Delete).unwrap();
    for original in [&f.new, &f.review, &f.learn] {
        assert_eq!(
            sched_fields(&card(&f.col, original.id)),
            sched_fields(original)
        );
    }
}

/// Defaults (Anki): "Filtered Deck HH:MM", "<current deck> is:due" (100, random) and
/// "<current deck> is:new" (20, due), 60/600/0.
#[test]
fn defaults_and_editing_an_existing_deck() {
    let mut f = fixture();
    let defaults = f.col.get_or_create_filtered_deck(DeckId(0)).unwrap();
    let default_name = defaults.name.clone();
    assert!(
        default_name.starts_with("Filtered Deck ")
            && default_name.len() == "Filtered Deck 00:00".len(),
        "{default_name}"
    );
    assert_eq!(
        defaults.config.search_terms[0].search,
        "deck:Default is:due"
    );
    assert_eq!(defaults.config.search_terms[0].limit, 100);
    let second = &defaults.config.search_terms[1];
    assert_eq!(
        (second.search.as_str(), second.limit, second.order),
        ("deck:Default is:new", 20, FilteredSearchOrder::Due)
    );
    assert_eq!(
        (
            defaults.config.preview_again_secs,
            defaults.config.preview_hard_secs,
            defaults.config.preview_good_secs
        ),
        (60, 600, 0)
    );
    let did = create(
        &mut f.col,
        &default_name,
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    // Same minute: the taken default name gets `+`.
    assert_eq!(
        f.col.get_or_create_filtered_deck(DeckId(0)).unwrap().name,
        format!("{default_name}+")
    );
    let mut existing = f.col.get_or_create_filtered_deck(did).unwrap();
    existing.name = "Parent::Renamed".into();
    existing.config.search_terms[0].search = "tag:b".into();
    assert_eq!(
        f.col.add_or_update_filtered_deck(existing).unwrap().output,
        did
    );
    assert_eq!(
        f.col.get_deck(did).unwrap().unwrap().name,
        "Parent::Renamed"
    );
    assert_eq!(
        card(&f.col, f.new.id).deck_id,
        f.home,
        "rebuilt with the new search"
    );
    assert_eq!(card(&f.col, f.review.id).deck_id, did);
    // A filtered deck can't be a parent; a normal deck can't be treated as filtered.
    let err = f
        .col
        .add_or_update_filtered_deck(FilteredDeckForUpdate {
            id: DeckId(0),
            name: "Parent::Renamed::Child".into(),
            config: config("", 10, FilteredSearchOrder::Due, true),
        })
        .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(
        f.col.rebuild_filtered_deck(f.home).unwrap_err().kind,
        AppErrorKind::InvalidInput
    );
}

/// ANALYSIS §18 Custom Study: a limit bump lowers today's studied counter of that deck only
/// (Anki 26.09.4 leaves parents and subdecks alone, P15.07) and remembers the amount.
#[test]
fn custom_study_extends_limits() {
    let mut col = col();
    let child = col.add_deck("P::C").unwrap().output;
    let parent = col.get_deck_by_name("P").unwrap().unwrap().id;
    col.custom_study(parent, CustomStudyRequest::NewLimitDelta(15))
        .unwrap();
    col.custom_study(parent, CustomStudyRequest::ReviewLimitDelta(-5))
        .unwrap();
    let common = col.get_deck(parent).unwrap().unwrap().common;
    assert_eq!((common.new_studied, common.review_studied), (-15, 5));
    let common = col.get_deck(child).unwrap().unwrap().common;
    assert_eq!((common.new_studied, common.review_studied), (0, 0));
    let defaults = col.custom_study_defaults(parent).unwrap();
    assert_eq!((defaults.extend_new, defaults.extend_review), (15, 50));
}

/// ANALYSIS §18 Custom Study: filtered choices build (and later rebuild) one
/// "Custom Study Session" deck.
#[test]
fn custom_study_builds_session_deck() {
    let mut f = fixture();
    let defaults = f.col.custom_study_defaults(f.home).unwrap();
    assert_eq!((defaults.available_new, defaults.available_review), (1, 1));
    assert_eq!(defaults.tags, vec!["a".to_string(), "b".to_string()]);

    f.col
        .custom_study(f.home, CustomStudyRequest::PreviewDays(1))
        .unwrap();
    let session = f
        .col
        .get_deck_by_name("Custom Study Session")
        .unwrap()
        .unwrap();
    let DeckKind::Filtered(cfg) = &session.kind else {
        panic!("not filtered")
    };
    assert!(!cfg.reschedule);
    assert_eq!(card(&f.col, f.new.id).deck_id, session.id);
    assert_eq!(card(&f.col, f.review.id).deck_id, f.home);

    f.col
        .custom_study(
            f.home,
            CustomStudyRequest::Cram(CustomStudyCram {
                kind: CramKind::Review,
                card_limit: 10,
                tags_to_include: vec!["b".into()],
                tags_to_exclude: vec![],
            }),
        )
        .unwrap();
    assert_eq!(
        card(&f.col, f.new.id).deck_id,
        f.home,
        "previous session emptied"
    );
    assert_eq!(card(&f.col, f.review.id).deck_id, session.id);
    assert_eq!(card(&f.col, f.learn.id).deck_id, f.home, "tag:b only");
}

/// A-P12.01 / P15.07: a filtered deck named like Anki's English "Custom Study Session" (as in a
/// restored Anki collection) is the session deck: Custom Study reuses it instead of adding
/// "Custom Study Session+".
#[test]
fn custom_study_reuses_an_anki_session_deck() {
    let mut f = fixture();
    let existing = create(
        &mut f.col,
        "Custom Study Session",
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    f.col
        .custom_study(f.home, CustomStudyRequest::PreviewDays(1))
        .unwrap();
    let session = f
        .col
        .get_deck_by_name("Custom Study Session")
        .unwrap()
        .unwrap();
    assert_eq!(session.id, existing);
    assert!(
        f.col
            .get_deck_by_name("Custom Study Session+")
            .unwrap()
            .is_none()
    );
}

/// Audit #11, Anki filtered/mod.rs `add_or_update_filtered_deck_inner`: the built deck becomes the
/// current one, so Study studies it; one undo takes both back. A refused build changes nothing.
#[test]
fn a_custom_study_session_becomes_the_current_deck() {
    let mut f = fixture();
    let other = f.col.add_deck("Other").unwrap().output;
    f.col.set_current_deck(other).unwrap();

    let nothing = CustomStudyRequest::ForgotDays(1);
    f.col.custom_study(f.home, nothing).unwrap_err();
    assert_eq!(f.col.current_deck_id().unwrap(), other, "no deck was built");
    f.col
        .custom_study(f.home, CustomStudyRequest::NewLimitDelta(5))
        .unwrap();
    assert_eq!(f.col.current_deck_id().unwrap(), other, "limits only");

    let out = f
        .col
        .custom_study(f.home, CustomStudyRequest::PreviewDays(1))
        .unwrap();
    let session = f.col.get_deck_by_name("Custom Study Session");
    let session = session.unwrap().unwrap().id;
    assert_eq!(f.col.current_deck_id().unwrap(), session);
    assert!(out.changes.config && out.changes.study_queues);
    let queued = f.col.get_queued_cards(10, false).unwrap();
    let ids: Vec<CardId> = queued.cards.iter().map(|q| q.card.id).collect();
    assert_eq!(ids, vec![f.new.id], "Study studies the session's card");

    f.col.undo().unwrap();
    assert_eq!(f.col.current_deck_id().unwrap(), other);

    // The next session reuses the deck, and makes it current again.
    f.col.redo().unwrap();
    f.col.set_current_deck(other).unwrap();
    f.col
        .custom_study(f.home, CustomStudyRequest::PreviewDays(1))
        .unwrap();
    assert_eq!(f.col.current_deck_id().unwrap(), session);
}

/// Anki `custom_study_defaults`: `deck.normal()?`. The sheet reads the reason.
#[test]
fn custom_study_has_no_defaults_for_a_filtered_deck() {
    let mut f = fixture();
    let cfg = config("deck:Home", 100, FilteredSearchOrder::Added, true);
    let filtered = create(&mut f.col, "Cram", cfg);
    let err = f.col.custom_study_defaults(filtered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(
        err.details,
        Some(serde_json::json!({ "reason": "normalDeckRequired" }))
    );
}

/// Anki 26.09.4 search text of a cram: the kind's term, the deck, then the tag terms; groups
/// only for two or more tags (checked in `tools/parity` `custom_study/kinds`).
#[test]
fn cram_search_text_matches_anki() {
    let mut f = fixture();
    let session_search = |f: &Fixture| match f
        .col
        .get_deck_by_name("Custom Study Session")
        .unwrap()
        .unwrap()
        .kind
    {
        DeckKind::Filtered(c) => c.search_terms[0].search.clone(),
        DeckKind::Normal(_) => panic!("not filtered"),
    };
    let cram = |tags_in: &[&str], tags_out: &[&str]| {
        CustomStudyRequest::Cram(CustomStudyCram {
            kind: CramKind::All,
            card_limit: 7,
            tags_to_include: tags_in.iter().map(|t| (*t).to_owned()).collect(),
            tags_to_exclude: tags_out.iter().map(|t| (*t).to_owned()).collect(),
        })
    };
    f.col
        .custom_study(f.home, cram(&["a", "b"], &["c"]))
        .unwrap();
    assert_eq!(session_search(&f), "deck:Home (tag:a OR tag:b) -tag:c");
    f.col
        .custom_study(f.home, cram(&["a"], &["b", "c"]))
        .unwrap();
    assert_eq!(session_search(&f), "deck:Home tag:a (-tag:b -tag:c)");
}

/// Anki's DUE order sorts intraday learning (epoch seconds) and day dues together: a learning
/// card due in a minute sorts with today's reviews, not after everything.
#[test]
fn due_order_mixes_learning_and_review_like_anki() {
    let mut f = fixture();
    let ids = f
        .col
        .search_cards(
            "deck:Home -is:suspended -is:buried",
            SearchOrder::Filtered(FilteredSearchOrder::Due),
        )
        .unwrap();
    // Anki: key = epoch secs for learning, (due - today) * 86400 + now otherwise. The learning
    // card is overdue by a minute (before now), the review is due today (= now), the new card
    // (position 7) sorts days ahead.
    assert_eq!(ids, vec![f.learn.id, f.review.id, f.new.id]);
}

/// QUEUE-ORDER (findings 13, 27, 69): a rescheduling filtered deck keeps the order it was built
/// in for its new cards; they are not regrouped by card type (Anki
/// rslib/src/scheduler/queue/builder/mod.rs:241-247, "filtered decks do not space siblings").
#[test]
fn new_cards_in_a_filtered_deck_keep_the_chosen_order() {
    let mut col = col();
    let home = col.add_deck("Home").unwrap().output;
    let ntid = add_notetype(&mut col);
    let mut added = Vec::new();
    for position in 1..=3 {
        let mut note = Note {
            notetype_id: ntid,
            fields: vec!["front".into(), "back".into()],
            ..Note::default()
        };
        col.transact(Op::AddNote, |col| {
            col.add_note_only(&mut note)?;
            for template_idx in 0..2 {
                let mut card = Card {
                    note_id: note.id,
                    deck_id: home,
                    template_idx,
                    due: position,
                    ..Card::default()
                };
                col.add_card(&mut card)?;
                added.push(card.id);
            }
            Ok(())
        })
        .unwrap();
    }
    let studied = |col: &mut Collection, deck: DeckId| -> Vec<CardId> {
        col.set_current_deck(deck).unwrap();
        let queued = col.get_queued_cards(100, false).unwrap();
        queued.cards.iter().map(|c| c.card.id).collect()
    };
    // The home deck's preset does sort by card type.
    let by_type: Vec<CardId> = [0, 2, 4, 1, 3, 5].map(|i| added[i]).to_vec();
    assert_eq!(studied(&mut col, home), by_type);

    let filtered = create(
        &mut col,
        "F",
        config("is:new", 100, FilteredSearchOrder::Added, true),
    );
    assert_eq!(studied(&mut col, filtered), added);
}

/// QUEUE-ORDER (finding 25): with "apply all parent limits" on, raising a subdeck's limit also
/// raises its parents' for today (Anki rslib/src/decks/stats.rs:46-69); only the chosen deck
/// remembers the amount, and other subdecks stay as they were. One undo takes it all back.
#[test]
fn custom_study_extends_the_parents_when_their_limits_apply() {
    let mut col = col();
    let child = col.add_deck("P::Q::C").unwrap().output;
    let sibling = col.add_deck("P::Other").unwrap().output;
    let by_name = |col: &Collection, name: &str| col.get_deck_by_name(name).unwrap().unwrap().id;
    let (p, q) = (by_name(&col, "P"), by_name(&col, "P::Q"));
    for i in 0..5 {
        add_card(&mut col, child, CardType::New, CardQueue::New, i + 1, "a");
    }
    // Today's 20 new cards (the default preset's limit) are used up in the whole branch.
    let day = col.timing_today().unwrap().days_elapsed;
    col.transact(Op::AnswerCard, |col| {
        col.update_deck_studied_counts(
            child,
            day,
            crate::decks::StudiedDelta {
                new: 20,
                ..Default::default()
            },
        )
    })
    .unwrap();
    col.set_bool(crate::config::BoolKey::ApplyAllParentLimits, true)
        .unwrap();
    col.set_current_deck(child).unwrap();
    assert_eq!(col.queue_counts().unwrap().new, 0);

    let counters = |col: &Collection, id: DeckId| {
        let common = col.get_deck(id).unwrap().unwrap().common;
        (common.new_studied, common.review_studied)
    };
    col.custom_study(child, CustomStudyRequest::NewLimitDelta(3))
        .unwrap();
    assert_eq!(col.queue_counts().unwrap().new, 3);
    for id in [child, q, p] {
        assert_eq!(counters(&col, id), (17, 0));
    }
    assert_eq!(counters(&col, sibling), (0, 0));
    assert_eq!(col.custom_study_defaults(child).unwrap().extend_new, 3);
    assert_eq!(col.custom_study_defaults(p).unwrap().extend_new, 10);

    col.custom_study(child, CustomStudyRequest::ReviewLimitDelta(7))
        .unwrap();
    for id in [child, q, p] {
        assert_eq!(counters(&col, id), (17, -7));
    }
    col.undo().unwrap();
    col.undo().unwrap();
    for id in [child, q, p] {
        assert_eq!(counters(&col, id), (20, 0));
    }
}

/// OPTIONS-WINDOW-a: what the app reads around two of its paths, from a real collection. The UI
/// test (`app/src/app-frame/options-window-core.test.tsx`) plays this file back as its backend, so
/// it runs on core's answers, not on the mock's. If core's answers change, this fails and prints
/// the new file.
#[test]
fn the_app_fixture_is_cores_own_answers() {
    let mut col = col();
    let home = col.add_deck("Home").unwrap().output;
    let first = add_card(&mut col, home, CardType::New, CardQueue::New, 1, "a");
    let second = add_card(&mut col, home, CardType::New, CardQueue::New, 2, "a");
    col.set_current_deck(home).unwrap();
    let queue = |col: &mut Collection| {
        col.get_queued_cards_in(StudyScope::CurrentDeck, 3, false)
            .unwrap()
    };
    // The default preset gives 20 new cards a day: leave room for one, then study it.
    col.custom_study(home, CustomStudyRequest::NewLimitDelta(-19))
        .unwrap();
    assert_eq!(queue(&mut col).cards[0].card.id, first.id);
    answer(&mut col, first.id, Rating::Easy);
    let at_limit = queue(&mut col);
    assert!(at_limit.cards.is_empty(), "today's limit is reached");
    let defaults = col.custom_study_defaults(home).unwrap();
    let normal_deck = col.get_deck(home).unwrap().unwrap();

    col.custom_study(home, CustomStudyRequest::NewLimitDelta(10))
        .unwrap();
    let raised = queue(&mut col);
    assert_eq!(raised.cards.len(), 1);
    assert_eq!(raised.cards[0].card.id, second.id);

    let cram = create(
        &mut col,
        "Cram",
        config("deck:Home", 100, FilteredSearchOrder::Added, true),
    );
    let answers = serde_json::json!({
        "normalDeck": normal_deck,
        "customStudyDefaults": defaults,
        "queueAtLimit": at_limit,
        "queueAfterRaise": raised,
        "filteredDeck": col.get_deck(cram).unwrap().unwrap(),
        "filteredForUpdate": col.get_or_create_filtered_deck(cram).unwrap(),
    });
    let committed: serde_json::Value =
        serde_json::from_str(include_str!("app_fixture.json")).unwrap();
    assert!(
        committed == answers,
        "app_fixture.json is stale; core now answers:\n{}",
        serde_json::to_string_pretty(&answers).unwrap()
    );
}
