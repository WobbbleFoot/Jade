//! Deck-tree counts (ANALYSIS §9.2 RULE, §9.6). The three scenarios mirror the parity fixture
//! `deck_counts` (Anki 26.09.4): decks P, P::C1, P::C2, P::C2::G; 6 Basic notes in P::C1 (the
//! first three cards are reviews 0/1/2 days overdue), 4 reversed notes in P::C2::G (the second
//! card of the first note is in intraday learning, due a minute ago). P uses the "parent"
//! preset, P::C1 the "child" preset, P::C2 and P::C2::G the default preset.

use std::sync::Arc;
use std::sync::atomic::AtomicI64;
use std::sync::atomic::Ordering::SeqCst;
use std::time::Instant;

use crate::cards::{Card, CardQueue, CardType};
use crate::collection::{Collection, CollectionBuilder};
use crate::config::{BoolKey, ConfigKey};
use crate::deckconfig::DeckConfigInner;
use crate::decks::DeckKind;
use crate::ids::{DeckId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, NoteField, Notetype};
use crate::ops::Op;
use crate::scheduler::fuzz::FuzzMode;
use crate::scheduler::queue::{DeckTreeNodeWithCounts, NextDayWhen};
use crate::time::{Clock, FixedClock, TimestampMillis, TimestampSecs};

const NOW: i64 = 1_710_084_600;

struct Fixture {
    col: Collection,
    p: DeckId,
    c1: DeckId,
    c2: DeckId,
    g: DeckId,
}

fn notetype(col: &mut Collection, templates: usize) -> NotetypeId {
    let mut nt = Notetype {
        name: format!("nt{templates}"),
        fields: vec![NoteField {
            name: "F".into(),
            ..NoteField::default()
        }],
        templates: (0..templates)
            .map(|i| CardTemplate {
                name: format!("C{i}"),
                ..CardTemplate::default()
            })
            .collect(),
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

/// Adds a note with one card per `(queue, due, ivl)`.
fn note(col: &mut Collection, nt: NotetypeId, deck: DeckId, cards: &[(CardQueue, i32, u32)]) {
    let mut note = Note {
        notetype_id: nt,
        fields: vec!["x".into()],
        ..Note::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        for (ord, &(queue, due, ivl)) in cards.iter().enumerate() {
            let ctype = match queue {
                CardQueue::New => CardType::New,
                CardQueue::Review => CardType::Review,
                _ => CardType::Learn,
            };
            let mut card = Card {
                note_id: note.id,
                deck_id: deck,
                template_idx: u16::try_from(ord).unwrap(),
                ctype,
                queue,
                due,
                interval: ivl,
                ease_factor: if ivl > 0 { 2500 } else { 0 },
                reps: u32::from(queue != CardQueue::New),
                ..Card::default()
            };
            col.add_card(&mut card)?;
        }
        Ok(())
    })
    .unwrap();
}

fn set_preset(col: &mut Collection, deck: DeckId, name: &str, new: u32, review: u32) {
    let inner = DeckConfigInner {
        new_per_day: new,
        reviews_per_day: review,
        ..DeckConfigInner::default()
    };
    let id = col.add_deck_config(name, Some(inner)).unwrap().output;
    let mut d = col.get_deck(deck).unwrap().unwrap();
    if let DeckKind::Normal(normal) = &mut d.kind {
        normal.config_id = id;
    }
    col.update_deck(d).unwrap();
}

impl Fixture {
    fn new(parent: Option<(u32, u32)>, child: (u32, u32)) -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        let p = col.add_deck("P").unwrap().output;
        let c1 = col.add_deck("P::C1").unwrap().output;
        let c2 = col.add_deck("P::C2").unwrap().output;
        let g = col.add_deck("P::C2::G").unwrap().output;
        if let Some((new, review)) = parent {
            set_preset(&mut col, p, "parent", new, review);
        }
        set_preset(&mut col, c1, "child", child.0, child.1);
        let basic = notetype(&mut col, 1);
        let reversed = notetype(&mut col, 2);
        let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
        for i in 0..6 {
            let card = if i < 3 {
                (CardQueue::Review, today - i, 4)
            } else {
                (CardQueue::New, i, 0)
            };
            note(&mut col, basic, c1, &[card]);
        }
        let learning = (CardQueue::Learn, i32::try_from(NOW - 60).unwrap(), 0);
        for i in 0..4 {
            let first = (CardQueue::New, 10 + i, 0);
            let second = if i == 0 {
                learning
            } else {
                (CardQueue::New, 10 + i, 0)
            };
            note(&mut col, reversed, g, &[first, second]);
        }
        Self { col, p, c1, c2, g }
    }

    fn tree(&mut self) -> DeckTreeNodeWithCounts {
        self.col.deck_tree_with_counts().unwrap()
    }
}

