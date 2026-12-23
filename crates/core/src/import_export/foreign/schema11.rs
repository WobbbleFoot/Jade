//! Schema 11: note types, decks and presets as JSON in `col.models`, `col.decks`, `col.dconf`
//! (ANALYSIS §3, §20.1 key names).
//!
//! Reading is deliberately tolerant: every missing or mistyped key falls back to our default
//! (ANALYSIS §3.6 for presets), and AnkiDroid's 2-element `new.ints` is accepted. Unknown keys are
//! ignored.

use std::collections::HashSet;

use rusqlite::Connection;
use serde_json::{Map, Value};

use super::{ImportSet, OtherBlobs, OtherKind, corrupt, sql};
use crate::deckconfig::{DeckConfig, DeckConfigInner};
use crate::decks::{
    DayLimit, Deck, DeckCommon, DeckKind, FilteredDeck, FilteredSearchTerm, NormalDeck,
};
use crate::error::Result;
use crate::ids::{DeckConfigId, DeckId, NotetypeId, Usn};
use crate::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, NoteFieldConfig, Notetype, NotetypeConfig,
    NotetypeKind,
};
use crate::time::TimestampSecs;

pub(super) fn read(db: &Connection) -> Result<ImportSet> {
    let (models, decks, dconf): (String, String, String) = db
        .query_row("SELECT models, decks, dconf FROM col", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .map_err(sql)?;
    let mut others = OtherBlobs::default();
    let mut keep = |kind: OtherKind, known: &[&str], o: Map<String, Value>| {
        others.keep_unknown_keys(kind, &o, known);
        o
    };
    let mut custom_steps = HashSet::new();
    let mut set = ImportSet {
        notetypes: objects(&models, "models")?
            .map(|o| notetype(keep(OtherKind::Notetype, NOTETYPE_KEYS, o)))
            .collect::<Result<_>>()?,
        decks: objects(&decks, "decks")?
            .map(|o| {
                if let (true, Some(id)) = (has_custom_steps(&o), get_i64(&o, "id")) {
                    custom_steps.insert(DeckId(id));
                }
                deck(keep(OtherKind::Deck, DECK_KEYS, o))
            })
            .collect::<Result<_>>()?,
        presets: objects(&dconf, "dconf")?
            .map(|o| preset(keep(OtherKind::Preset, PRESET_KEYS, o)))
            .collect::<Result<_>>()?,
        ..ImportSet::default()
    };
    set.others = others;
    set.custom_steps = custom_steps;
    set.notetypes.sort_by_key(|n| n.id);
    set.decks.sort_by_key(|d| d.id);
    set.presets.sort_by_key(|p| p.id);
    Ok(set)
}

/// Keys our model reads (or Anki derives); every other key is add-on data kept in `other`
/// (A-P08.04), as Anki's own schema 11 → 18 upgrade does.
const NOTETYPE_KEYS: &[&str] = &[
    "id",
    "name",
    "type",
    "mod",
    "usn",
    "sortf",
    "did",
    "tmpls",
    "flds",
    "css",
    "latexPre",
    "latexPost",
    "latexsvg",
    "req",
    "originalStockKind",
    "originalId",
    "tags",
    "vers",
];
const DECK_KEYS: &[&str] = &[
    "id",
    "name",
    "mod",
    "usn",
    "lrnToday",
    "revToday",
    "newToday",
    "timeToday",
    "collapsed",
    "browserCollapsed",
    "desc",
    "dyn",
    "conf",
    "extendNew",
    "extendRev",
    "md",
    "reviewLimit",
    "newLimit",
    "reviewLimitToday",
    "newLimitToday",
    "desiredRetention",
    "terms",
    "resched",
    "delays",
    "previewDelay",
    "previewAgainSecs",
    "previewHardSecs",
    "previewGoodSecs",
];
const PRESET_KEYS: &[&str] = &[
    "id",
    "name",
    "mod",
    "usn",
    "dyn",
    "maxTaken",
    "autoplay",
    "timer",
    "replayq",
    "new",
    "rev",
    "lapse",
    "newPerDayMinimum",
    "newGatherPriority",
    "newSortOrder",
    "reviewOrder",
    "newMix",
    "interdayLearningMix",
    "stopTimerOnAnswer",
    "secondsToShowQuestion",
    "secondsToShowAnswer",
    "questionAction",
    "answerAction",
    "waitForAudio",
    "buryInterdayLearning",
    "desiredRetention",
    "fsrsWeights",
    "fsrsParams5",
    "fsrsParams6",
    "sm2Retention",
    "ignoreRevlogsBeforeDate",
    "weightSearch",
    "easyDaysPercentages",
];

/// The values of a JSON object column (`{"<id>": {...}, ...}`). Non-object values are skipped.
fn objects(text: &str, column: &str) -> Result<impl Iterator<Item = Map<String, Value>>> {
    let Value::Object(map) = serde_json::from_str::<Value>(text)
        .map_err(|err| corrupt(format!("col.{column}: {err}")))?
    else {
        return Err(corrupt(format!("col.{column} is not a JSON object")));
    };
    Ok(map.into_iter().filter_map(|(_, v)| match v {
        Value::Object(o) => Some(o),
        _ => None,
    }))
}

// Tolerant getters. Numbers may be ints or floats (and some old clients wrote numeric strings).

fn get_i64(o: &Map<String, Value>, key: &str) -> Option<i64> {
    match o.get(key)? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

fn get_f32(o: &Map<String, Value>, key: &str) -> Option<f32> {
    match o.get(key)? {
        Value::Number(n) => n.as_f64().map(|f| f as f32).filter(|f| f.is_finite()),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn get_u32(o: &Map<String, Value>, key: &str) -> Option<u32> {
    get_i64(o, key).and_then(|v| u32::try_from(v.max(0)).ok())
}

fn get_bool(o: &Map<String, Value>, key: &str) -> Option<bool> {
    match o.get(key)? {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_i64().map(|v| v != 0),
        _ => None,
    }
}

fn get_str(o: &Map<String, Value>, key: &str) -> String {
    match o.get(key) {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    }
}

fn get_obj<'a>(o: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    o.get(key).and_then(Value::as_object)
}

fn get_f32_list(o: &Map<String, Value>, key: &str) -> Option<Vec<f32>> {
    let list = o.get(key)?.as_array()?;
    Some(
        list.iter()
            .filter_map(|v| v.as_f64().map(|f| f as f32).filter(|f| f.is_finite()))
            .collect(),
    )
}

/// A-FIX-IMPORT-2: a usn outside i32 is `idOutOfRange` naming the object, as for schema 18.
/// A missing or non-integer usn stays tolerated as 0.
fn usn_of(o: &Map<String, Value>, label: &str) -> Result<Usn> {
    match get_i64(o, "usn") {
        None => Ok(Usn(0)),
        Some(v) => i32::try_from(v).map(Usn).map_err(|_| {
            let id = get_i64(o, "id").unwrap_or(1);
            super::validate::out_of_range(&format!("{label} {id}"), "usn", v)
        }),
    }
}

fn id_of(o: &Map<String, Value>, what: &str) -> Result<i64> {
    get_i64(o, "id").ok_or_else(|| corrupt(format!("a {what} in col has no id")))
}

pub(super) fn notetype(o: Map<String, Value>) -> Result<Notetype> {
    let id = id_of(&o, "notetype")?;
    let list = |key: &str| -> Vec<Map<String, Value>> {
        o.get(key)
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
            .unwrap_or_default()
    };
    // Anki's schema-11 upgrade keeps the array order and renumbers the ords 0..n; the JSON `ord`
    // is ignored (rslib/src/storage/notetype/mod.rs:344-370 writes `update_notetype_fields`,
    // :161-173, by array index). Notes' fields and cards' ords follow the array index.
    let fields: Vec<NoteField> = list("flds")
        .iter()
        .enumerate()
        .map(|(i, f)| NoteField {
            ord: Some(i as u32),
            name: get_str(f, "name"),
            config: NoteFieldConfig {
                sticky: get_bool(f, "sticky").unwrap_or(false),
                rtl: get_bool(f, "rtl").unwrap_or(false),
                font_name: get_str(f, "font"),
                font_size: get_u32(f, "size").unwrap_or(0),
                description: get_str(f, "description"),
                plain_text: get_bool(f, "plainText").unwrap_or(false),
                collapsed: get_bool(f, "collapsed").unwrap_or(false),
                exclude_from_search: get_bool(f, "excludeFromSearch").unwrap_or(false),
                prevent_deletion: get_bool(f, "preventDeletion").unwrap_or(false),
                tag: get_u32(f, "tag"),
                // Anki `NoteFieldSchema11.id` (rslib/src/notetype/schema11.rs:256-258): an exact
                // i64 number, anything else `None` (`default_on_invalid`).
                id: f.get("id").and_then(Value::as_i64),
            },
        })
        .collect();
    let templates: Vec<CardTemplate> = list("tmpls")
        .iter()
        .enumerate()
        .map(|(i, t)| CardTemplate {
            ord: Some(i as u32),
            name: get_str(t, "name"),
            // Schema 11 templates carry no mtime/usn of their own.
            mtime: TimestampSecs(0),
            usn: Usn(0),
            config: CardTemplateConfig {
                q_format: get_str(t, "qfmt"),
                a_format: get_str(t, "afmt"),
                q_format_browser: get_str(t, "bqfmt"),
                a_format_browser: get_str(t, "bafmt"),
                target_deck_id: get_i64(t, "did").filter(|d| *d > 0).map(DeckId),
                browser_font_name: get_str(t, "bfont"),
                browser_font_size: get_u32(t, "bsize").unwrap_or(0),
                // Anki `CardTemplateSchema11.id` (rslib/src/notetype/schema11.rs:368-370), as
                // the field id above.
                id: t.get("id").and_then(Value::as_i64),
            },
        })
        .collect();
    Ok(Notetype {
        id: NotetypeId(id),
        name: get_str(&o, "name"),
        mtime: TimestampSecs(get_i64(&o, "mod").unwrap_or(0)),
        usn: usn_of(&o, "note type")?,
        config: NotetypeConfig {
            kind: if get_i64(&o, "type") == Some(1) {
                NotetypeKind::Cloze
            } else {
                NotetypeKind::Normal
            },
            sort_field_idx: get_u32(&o, "sortf").unwrap_or(0),
            css: get_str(&o, "css"),
            latex_pre: get_str(&o, "latexPre"),
            latex_post: get_str(&o, "latexPost"),
            latex_svg: get_bool(&o, "latexsvg").unwrap_or(false),
            original_stock_kind: get_i64(&o, "originalStockKind").and_then(super::stock_kind),
            original_id: get_i64(&o, "originalId").map(NotetypeId),
        },
        fields,
        templates,
    })
}

/// `[day, count]` today-counter pair.
fn today_pair(o: &Map<String, Value>, key: &str) -> (u32, i32) {
    let Some(list) = o.get(key).and_then(Value::as_array) else {
        return (0, 0);
    };
    let at = |i: usize| list.get(i).and_then(Value::as_i64).unwrap_or(0);
    (
        u32::try_from(at(0).max(0)).unwrap_or(0),
        i32::try_from(at(1)).unwrap_or(0),
    )
}

fn day_limit(o: &Map<String, Value>, key: &str) -> Option<DayLimit> {
    let l = get_obj(o, key)?;
    Some(DayLimit {
        limit: get_u32(l, "limit")?,
        today: get_u32(l, "today").unwrap_or(0),
    })
}

/// A filtered deck's own steps (Anki `Option<Vec<f32>>`, `decks/schema11.rs:149-150`).
fn has_custom_steps(o: &Map<String, Value>) -> bool {
    o.get("delays")
        .and_then(Value::as_array)
        .is_some_and(|steps| !steps.is_empty() && steps.iter().all(Value::is_number))
}

fn deck(o: Map<String, Value>) -> Result<Deck> {
    let id = id_of(&o, "deck")?;
    let (new_day, new_studied) = today_pair(&o, "newToday");
    let (_, review_studied) = today_pair(&o, "revToday");
    let (_, learning_studied) = today_pair(&o, "lrnToday");
    let (_, milliseconds_studied) = today_pair(&o, "timeToday");
    let kind = if get_i64(&o, "dyn").unwrap_or(0) != 0 {
        let terms = o
            .get("terms")
            .and_then(Value::as_array)
            .map(|terms| {
                terms
                    .iter()
                    .filter_map(Value::as_array)
                    .map(|t| FilteredSearchTerm {
                        search: t.first().and_then(Value::as_str).unwrap_or("").to_owned(),
                        limit: t
                            .get(1)
                            .and_then(Value::as_i64)
                            .and_then(|v| u32::try_from(v.max(0)).ok())
                            .unwrap_or(0),
                        order: super::filtered_order(t.get(2).and_then(Value::as_i64).unwrap_or(0)),
                    })
                    .collect()
            })
            .unwrap_or_default();
        DeckKind::Filtered(FilteredDeck {
            reschedule: get_bool(&o, "resched").unwrap_or(true),
            search_terms: terms,
            preview_again_secs: get_u32(&o, "previewAgainSecs").unwrap_or(60),
            preview_hard_secs: get_u32(&o, "previewHardSecs").unwrap_or(600),
            preview_good_secs: get_u32(&o, "previewGoodSecs").unwrap_or(0),
        })
    } else {
        DeckKind::Normal(NormalDeck {
            config_id: DeckConfigId(get_i64(&o, "conf").unwrap_or(1)),
            extend_new: get_u32(&o, "extendNew").unwrap_or(0),
            extend_review: get_u32(&o, "extendRev").unwrap_or(0),
            description: get_str(&o, "desc"),
            markdown_description: get_bool(&o, "md").unwrap_or(false),
            review_limit: get_u32(&o, "reviewLimit"),
            new_limit: get_u32(&o, "newLimit"),
            review_limit_today: day_limit(&o, "reviewLimitToday"),
            new_limit_today: day_limit(&o, "newLimitToday"),
            desired_retention: desired_retention(&o),
        })
    };
    Ok(Deck {
        id: DeckId(id),
        name: get_str(&o, "name"),
        mtime: TimestampSecs(get_i64(&o, "mod").unwrap_or(0)),
        usn: usn_of(&o, "deck")?,
        common: DeckCommon {
            study_collapsed: get_bool(&o, "collapsed").unwrap_or(false),
            browser_collapsed: get_bool(&o, "browserCollapsed").unwrap_or(false),
            last_day_studied: new_day,
            new_studied,
            review_studied,
            learning_studied,
            milliseconds_studied,
        },
        kind,
    })
}

/// Deck-level desired retention. Anki's schema 11 deck stores it as an integer percentage
/// (`decks/schema11.rs:138-139, :373`); older Jade exports wrote `90.0`, so any number is read.
fn desired_retention(o: &Map<String, Value>) -> Option<f32> {
    let v = get_f32(o, "desiredRetention")?;
    Some(if v > 1.0 { v / 100.0 } else { v })
}

fn preset(o: Map<String, Value>) -> Result<DeckConfig> {
    let d = DeckConfigInner::default();
    let empty = Map::new();
    let new = get_obj(&o, "new").unwrap_or(&empty);
    let rev = get_obj(&o, "rev").unwrap_or(&empty);
    let lapse = get_obj(&o, "lapse").unwrap_or(&empty);
    // `ints` = [good, easy, unused]; AnkiDroid writes only 2 elements.
    let ints: Vec<u32> = new
        .get("ints")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|v| {
                    v.as_i64()
                        .and_then(|v| u32::try_from(v.max(0)).ok())
                        .unwrap_or(0)
                })
                .collect()
        })
        .unwrap_or_default();
    let easy_days = get_f32_list(&o, "easyDaysPercentages")
        .filter(|v| v.len() == 7)
        .unwrap_or(d.easy_days_percentages.clone());
    let inner = DeckConfigInner {
        learn_steps: get_f32_list(new, "delays").unwrap_or(d.learn_steps),
        relearn_steps: get_f32_list(lapse, "delays").unwrap_or(d.relearn_steps),
        new_per_day: get_u32(new, "perDay").unwrap_or(d.new_per_day),
        reviews_per_day: get_u32(rev, "perDay").unwrap_or(d.reviews_per_day),
        new_per_day_minimum: get_u32(&o, "newPerDayMinimum").unwrap_or(d.new_per_day_minimum),
        initial_ease: get_f32(new, "initialFactor")
            .map(|f| f / 1000.0)
            .unwrap_or(d.initial_ease),
        easy_multiplier: get_f32(rev, "ease4").unwrap_or(d.easy_multiplier),
        hard_multiplier: get_f32(rev, "hardFactor").unwrap_or(d.hard_multiplier),
        lapse_multiplier: get_f32(lapse, "mult").unwrap_or(d.lapse_multiplier),
        interval_multiplier: get_f32(rev, "ivlFct").unwrap_or(d.interval_multiplier),
        maximum_review_interval: get_u32(rev, "maxIvl").unwrap_or(d.maximum_review_interval),
        minimum_lapse_interval: get_u32(lapse, "minInt").unwrap_or(d.minimum_lapse_interval),
        graduating_interval_good: ints.first().copied().unwrap_or(d.graduating_interval_good),
        graduating_interval_easy: ints.get(1).copied().unwrap_or(d.graduating_interval_easy),
        // Legacy `new.order`: 0 = random, 1 = due (the reverse of the proto enum).
        new_card_insert_order: match get_i64(new, "order") {
            Some(0) => super::insert_order(1),
            _ => super::insert_order(0),
        },
        new_card_gather_priority: get_i64(&o, "newGatherPriority")
            .map_or(d.new_card_gather_priority, super::gather_priority),
        new_card_sort_order: get_i64(&o, "newSortOrder")
            .map_or(d.new_card_sort_order, super::sort_order),
        review_order: get_i64(&o, "reviewOrder").map_or(d.review_order, super::review_order),
        new_mix: get_i64(&o, "newMix").map_or(d.new_mix, super::review_mix),
        interday_learning_mix: get_i64(&o, "interdayLearningMix")
            .map_or(d.interday_learning_mix, super::review_mix),
        leech_action: get_i64(lapse, "leechAction").map_or(d.leech_action, super::leech_action),
        leech_threshold: get_u32(lapse, "leechFails").unwrap_or(d.leech_threshold),
        cap_answer_time_to_secs: get_u32(&o, "maxTaken").unwrap_or(d.cap_answer_time_to_secs),
        show_timer: get_bool(&o, "timer").unwrap_or(d.show_timer),
        stop_timer_on_answer: get_bool(&o, "stopTimerOnAnswer").unwrap_or(d.stop_timer_on_answer),
        seconds_to_show_question: get_f32(&o, "secondsToShowQuestion")
            .unwrap_or(d.seconds_to_show_question),
        seconds_to_show_answer: get_f32(&o, "secondsToShowAnswer")
            .unwrap_or(d.seconds_to_show_answer),
        question_action: get_i64(&o, "questionAction")
            .map_or(d.question_action, super::question_action),
        answer_action: get_i64(&o, "answerAction").map_or(d.answer_action, super::answer_action),
        disable_autoplay: get_bool(&o, "autoplay").map_or(d.disable_autoplay, |a| !a),
        wait_for_audio: get_bool(&o, "waitForAudio").unwrap_or(d.wait_for_audio),
        skip_question_when_replaying_answer: get_bool(&o, "replayq")
            .map_or(d.skip_question_when_replaying_answer, |r| !r),
        bury_new: get_bool(new, "bury").unwrap_or(d.bury_new),
        bury_reviews: get_bool(rev, "bury").unwrap_or(d.bury_reviews),
        bury_interday_learning: get_bool(&o, "buryInterdayLearning")
            .unwrap_or(d.bury_interday_learning),
        desired_retention: get_f32(&o, "desiredRetention").unwrap_or(d.desired_retention),
        fsrs_params_4: get_f32_list(&o, "fsrsWeights").unwrap_or_default(),
        fsrs_params_5: get_f32_list(&o, "fsrsParams5").unwrap_or_default(),
        fsrs_params_6: get_f32_list(&o, "fsrsParams6").unwrap_or_default(),
        historical_retention: get_f32(&o, "sm2Retention").unwrap_or(d.historical_retention),
        ignore_revlogs_before_date: get_str(&o, "ignoreRevlogsBeforeDate"),
        param_search: get_str(&o, "weightSearch"),
        easy_days_percentages: easy_days,
    };
    Ok(DeckConfig {
        id: DeckConfigId(get_i64(&o, "id").unwrap_or(1)),
        name: get_str(&o, "name"),
        mtime: TimestampSecs(get_i64(&o, "mod").unwrap_or(0)),
        usn: usn_of(&o, "preset")?,
        inner,
    })
}
