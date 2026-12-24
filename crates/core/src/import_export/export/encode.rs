//! Our model → Anki's storage forms: schema 18 protobuf blobs and schema 11 JSON. These are the
//! inverses of the P08.02 readers (`foreign/schema18.rs`, `foreign/schema11.rs`) and reuse their
//! enum tables, so a value always round-trips through the same mapping.

use prost::Message;
use serde_json::{Value, json};

use super::super::foreign::proto::{
    DayLimitProto, DeckCommonProto, DeckConfigProto, DeckKindContainerProto, DeckKindProto,
    FieldConfigProto, FilteredDeckProto, NormalDeckProto, NotetypeConfigProto, SearchTermProto,
    TemplateConfigProto,
};
use super::super::foreign::{
    answer_action, filtered_order, gather_priority, insert_order, leech_action, question_action,
    review_mix, review_order, sort_order, stock_kind,
};
use crate::deckconfig::DeckConfig;
use crate::decks::{DayLimit, Deck, DeckKind};
use crate::notetype::{CardTemplate, NoteField, Notetype, NotetypeKind};
use crate::search::search_for_anki;

/// The proto number the P08.02 mapper turns into `value` (0 when none does).
fn number_of<T: PartialEq>(value: &T, forward: impl Fn(i64) -> T) -> i32 {
    (0..=32)
        .find(|n| forward(*n) == *value)
        .and_then(|n| i32::try_from(n).ok())
        .unwrap_or(0)
}

fn stock_number(nt: &Notetype) -> i32 {
    match nt.config.original_stock_kind {
        Some(kind) => number_of(&Some(kind), stock_kind),
        None => 0,
    }
}

fn kind_number(nt: &Notetype) -> i32 {
    i32::from(nt.config.kind == NotetypeKind::Cloze)
}

// --- schema 18 ---

pub(super) fn notetype_config(nt: &Notetype, other: Option<&[u8]>) -> Vec<u8> {
    NotetypeConfigProto {
        kind: kind_number(nt),
        sort_field_idx: nt.config.sort_field_idx,
        css: nt.config.css.clone(),
        target_deck_id_unused: 0,
        latex_pre: nt.config.latex_pre.clone(),
        latex_post: nt.config.latex_post.clone(),
        latex_svg: nt.config.latex_svg,
        original_stock_kind: stock_number(nt),
        original_id: nt.config.original_id.map(|id| id.0),
        other: other.unwrap_or_default().to_vec(),
    }
    .encode_to_vec()
}

pub(super) fn field_config(field: &NoteField) -> Vec<u8> {
    let c = &field.config;
    FieldConfigProto {
        sticky: c.sticky,
        rtl: c.rtl,
        font_name: c.font_name.clone(),
        font_size: c.font_size,
        description: c.description.clone(),
        plain_text: c.plain_text,
        collapsed: c.collapsed,
        exclude_from_search: c.exclude_from_search,
        id: c.id,
        tag: c.tag,
        prevent_deletion: c.prevent_deletion,
    }
    .encode_to_vec()
}

pub(super) fn template_config(template: &CardTemplate) -> Vec<u8> {
    let c = &template.config;
    TemplateConfigProto {
        q_format: c.q_format.clone(),
        a_format: c.a_format.clone(),
        q_format_browser: c.q_format_browser.clone(),
        a_format_browser: c.a_format_browser.clone(),
        target_deck_id: c.target_deck_id.map_or(0, |d| d.0),
        browser_font_name: c.browser_font_name.clone(),
        browser_font_size: c.browser_font_size,
        id: c.id,
    }
    .encode_to_vec()
}

fn day_limit(limit: Option<DayLimit>) -> Option<DayLimitProto> {
    limit.map(|l| DayLimitProto {
        limit: l.limit,
        today: l.today,
    })
}