/// `(name, new, learn, review)` for the root and each deck in tree order.
fn flatten(node: &DeckTreeNodeWithCounts, out: &mut Vec<(String, u32, u32, u32)>) {
    out.push((
        node.name.clone(),
        node.new_count,
        node.learn_count,
        node.review_count,
    ));
    for child in &node.children {
        flatten(child, out);
    }
}

fn counts(tree: &DeckTreeNodeWithCounts) -> Vec<(String, u32, u32, u32)> {
    let mut out = Vec::new();
    flatten(tree, &mut out);
    out.retain(|(name, ..)| name != "Default");
    out
}

fn row(name: &str, new: u32, learn: u32, review: u32) -> (String, u32, u32, u32) {
    (name.into(), new, learn, review)
}

#[test]
fn parity_child_limits_below_parent() {
    let mut f = Fixture::new(Some((10, 10)), (3, 2));
    assert_eq!(
        counts(&f.tree()),
        [
            row("", 7, 1, 2),
            row("P", 7, 1, 2),
            row("C1", 0, 0, 2),
            row("C2", 7, 1, 0),
            row("G", 7, 1, 0),
        ]
    );
}

#[test]
fn parity_parent_limits_cap_children() {
    let mut f = Fixture::new(Some((1, 1)), (20, 20));
    assert_eq!(
        counts(&f.tree()),
        [
            row("", 0, 1, 1),
            row("P", 0, 1, 1),
            row("C1", 3, 0, 3),
            row("C2", 7, 1, 0),
            row("G", 7, 1, 0),
        ]
    );
}

#[test]
fn parity_review_limit_zero_caps_new() {
    let mut f = Fixture::new(None, (5, 0));
    assert_eq!(
        counts(&f.tree()),
        [
            row("", 7, 1, 0),
            row("P", 7, 1, 0),
            row("C1", 0, 0, 0),
            row("C2", 7, 1, 0),
            row("G", 7, 1, 0),
        ]
    );
    // With "new cards ignore review limit", C1's new cards show.
    f.col
        .set_bool(BoolKey::NewCardsIgnoreReviewLimit, true)
        .unwrap();
    let tree = f.tree();
    assert_eq!(counts(&tree)[2], row("C1", 3, 0, 0));
}

/// Finds a deck's node.
fn find(node: &DeckTreeNodeWithCounts, id: DeckId) -> Option<&DeckTreeNodeWithCounts> {
    if node.deck_id == id {
        return Some(node);
    }
    node.children.iter().find_map(|c| find(c, id))
}

#[test]
fn counts_equal_the_gathered_queue_for_each_deck() {
    let scenarios = [
        (Some((10, 10)), (3, 2)),
        (Some((1, 1)), (20, 20)),
        (None, (5, 0)),
        (Some((4, 2)), (1, 50)),
    ];
    for (parent, child) in scenarios {
        let mut f = Fixture::new(parent, child);
        let tree = f.tree();
        for deck in [f.p, f.c1, f.c2, f.g] {
            let node = find(&tree, deck).unwrap();
            let g = f.col.gather_cards(deck).unwrap();
            // All intraday learning in the fixture is due now (within the learn-ahead cutoff).
            let learn = u32::try_from(g.intraday_learning.len() + g.day_learning.len()).unwrap();
            assert_eq!(
                (node.new_count, node.learn_count, node.review_count),
                (
                    u32::try_from(g.new.len()).unwrap(),
                    learn,
                    u32::try_from(g.review.len()).unwrap()
                ),
                "{parent:?} {child:?} deck {}",
                node.name
            );
        }
    }
}

