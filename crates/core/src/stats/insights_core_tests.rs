//! Card map, trouble spots and card insights tests (P18.02, `prompts/phase-18-insights.md`
//! §5 M9/M10, §6, D5, D15). Study days are relative to today (0), rollover 4, `FixedClock`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;
use crate::config::BoolKey;
use crate::decks::{DeckKind, FilteredDeck};
use crate::error::AppErrorKind as ErrorKind;
use crate::ids::DeckId;
use crate::search::{SearchOrder, normalize_search};
use crate::time::FixedClock;

const NOW: i64 = 1_710_084_600;
const DAY: i64 = 86_400;

struct Fx {
    col: Collection,
    today_start: i64,
    next_day_at: i64,
    today: i64,
    seq: i64,
    nseq: i64,
}

impl Fx {
    fn new() -> Self {
        let mut col = Collection::new_in_memory(FixedClock::at_secs(NOW)).unwrap();
        col.set_bool(BoolKey::Fsrs, false).unwrap();
        let timing = col.timing_today().unwrap();
        Self {
            col,
            today_start: timing.next_day_at.0 - DAY,
            next_day_at: timing.next_day_at.0,
            today: i64::from(timing.days_elapsed),
            seq: 0,
            nseq: 0,
        }
    }

    fn deck(&mut self, name: &str) -> DeckId {
        self.col.add_deck(name).unwrap().output
    }

    fn filtered(&mut self, name: &str) -> DeckId {
        let id = self.deck(name);
        let kind = DeckKind::Filtered(FilteredDeck {
            reschedule: true,
            search_terms: Vec::new(),
            preview_again_secs: 60,
            preview_hard_secs: 600,
            preview_good_secs: 0,
        });
        self.col
            .storage
            .db()
            .execute(
                "UPDATE decks SET kind = ?1 WHERE id = ?2",
                rusqlite::params![serde_json::to_string(&kind).unwrap(), id.0],
            )
            .unwrap();
        id
    }

    /// A note with `tags` (space separated) and sort field `sfld`.
    fn note(&mut self, tags: &str, sfld: &str) -> i64 {
        self.nseq += 1;
        let id = 5_000_000 + self.nseq;
        let tags = if tags.is_empty() {
            String::new()
        } else {
            format!(" {tags} ")
        };
        self.col
            .storage
            .db()
            .execute(
                "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) \
                 VALUES (?1, ?2, 1, 0, 0, ?3, ?4, ?4, 0, 0, '')",
                rusqlite::params![id, format!("g{id}"), tags, sfld],
            )
            .unwrap();
        id
    }

    #[allow(clippy::too_many_arguments)]
    fn raw_card(
        &mut self,
        nid: i64,
        did: DeckId,
        odid: i64,
        ctype: i64,
        queue: i64,
        due: i64,
        odue: i64,
        lapses: i64,
    ) -> CardId {
        self.seq += 1;
        let id = 1_000_000_000 + self.seq;
        self.col
            .storage
            .db()
            .execute(
                "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, \
                 reps, lapses, left, odue, odid, flags, data) \
                 VALUES (?1, ?2, ?3, 0, 0, 0, ?4, ?5, ?6, 5, 2500, 4, ?7, 0, ?8, ?9, 0, '')",
                rusqlite::params![id, nid, did.0, ctype, queue, due, lapses, odue, odid],
            )
            .unwrap();
        CardId(id)
    }

    /// A review card in `did` on a fresh note.
    fn card(&mut self, did: DeckId) -> CardId {
        let nid = self.note("", "front");
        self.raw_card(nid, did, 0, 2, 2, self.today + 3, 0, 0)
    }

    fn card_in_note(&mut self, did: DeckId, nid: i64, lapses: i64) -> CardId {
        self.raw_card(nid, did, 0, 2, 2, self.today + 3, 0, lapses)
    }

    /// Revlog id (ms); the card's sequence number is the millisecond part so ids never collide.
    fn rev_id(&self, cid: CardId, day: i64, secs: i64) -> i64 {
        (self.today_start + day * DAY + secs) * 1000 + (cid.0 - 1_000_000_000)
    }

