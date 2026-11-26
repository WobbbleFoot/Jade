//! Hand-written prost messages for the schema-18 config blobs (ANALYSIS §3.1, §3.7, §20.1 RULE:
//! same field numbers as Anki). Reference: `crates/core/proto/anki_interop.proto`.
//!
//! Field numbers were read from the descriptors shipped in the `anki` 26.09.4 Python package
//! (`notetypes_pb2`, `decks_pb2`, `deck_config_pb2`). Enums are kept as raw `i32` and mapped in
//! `schema18.rs`, so an unknown value from a newer Anki falls back to our default instead of
//! failing the import. The `other = 255` bytes (unknown legacy JSON keys) are not kept.

/// `anki.notetypes.Notetype.Config` (`notetypes.config`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct NotetypeConfigProto {
    /// `Kind kind = 1;` 0 normal, 1 cloze.
    #[prost(int32, tag = "1")]
    pub kind: i32,
    #[prost(uint32, tag = "2")]
    pub sort_field_idx: u32,
    #[prost(string, tag = "3")]
    pub css: String,
    /// `int64 target_deck_id_unused = 4;`
    #[prost(int64, tag = "4")]
    pub target_deck_id_unused: i64,
    #[prost(string, tag = "5")]
    pub latex_pre: String,
    #[prost(string, tag = "6")]
    pub latex_post: String,
    #[prost(bool, tag = "7")]
    pub latex_svg: bool,
    // `repeated CardRequirement reqs = 8;` is derived data (recomputed); not decoded.
    /// `OriginalStockKind original_stock_kind = 9;` 0 unknown, 1 basic … 6 image occlusion.
    #[prost(int32, tag = "9")]
    pub original_stock_kind: i32,
    #[prost(int64, optional, tag = "10")]
    pub original_id: Option<i64>,
    /// Unknown legacy keys as JSON bytes (add-on data); kept opaque (A-P08.04).
    #[prost(bytes = "vec", tag = "255")]
    pub other: Vec<u8>,
}

/// `anki.notetypes.Notetype.Field.Config` (`fields.config`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct FieldConfigProto {
    #[prost(bool, tag = "1")]
    pub sticky: bool,
    #[prost(bool, tag = "2")]
    pub rtl: bool,
    #[prost(string, tag = "3")]
    pub font_name: String,
    #[prost(uint32, tag = "4")]
    pub font_size: u32,
    #[prost(string, tag = "5")]
    pub description: String,
    #[prost(bool, tag = "6")]
    pub plain_text: bool,
    #[prost(bool, tag = "7")]
    pub collapsed: bool,
    #[prost(bool, tag = "8")]
    pub exclude_from_search: bool,
    #[prost(int64, optional, tag = "9")]
    pub id: Option<i64>,
    #[prost(uint32, optional, tag = "10")]
    pub tag: Option<u32>,
    #[prost(bool, tag = "11")]
    pub prevent_deletion: bool,
}

/// `anki.notetypes.Notetype.Template.Config` (`templates.config`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct TemplateConfigProto {
    #[prost(string, tag = "1")]
    pub q_format: String,
    #[prost(string, tag = "2")]
    pub a_format: String,
    #[prost(string, tag = "3")]
    pub q_format_browser: String,
    #[prost(string, tag = "4")]
    pub a_format_browser: String,
    #[prost(int64, tag = "5")]
    pub target_deck_id: i64,
    #[prost(string, tag = "6")]
    pub browser_font_name: String,
    #[prost(uint32, tag = "7")]
    pub browser_font_size: u32,
    #[prost(int64, optional, tag = "8")]
    pub id: Option<i64>,
}

/// `anki.decks.Deck.Common` (`decks.common`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct DeckCommonProto {
    #[prost(bool, tag = "1")]
    pub study_collapsed: bool,
    #[prost(bool, tag = "2")]
    pub browser_collapsed: bool,
    #[prost(uint32, tag = "3")]
    pub last_day_studied: u32,
    #[prost(int32, tag = "4")]
    pub new_studied: i32,
    #[prost(int32, tag = "5")]
    pub review_studied: i32,
    #[prost(int32, tag = "6")]
    pub learning_studied: i32,
    #[prost(int32, tag = "7")]
    pub milliseconds_studied: i32,
    /// Unknown legacy keys as JSON bytes (add-on data); kept opaque (A-P08.04).
    #[prost(bytes = "vec", tag = "255")]
    pub other: Vec<u8>,
}

/// `anki.decks.Deck.KindContainer` (`decks.kind`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct DeckKindContainerProto {
    #[prost(oneof = "DeckKindProto", tags = "1, 2")]
    pub kind: Option<DeckKindProto>,
}

/// `oneof kind { Normal normal = 1; Filtered filtered = 2; }`
#[derive(Clone, PartialEq, prost::Oneof)]
pub(crate) enum DeckKindProto {
    #[prost(message, tag = "1")]
    Normal(NormalDeckProto),
    #[prost(message, tag = "2")]
    Filtered(FilteredDeckProto),
}

/// `anki.decks.Deck.Normal`.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct NormalDeckProto {
    #[prost(int64, tag = "1")]
    pub config_id: i64,
    #[prost(uint32, tag = "2")]
    pub extend_new: u32,
    #[prost(uint32, tag = "3")]
    pub extend_review: u32,
    #[prost(string, tag = "4")]
    pub description: String,
    #[prost(bool, tag = "5")]
    pub markdown_description: bool,
    #[prost(uint32, optional, tag = "6")]
    pub review_limit: Option<u32>,
    #[prost(uint32, optional, tag = "7")]
    pub new_limit: Option<u32>,
    #[prost(message, optional, tag = "8")]
    pub review_limit_today: Option<DayLimitProto>,
    #[prost(message, optional, tag = "9")]
    pub new_limit_today: Option<DayLimitProto>,
    #[prost(float, optional, tag = "10")]
    pub desired_retention: Option<f32>,
}