#[test]
fn intraday_learning_counts_only_within_learn_ahead() {
    let mut f = Fixture::new(None, (20, 200));
    let basic = notetype(&mut f.col, 1);
    let ahead = f.col.learn_ahead_secs().unwrap();
    let c2 = f.c2;
    // Within the cutoff, then just after it.
    let soon = i32::try_from(NOW + i64::from(ahead) - 1).unwrap();
    let later = i32::try_from(NOW + i64::from(ahead) + 1).unwrap();
    note(&mut f.col, basic, c2, &[(CardQueue::Learn, soon, 0)]);
    note(&mut f.col, basic, c2, &[(CardQueue::Learn, later, 0)]);
    let tree = f.tree();
    assert_eq!(find(&tree, c2).unwrap().learn_count, 2);
}

#[test]
fn interday_learning_counts_as_learning_and_uses_the_review_limit() {
    let mut f = Fixture::new(None, (20, 2));
    let basic = notetype(&mut f.col, 1);
    let today = i32::try_from(f.col.timing_today().unwrap().days_elapsed).unwrap();
    let c1 = f.c1;
    note(&mut f.col, basic, c1, &[(CardQueue::DayLearn, today, 0)]);
    let tree = f.tree();
    let node = find(&tree, c1).unwrap();
    // Limit 2: one interday learning card, then one review, no new.
    assert_eq!(
        (node.new_count, node.learn_count, node.review_count),
        (0, 1, 1)
    );
}

#[test]
fn tree_shape_and_flags() {
    let mut f = Fixture::new(None, (20, 200));
    let filtered = f.col.add_deck("Filtered").unwrap().output;
    let tree = f.tree();
    assert_eq!(tree.deck_id, DeckId(0));
    let p = find(&tree, f.p).unwrap();
    assert_eq!((p.level, p.children.len()), (0, 2));
    assert_eq!(find(&tree, f.g).unwrap().level, 2);
    assert!(find(&tree, filtered).is_some());
}

#[test]
fn estimate_uses_recent_answer_times() {
    let mut f = Fixture::new(None, (20, 200));
    // A-P05.05: no answers in the last 30 days → no estimate (not "0 min").
    assert_eq!(find(&f.tree(), f.c1).unwrap().estimated_secs, None);
    // Recent history: reviews take 30 s, learning answers 10 s.
    let db = f.col.storage.db();
    for (i, (kind, ms)) in [(1, 30_000), (1, 30_000), (0, 10_000)].iter().enumerate() {
        db.execute(
            "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
             VALUES (?1, 1, 0, 3, 1, 1, 2500, ?2, ?3)",
            rusqlite::params![(NOW - 3600) * 1000 + i64::try_from(i).unwrap(), ms, kind],
        )
        .unwrap();
    }
    // Old history is ignored.
    db.execute(
        "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
         VALUES (?1, 1, 0, 3, 1, 1, 2500, 999000, 1)",
        [(NOW - 90 * 86_400) * 1000],
    )
    .unwrap();
    let tree = f.tree();
    // C1: 3 new × 10 s + 3 reviews × 30 s = 120 s.
    assert_eq!(find(&tree, f.c1).unwrap().estimated_secs, Some(120));
    // G: 7 new × 10 s + 1 learning × 10 s = 80 s.
    assert_eq!(find(&tree, f.g).unwrap().estimated_secs, Some(80));
    // Old history alone counts as no history.
    f.col
        .storage
        .db()
        .execute("DELETE FROM revlog WHERE id > ?1", [(NOW - 86_400) * 1000])
        .unwrap();
    assert_eq!(find(&f.tree(), f.c1).unwrap().estimated_secs, None);
}

#[test]
fn estimate_below_a_minute_and_nothing_due() {
    // A-P05.05: below a minute stays in seconds (the UI shows "< 1 min"); a deck with
    // nothing due has no estimate.
    let mut f = Fixture::new(None, (20, 200));
    f.col
        .storage
        .db()
        .execute(
            "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
             VALUES (?1, 1, 0, 3, 1, 1, 2500, 2000, 1)",
            [(NOW - 60) * 1000],
        )
        .unwrap();
    let empty = f.col.add_deck("Empty").unwrap().output;
    let tree = f.tree();
    // C1: 6 cards × 2 s = 12 s.
    assert_eq!(find(&tree, f.c1).unwrap().estimated_secs, Some(12));
    assert!(find(&tree, f.c1).unwrap().estimated_secs.unwrap() < 60);
    assert_eq!(find(&tree, empty).unwrap().estimated_secs, None);
}