pub(super) fn deck_common(deck: &Deck, other: Option<&[u8]>) -> Vec<u8> {
    let c = &deck.common;
    DeckCommonProto {
        study_collapsed: c.study_collapsed,
        browser_collapsed: c.browser_collapsed,
        last_day_studied: c.last_day_studied,
        new_studied: c.new_studied,
        review_studied: c.review_studied,
        learning_studied: c.learning_studied,
        milliseconds_studied: c.milliseconds_studied,
        other: other.unwrap_or_default().to_vec(),
    }
    .encode_to_vec()
}

pub(super) fn deck_kind(deck: &Deck) -> Vec<u8> {
    let kind = match &deck.kind {
        DeckKind::Normal(n) => DeckKindProto::Normal(NormalDeckProto {
            config_id: n.config_id.0,
            extend_new: n.extend_new,
            extend_review: n.extend_review,
            description: n.description.clone(),
            markdown_description: n.markdown_description,
            review_limit: n.review_limit,
            new_limit: n.new_limit,
            review_limit_today: day_limit(n.review_limit_today),
            new_limit_today: day_limit(n.new_limit_today),
            desired_retention: n.desired_retention,
        }),
        DeckKind::Filtered(f) => DeckKindProto::Filtered(FilteredDeckProto {
            reschedule: f.reschedule,
            search_terms: f
                .search_terms
                .iter()
                .map(|t| SearchTermProto {
                    search: search_for_anki(&t.search),
                    limit: t.limit,
                    order: number_of(&t.order, filtered_order),
                })
                .collect(),
            delays: Vec::new(),
            preview_delay: 0,
            preview_again_secs: f.preview_again_secs,
            preview_hard_secs: f.preview_hard_secs,
            preview_good_secs: f.preview_good_secs,
        }),
    };
    DeckKindContainerProto { kind: Some(kind) }.encode_to_vec()
}

pub(super) fn preset_config(preset: &DeckConfig, other: Option<&[u8]>) -> Vec<u8> {
    let c = &preset.inner;
    DeckConfigProto {
        learn_steps: c.learn_steps.clone(),
        relearn_steps: c.relearn_steps.clone(),
        fsrs_params_4: c.fsrs_params_4.clone(),
        easy_days_percentages: c.easy_days_percentages.clone(),
        fsrs_params_5: c.fsrs_params_5.clone(),
        fsrs_params_6: c.fsrs_params_6.clone(),
        new_per_day: c.new_per_day,
        reviews_per_day: c.reviews_per_day,
        initial_ease: c.initial_ease,
        easy_multiplier: c.easy_multiplier,
        hard_multiplier: c.hard_multiplier,
        lapse_multiplier: c.lapse_multiplier,
        interval_multiplier: c.interval_multiplier,
        maximum_review_interval: c.maximum_review_interval,
        minimum_lapse_interval: c.minimum_lapse_interval,
        graduating_interval_good: c.graduating_interval_good,
        graduating_interval_easy: c.graduating_interval_easy,
        new_card_insert_order: number_of(&c.new_card_insert_order, insert_order),
        leech_action: number_of(&c.leech_action, leech_action),
        leech_threshold: c.leech_threshold,
        disable_autoplay: c.disable_autoplay,
        cap_answer_time_to_secs: c.cap_answer_time_to_secs,
        show_timer: c.show_timer,
        skip_question_when_replaying_answer: c.skip_question_when_replaying_answer,
        bury_new: c.bury_new,
        bury_reviews: c.bury_reviews,
        bury_interday_learning: c.bury_interday_learning,
        new_mix: number_of(&c.new_mix, review_mix),
        interday_learning_mix: number_of(&c.interday_learning_mix, review_mix),
        new_card_sort_order: number_of(&c.new_card_sort_order, sort_order),
        review_order: number_of(&c.review_order, review_order),
        new_card_gather_priority: number_of(&c.new_card_gather_priority, gather_priority),
        new_per_day_minimum: c.new_per_day_minimum,
        question_action: number_of(&c.question_action, question_action),
        desired_retention: c.desired_retention,
        stop_timer_on_answer: c.stop_timer_on_answer,
        historical_retention: c.historical_retention,
        seconds_to_show_question: c.seconds_to_show_question,
        seconds_to_show_answer: c.seconds_to_show_answer,
        answer_action: number_of(&c.answer_action, answer_action),
        wait_for_audio: c.wait_for_audio,
        param_search: search_for_anki(&c.param_search),
        ignore_revlogs_before_date: c.ignore_revlogs_before_date.clone(),
        other: other.unwrap_or_default().to_vec(),
    }
    .encode_to_vec()
}

