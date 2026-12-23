//! Schema 18: note types, decks and presets in dedicated tables with protobuf blobs
//! (ANALYSIS §3.1, §3.7).

use std::collections::{BTreeMap, HashSet};

use prost::Message;
use rusqlite::Connection;

use super::proto::{
    DayLimitProto, DeckCommonProto, DeckConfigProto, DeckKindContainerProto, DeckKindProto,
    FieldConfigProto, NotetypeConfigProto, TemplateConfigProto,
};
use super::{ImportSet, OtherBlobs, OtherKind, corrupt, sql};
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::decks::{
    DayLimit, Deck, DeckCommon, DeckKind, FilteredDeck, FilteredSearchTerm, NativeDeckName,
    NormalDeck,
};
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId, NotetypeId, Usn};
use crate::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, NoteFieldConfig, Notetype, NotetypeConfig,
    NotetypeKind,
};
use crate::time::TimestampSecs;

pub(super) fn read(db: &Connection) -> Result<ImportSet> {
    let mut others = OtherBlobs::default();
    let mut custom_steps = HashSet::new();
    Ok(ImportSet {
        notetypes: read_notetypes(db, &mut others)?,
        decks: read_decks(db, &mut others, &mut custom_steps)?,
        presets: read_presets(db, &mut others)?,
        others,
        custom_steps,
        ..ImportSet::default()
    })
}

fn decode<M: Message + Default>(blob: &[u8], what: &str, id: i64) -> Result<M> {
    M::decode(blob).map_err(|err| corrupt(format!("{what} {id}: {err}")))
}

fn read_notetypes(db: &Connection, others: &mut OtherBlobs) -> Result<Vec<Notetype>> {
    let mut fields: BTreeMap<i64, Vec<NoteField>> = BTreeMap::new();
    {
        let mut stmt = db
            .prepare("SELECT ntid, ord, name, config FROM fields ORDER BY ntid, ord")
            .map_err(sql)?;
        let mut rows = stmt.query([]).map_err(sql)?;
        while let Some(r) = rows.next().map_err(sql)? {
            let ntid: i64 = r.get(0).map_err(sql)?;
            let blob: Vec<u8> = r.get(3).map_err(sql)?;
            let c: FieldConfigProto = decode(&blob, "field config of notetype", ntid)?;
            fields.entry(ntid).or_default().push(NoteField {
                ord: Some(r.get(1).map_err(sql)?),
                name: r.get(2).map_err(sql)?,
                config: NoteFieldConfig {
                    sticky: c.sticky,
                    rtl: c.rtl,
                    font_name: c.font_name,
                    font_size: c.font_size,
                    description: c.description,
                    plain_text: c.plain_text,
                    collapsed: c.collapsed,
                    exclude_from_search: c.exclude_from_search,
                    prevent_deletion: c.prevent_deletion,
                    tag: c.tag,
                    id: c.id,
                },
            });
        }
    }
    let mut templates: BTreeMap<i64, Vec<CardTemplate>> = BTreeMap::new();
    {
        let mut stmt = db
            .prepare(
                "SELECT ntid, ord, name, mtime_secs, usn, config FROM templates ORDER BY ntid, ord",
            )
            .map_err(sql)?;
        let mut rows = stmt.query([]).map_err(sql)?;
        while let Some(r) = rows.next().map_err(sql)? {
            let ntid: i64 = r.get(0).map_err(sql)?;
            let blob: Vec<u8> = r.get(5).map_err(sql)?;
            let c: TemplateConfigProto = decode(&blob, "template config of notetype", ntid)?;
            templates.entry(ntid).or_default().push(CardTemplate {
                ord: Some(r.get(1).map_err(sql)?),
                name: r.get(2).map_err(sql)?,
                mtime: TimestampSecs(r.get(3).map_err(sql)?),
                usn: Usn(r.get(4).map_err(sql)?),
                config: CardTemplateConfig {
                    q_format: c.q_format,
                    a_format: c.a_format,
                    q_format_browser: c.q_format_browser,
                    a_format_browser: c.a_format_browser,
                    target_deck_id: (c.target_deck_id > 0).then_some(DeckId(c.target_deck_id)),
                    browser_font_name: c.browser_font_name,
                    browser_font_size: c.browser_font_size,
                    id: c.id,
                },
            });
        }
    }
    let mut stmt = db
        .prepare("SELECT id, name, mtime_secs, usn, config FROM notetypes ORDER BY id")
        .map_err(sql)?;
    let mut rows = stmt.query([]).map_err(sql)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(sql)? {
        let id: i64 = r.get(0).map_err(sql)?;
        let blob: Vec<u8> = r.get(4).map_err(sql)?;
        let mut c: NotetypeConfigProto = decode(&blob, "notetype", id)?;
        others.keep(OtherKind::Notetype, id, std::mem::take(&mut c.other));
        out.push(Notetype {
            id: NotetypeId(id),
            name: r.get(1).map_err(sql)?,
            mtime: TimestampSecs(r.get(2).map_err(sql)?),
            usn: Usn(r.get(3).map_err(sql)?),
            config: NotetypeConfig {
                kind: if c.kind == 1 {
                    NotetypeKind::Cloze
                } else {
                    NotetypeKind::Normal
                },
                sort_field_idx: c.sort_field_idx,
                css: c.css,
                latex_pre: c.latex_pre,
                latex_post: c.latex_post,
                latex_svg: c.latex_svg,
                original_stock_kind: super::stock_kind(c.original_stock_kind.into()),
                original_id: c.original_id.map(NotetypeId),
            },
            fields: fields.remove(&id).unwrap_or_default(),
            templates: templates.remove(&id).unwrap_or_default(),
        });
    }
    Ok(out)
}

