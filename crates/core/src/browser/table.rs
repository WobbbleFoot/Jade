//! Browser table backend (P06.03, ANALYSIS §17): column metadata, SQL-sorted id search and
//! rows for a visible slice of ids (the UI virtualises; only the visible page is built).
//!
//! Cells are typed (`CellValue`, A-P06.03): the UI formats them through i18n. Dates are local
//! `YYYY-MM-DD` dates (Due as Anki computes it, ANALYSIS §17); text is HTML-stripped, one line and truncated.

use std::collections::HashMap;

use super::{
    BrowserCell, BrowserColumn, BrowserColumnInfo, BrowserMode, BrowserRow, CellValue, RowState,
};
use crate::cards::{Card, CardQueue, CardType, Flag};
use crate::collection::Collection;
use crate::decks::Deck;
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::Notetype;
use crate::scheduler::fsrs::retrievability::data_retrievability;
use crate::scheduler::timing::SchedTimingToday;
use crate::search::SearchOrder;
use crate::template::RenderOptions;
use crate::time::TimestampSecs;

/// Longest cell text, in characters (an ellipsis is appended when cut).
pub(crate) const MAX_CELL_CHARS: usize = 200;

/// All columns in display order.
pub(crate) const ALL_COLUMNS: [BrowserColumn; 21] = [
    BrowserColumn::SortField,
    BrowserColumn::Question,
    BrowserColumn::Answer,
    BrowserColumn::Deck,
    BrowserColumn::Due,
    BrowserColumn::Interval,
    BrowserColumn::Ease,
    BrowserColumn::Stability,
    BrowserColumn::Retrievability,
    BrowserColumn::Reps,
    BrowserColumn::Lapses,
    BrowserColumn::CardCreated,
    BrowserColumn::CardModified,
    BrowserColumn::NoteModified,
    BrowserColumn::Notetype,
    BrowserColumn::Template,
    BrowserColumn::Tags,
    BrowserColumn::Position,
    BrowserColumn::Flag,
    BrowserColumn::OriginalPosition,
    BrowserColumn::CardCount,
];