// --- schema 11 (key names: ANALYSIS §20.1) ---

/// Schema 11 keeps add-on data as extra top-level keys: merge the `other` JSON object back in
/// (keys our encoder writes win). A blob that isn't a JSON object can't be expressed in
/// schema 11 and is left out.
fn merge_other(mut object: Value, other: Option<&[u8]>) -> Value {
    if let (Some(map), Some(bytes)) = (object.as_object_mut(), other)
        && let Ok(Value::Object(extra)) = serde_json::from_slice::<Value>(bytes)
    {
        for (k, v) in extra {
            map.entry(k).or_insert(v);
        }
    }
    object
}

pub(super) fn notetype_json(nt: &Notetype, other: Option<&[u8]>) -> Value {
    let flds: Vec<Value> = nt
        .fields
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let c = &f.config;
            json!({
                "name": f.name, "ord": i, "sticky": c.sticky, "rtl": c.rtl,
                "font": c.font_name, "size": c.font_size, "description": c.description,
                "plainText": c.plain_text, "collapsed": c.collapsed,
                "excludeFromSearch": c.exclude_from_search, "id": c.id,
                "tag": c.tag, "preventDeletion": c.prevent_deletion, "media": [],
            })
        })
        .collect();
    let tmpls: Vec<Value> = nt
        .templates
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let c = &t.config;
            json!({
                "name": t.name, "ord": i, "qfmt": c.q_format, "afmt": c.a_format,
                "bqfmt": c.q_format_browser, "bafmt": c.a_format_browser,
                "did": c.target_deck_id.map(|d| d.0), "bfont": c.browser_font_name,
                "bsize": c.browser_font_size, "id": c.id,
            })
        })
        .collect();
    merge_other(
        json!({
            "id": nt.id.0, "name": nt.name, "type": kind_number(nt), "mod": nt.mtime.0,
            "usn": 0, "sortf": nt.config.sort_field_idx, "did": Value::Null, "tmpls": tmpls,
            "flds": flds, "css": nt.config.css, "latexPre": nt.config.latex_pre,
            "latexPost": nt.config.latex_post, "latexsvg": nt.config.latex_svg, "req": [],
            "tags": [], "vers": [], "originalStockKind": stock_number(nt),
            "originalId": nt.config.original_id.map(|id| id.0),
        }),
        other,
    )
}