#[test]
fn congrats_info_for_the_current_deck() {
    let mut f = Fixture::new(Some((0, 0)), (0, 0));
    let p = f.p;
    f.col.set_current_deck(p).unwrap();
    let info = f.col.congrats_info(None).unwrap();
    assert_eq!(info.learn_remaining, 1);
    assert_eq!(info.secs_until_next_learn, 0);
    assert!(info.review_remaining && info.new_remaining);
    assert!(!info.have_sched_buried && !info.have_user_buried && !info.is_filtered_deck);
    assert_eq!(info.next_day_at, f.col.timing_today().unwrap().next_day_at);

    // A buried card and a later learning card.
    let basic = notetype(&mut f.col, 1);
    let c2 = f.c2;
    note(&mut f.col, basic, c2, &[(CardQueue::UserBuried, 0, 0)]);
    let c1 = f.c1;
    f.col.set_current_deck(c1).unwrap();
    note(
        &mut f.col,
        basic,
        c1,
        &[(CardQueue::Learn, i32::try_from(NOW + 600).unwrap(), 0)],
    );
    let info = f.col.congrats_info(None).unwrap();
    assert_eq!((info.learn_remaining, info.secs_until_next_learn), (1, 600));
    assert!(!info.have_user_buried);
    f.col.set_current_deck(p).unwrap();
    assert!(f.col.congrats_info(None).unwrap().have_user_buried);
}

#[test]
fn total_cards_counts_every_queue_in_the_subtree() {
    let mut f = Fixture::new(Some((0, 0)), (0, 0));
    let basic = notetype(&mut f.col, 1);
    let c2 = f.c2;
    note(
        &mut f.col,
        basic,
        c2,
        &[(CardQueue::Suspended, 0, 0), (CardQueue::UserBuried, 0, 0)],
    );
    let tree = f.tree();
    // C1: 6 cards; G: 4 notes x 2 cards; C2 own: 2 suspended/buried.
    assert_eq!(find(&tree, f.c1).unwrap().total_cards, 6);
    assert_eq!(find(&tree, f.g).unwrap().total_cards, 8);
    assert_eq!(find(&tree, f.c2).unwrap().total_cards, 10);
    assert_eq!(find(&tree, f.p).unwrap().total_cards, 16);
    assert_eq!(tree.total_cards, 16);
}

#[test]
fn congrats_info_for_an_explicit_deck_keeps_the_current_deck() {
    let mut f = Fixture::new(Some((0, 0)), (0, 0));
    let (p, c1, g) = (f.p, f.c1, f.g);
    f.col.set_current_deck(p).unwrap();
    let info = f.col.congrats_info(Some(g)).unwrap();
    assert_eq!(info.learn_remaining, 1);
    assert!(!info.review_remaining && info.new_remaining);
    let info = f.col.congrats_info(Some(c1)).unwrap();
    assert_eq!(info.learn_remaining, 0);
    assert!(info.review_remaining);
    assert_eq!(f.col.current_deck_id().unwrap(), p);
    assert!(f.col.congrats_info(Some(DeckId(987_654))).is_err());
}