    /// Revlog row `day` study days from today, `secs` after the start of that day.
    fn ans(&mut self, cid: CardId, day: i64, secs: i64, ease: i64, kind: i64, ms: i64) {
        self.col
            .storage
            .db()
            .execute(
                "INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, ?4, ?5)",
                rusqlite::params![
                    self.rev_id(cid, day, secs),
                    cid.0,
                    ease,
                    ms,
                    kind
                ],
            )
            .unwrap();
    }

    /// `n` review answers on separate seconds; `wrong` of them are Again.
    fn answers(&mut self, cid: CardId, n: i64, wrong: i64) {
        for i in 0..n {
            let ease = if i < wrong { 1 } else { 3 };
            self.ans(cid, -3, 100 + i, ease, 1, 1000);
        }
    }

    fn map(&self, deck: DeckId) -> DeckMap {
        self.col.deck_map(deck).unwrap()
    }
}

fn assert_columns_equal(map: &DeckMap) {
    let n = map.card_ids.len();
    assert_eq!(map.right.len(), n);
    assert_eq!(map.wrong.len(), n);
    assert_eq!(map.last_result.len(), n);
    assert_eq!(map.state.len(), n);
    assert_eq!(map.due_day.len(), n);
    assert!(map.card_ids.windows(2).all(|w| w[0].0 < w[1].0));
}

// ---------------------------------------------------------------- deck map

#[test]
fn map_counts_every_counted_answer_and_ignores_manual_rows() {
    // D5: types 0..=3 count (learning, review, relearn, cram); types 4/5 and ease 0 do not.
    let mut fx = Fx::new();
    let d = fx.deck("Map");
    let c = fx.card(d);
    fx.ans(c, -5, 10, 1, 0, 1000); // learn wrong
    fx.ans(c, -5, 20, 3, 0, 1000); // learn right
    fx.ans(c, -4, 10, 4, 1, 1000); // review right
    fx.ans(c, -3, 10, 1, 2, 1000); // relearn wrong
    fx.ans(c, -2, 10, 2, 3, 1000); // cram right
    fx.ans(c, -1, 10, 1, 4, 1000); // manual: ignored
    fx.ans(c, -1, 20, 3, 5, 1000); // rescheduled: ignored
    fx.ans(c, -1, 30, 0, 1, 1000); // ease 0: ignored
    let map = fx.map(d);
    assert_columns_equal(&map);
    assert_eq!(map.card_ids, vec![c]);
    assert_eq!((map.right[0], map.wrong[0]), (3, 2));
    assert_eq!(map.last_result[0], LastResult::Right);
}

#[test]
fn map_last_result_is_the_newest_revlog_id_not_insertion_order() {
    let mut fx = Fx::new();
    let d = fx.deck("Map");
    let a = fx.card(d);
    let b = fx.card(d);
    let never = fx.card(d);
    fx.ans(a, -1, 50, 1, 1, 1000); // newest: wrong
    fx.ans(a, -9, 50, 3, 1, 1000); // inserted later, older: right
    fx.ans(b, -9, 50, 1, 1, 1000);
    fx.ans(b, -1, 50, 3, 1, 1000); // newest: right
    let map = fx.map(d);
    assert_eq!(map.card_ids, vec![a, b, never]);
    assert_eq!(
        map.last_result,
        vec![LastResult::Wrong, LastResult::Right, LastResult::None]
    );
    assert_eq!((map.right[2], map.wrong[2]), (0, 0));
}

#[test]
fn map_last_result_ignores_uncounted_rows_even_when_newest() {
    let mut fx = Fx::new();
    let d = fx.deck("Map");
    let a = fx.card(d);
    fx.ans(a, -3, 50, 3, 1, 1000);
    fx.ans(a, -1, 50, 1, 4, 1000); // manual, newest, ignored
    assert_eq!(fx.map(d).last_result, vec![LastResult::Right]);
}