pub(super) fn deck_json(deck: &Deck, other: Option<&[u8]>) -> Value {
    let c = &deck.common;
    let mut o = json!({
        "id": deck.id.0, "name": deck.name, "mod": deck.mtime.0, "usn": 0,
        "lrnToday": [c.last_day_studied, c.learning_studied],
        "revToday": [c.last_day_studied, c.review_studied],
        "newToday": [c.last_day_studied, c.new_studied],
        "timeToday": [c.last_day_studied, c.milliseconds_studied],
        "collapsed": c.study_collapsed, "browserCollapsed": c.browser_collapsed,
    });
    let extra = match &deck.kind {
        DeckKind::Normal(n) => json!({
            "dyn": 0, "desc": n.description, "md": n.markdown_description,
            "conf": n.config_id.0, "extendNew": n.extend_new, "extendRev": n.extend_review,
            "reviewLimit": n.review_limit, "newLimit": n.new_limit,
            "reviewLimitToday": n.review_limit_today.map(|l| json!({"limit": l.limit, "today": l.today})),
            "newLimitToday": n.new_limit_today.map(|l| json!({"limit": l.limit, "today": l.today})),
            // An integer: Anki drops anything else (`decks/schema11.rs:138-139`).
            "desiredRetention": n.desired_retention.map(|r| (r * 100.0).round() as u32),
        }),
        DeckKind::Filtered(f) => json!({
            "dyn": 1, "desc": "", "resched": f.reschedule,
            "terms": f.search_terms.iter()
                .map(|t| json!([search_for_anki(&t.search), t.limit, number_of(&t.order, filtered_order)]))
                .collect::<Vec<_>>(),
            "delays": Value::Null, "previewDelay": 0,
            "previewAgainSecs": f.preview_again_secs, "previewHardSecs": f.preview_hard_secs,
            "previewGoodSecs": f.preview_good_secs,
        }),
    };
    if let (Some(o), Value::Object(extra)) = (o.as_object_mut(), extra) {
        o.extend(extra);
    }
    merge_other(o, other)
}

pub(super) fn preset_json(preset: &DeckConfig, other: Option<&[u8]>) -> Value {
    let c = &preset.inner;
    // Legacy `new.order`: 0 = random, 1 = due (reverse of the proto enum).
    let legacy_order = 1 - number_of(&c.new_card_insert_order, insert_order).clamp(0, 1);
    merge_other(
        json!({
            "id": preset.id.0, "name": preset.name, "mod": preset.mtime.0, "usn": 0, "dyn": false,
            "maxTaken": c.cap_answer_time_to_secs, "autoplay": !c.disable_autoplay,
            "timer": i32::from(c.show_timer), "replayq": !c.skip_question_when_replaying_answer,
            "new": {
                "bury": c.bury_new, "delays": c.learn_steps,
                "initialFactor": (c.initial_ease * 1000.0).round() as i64,
                "ints": [c.graduating_interval_good, c.graduating_interval_easy, 0],
                "order": legacy_order, "perDay": c.new_per_day,
            },
            "rev": {
                "bury": c.bury_reviews, "ease4": c.easy_multiplier, "ivlFct": c.interval_multiplier,
                "maxIvl": c.maximum_review_interval, "perDay": c.reviews_per_day,
                "hardFactor": c.hard_multiplier,
            },
            "lapse": {
                "delays": c.relearn_steps, "leechAction": number_of(&c.leech_action, leech_action),
                "leechFails": c.leech_threshold, "minInt": c.minimum_lapse_interval,
                "mult": c.lapse_multiplier,
            },
            "newPerDayMinimum": c.new_per_day_minimum,
            "newGatherPriority": number_of(&c.new_card_gather_priority, gather_priority),
            "newSortOrder": number_of(&c.new_card_sort_order, sort_order),
            "reviewOrder": number_of(&c.review_order, review_order),
            "newMix": number_of(&c.new_mix, review_mix),
            "interdayLearningMix": number_of(&c.interday_learning_mix, review_mix),
            "stopTimerOnAnswer": c.stop_timer_on_answer,
            "secondsToShowQuestion": c.seconds_to_show_question,
            "secondsToShowAnswer": c.seconds_to_show_answer,
            "questionAction": number_of(&c.question_action, question_action),
            "answerAction": number_of(&c.answer_action, answer_action),
            "waitForAudio": c.wait_for_audio,
            "buryInterdayLearning": c.bury_interday_learning,
            "desiredRetention": c.desired_retention,
            "fsrsWeights": c.fsrs_params_4, "fsrsParams5": c.fsrs_params_5,
            "fsrsParams6": c.fsrs_params_6, "sm2Retention": c.historical_retention,
            "ignoreRevlogsBeforeDate": c.ignore_revlogs_before_date,
            "weightSearch": search_for_anki(&c.param_search), "easyDaysPercentages": c.easy_days_percentages,
        }),
        other,
    )
}
