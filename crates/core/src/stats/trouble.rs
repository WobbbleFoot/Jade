//! Trouble spots of a deck (P18.02, M9): leeches, hardest cards and hardest tags.
//!
//! Counts use every counted answer (D5). Each item carries a Browser search built with the
//! structured search builder (`build_search`), so names are escaped and quoted by the same
//! code that normalises user searches; nothing is concatenated by hand.

use std::cmp::Ordering;
use std::collections::HashMap;

use super::deck_map::HOME_DECK;
use super::graphs::ANSWERS;
use super::insights::{TroubleItem, TroubleSpots};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{CardId, DeckId};
use crate::notes::split_tags;
use crate::search::{SearchJoiner, SearchTerm, build_search};
use crate::text::strip_html;

const LEECH_LIMIT: usize = 10;
const CARD_LIMIT: usize = 10;
const TAG_LIMIT: usize = 5;
/// Minimum counted answers on a card before it can be "hardest".
const CARD_MIN_ANSWERS: u32 = 5;
/// Minimum counted answers over a tag's notes before it can be "hardest".
const TAG_MIN_ANSWERS: u32 = 20;
const LABEL_CHARS: usize = 80;

const IN_SCOPE: &str = "IN (SELECT value FROM json_each(?1))";

fn is_reserved(tag: &str) -> bool {
    tag.eq_ignore_ascii_case("leech") || tag.eq_ignore_ascii_case("marked")
}

/// `wrong / total` as f32; `None` for no answers.
fn rate(wrong: u32, total: u32) -> Option<f32> {
    (total > 0).then(|| (f64::from(wrong) / f64::from(total)) as f32)
}

/// Higher wrong rate first, compared exactly with integers.
fn by_rate_desc(a: (u32, u32), b: (u32, u32)) -> Ordering {
    (u64::from(b.0) * u64::from(a.1)).cmp(&(u64::from(a.0) * u64::from(b.1)))
}

fn label_of(sfld: &str) -> String {
    let plain = strip_html(sfld);
    let one_line = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    one_line.chars().take(LABEL_CHARS).collect()
}