#[test]
fn map_card_state_covers_suspended_and_both_buried_queues() {
    let mut fx = Fx::new();
    let d = fx.deck("Map");
    let nid = fx.note("", "x");
    let today = fx.today;
    let active = fx.raw_card(nid, d, 0, 2, 2, today, 0, 0);
    let susp = fx.raw_card(nid, d, 0, 2, -1, today, 0, 0);
    let sched = fx.raw_card(nid, d, 0, 2, -2, today, 0, 0);
    let user = fx.raw_card(nid, d, 0, 2, -3, today, 0, 0);
    let map = fx.map(d);
    assert_eq!(map.card_ids, vec![active, susp, sched, user]);
    assert_eq!(
        map.state,
        vec![
            CardState::Active,
            CardState::Suspended,
            CardState::Buried,
            CardState::Buried
        ]
    );
}

#[test]
fn map_due_day_is_a_study_day_offset_and_new_cards_are_max() {
    let mut fx = Fx::new();
    let d = fx.deck("Map");
    let nid = fx.note("", "x");
    let today = fx.today;
    let nda = fx.next_day_at;
    let new = fx.raw_card(nid, d, 0, 0, 0, 7, 0, 0);
    let overdue = fx.raw_card(nid, d, 0, 2, 2, today - 2, 0, 0);
    let later = fx.raw_card(nid, d, 0, 2, 2, today + 9, 0, 0);
    let day_learn = fx.raw_card(nid, d, 0, 3, 3, today + 1, 0, 0);
    // Intraday learning stores a unix timestamp: due tomorrow's first hour -> day 1.
    let intraday_now = fx.raw_card(nid, d, 0, 1, 1, nda - DAY / 2, 0, 0);
    let intraday_tomorrow = fx.raw_card(nid, d, 0, 1, 1, nda + 60, 0, 0);
    // A suspended new card is still "new".
    let susp_new = fx.raw_card(nid, d, 0, 0, -1, 9, 0, 0);
    // A suspended learning card keeps its timestamp in `due`.
    let susp_learn = fx.raw_card(nid, d, 0, 1, -1, nda + 60, 0, 0);
    let map = fx.map(d);
    let at = |c: CardId| map.due_day[map.card_ids.iter().position(|x| *x == c).unwrap()];
    assert_eq!(at(new), i32::MAX);
    assert_eq!(at(overdue), -2);
    assert_eq!(at(later), 9);
    assert_eq!(at(day_learn), 1);
    assert_eq!(at(intraday_now), 0);
    assert_eq!(at(intraday_tomorrow), 1);
    assert_eq!(at(susp_new), i32::MAX);
    assert_eq!(at(susp_learn), 1);
}

#[test]
fn map_covers_the_subtree_and_counts_filtered_cards_under_their_home_deck() {
    let mut fx = Fx::new();
    let parent = fx.deck("P");
    let child = fx.deck("P::C");
    let other = fx.deck("Other");
    let a = fx.card(parent);
    let b = fx.card(child);
    let _o = fx.card(other);
    // A card from P::C currently sitting in a filtered deck (did = filtered, odid = home).
    let filt = fx.filtered("Filtered");
    let nid = fx.note("", "x");
    let borrowed = fx.raw_card(nid, filt, child.0, 2, 2, 0, fx.today + 4, 0);
    fx.ans(borrowed, -1, 10, 1, 1, 1000);
    let map = fx.map(parent);
    assert_columns_equal(&map);
    assert_eq!(map.deck_id, parent);
    assert_eq!(map.card_ids, vec![a, b, borrowed]);
    // Its due day comes from the original due (odue).
    assert_eq!(map.due_day[2], 4);
    assert_eq!(map.wrong[2], 1);
    assert_eq!(fx.map(child).card_ids, vec![b, borrowed]);
}

#[test]
fn map_of_an_empty_or_brand_new_deck_is_empty_not_an_error() {
    let mut fx = Fx::new();
    let d = fx.deck("Empty");
    let map = fx.map(d);
    assert_columns_equal(&map);
    assert!(map.card_ids.is_empty());
    // A deck with cards but a zero-row revlog.
    let c = fx.card(d);
    let map = fx.map(d);
    assert_eq!(map.card_ids, vec![c]);
    assert_eq!((map.right[0], map.wrong[0]), (0, 0));
    assert_eq!(map.last_result[0], LastResult::None);
}