fn day_limit(limit: Option<DayLimitProto>) -> Option<DayLimit> {
    limit.map(|l| DayLimit {
        limit: l.limit,
        today: l.today,
    })
}

fn read_decks(
    db: &Connection,
    others: &mut OtherBlobs,
    custom_steps: &mut HashSet<DeckId>,
) -> Result<Vec<Deck>> {
    let mut stmt = db
        .prepare("SELECT id, name, mtime_secs, usn, common, kind FROM decks ORDER BY id")
        .map_err(sql)?;
    let mut rows = stmt.query([]).map_err(sql)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(sql)? {
        let id: i64 = r.get(0).map_err(sql)?;
        let name: String = r.get(1).map_err(sql)?;
        let common_blob: Vec<u8> = r.get(4).map_err(sql)?;
        let kind_blob: Vec<u8> = r.get(5).map_err(sql)?;
        let mut common: DeckCommonProto = decode(&common_blob, "deck", id)?;
        others.keep(OtherKind::Deck, id, std::mem::take(&mut common.other));
        let kind: DeckKindContainerProto = decode(&kind_blob, "deck", id)?;
        if let Some(DeckKindProto::Filtered(f)) = &kind.kind
            && !f.delays.is_empty()
        {
            custom_steps.insert(DeckId(id));
        }
        let kind = match kind.kind {
            Some(DeckKindProto::Normal(n)) => DeckKind::Normal(NormalDeck {
                config_id: DeckConfigId(n.config_id),
                extend_new: n.extend_new,
                extend_review: n.extend_review,
                description: n.description,
                markdown_description: n.markdown_description,
                review_limit: n.review_limit,
                new_limit: n.new_limit,
                review_limit_today: day_limit(n.review_limit_today),
                new_limit_today: day_limit(n.new_limit_today),
                desired_retention: n.desired_retention,
            }),
            Some(DeckKindProto::Filtered(f)) => DeckKind::Filtered(FilteredDeck {
                reschedule: f.reschedule,
                search_terms: f
                    .search_terms
                    .into_iter()
                    .map(|t| FilteredSearchTerm {
                        search: t.search,
                        limit: t.limit,
                        order: super::filtered_order(t.order.into()),
                    })
                    .collect(),
                preview_again_secs: f.preview_again_secs,
                preview_hard_secs: f.preview_hard_secs,
                preview_good_secs: f.preview_good_secs,
            }),
            None => return Err(corrupt(format!("deck {id} has no kind"))),
        };
        out.push(Deck {
            id: DeckId(id),
            name: NativeDeckName(name).human_name(),
            mtime: TimestampSecs(r.get(2).map_err(sql)?),
            usn: Usn(r.get(3).map_err(sql)?),
            common: DeckCommon {
                study_collapsed: common.study_collapsed,
                browser_collapsed: common.browser_collapsed,
                last_day_studied: common.last_day_studied,
                new_studied: common.new_studied,
                review_studied: common.review_studied,
                learning_studied: common.learning_studied,
                milliseconds_studied: common.milliseconds_studied,
            },
            kind,
        });
    }
    Ok(out)
}