impl Collection {
    /// Leeches, hardest cards and hardest tags in `deck_id` and its subdecks.
    pub fn trouble_spots(&self, deck_id: DeckId) -> Result<TroubleSpots> {
        let (scope, deck_name) = self.insights_scope(deck_id)?;
        let deck_search = |tag: &str| {
            build_search(
                &[
                    SearchTerm::Deck(deck_name.clone()),
                    SearchTerm::Tag(tag.to_owned()),
                ],
                SearchJoiner::And,
            )
        };
        let db = self.storage.db();

        // Leeches: lapses descending, then card id.
        let leech_search = deck_search("leech")?;
        let sql = format!(
            "SELECT c.id, c.lapses, n.sfld FROM cards c JOIN notes n ON n.id = c.nid \
             WHERE {HOME_DECK} {IN_SCOPE} AND n.tags LIKE '% leech %' \
             ORDER BY c.lapses DESC, c.id LIMIT {LEECH_LIMIT}"
        );
        let mut leeches = Vec::new();
        {
            let mut stmt = db.prepare_cached(&sql)?;
            let mut rows = stmt.query([&scope])?;
            while let Some(row) = rows.next()? {
                leeches.push((
                    CardId(row.get(0)?),
                    row.get::<_, u32>(1)?,
                    label_of(&row.get::<_, String>(2)?),
                ));
            }
        }
        let leech_rates = self.answer_counts_of(leeches.iter().map(|l| l.0))?;
        let leeches = leeches
            .into_iter()
            .map(|(id, lapses, label)| {
                let (n, wrong) = leech_rates.get(&id.0).copied().unwrap_or((0, 0));
                TroubleItem {
                    card_id: Some(id),
                    label,
                    wrong_rate: rate(wrong, n),
                    lapses: Some(lapses),
                    search: leech_search.clone(),
                }
            })
            .collect();

        // Hardest cards: wrong rate, then lapses (both descending), then card id.
        let sql = format!(
            "SELECT r.cid, COUNT(*), TOTAL(r.ease = 1), c.lapses FROM revlog r \
             JOIN cards c ON c.id = r.cid \
             WHERE {ANSWERS} AND {HOME_DECK} {IN_SCOPE} \
             GROUP BY r.cid HAVING COUNT(*) >= {CARD_MIN_ANSWERS}"
        );
        let mut hard: Vec<(i64, u32, u32, u32)> = Vec::new();
        {
            let mut stmt = db.prepare_cached(&sql)?;
            let mut rows = stmt.query([&scope])?;
            while let Some(row) = rows.next()? {
                hard.push((
                    row.get(0)?,
                    row.get::<_, u32>(1)?,
                    row.get::<_, f64>(2)? as u32,
                    row.get::<_, u32>(3)?,
                ));
            }
        }
        hard.sort_by(|a, b| {
            by_rate_desc((a.2, a.1), (b.2, b.1))
                .then(b.3.cmp(&a.3))
                .then(a.0.cmp(&b.0))
        });
        hard.truncate(CARD_LIMIT);
        let mut hardest_cards = Vec::with_capacity(hard.len());
        for (cid, n, wrong, lapses) in hard {
            let sfld: String = db
                .query_row(
                    "SELECT n.sfld FROM cards c JOIN notes n ON n.id = c.nid WHERE c.id = ?1",
                    [cid],
                    |r| r.get(0),
                )
                .unwrap_or_default();
            hardest_cards.push(TroubleItem {
                card_id: Some(CardId(cid)),
                label: label_of(&sfld),
                wrong_rate: rate(wrong, n),
                lapses: Some(lapses),
                search: build_search(&[SearchTerm::Text(format!("cid:{cid}"))], SearchJoiner::And)?,
            });
        }

        // Hardest tags: per note sums, split into tags in Rust, grouped case-insensitively.
        let sql = format!(
            "SELECT n.tags, COUNT(*), TOTAL(r.ease = 1) FROM revlog r \
             JOIN cards c ON c.id = r.cid JOIN notes n ON n.id = c.nid \
             WHERE {ANSWERS} AND {HOME_DECK} {IN_SCOPE} GROUP BY c.nid"
        );
        // lowercase key -> (first spelling, answers, wrong)
        let mut tags: HashMap<String, (String, u32, u32)> = HashMap::new();
        {
            let mut stmt = db.prepare_cached(&sql)?;
            let mut rows = stmt.query([&scope])?;
            while let Some(row) = rows.next()? {
                let note_tags: String = row.get(0)?;
                let n: u32 = row.get(1)?;
                let wrong = row.get::<_, f64>(2)? as u32;
                for tag in split_tags(&note_tags) {
                    if is_reserved(&tag) {
                        continue;
                    }
                    let entry = tags
                        .entry(tag.to_lowercase())
                        .or_insert_with(|| (tag.clone(), 0, 0));
                    entry.1 = entry.1.saturating_add(n);
                    entry.2 = entry.2.saturating_add(wrong);
                }
            }
        }
        let mut tags: Vec<(String, String, u32, u32)> = tags
            .into_iter()
            .filter(|(_, (_, n, _))| *n >= TAG_MIN_ANSWERS)
            .map(|(key, (name, n, w))| (key, name, n, w))
            .collect();
        tags.sort_by(|a, b| by_rate_desc((a.3, a.2), (b.3, b.2)).then(a.0.cmp(&b.0)));
        tags.truncate(TAG_LIMIT);
        let hardest_tags = tags
            .into_iter()
            .map(|(_, name, n, wrong)| {
                Ok(TroubleItem {
                    card_id: None,
                    search: deck_search(&name)?,
                    label: name,
                    wrong_rate: rate(wrong, n),
                    lapses: None,
                })
            })
            .collect::<Result<Vec<_>>>()?;

        Ok(TroubleSpots {
            leeches,
            hardest_cards,
            hardest_tags,
        })
    }

    /// `card id -> (counted answers, wrong answers)` for the given cards.
    fn answer_counts_of(
        &self,
        ids: impl Iterator<Item = CardId>,
    ) -> Result<HashMap<i64, (u32, u32)>> {
        let raw: Vec<i64> = ids.map(|c| c.0).collect();
        if raw.is_empty() {
            return Ok(HashMap::new());
        }
        let json = serde_json::to_string(&raw)
            .map_err(|e| crate::error::AppError::internal(e.to_string()))?;
        let sql = format!(
            "SELECT r.cid, COUNT(*), TOTAL(r.ease = 1) FROM revlog r \
             WHERE {ANSWERS} AND r.cid IN (SELECT value FROM json_each(?1)) GROUP BY r.cid"
        );
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query([json])?;
        let mut out = HashMap::new();
        while let Some(row) = rows.next()? {
            out.insert(
                row.get::<_, i64>(0)?,
                (row.get::<_, u32>(1)?, row.get::<_, f64>(2)? as u32),
            );
        }
        Ok(out)
    }
}
