//! Browser table backend (P06.03, ANALYSIS §17): column metadata, SQL-sorted id search and
//! rows for a visible slice of ids (the UI virtualises; only the visible page is built).
//!
//! Cell text is plain (HTML stripped, one line, truncated). Fixed markers follow Anki's
//! browser: `(filtered)`, `(learning)`, `(new)`, `New #n`; dates are local `YYYY-MM-DD`.

use std::collections::HashMap;

use super::{BrowserCell, BrowserColumn, BrowserColumnInfo, BrowserMode, BrowserRow, RowState};
use crate::cards::{Card, CardQueue, CardType, Flag};
use crate::collection::Collection;
use crate::decks::Deck;
use crate::error::Result;
use crate::ids::{CardId, DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::Notetype;
use crate::scheduler::timing::SchedTimingToday;
use crate::search::SearchOrder;
use crate::template::RenderOptions;
use crate::time::TimestampSecs;

/// Longest cell text, in characters (an ellipsis is appended when cut).
pub(crate) const MAX_CELL_CHARS: usize = 200;
const DAY_SECS: i64 = 86_400;
/// FSRS-5 default decay when a card stores none.
const DEFAULT_DECAY: f32 = 0.5;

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

fn cell(text: impl AsRef<str>) -> BrowserCell {
    BrowserCell {
        text: truncate(text.as_ref()),
        is_rtl: false,
    }
}

/// FSRS forgetting curve (P04.04 will provide `current_retrievability`).
fn forgetting_curve(elapsed_days: f32, stability: f32, decay: f32) -> f32 {
    let decay = decay.max(0.01);
    let factor = 0.9f32.powf(-1.0 / decay) - 1.0;
    (1.0 + factor * elapsed_days.max(0.0) / stability.max(0.01)).powf(-decay)
}

/// Compact span for days: `12d`, `1.5mo`, `2.3y`.
fn span(days: f32) -> String {
    if days < 30.0 {
        format!("{}d", days.round())
    } else if days < 365.0 {
        format!("{:.1}mo", days / 30.0)
    } else {
        format!("{:.1}y", days / 365.0)
    }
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

    /// Start of study day `day` as a timestamp.
    fn day_start(&self, day: i32) -> TimestampSecs {
        let ahead = i64::from(day) - i64::from(self.timing.days_elapsed);
        TimestampSecs(self.timing.next_day_at.0 + (ahead - 1) * DAY_SECS)
    }

    fn due_text(&self, col: &Collection, card: &Card) -> String {
        if card.original_deck_id.0 != 0 {
            return "(filtered)".into();
        }
        let text = match (card.ctype, card.queue) {
            (CardType::New, _) => format!("New #{}", card.due),
            (_, CardQueue::Learn | CardQueue::PreviewRepeat) => "(learning)".into(),
            _ => local_date(col, self.day_start(card.due)),
        };
        if (card.queue as i8) < 0 {
            format!("({text})")
        } else {
            text
        }
    }

    fn interval_text(card: &Card) -> String {
        match card.ctype {
            CardType::New => "(new)".into(),
            CardType::Learn => "(learning)".into(),
            _ => span(card.interval as f32),
        }
    }

    fn ease_text(&self, card: &Card) -> String {
        if card.ctype == CardType::New {
            return "(new)".into();
        }
        if self.fsrs {
            return card
                .data
                .fsrs_difficulty
                .map(|d| format!("{}%", ((d - 1.0) / 9.0 * 100.0).round()))
                .unwrap_or_default();
        }
        format!("{}%", card.ease_factor / 10)
    }

    fn retrievability(&self, card: &Card) -> Option<f32> {
        let stability = card.data.fsrs_stability?;
        if card.ctype == CardType::New {
            return None;
        }
        let elapsed = match card.data.last_review_time {
            Some(lrt) => (self.timing.now.0 - lrt.0) as f32 / DAY_SECS as f32,
            None => {
                let last = i64::from(Self::home_due(card)) - i64::from(card.interval);
                (i64::from(self.timing.days_elapsed) - last) as f32
            }
        };
        Some(forgetting_curve(
            elapsed,
            stability,
            card.data.fsrs_decay.unwrap_or(DEFAULT_DECAY),
        ))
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
        Ok(match mode {
            BrowserMode::Cards => self
                .search_cards(search, order)?
                .into_iter()
                .map(|id| id.0)
                .collect(),
            BrowserMode::Notes => self
                .search_notes(search, order)?
                .into_iter()
                .map(|id| id.0)
                .collect(),
        })
    }

    fn page_context(&self) -> Result<PageContext> {
        Ok(PageContext {
            timing: self.timing_today()?,
            fsrs: self.get_preferences()?.fsrs,
            decks: self
                .get_all_decks()?
                .into_iter()
                .map(|d| (d.id, d))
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
        let rendered = self.render_card(
            card,
            RenderOptions {
                browser: true,
                partial: false,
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
                C::Due => cell(ctx.due_text(self, &card)),
                C::Interval => cell(PageContext::interval_text(&card)),
                C::Ease => cell(ctx.ease_text(&card)),
                C::Stability => cell(
                    card.data
                        .fsrs_stability
                        .filter(|_| card.ctype != CardType::New)
                        .map(span)
                        .unwrap_or_default(),
                ),
                C::Retrievability => cell(
                    ctx.retrievability(&card)
                        .map(|r| format!("{}%", (r * 100.0).round()))
                        .unwrap_or_default(),
                ),
                C::Reps => cell(card.reps.to_string()),
                C::Lapses => cell(card.lapses.to_string()),
                C::CardCreated => cell(ms_date(self, note.id.0)),
                C::CardModified => cell(local_date(self, card.mtime)),
                C::NoteModified => cell(local_date(self, note.mtime)),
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
                C::Position => cell(if card.ctype == CardType::New {
                    PageContext::home_due(&card).to_string()
                } else {
                    String::new()
                }),
                C::Flag => cell(match card.flag() {
                    Flag::None => String::new(),
                    flag => (flag as u8).to_string(),
                }),
                C::OriginalPosition => cell(
                    card.data
                        .original_position
                        .map(|p| p.to_string())
                        .unwrap_or_default(),
                ),
                C::CardCount => cell(""),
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
    /// earliest, interval/ease = average of non-new cards, reps/lapses = sum, modified =
    /// latest; question/answer/deck come from the first card.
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
                    names.dedup();
                    cell(if names.len() > 1 {
                        format!("({})", names.len())
                    } else {
                        names.pop().unwrap_or_default()
                    })
                }
                C::Due => {
                    let earliest = cards
                        .iter()
                        .filter(|c| {
                            c.original_deck_id.0 == 0
                                && matches!(c.queue, CardQueue::Review | CardQueue::DayLearn)
                        })
                        .min_by_key(|c| c.due);
                    cell(ctx.due_text(self, earliest.unwrap_or(&first)))
                }
                C::Interval => cell(if reviewed.is_empty() {
                    "(new)".into()
                } else {
                    let total: f32 = reviewed.iter().map(|c| c.interval as f32).sum();
                    span(total / reviewed.len() as f32)
                }),
                C::Ease => cell(if reviewed.is_empty() {
                    "(new)".into()
                } else if ctx.fsrs {
                    let ds: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| c.data.fsrs_difficulty)
                        .collect();
                    if ds.is_empty() {
                        String::new()
                    } else {
                        let avg = ds.iter().sum::<f32>() / ds.len() as f32;
                        format!("{}%", ((avg - 1.0) / 9.0 * 100.0).round())
                    }
                } else {
                    let total: u32 = reviewed.iter().map(|c| u32::from(c.ease_factor)).sum();
                    format!(
                        "{}%",
                        total / u32::try_from(reviewed.len()).unwrap_or(1) / 10
                    )
                }),
                C::Stability => {
                    let ss: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| c.data.fsrs_stability)
                        .collect();
                    cell(if ss.is_empty() {
                        String::new()
                    } else {
                        span(ss.iter().sum::<f32>() / ss.len() as f32)
                    })
                }
                C::Retrievability => {
                    let rs: Vec<f32> = reviewed
                        .iter()
                        .filter_map(|c| ctx.retrievability(c))
                        .collect();
                    cell(if rs.is_empty() {
                        String::new()
                    } else {
                        format!(
                            "{}%",
                            (rs.iter().sum::<f32>() / rs.len() as f32 * 100.0).round()
                        )
                    })
                }
                C::Reps => cell(cards.iter().map(|c| c.reps).sum::<u32>().to_string()),
                C::Lapses => cell(cards.iter().map(|c| c.lapses).sum::<u32>().to_string()),
                C::CardCreated => cell(ms_date(self, note.id.0)),
                C::CardModified => cell(
                    cards
                        .iter()
                        .map(|c| c.mtime)
                        .max_by_key(|t| t.0)
                        .map(|t| local_date(self, t))
                        .unwrap_or_default(),
                ),
                C::NoteModified => cell(local_date(self, note.mtime)),
                C::Notetype => cell(
                    self.page_notetype(ctx, note.notetype_id)?
                        .map(|nt| nt.name.clone())
                        .unwrap_or_default(),
                ),
                C::Tags => cell(note.tags.join(" ")),
                C::CardCount => cell(cards.len().to_string()),
                C::Template | C::Position | C::Flag | C::OriginalPosition => cell(""),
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