fn read_presets(db: &Connection, others: &mut OtherBlobs) -> Result<Vec<DeckConfig>> {
    let mut stmt = db
        .prepare("SELECT id, name, mtime_secs, usn, config FROM deck_config ORDER BY id")
        .map_err(sql)?;
    let mut rows = stmt.query([]).map_err(sql)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(sql)? {
        let id: i64 = r.get(0).map_err(sql)?;
        let blob: Vec<u8> = r.get(4).map_err(sql)?;
        let mut c: DeckConfigProto = decode(&blob, "deck preset", id)?;
        others.keep(OtherKind::Preset, id, std::mem::take(&mut c.other));
        out.push(DeckConfig {
            id: DeckConfigId(id),
            name: r.get(1).map_err(sql)?,
            mtime: TimestampSecs(r.get(2).map_err(sql)?),
            usn: Usn(r.get(3).map_err(sql)?),
            inner: preset_inner(c),
        });
    }
    Ok(out)
}

/// Proto → our preset. Values are taken as stored, like Anki (which writes every field).
pub(crate) fn preset_inner(c: DeckConfigProto) -> DeckConfigInner {
    DeckConfigInner {
        learn_steps: c.learn_steps,
        relearn_steps: c.relearn_steps,
        new_per_day: c.new_per_day,
        reviews_per_day: c.reviews_per_day,
        new_per_day_minimum: c.new_per_day_minimum,
        initial_ease: c.initial_ease,
        easy_multiplier: c.easy_multiplier,
        hard_multiplier: c.hard_multiplier,
        lapse_multiplier: c.lapse_multiplier,
        interval_multiplier: c.interval_multiplier,
        maximum_review_interval: c.maximum_review_interval,
        minimum_lapse_interval: c.minimum_lapse_interval,
        graduating_interval_good: c.graduating_interval_good,
        graduating_interval_easy: c.graduating_interval_easy,
        new_card_insert_order: super::insert_order(c.new_card_insert_order.into()),
        new_card_gather_priority: super::gather_priority(c.new_card_gather_priority.into()),
        new_card_sort_order: super::sort_order(c.new_card_sort_order.into()),
        review_order: super::review_order(c.review_order.into()),
        new_mix: super::review_mix(c.new_mix.into()),
        interday_learning_mix: super::review_mix(c.interday_learning_mix.into()),
        leech_action: super::leech_action(c.leech_action.into()),
        leech_threshold: c.leech_threshold,
        cap_answer_time_to_secs: c.cap_answer_time_to_secs,
        show_timer: c.show_timer,
        stop_timer_on_answer: c.stop_timer_on_answer,
        seconds_to_show_question: c.seconds_to_show_question,
        seconds_to_show_answer: c.seconds_to_show_answer,
        question_action: super::question_action(c.question_action.into()),
        answer_action: super::answer_action(c.answer_action.into()),
        disable_autoplay: c.disable_autoplay,
        wait_for_audio: c.wait_for_audio,
        skip_question_when_replaying_answer: c.skip_question_when_replaying_answer,
        bury_new: c.bury_new,
        bury_reviews: c.bury_reviews,
        bury_interday_learning: c.bury_interday_learning,
        desired_retention: c.desired_retention,
        fsrs_params_4: c.fsrs_params_4,
        fsrs_params_5: c.fsrs_params_5,
        fsrs_params_6: c.fsrs_params_6,
        historical_retention: c.historical_retention,
        ignore_revlogs_before_date: c.ignore_revlogs_before_date,
        param_search: c.param_search,
        // Presets written before Easy Days have no list; Anki then uses 1.0 for every day.
        easy_days_percentages: if c.easy_days_percentages.len() == 7 {
            c.easy_days_percentages
        } else {
            vec![1.0; 7]
        },
    }
}