#[test]
fn map_rejects_unknown_and_filtered_decks() {
    let mut fx = Fx::new();
    assert_eq!(
        fx.col.deck_map(DeckId(987_654_321)).unwrap_err().kind,
        ErrorKind::NotFound
    );
    let filtered = fx.filtered("F");
    assert_eq!(
        fx.col.deck_map(filtered).unwrap_err().kind,
        ErrorKind::InvalidInput
    );
}

#[test]
fn map_payload_stays_under_the_d16_byte_budget() {
    // D16: raw payload under 24 bytes per card.
    let per_card = std::mem::size_of::<CardId>()
        + std::mem::size_of::<u32>() * 2
        + std::mem::size_of::<LastResult>()
        + std::mem::size_of::<CardState>()
        + std::mem::size_of::<i32>();
    assert!(per_card < 24, "{per_card} bytes per card");
    let mut fx = Fx::new();
    let d = fx.deck("Big");
    let nid = fx.note("", "x");
    let today = fx.today;
    fx.col.storage.db().execute_batch("BEGIN").unwrap();
    for _ in 0..20_000 {
        fx.raw_card(nid, d, 0, 2, 2, today, 0, 0);
    }
    fx.col.storage.db().execute_batch("COMMIT").unwrap();
    let map = fx.map(d);
    assert_columns_equal(&map);
    assert_eq!(map.card_ids.len(), 20_000);
}

// ------------------------------------------------------------ trouble spots

fn parses(search: &str) {
    normalize_search(search).unwrap_or_else(|e| panic!("{search:?} does not parse: {e:?}"));
}

#[test]
fn leeches_are_ordered_by_lapses_then_id_and_limited_to_ten() {
    // M9: tag:leech, subtree only, lapses desc, card id asc, at most 10.
    let mut fx = Fx::new();
    let d = fx.deck("L");
    let child = fx.deck("L::Sub");
    let other = fx.deck("Other");
    let mut expected = Vec::new();
    for i in 0..12 {
        let nid = fx.note("Leech", &format!("q{i}"));
        let lapses: u32 = if i < 2 { 9 } else { 8 - (i % 3) };
        let did = if i % 2 == 0 { d } else { child };
        expected.push((fx.card_in_note(did, nid, i64::from(lapses)), lapses));
    }
    let onid = fx.note("leech", "elsewhere");
    fx.card_in_note(other, onid, 50);
    let near = fx.note("leechy leech2 marked", "not a leech");
    fx.card_in_note(d, near, 99);
    expected.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.0.cmp(&b.0.0)));
    expected.truncate(10);
    let spots = fx.col.trouble_spots(d).unwrap();
    let got: Vec<_> = spots
        .leeches
        .iter()
        .map(|i| (i.card_id.unwrap(), i.lapses.unwrap()))
        .collect();
    assert_eq!(got, expected);
    assert_eq!(spots.leeches[0].label, "q0");
}

#[test]
fn leech_search_combines_the_deck_with_tag_leech_and_runs() {
    let mut fx = Fx::new();
    let d = fx.deck("Deep::Deck");
    let nid = fx.note("leech", "q");
    let c = fx.card_in_note(d, nid, 3);
    let other = fx.deck("Else");
    let onid = fx.note("leech", "o");
    fx.card_in_note(other, onid, 3);
    let spots = fx.col.trouble_spots(d).unwrap();
    let search = spots.leeches[0].search.clone();
    parses(&search);
    assert_eq!(
        fx.col.search_cards(&search, SearchOrder::None).unwrap(),
        vec![c]
    );
}