/// `anki.decks.Deck.Normal.DayLimit`.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct DayLimitProto {
    #[prost(uint32, tag = "1")]
    pub limit: u32,
    #[prost(uint32, tag = "2")]
    pub today: u32,
}

/// `anki.decks.Deck.Filtered`.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct FilteredDeckProto {
    #[prost(bool, tag = "1")]
    pub reschedule: bool,
    #[prost(message, repeated, tag = "2")]
    pub search_terms: Vec<SearchTermProto>,
    /// `repeated float delays = 3;` (v1 scheduler, unused).
    #[prost(float, repeated, tag = "3")]
    pub delays: Vec<f32>,
    /// `uint32 preview_delay = 4;` (old v2 minutes, unused).
    #[prost(uint32, tag = "4")]
    pub preview_delay: u32,
    #[prost(uint32, tag = "7")]
    pub preview_again_secs: u32,
    #[prost(uint32, tag = "5")]
    pub preview_hard_secs: u32,
    #[prost(uint32, tag = "6")]
    pub preview_good_secs: u32,
}

/// `anki.decks.Deck.Filtered.SearchTerm`.
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct SearchTermProto {
    #[prost(string, tag = "1")]
    pub search: String,
    #[prost(uint32, tag = "2")]
    pub limit: u32,
    /// `Order order = 3;` 0 oldest reviewed … 10 relative overdueness.
    #[prost(int32, tag = "3")]
    pub order: i32,
}

/// `anki.deck_config.DeckConfig.Config` (`deck_config.config`).
#[derive(Clone, PartialEq, prost::Message)]
pub(crate) struct DeckConfigProto {
    #[prost(float, repeated, tag = "1")]
    pub learn_steps: Vec<f32>,
    #[prost(float, repeated, tag = "2")]
    pub relearn_steps: Vec<f32>,
    #[prost(float, repeated, tag = "3")]
    pub fsrs_params_4: Vec<f32>,
    #[prost(float, repeated, tag = "4")]
    pub easy_days_percentages: Vec<f32>,
    #[prost(float, repeated, tag = "5")]
    pub fsrs_params_5: Vec<f32>,
    #[prost(float, repeated, tag = "6")]
    pub fsrs_params_6: Vec<f32>,
    #[prost(uint32, tag = "9")]
    pub new_per_day: u32,
    #[prost(uint32, tag = "10")]
    pub reviews_per_day: u32,
    #[prost(float, tag = "11")]
    pub initial_ease: f32,
    #[prost(float, tag = "12")]
    pub easy_multiplier: f32,
    #[prost(float, tag = "13")]
    pub hard_multiplier: f32,
    #[prost(float, tag = "14")]
    pub lapse_multiplier: f32,
    #[prost(float, tag = "15")]
    pub interval_multiplier: f32,
    #[prost(uint32, tag = "16")]
    pub maximum_review_interval: u32,
    #[prost(uint32, tag = "17")]
    pub minimum_lapse_interval: u32,
    #[prost(uint32, tag = "18")]
    pub graduating_interval_good: u32,
    #[prost(uint32, tag = "19")]
    pub graduating_interval_easy: u32,
    #[prost(int32, tag = "20")]
    pub new_card_insert_order: i32,
    #[prost(int32, tag = "21")]
    pub leech_action: i32,
    #[prost(uint32, tag = "22")]
    pub leech_threshold: u32,
    #[prost(bool, tag = "23")]
    pub disable_autoplay: bool,
    #[prost(uint32, tag = "24")]
    pub cap_answer_time_to_secs: u32,
    #[prost(bool, tag = "25")]
    pub show_timer: bool,
    #[prost(bool, tag = "26")]
    pub skip_question_when_replaying_answer: bool,
    #[prost(bool, tag = "27")]
    pub bury_new: bool,
    #[prost(bool, tag = "28")]
    pub bury_reviews: bool,
    #[prost(bool, tag = "29")]
    pub bury_interday_learning: bool,
    #[prost(int32, tag = "30")]
    pub new_mix: i32,
    #[prost(int32, tag = "31")]
    pub interday_learning_mix: i32,
    #[prost(int32, tag = "32")]
    pub new_card_sort_order: i32,
    #[prost(int32, tag = "33")]
    pub review_order: i32,
    #[prost(int32, tag = "34")]
    pub new_card_gather_priority: i32,
    #[prost(uint32, tag = "35")]
    pub new_per_day_minimum: u32,
    #[prost(int32, tag = "36")]
    pub question_action: i32,
    #[prost(float, tag = "37")]
    pub desired_retention: f32,
    #[prost(bool, tag = "38")]
    pub stop_timer_on_answer: bool,
    #[prost(float, tag = "40")]
    pub historical_retention: f32,
    #[prost(float, tag = "41")]
    pub seconds_to_show_question: f32,
    #[prost(float, tag = "42")]
    pub seconds_to_show_answer: f32,
    #[prost(int32, tag = "43")]
    pub answer_action: i32,
    #[prost(bool, tag = "44")]
    pub wait_for_audio: bool,
    #[prost(string, tag = "45")]
    pub param_search: String,
    #[prost(string, tag = "46")]
    pub ignore_revlogs_before_date: String,
    /// Unknown legacy keys as JSON bytes (add-on data); kept opaque (A-P08.04).
    #[prost(bytes = "vec", tag = "255")]
    pub other: Vec<u8>,
}