/// Budget (ARCHITECTURE §7): < 100 ms for 500 decks / 200k cards. Measure in release:
/// `cargo test -p jade-core --release deck_tree_budget`. The time is only asserted in
/// release builds (debug SQLite/Rust is several times slower); debug still checks the result.
#[test]
fn deck_tree_budget() {
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let mut decks = Vec::new();
    for i in 0..50 {
        let top = col.add_deck(&format!("Top{i}")).unwrap().output;
        decks.push(top);
        for j in 0..9 {
            decks.push(col.add_deck(&format!("Top{i}::Sub{j}")).unwrap().output);
        }
    }
    let nt = notetype(&mut col, 1);
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    {
        let db = col.storage.db();
        db.execute_batch("BEGIN").unwrap();
        db.execute(
            "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
             VALUES (1, 'g', ?1, 0, 0, '', 'x', 'x', 0, 0, '')",
            [nt.0],
        )
        .unwrap();
        let mut stmt = db
            .prepare(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, 1, ?2, 0, 0, 0, ?3, ?3, ?4, ?5, 2500, 1, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        let cards = i64::try_from(crate::heavy_cases::scale(200_000, 20_000)).unwrap();
        for i in 0..cards {
            let deck = decks[usize::try_from(i).unwrap() % decks.len()];
            let (queue, due, ivl) = match i % 4 {
                0 => (0, i, 0),
                1 => (2, today - (i % 30), 10),
                2 => (2, today + (i % 30), 10),
                _ => (1, NOW - 60, 0),
            };
            stmt.execute(rusqlite::params![i + 1, deck.0, queue, due, ivl])
                .unwrap();
        }
        db.execute_batch("COMMIT").unwrap();
    }
    col.deck_tree_with_counts().unwrap();
    let start = Instant::now();
    let tree = col.deck_tree_with_counts().unwrap();
    let elapsed = start.elapsed();
    assert_eq!(tree.children.len(), 51);
    eprintln!("deck_tree_with_counts: {elapsed:?}");
    // The timing budget is only meaningful (and only checked) at full size, in release builds.
    if !cfg!(debug_assertions) && crate::heavy_cases::is_full(200_000) {
        assert!(elapsed.as_millis() < 100, "deck tree took {elapsed:?}");
    }
}

/// The time grows with the number of decks, not with its square: this took minutes when every
/// top-level deck built its own limit tree over all decks.
#[test]
fn many_top_level_decks_are_counted_in_one_pass() {
    const DECKS: usize = 20_000;
    let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
    let names = {
        let mut stmt = col
            .storage
            .db()
            .prepare("PRAGMA table_info(decks)")
            .unwrap();
        let rows = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
        rows.collect::<Result<Vec<_>, _>>().unwrap()
    };
    let values: Vec<&str> = names
        .iter()
        .map(|name| match name.as_str() {
            "id" => "1000 + n",
            "name" => "'d' || n",
            other => other,
        })
        .collect();
    col.storage
        .db()
        .execute(
            &format!(
                "WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < {DECKS}) \
                 INSERT INTO decks SELECT {} FROM decks, c WHERE id = 1",
                values.join(", ")
            ),
            [],
        )
        .unwrap();
    let nt = notetype(&mut col, 1);
    note(&mut col, nt, DeckId(1000 + 7), &[(CardQueue::New, 1, 0)]);
    let start = Instant::now();
    let tree = col.deck_tree_with_counts().unwrap();
    let elapsed = start.elapsed();
    assert_eq!(tree.children.len(), DECKS + 1);
    assert_eq!(find(&tree, DeckId(1007)).unwrap().new_count, 1);
    // Far above what one pass needs, also unoptimised on a busy machine.
    assert!(elapsed.as_secs() < 30, "took {elapsed:?}");
}

// ---- next_day_when: "the next day starts today/tomorrow", from core (DAY-FROM-CORE) ----

/// A clock in a real time zone: `local_offset_mins_at` reads the zone's offset at each instant,
/// as `SystemClock` does (timing.rs `zone_west`).
#[derive(Debug)]
struct ZoneClock {
    now: AtomicI64,
    tz: jiff::tz::TimeZone,
}

impl Clock for ZoneClock {
    fn now_millis(&self) -> TimestampMillis {
        TimestampSecs(self.now.load(SeqCst)).as_millis()
    }

    fn local_offset_mins_at(&self, stamp: TimestampSecs) -> i32 {
        let ts = jiff::Timestamp::from_second(stamp.0).unwrap();
        -self.tz.to_offset(ts).seconds() / 60
    }
}

impl ZoneClock {
    fn set(&self, rfc3339: &str) {
        self.now.store(instant(rfc3339), SeqCst);
    }
}

/// Seconds of an RFC 3339 instant with an explicit offset.
fn instant(rfc3339: &str) -> i64 {
    rfc3339.parse::<jiff::Timestamp>().unwrap().as_second()
}

/// A collection created at `created` in `zone` (crt = that day's 04:00 local, rollover 4).
fn zone_collection(zone: &str, created: &str) -> (Collection, Arc<ZoneClock>) {
    let clock = Arc::new(ZoneClock {
        now: AtomicI64::new(instant(created)),
        tz: jiff::tz::TimeZone::get(zone).unwrap(),
    });
    let col = CollectionBuilder::in_memory()
        .clock(clock.clone())
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    (col, clock)
}

#[test]
fn next_day_when_serializes_as_camel_case_words() {
    assert_eq!(
        serde_json::to_string(&NextDayWhen::Today).unwrap(),
        r#""today""#
    );
    assert_eq!(
        serde_json::to_string(&NextDayWhen::Tomorrow).unwrap(),
        r#""tomorrow""#
    );
}

/// The DST table (rollover 4, America/New_York): the word compares the local date of
/// `next_day_at` with today's local date, so before 04:00 the next day starts "today".
#[test]
fn next_day_when_across_new_york_dst_changes() {
    let (mut col, clock) = zone_collection("America/New_York", "2024-01-01T12:00:00-05:00");
    let cases = [
        // Spring forward, 2024-03-10 02:00 EST -> 03:00 EDT.
        ("2024-03-10T03:59:59-04:00", NextDayWhen::Today),
        ("2024-03-10T04:30:00-04:00", NextDayWhen::Tomorrow),
        // Fall back, 2024-11-03 02:00 EDT -> 01:00 EST.
        ("2024-11-03T03:30:00-05:00", NextDayWhen::Today),
        ("2024-11-03T04:00:00-05:00", NextDayWhen::Tomorrow),
        // Anki's fixed offset at now puts next_day_at at 04:00 EDT = 03:00 EST: still today.
        ("2024-11-03T01:30:00-04:00", NextDayWhen::Today),
        // Just after midnight on an ordinary day: the day began yesterday, ends today at 04:00.
        ("2024-06-15T00:00:01-04:00", NextDayWhen::Today),
        ("2024-06-15T12:00:00-04:00", NextDayWhen::Tomorrow),
    ];
    for (now, expected) in cases {
        clock.set(now);
        let info = col.congrats_info(None).unwrap();
        assert_eq!(info.next_day_when, expected, "at {now}");
    }
}

/// Rollover 0: the next day starts at the coming local midnight, so "tomorrow", also on both
/// New York DST days, except in the fall-back night's EDT hours (below).
#[test]
fn next_day_when_with_rollover_0_is_tomorrow() {
    let (mut col, clock) = zone_collection("America/New_York", "2024-01-01T12:00:00-05:00");
    col.set_config(ConfigKey::Rollover, &0u8).unwrap();
    for now in [
        "2024-03-09T12:00:00-05:00",
        "2024-03-10T00:00:00-05:00",
        "2024-03-10T03:30:00-04:00",
        "2024-03-10T23:59:59-04:00",
        "2024-11-02T23:59:59-04:00",
        "2024-11-03T01:30:00-05:00",
        "2024-11-03T12:00:00-05:00",
    ] {
        clock.set(now);
        let info = col.congrats_info(None).unwrap();
        assert_eq!(info.next_day_when, NextDayWhen::Tomorrow, "at {now}");
    }
    // Computed in the fall-back night's EDT hours, Anki's fixed EDT offset puts next_day_at at
    // 2024-11-04 00:00 EDT = 2024-11-03 23:00 EST (timing.rs `dst_fall_back_day` quirk). The UI
    // shows 11 PM for it, so the real-offset word is "today".
    clock.set("2024-11-03T01:30:00-04:00");
    let info = col.congrats_info(None).unwrap();
    assert_eq!(info.next_day_at.0, instant("2024-11-04T00:00:00-04:00"));
    assert_eq!(info.next_day_when, NextDayWhen::Today);
}

/// The real-offset choice (owner's answer Q3, ANALYSIS §4): in a zone whose DST change falls at
/// midnight, Anki's fixed offset at now gives next_day_at = 00:00 -03 on 2024-04-07, which is
/// 23:00 -04 on 2024-04-06 at the offset really in effect then (America/Santiago falls back at
/// 03:00 UTC). The UI shows that time as 23:00 today, so the word is "today", not "tomorrow".
#[test]
fn next_day_when_uses_the_real_offset_when_dst_changes_at_midnight() {
    let (mut col, clock) = zone_collection("America/Santiago", "2024-01-01T12:00:00-03:00");
    col.set_config(ConfigKey::Rollover, &0u8).unwrap();
    clock.set("2024-04-06T12:00:00-03:00");
    let info = col.congrats_info(None).unwrap();
    assert_eq!(info.next_day_at.0, instant("2024-04-07T00:00:00-03:00"));
    assert_eq!(info.next_day_when, NextDayWhen::Today);
}

/// A collection whose only review was buried yesterday, before anything built a queue today, and
/// the review's deck.
fn buried_yesterday() -> (Collection, DeckId) {
    let clock = FixedClock::at_secs(NOW);
    let mut col = Collection::new_in_memory(clock.clone()).unwrap();
    let deck = col.add_deck("B").unwrap().output;
    let nt = notetype(&mut col, 1);
    let today = i32::try_from(col.timing_today().unwrap().days_elapsed).unwrap();
    note(&mut col, nt, deck, &[(CardQueue::Review, today, 4)]);
    col.unbury_if_day_rolled_over().unwrap();
    let ids = [crate::ids::CardId(
        col.storage
            .db()
            .query_row("SELECT id FROM cards", [], |row| row.get(0))
            .unwrap(),
    )];
    col.bury_or_suspend_cards(&ids, crate::scheduler::manual::BuryOrSuspendMode::BuryUser)
        .unwrap();
    // Still the same day: it stays buried and uncounted.
    assert_eq!(col.deck_tree_with_counts().unwrap().review_count, 0);
    assert!(col.congrats_info(Some(deck)).unwrap().have_user_buried);
    clock.advance_days(1);
    (col, deck)
}

/// QUEUE-ORDER (finding 1): the deck tree is the first thing read after a night with the app
/// closed, so it unburies yesterday's cards before counting, as Anki's `deck_tree` does
/// (rslib/src/decks/tree.rs:264-267). Undo history is left alone.
#[test]
fn deck_tree_counts_cards_buried_yesterday() {
    let (mut col, deck) = buried_yesterday();
    let undo = col.undo_status();
    let tree = col.deck_tree_with_counts().unwrap();
    assert_eq!(find(&tree, deck).unwrap().review_count, 1);
    assert_eq!(col.undo_status(), undo);
}

/// QUEUE-ORDER (finding 1): the completion screen's facts don't depend on the tree being read
/// first.
#[test]
fn congrats_info_sees_cards_buried_yesterday() {
    let (mut col, deck) = buried_yesterday();
    let info = col.congrats_info(Some(deck)).unwrap();
    assert!(info.review_remaining && !info.have_user_buried);
}

/// QUEUE-ORDER (finding 26): with "apply all parent limits" a deck's counts are capped by every
/// parent (Anki rslib/src/decks/tree.rs:145-154, 274-276), so each row shows what studying that
/// deck gives.
#[test]
fn apply_all_parent_limits_caps_the_subdeck_counts() {
    let mut f = Fixture::new(Some((1, 1)), (20, 20));
    f.col.set_bool(BoolKey::ApplyAllParentLimits, true).unwrap();
    assert_eq!(
        counts(&f.tree()),
        [
            row("", 0, 1, 1),
            row("P", 0, 1, 1),
            row("C1", 0, 0, 1),
            row("C2", 1, 1, 0),
            row("G", 1, 1, 0),
        ]
    );
    // Every scenario: the row equals the gathered queue.
    for (parent, child) in [
        (Some((10, 10)), (3, 2)),
        (Some((1, 1)), (20, 20)),
        (Some((0, 5)), (20, 20)),
        (Some((4, 2)), (1, 50)),
    ] {
        for ignore_review_limit in [false, true] {
            let mut f = Fixture::new(parent, child);
            f.col.set_bool(BoolKey::ApplyAllParentLimits, true).unwrap();
            f.col
                .set_bool(BoolKey::NewCardsIgnoreReviewLimit, ignore_review_limit)
                .unwrap();
            let tree = f.tree();
            for deck in [f.p, f.c1, f.c2, f.g] {
                let node = find(&tree, deck).unwrap();
                let g = f.col.gather_cards(deck).unwrap();
                assert_eq!(
                    (node.new_count as usize, node.review_count as usize),
                    (g.new.len(), g.review.len()),
                    "{parent:?} {child:?} {ignore_review_limit} deck {}",
                    node.name
                );
            }
        }
    }
}