#[test]
fn hardest_cards_need_five_answers_and_sort_by_wrong_rate_lapses_then_id() {
    let mut fx = Fx::new();
    let d = fx.deck("H");
    let nid = fx.note("", "front");
    let four = fx.card_in_note(d, nid, 0); // 4 answers: excluded
    fx.answers(four, 4, 4);
    let half_a = fx.card_in_note(d, nid, 1); // 0.5, lapses 1
    fx.answers(half_a, 6, 3);
    let half_b = fx.card_in_note(d, nid, 4); // 0.5, lapses 4 -> before half_a
    fx.answers(half_b, 6, 3);
    let half_c = fx.card_in_note(d, nid, 4); // 0.5, lapses 4, later id
    fx.answers(half_c, 8, 4);
    let worst = fx.card_in_note(d, nid, 0); // 0.8
    fx.answers(worst, 5, 4);
    let fine = fx.card_in_note(d, nid, 0); // 0.0
    fx.answers(fine, 5, 0);
    let spots = fx.col.trouble_spots(d).unwrap();
    let ids: Vec<_> = spots
        .hardest_cards
        .iter()
        .map(|i| i.card_id.unwrap())
        .collect();
    assert_eq!(ids, vec![worst, half_b, half_c, half_a, fine]);
    assert_eq!(spots.hardest_cards[0].wrong_rate, Some(0.8));
    assert_eq!(spots.hardest_cards[1].lapses, Some(4));
    assert_eq!(spots.hardest_cards[0].label, "front");
}

#[test]
fn hardest_cards_are_limited_to_ten_and_count_learning_answers() {
    let mut fx = Fx::new();
    let d = fx.deck("H");
    for _ in 0..12 {
        let c = fx.card(d);
        fx.answers(c, 5, 1);
    }
    // Learning answers count towards the five (D5).
    let learner = fx.card(d);
    for i in 0..5 {
        fx.ans(learner, -2, 10 + i, 1, 0, 500);
    }
    let spots = fx.col.trouble_spots(d).unwrap();
    assert_eq!(spots.hardest_cards.len(), 10);
    assert_eq!(spots.hardest_cards[0].card_id, Some(learner));
    assert_eq!(spots.hardest_cards[0].wrong_rate, Some(1.0));
}

#[test]
fn hardest_card_search_is_cid_and_finds_exactly_that_card() {
    let mut fx = Fx::new();
    let d = fx.deck("H");
    let a = fx.card(d);
    fx.answers(a, 5, 5);
    let b = fx.card(d);
    fx.answers(b, 5, 2);
    let spots = fx.col.trouble_spots(d).unwrap();
    let search = &spots.hardest_cards[0].search;
    parses(search);
    assert_eq!(search, &format!("cid:{}", a.0));
    assert_eq!(
        fx.col.search_cards(search, SearchOrder::None).unwrap(),
        vec![a]
    );
}

#[test]
fn hardest_tags_exclude_leech_and_marked_need_twenty_and_split_note_tags() {
    let mut fx = Fx::new();
    let d = fx.deck("T");
    let child = fx.deck("T::Sub");
    let other = fx.deck("Other");
    // Note 1 (tags: hard, leech): 10 answers, 8 wrong.
    let n1 = fx.note("hard leech", "n1");
    let c1 = fx.card_in_note(d, n1, 0);
    fx.answers(c1, 10, 8);
    // Note 2 (tags: hard, MARKED, mid): 10 answers, 2 wrong; two cards of one note add up.
    let n2 = fx.note("hard marked mid", "n2");
    let c2 = fx.card_in_note(child, n2, 0);
    fx.answers(c2, 5, 1);
    let c2b = fx.card_in_note(child, n2, 0);
    fx.answers(c2b, 5, 1);
    // Note 3 (tag: mid, easy): 10 answers, 0 wrong. Tag easy stays at 10 (<20).
    let n3 = fx.note("mid easy", "n3");
    let c3 = fx.card_in_note(d, n3, 0);
    fx.answers(c3, 10, 0);
    // Note in another deck must not count.
    let n4 = fx.note("mid", "n4");
    let c4 = fx.card_in_note(other, n4, 0);
    fx.answers(c4, 40, 40);
    let spots = fx.col.trouble_spots(d).unwrap();
    let got: Vec<_> = spots
        .hardest_tags
        .iter()
        .map(|i| (i.label.as_str(), i.wrong_rate.unwrap()))
        .collect();
    // hard: 20 answers, 10 wrong = 0.5 (leech note counted for `hard`). mid: 20 answers, 2 wrong.
    assert_eq!(got, vec![("hard", 0.5), ("mid", 0.1)]);
    assert!(spots.hardest_tags.iter().all(|i| i.card_id.is_none()));
}