/// The camelCase key of a column (i18n `browser.column.<key>`).
fn column_key(column: BrowserColumn) -> String {
    serde_json::to_value(column)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

pub(crate) fn column_info(column: BrowserColumn) -> BrowserColumnInfo {
    use BrowserColumn as C;
    let (cards_mode, notes_mode) = match column {
        C::Template | C::Flag | C::Position | C::OriginalPosition => (true, false),
        C::CardCount => (false, true),
        _ => (true, true),
    };
    BrowserColumnInfo {
        column,
        label_key: format!("browser.column.{}", column_key(column)),
        // Rendered text has no SQL order (as in Anki).
        sortable: !matches!(column, C::Question | C::Answer),
        cards_mode,
        notes_mode,
    }
}

fn truncate(text: &str) -> String {
    match text.char_indices().nth(MAX_CELL_CHARS) {
        Some((idx, _)) => format!("{}…", text[..idx].trim_end()),
        None => text.to_owned(),
    }
}

/// A text cell; empty text is `Empty`.
fn cell(text: impl AsRef<str>) -> BrowserCell {
    let text = text.as_ref();
    value(if text.is_empty() {
        CellValue::Empty
    } else {
        CellValue::Text(truncate(text))
    })
}

fn value(value: CellValue) -> BrowserCell {
    BrowserCell {
        value,
        is_rtl: false,
    }
}

fn number(n: impl TryInto<u32>) -> BrowserCell {
    value(CellValue::Number(n.try_into().unwrap_or(u32::MAX)))
}

fn date(text: String) -> BrowserCell {
    value(if text.is_empty() {
        CellValue::Empty
    } else {
        CellValue::Date(text)
    })
}

/// Rounds a non-negative float to `u32` (saturating).
fn round_u32(x: f32) -> u32 {
    x.round().clamp(0.0, u32::MAX as f32) as u32
}

fn difficulty_percent(d: f32) -> u32 {
    round_u32((d - 1.0) / 9.0 * 100.0)
}

/// Everything a page of rows needs, loaded once.
struct PageContext {
    timing: SchedTimingToday,
    fsrs: bool,
    decks: HashMap<DeckId, Deck>,
    notetypes: HashMap<NotetypeId, Notetype>,
}

impl PageContext {
    fn deck_name(&self, card: &Card) -> String {
        let name = |id: DeckId| {
            self.decks
                .get(&id)
                .map(|d| d.name.clone())
                .unwrap_or_default()
        };
        if card.original_deck_id.0 != 0 {
            format!("{} ({})", name(card.deck_id), name(card.original_deck_id))
        } else {
            name(card.deck_id)
        }
    }

    fn home_due(card: &Card) -> i32 {
        if card.original_deck_id.0 != 0 && card.original_due != 0 {
            card.original_due
        } else {
            card.due
        }
    }

    /// Anki's `is_new_type_or_queue` (anki-ref `rslib/src/browser_table.rs:92-94`).
    fn is_new(card: &Card) -> bool {
        card.ctype == CardType::New || card.queue == CardQueue::New
    }

    /// Suspended or buried (Anki's `is_undue_queue`).
    fn is_undue(card: &Card) -> bool {
        (card.queue as i8) < 0
    }

    /// When the card is due, as Anki's browser computes it (`due_time`, anki-ref
    /// `rslib/src/browser_table.rs:101-123`, ANALYSIS §17): the timestamp of an intraday
    /// learning card, or `now + (due - today)` whole days for a day-based due. A suspended or
    /// buried learning card (due is a timestamp) has none.
    fn due_time(&self, card: &Card) -> Option<TimestampSecs> {
        let due = i64::from(Self::home_due(card));
        let due_in_days = card.ctype != CardType::New && due <= 365_000
            || matches!(card.queue, CardQueue::DayLearn | CardQueue::Review)
            || card.ctype == CardType::Review && Self::is_undue(card);
        if card.queue == CardQueue::Learn {
            Some(TimestampSecs(due))
        } else if due_in_days {
            let days = due - i64::from(self.timing.days_elapsed);
            Some(self.timing.now.adding_secs(days.saturating_mul(86_400)))
        } else {
            None
        }
    }

    /// Cards-mode Due cell (Anki `card_due_str`, browser_table.rs:507-522), except that an
    /// intraday learning card keeps Jade's Learning marker (owner, 2026-12-05). Every kind
    /// carries `hidden` when suspended or buried: Anki wraps the text of each in parentheses
    /// (`:517-518`), so "(New #n)" and "((filtered))" (BROWSER-DUE-HIDDEN-NEW).
    fn due_value(&self, col: &Collection, card: &Card) -> CellValue {
        let hidden = Self::is_undue(card);
        if card.original_deck_id.0 != 0 {
            return CellValue::Filtered { hidden };
        }
        if Self::is_new(card) {
            return CellValue::New {
                position: card.due,
                hidden,
            };
        }
        if card.queue == CardQueue::Learn {
            return CellValue::Learning;
        }
        self.due_time(card)
            .map_or(CellValue::Empty, |stamp| CellValue::Due {
                date: local_date(col, stamp),
                hidden,
            })
    }

    /// Notes-mode Due cell (Anki `note_due_str`, browser_table.rs:557-565): the earliest
    /// `due_time` over cards that are not filtered, new, suspended or buried; empty if none.
    fn note_due_value(&self, col: &Collection, cards: &[Card]) -> CellValue {
        cards
            .iter()
            .filter(|c| !(c.original_deck_id.0 != 0 || Self::is_new(c) || Self::is_undue(c)))
            .filter_map(|c| self.due_time(c))
            .min()
            .map_or(CellValue::Empty, |stamp| CellValue::Due {
                date: local_date(col, stamp),
                hidden: false,
            })
    }

    fn interval_value(card: &Card) -> CellValue {
        match card.ctype {
            CardType::New => CellValue::NotStudied,
            CardType::Learn => CellValue::Learning,
            _ => CellValue::Interval {
                days: card.interval,
            },
        }
    }

    fn ease_value(&self, card: &Card) -> CellValue {
        if card.ctype == CardType::New {
            return CellValue::NotStudied;
        }
        if self.fsrs {
            return card
                .data
                .fsrs_difficulty
                .map_or(CellValue::Empty, |d| CellValue::Difficulty {
                    percent: difficulty_percent(d),
                });
        }
        CellValue::Ease {
            percent: u32::from(card.ease_factor / 10),
        }
    }

    fn retrievability(&self, card: &Card) -> Option<f32> {
        if card.ctype == CardType::New {
            return None;
        }
        data_retrievability(
            &card.data,
            i64::from(Self::home_due(card)),
            i64::from(card.interval),
            i64::from(self.timing.days_elapsed),
            self.timing.next_day_at,
            self.timing.now,
        )
    }
}

/// Local calendar date of `stamp` (`YYYY-MM-DD`), using the Clock's UTC offset.
fn local_date(col: &Collection, stamp: TimestampSecs) -> String {
    let offset_secs = i64::from(col.clock().local_offset_mins_at(stamp)) * 60;
    jiff::Timestamp::from_second(stamp.0 - offset_secs)
        .map(|t| jiff::tz::Offset::UTC.to_datetime(t).date().to_string())
        .unwrap_or_default()
}

fn ms_date(col: &Collection, ms: i64) -> String {
    local_date(col, TimestampSecs(ms / 1000))
}

impl Collection {
    pub(crate) fn browser_search_inner(
        &mut self,
        search: &str,
        mode: BrowserMode,
        column: BrowserColumn,
        reverse: bool,
    ) -> Result<Vec<i64>> {
        let order = SearchOrder::Column { column, reverse };
        self.search_ids(search, mode.into(), &order)
    }

    fn page_context(&self) -> Result<PageContext> {
        Ok(PageContext {
            timing: self.timing_today()?,
            fsrs: self.get_preferences()?.fsrs,
            decks: self
                .get_all_decks()?
                .into_iter()
                .map(|d| (d.id, d.shown()))
                .collect(),
            notetypes: HashMap::new(),
        })
    }

    fn page_notetype<'a>(
        &self,
        ctx: &'a mut PageContext,
        id: NotetypeId,
    ) -> Result<Option<&'a Notetype>> {
        if !ctx.notetypes.contains_key(&id)
            && let Some(nt) = self.get_notetype(id)?
        {
            ctx.notetypes.insert(id, nt);
        }
        Ok(ctx.notetypes.get(&id))
    }

    pub(crate) fn browser_rows_inner(
        &mut self,
        ids: &[i64],
        mode: BrowserMode,
        columns: &[BrowserColumn],
    ) -> Result<Vec<BrowserRow>> {
        let mut ctx = self.page_context()?;
        let mut rows = Vec::with_capacity(ids.len());
        for &id in ids {
            // Ids removed since the search are skipped (the UI refreshes on OpChanges).
            let row = match mode {
                BrowserMode::Cards => self.card_row(&mut ctx, CardId(id), columns)?,
                BrowserMode::Notes => self.note_row(&mut ctx, NoteId(id), columns)?,
            };
            rows.extend(row);
        }
        Ok(rows)
    }

    /// Question and answer text of a card (browser templates when present).
    fn qa_text(&mut self, card: CardId) -> Result<(String, String)> {
        let rendered = self.render_card_text(
            card,
            RenderOptions {
                browser: true,
                partial: false,
                fill_empty: false,
            },
        )?;
        let answer = match rendered.answer_html.split_once("<hr id=answer>") {
            Some((_, after)) => after.to_owned(),
            None => rendered.answer_html,
        };
        Ok((
            crate::text::html_to_text_line(&rendered.question_html).into_owned(),
            crate::text::html_to_text_line(&answer).into_owned(),
        ))
    }

    fn sort_field_cell(&self, ctx: &mut PageContext, note: &Note) -> Result<BrowserCell> {
        let rtl = self
            .page_notetype(ctx, note.notetype_id)?
            .and_then(|nt| {
                nt.fields
                    .get(usize::try_from(nt.config.sort_field_idx).unwrap_or(0))
                    .map(|f| f.config.rtl)
            })
            .unwrap_or(false);
        let text = match &note.sort_field {
            Some(text) => crate::text::html_to_text_line(text).into_owned(),
            None => String::new(),
        };
        Ok(BrowserCell {
            is_rtl: rtl,
            ..cell(text)
        })
    }

    fn card_row(
        &mut self,
        ctx: &mut PageContext,
        id: CardId,
        columns: &[BrowserColumn],
    ) -> Result<Option<BrowserRow>> {
        let Some(card) = self.get_card(id)? else {
            return Ok(None);
        };
        let Some(note) = self.get_note(card.note_id)? else {
            return Ok(None);
        };
        let mut qa: Option<(String, String)> = None;
        let mut cells = Vec::with_capacity(columns.len());
        for &column in columns {
            use BrowserColumn as C;
            let c = match column {
                C::SortField => self.sort_field_cell(ctx, &note)?,
                C::Question | C::Answer => {
                    if qa.is_none() {
                        qa = Some(self.qa_text(card.id)?);
                    }
                    let (q, a) = qa
                        .as_ref()
                        .map_or(("", ""), |(q, a)| (q.as_str(), a.as_str()));
                    cell(if column == C::Question { q } else { a })
                }
                C::Deck => cell(ctx.deck_name(&card)),
                C::Due => value(ctx.due_value(self, &card)),
                C::Interval => value(PageContext::interval_value(&card)),
                C::Ease => value(ctx.ease_value(&card)),
                C::Stability => value(
                    card.data
                        .fsrs_stability
                        .filter(|_| card.ctype != CardType::New)
                        .map_or(CellValue::Empty, |s| CellValue::Stability {
                            days: round_u32(s),
                        }),
                ),
                C::Retrievability => {
                    value(ctx.retrievability(&card).map_or(CellValue::Empty, |r| {
                        CellValue::Retrievability {
                            percent: round_u32(r * 100.0),
                        }
                    }))
                }
                C::Reps => number(card.reps),
                C::Lapses => number(card.lapses),
                C::CardCreated => date(ms_date(self, note.id.0)),
                C::CardModified => date(local_date(self, card.mtime)),
                C::NoteModified => date(local_date(self, note.mtime)),
                C::Notetype => cell(
                    self.page_notetype(ctx, note.notetype_id)?
                        .map(|nt| nt.name.clone())
                        .unwrap_or_default(),
                ),
                C::Template => cell(
                    self.page_notetype(ctx, note.notetype_id)?
                        .and_then(|nt| {
                            let idx = if nt.is_cloze() {
                                0
                            } else {
                                usize::from(card.template_idx)
                            };
                            nt.templates.get(idx).map(|t| t.name.clone())
                        })
                        .unwrap_or_default(),
                ),
                C::Tags => cell(note.tags.join(" ")),
                C::Position => {
                    if card.ctype == CardType::New {
                        number(PageContext::home_due(&card).max(0))
                    } else {
                        value(CellValue::Empty)
                    }
                }
                C::Flag => value(match card.flag() {
                    Flag::None => CellValue::Empty,
                    flag => CellValue::Flag(flag),
                }),
                C::OriginalPosition => value(
                    card.data
                        .original_position
                        .map_or(CellValue::Empty, CellValue::Number),
                ),
                C::CardCount => value(CellValue::Empty),
            };
            cells.push(c);
        }
        let marked = note.tags.iter().any(|t| t.eq_ignore_ascii_case("marked"));
        let state = match (card.flag(), card.queue) {
            (Flag::None, _) if marked => RowState::Marked,
            (Flag::None, CardQueue::Suspended) => RowState::Suspended,
            (Flag::None, CardQueue::SchedBuried | CardQueue::UserBuried) => RowState::Buried,
            (Flag::None, _) => RowState::Default,
            (flag, _) => RowState::Flagged(flag),
        };
        Ok(Some(BrowserRow {
            id: id.0,
            cells,
            state,
        }))
    }

    /// Notes mode: card columns aggregate over the note's cards (Anki's notes mode): due =
    /// earliest, interval = average of review and relearning cards, ease and the memory state =
    /// average of non-new cards, reps/lapses = sum, modified = latest; question/answer/deck come from the first card.
    fn note_row(
        &mut self,
        ctx: &mut PageContext,
        id: NoteId,
        columns: &[BrowserColumn],
    ) -> Result<Option<BrowserRow>> {
        let Some(note) = self.get_note(id)? else {
            return Ok(None);
        };
        let mut cards: Vec<Card> = Vec::new();
        for cid in self.card_ids_of_note(id)? {
            cards.extend(self.get_card(cid)?);
        }
        let Some(first) = cards.first().cloned() else {
            return Ok(None);
        };
        let reviewed: Vec<&Card> = cards.iter().filter(|c| c.ctype != CardType::New).collect();
        let mut qa: Option<(String, String)> = None;
        let mut cells = Vec::with_capacity(columns.len());
        for &column in columns {
            use BrowserColumn as C;
            let c = match column {
                C::SortField => self.sort_field_cell(ctx, &note)?,
                C::Question | C::Answer => {
                    if qa.is_none() {
                        qa = Some(self.qa_text(first.id)?);
                    }
                    let (q, a) = qa
                        .as_ref()
                        .map_or(("", ""), |(q, a)| (q.as_str(), a.as_str()));
                    cell(if column == C::Question { q } else { a })
                }
                C::Deck => {
                    let mut names: Vec<String> = cards.iter().map(|c| ctx.deck_name(c)).collect();
                    names.sort();
                    names.dedup();
                    if names.len() > 1 {
                        value(CellValue::Decks {
                            count: u32::try_from(names.len()).unwrap_or(u32::MAX),
                        })
                    } else {
                        cell(names.pop().unwrap_or_default())
                    }
                }
                C::Due => value(ctx.note_due_value(self, &cards)),
                // Learning cards have no interval yet, so they don't count (Anki
                // `interval_str`, anki-ref rslib/src/browser_table.rs:593-610).
                C::Interval => value(if reviewed.is_empty() {
                    CellValue::NotStudied
                } else {
                    let days: Vec<f32> = reviewed
                        .iter()
                        .filter(|c| c.ctype != CardType::Learn)
                        .map(|c| c.interval as f32)
                        .collect();
                    if days.is_empty() {
                        CellValue::Empty
                    } else {
                        CellValue::Interval {
                            days: round_u32(days.iter().sum::<f32>() / days.len() as f32),
                        }
                    }
                }),
                C::Ease => value(if reviewed.is_empty() {
                    CellValue::NotStudied
                } else if ctx.fsrs {
                    let ds: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| c.data.fsrs_difficulty)
                        .collect();
                    if ds.is_empty() {
                        CellValue::Empty
                    } else {
                        CellValue::Difficulty {
                            percent: difficulty_percent(ds.iter().sum::<f32>() / ds.len() as f32),
                        }
                    }
                } else {
                    let total: u32 = reviewed.iter().map(|c| u32::from(c.ease_factor)).sum();
                    CellValue::Ease {
                        percent: total / u32::try_from(reviewed.len()).unwrap_or(1) / 10,
                    }
                }),
                C::Stability => {
                    let ss: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| c.data.fsrs_stability)
                        .collect();
                    value(if ss.is_empty() {
                        CellValue::Empty
                    } else {
                        CellValue::Stability {
                            days: round_u32(ss.iter().sum::<f32>() / ss.len() as f32),
                        }
                    })
                }
                C::Retrievability => {
                    let rs: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| ctx.retrievability(c))
                        .collect();
                    value(if rs.is_empty() {
                        CellValue::Empty
                    } else {
                        CellValue::Retrievability {
                            percent: round_u32(rs.iter().sum::<f32>() / rs.len() as f32 * 100.0),
                        }
                    })
                }
                C::Reps => number(cards.iter().map(|c| c.reps).sum::<u32>()),
                C::Lapses => number(cards.iter().map(|c| c.lapses).sum::<u32>()),
                C::CardCreated => date(ms_date(self, note.id.0)),
                C::CardModified => date(
                    cards
                        .iter()
                        .map(|c| c.mtime)
                        .max_by_key(|t| t.0)
                        .map(|t| local_date(self, t))
                        .unwrap_or_default(),
                ),
                C::NoteModified => date(local_date(self, note.mtime)),
                C::Notetype => cell(
                    self.page_notetype(ctx, note.notetype_id)?
                        .map(|nt| nt.name.clone())
                        .unwrap_or_default(),
                ),
                C::Tags => cell(note.tags.join(" ")),
                C::CardCount => number(cards.len()),
                C::Template | C::Position | C::Flag | C::OriginalPosition => {
                    value(CellValue::Empty)
                }
            };
            cells.push(c);
        }
        let marked = note.tags.iter().any(|t| t.eq_ignore_ascii_case("marked"));
        let state = if marked {
            RowState::Marked
        } else if cards.iter().all(|c| c.queue == CardQueue::Suspended) {
            RowState::Suspended
        } else {
            RowState::Default
        };
        Ok(Some(BrowserRow {
            id: id.0,
            cells,
            state,
        }))
    }
}

#[cfg(test)]
#[path = "table_tests.rs"]
mod tests;