#[test]
fn hardest_tags_tie_break_alphabetically_and_limit_to_five() {
    let mut fx = Fx::new();
    let d = fx.deck("T");
    for tag in ["zeta", "alpha", "mid", "beta", "gamma", "delta", "eps"] {
        let n = fx.note(tag, tag);
        let c = fx.card_in_note(d, n, 0);
        fx.answers(c, 20, 10);
    }
    let spots = fx.col.trouble_spots(d).unwrap();
    let tags: Vec<_> = spots.hardest_tags.iter().map(|i| i.label.clone()).collect();
    assert_eq!(tags, vec!["alpha", "beta", "delta", "eps", "gamma"]);
}

#[test]
fn tag_and_deck_searches_with_awkward_names_parse_and_match_literally() {
    // VERIFY-3: names with spaces, quotes, wildcards and backslashes stay literal.
    let mut fx = Fx::new();
    let d = fx.deck("Odd \"Name\" _x*::Kid");
    let plain = fx.deck("Odd Name");
    // Tags cannot contain spaces; use awkward but legal ones.
    let nid = fx.note("a*b c_d", "q");
    let c = fx.card_in_note(d, nid, 0);
    fx.answers(c, 20, 20);
    let nid2 = fx.note("axb", "q");
    let c2 = fx.card_in_note(plain, nid2, 0);
    fx.answers(c2, 20, 20);
    let spots = fx.col.trouble_spots(d).unwrap();
    assert_eq!(spots.hardest_tags.len(), 2);
    for item in &spots.hardest_tags {
        parses(&item.search);
        let found = fx.col.search_cards(&item.search, SearchOrder::None).unwrap();
        // Only the one card in the deck carries the tag; the other deck's `axb` and the sibling
        // deck never match through a wildcard.
        assert_eq!(found, vec![c], "{}", item.search);
    }
}

#[test]
fn trouble_spots_of_empty_and_unknown_decks() {
    let mut fx = Fx::new();
    let d = fx.deck("Empty");
    let spots = fx.col.trouble_spots(d).unwrap();
    assert!(spots.leeches.is_empty());
    assert!(spots.hardest_cards.is_empty());
    assert!(spots.hardest_tags.is_empty());
    // Cards but no revlog at all.
    fx.card(d);
    let spots = fx.col.trouble_spots(d).unwrap();
    assert!(spots.hardest_cards.is_empty() && spots.hardest_tags.is_empty());
    assert_eq!(
        fx.col.trouble_spots(DeckId(987_654_321)).unwrap_err().kind,
        ErrorKind::NotFound
    );
}

// ------------------------------------------------------------ card insights

#[test]
fn card_insights_tally_last_result_and_average_time() {
    let mut fx = Fx::new();
    let d = fx.deck("C");
    let nid = fx.note("", "x");
    let c = fx.card_in_note(d, nid, 3);
    fx.ans(c, -4, 10, 1, 0, 1000);
    fx.ans(c, -3, 10, 3, 1, 2000);
    fx.ans(c, -2, 10, 1, 2, 3000);
    fx.ans(c, -1, 10, 4, 3, 4000);
    fx.ans(c, -1, 20, 3, 4, 9999); // manual: ignored everywhere
    let got = fx.col.card_insights(c).unwrap();
    assert_eq!(got.card_id, c);
    assert_eq!((got.right, got.wrong), (2, 2));
    assert_eq!(got.last_result, LastResult::Right);
    assert_eq!(got.lapses, 3);
    assert_eq!(got.avg_ms, Some(2500));
    let newest = fx.rev_id(c, -1, 10);
    assert_eq!(got.last_answered_ms, Some(newest));
}

#[test]
fn right_streak_counts_rights_ending_at_the_latest_answer() {
    // D15.
    let mut fx = Fx::new();
    let d = fx.deck("C");
    let a = fx.card(d);
    for (i, ease) in [3, 1, 3, 4, 2].into_iter().enumerate() {
        fx.ans(a, -6 + i as i64, 10, ease, 1, 1000);
    }
    assert_eq!(fx.col.card_insights(a).unwrap().right_streak, 3);
    let b = fx.card(d);
    for (i, ease) in [3, 3, 1].into_iter().enumerate() {
        fx.ans(b, -6 + i as i64, 10, ease, 1, 1000);
    }
    let got = fx.col.card_insights(b).unwrap();
    assert_eq!(got.right_streak, 0);
    assert_eq!(got.last_result, LastResult::Wrong);
    // An uncounted newest row does not break the streak.
    let c = fx.card(d);
    fx.ans(c, -3, 10, 3, 1, 1000);
    fx.ans(c, -2, 10, 3, 1, 1000);
    fx.ans(c, -1, 10, 1, 5, 1000);
    assert_eq!(fx.col.card_insights(c).unwrap().right_streak, 2);
    // All rights.
    let e = fx.card(d);
    for i in 0..4 {
        fx.ans(e, -6 + i, 10, 3, 1, 1000);
    }
    assert_eq!(fx.col.card_insights(e).unwrap().right_streak, 4);
}

#[test]
fn card_insights_of_a_card_without_revlog_is_empty() {
    let mut fx = Fx::new();
    let d = fx.deck("C");
    let nid = fx.note("", "x");
    let c = fx.card_in_note(d, nid, 2);
    let got = fx.col.card_insights(c).unwrap();
    assert_eq!((got.right, got.wrong, got.right_streak), (0, 0, 0));
    assert_eq!(got.last_result, LastResult::None);
    assert_eq!(got.last_answered_ms, None);
    assert_eq!(got.avg_ms, None);
    assert_eq!(got.lapses, 2);
    // Only manual rows: still empty.
    fx.ans(c, -1, 10, 3, 4, 500);
    let got = fx.col.card_insights(c).unwrap();
    assert_eq!(got.last_answered_ms, None);
    assert_eq!(got.avg_ms, None);
}

#[test]
fn card_insights_of_a_missing_card_is_not_found() {
    let fx = Fx::new();
    assert_eq!(
        fx.col.card_insights(CardId(42)).unwrap_err().kind,
        ErrorKind::NotFound
    );
}

#[test]
fn card_insights_match_the_map_for_the_same_card() {
    let mut fx = Fx::new();
    let d = fx.deck("C");
    let c = fx.card(d);
    fx.answers(c, 7, 3);
    fx.ans(c, -1, 10, 1, 1, 500);
    let map = fx.map(d);
    let got = fx.col.card_insights(c).unwrap();
    assert_eq!((map.right[0], map.wrong[0]), (got.right, got.wrong));
    assert_eq!(map.last_result[0], got.last_result);
}

#[test]
#[ignore = "release-only budget: cargo nextest run --release --run-ignored only deck_map_budget"]
fn deck_map_budget() {
    // D16: a 50,000-card deck map in under 200 ms.
    let mut fx = Fx::new();
    let d = fx.deck("Big");
    let nid = fx.note("", "x");
    let (today, start) = (fx.today, fx.today_start);
    let db = fx.col.storage.db();
    db.execute_batch("BEGIN").unwrap();
    for i in 0..50_000i64 {
        let cid = 1_000_000_000 + i;
        db.execute(
            "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, \
             lapses, left, odue, odid, flags, data) \
             VALUES (?1, ?2, ?3, 0, 0, 0, 2, 2, ?4, 5, 2500, 4, 0, 0, 0, 0, 0, '')",
            rusqlite::params![cid, nid, d.0, today + i % 30],
        )
        .unwrap();
        for k in 0..3i64 {
            db.execute(
                "INSERT INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) \
                 VALUES (?1, ?2, 0, ?3, 1, 1, 2500, 4000, 1)",
                rusqlite::params![(start - (k + 1) * DAY) * 1000 + i, cid, 1 + (i + k) % 4],
            )
            .unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    let t = std::time::Instant::now();
    let map = fx.map(d);
    let took = t.elapsed();
    assert_eq!(map.card_ids.len(), 50_000);
    assert!(took.as_millis() < 200, "deck_map took {took:?}");
    let t = std::time::Instant::now();
    fx.col.trouble_spots(d).unwrap();
    eprintln!("deck_map {took:?}, trouble_spots {:?}", t.elapsed());
}
