//! Shared replay plumbing: fixture loading, readable diffs and the per-kind summary G2 prints.

use std::path::PathBuf;
use std::sync::Arc;

use jade_core::cards::{Card, CardQueue, CardType};
use jade_core::collection::{Collection, CollectionBuilder};
use jade_core::config::BoolKey;
use jade_core::error::{AppError, AppErrorKind};
use jade_core::ids::{CardId, DeckId, NoteId};
use jade_core::notes::Note;
use jade_core::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use jade_core::ops::Op;
use jade_core::scheduler::fuzz::FuzzMode;
use jade_core::time::{FixedClock, TimestampSecs};
use serde_json::Value;

/// 2024-03-10 15:30 UTC: 12.5 h before the 04:00 rollover (room for intraday waits).
pub const NOW: i64 = 1_710_084_600;

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures/parity")
}

/// `crates/testkit/fixtures/parity/<kind>.json` (the single source of parity fixtures).
pub fn load(kind: &str) -> Value {
    let path = fixtures_dir().join(format!("{kind}.json"));
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("reading {}: {e}", path.display()));
    let fixture: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(fixture["kind"], kind, "{}", path.display());
    assert_eq!(fixture["ankiVersion"], "26.09.4", "{}", path.display());
    fixture
}

pub fn scenarios(fixture: &Value) -> &Vec<Value> {
    fixture["scenarios"].as_array().expect("scenarios array")
}

/// Where G2 reads the per-kind status lines (`target/parity/summary/<kind>.txt`).
fn summary_path(kind: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/parity/summary");
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(format!("{kind}.txt"))
}

/// Records that a kind can't be replayed yet because its feature isn't on main.
#[allow(dead_code)] // every kind is replayed now; kept for a future kind awaiting a feature
pub fn pending(kind: &str, step: &str, why: &str) {
    let n = scenarios(&load(kind)).len();
    std::fs::write(
        summary_path(kind),
        format!("{kind} PENDING {step} ({n} scenarios): {why}\n"),
    )
    .unwrap();
}

/// Collects mismatches per scenario and reports them all at once.
#[derive(Default)]
pub struct Report {
    total: usize,
    failures: Vec<String>,
    /// Scenarios where Jade deliberately differs from Anki (owner answers; documented in
    /// ANKI_ANALYSIS "Parity departures"): the differing field is asserted, never ignored.
    departures: Vec<String>,
    /// Scenarios that still differ from Anki in a way recorded as a finding (`PEK-n`, written
    /// into OPEN_QUESTIONS by the master): `(finding, scenario)`.
    noted: Vec<(String, String)>,
}

/// A known mismatch: scenario `case` differs from Anki by exactly the `diffs` lines, recorded as
/// `finding` (e.g. "PEK-1"). When Jade is fixed the replay goes red until the entry is removed.
pub struct Noted {
    pub case: &'static str,
    pub finding: &'static str,
    pub diffs: &'static [&'static str],
}

impl Report {
    /// [`Report::scenario`], or [`Report::known_mismatch`] when `known` lists `name`.
    pub fn compare(&mut self, name: &str, known: &[Noted], diffs: Vec<String>) {
        match known.iter().find(|k| k.case == name) {
            Some(k) => self.known_mismatch(name, k.finding, k.diffs, diffs),
            None => self.scenario(name, diffs),
        }
    }

    /// Records that `name` still differs from Anki by exactly the `noted` lines (finding
    /// `finding`). A noted line that no longer appears (fixed) or any other difference fails.
    pub fn known_mismatch(
        &mut self,
        name: &str,
        finding: &str,
        noted: &[&str],
        diffs: Vec<String>,
    ) {
        let mut unexpected: Vec<String> = diffs
            .iter()
            .filter(|d| !noted.contains(&d.as_str()))
            .cloned()
            .collect();
        for gone in noted.iter().filter(|n| !diffs.iter().any(|d| d == *n)) {
            unexpected.push(format!(
                "{finding} no longer differs here (fixed?): remove it from the known mismatches: {gone}"
            ));
        }
        if unexpected.is_empty() {
            self.total += 1;
            self.noted.push((finding.to_owned(), name.to_owned()));
        } else {
            self.scenario(name, unexpected);
        }
    }

    /// The summary line G2 prints (`g02-parity.sh`: an unnoted MISMATCH fails the gate).
    pub fn summary(&self, kind: &str) -> String {
        let passed = self.total - self.failures.len() - self.noted.len();
        let mut line = if !self.failures.is_empty() {
            format!("{kind} MISMATCH {passed}/{} (unnoted)", self.total)
        } else if !self.noted.is_empty() {
            let mut findings: Vec<&str> = Vec::new();
            for (f, _) in &self.noted {
                if !findings.contains(&f.as_str()) {
                    findings.push(f);
                }
            }
            let groups: Vec<String> = findings
                .iter()
                .map(|f| {
                    let cases: Vec<&str> = self
                        .noted
                        .iter()
                        .filter(|(g, _)| g == f)
                        .map(|(_, c)| c.as_str())
                        .collect();
                    format!("{f}: {}", cases.join(", "))
                })
                .collect();
            format!(
                "{kind} MISMATCH {passed}/{} noted in OPEN_QUESTIONS ({})",
                self.total,
                groups.join("; ")
            )
        } else {
            format!("{kind} REPLAYED {passed}/{}", self.total)
        };
        if self.failures.is_empty() && !self.departures.is_empty() {
            line.push_str(&format!(
                " ({} with an intentional departure: {})",
                self.departures.len(),
                self.departures.join(", ")
            ));
        }
        line.push('\n');
        line
    }

    pub fn scenario(&mut self, name: &str, diffs: Vec<String>) {
        self.total += 1;
        if !diffs.is_empty() {
            let mut text = format!("{name}:");
            for d in diffs.iter().take(12) {
                text.push_str("\n    ");
                text.push_str(d);
            }
            if diffs.len() > 12 {
                text.push_str(&format!("\n    … {} more", diffs.len() - 12));
            }
            self.failures.push(text);
        }
    }

    /// Records that `name` was compared with one deliberate departure (`why`, e.g. "A-Q22"). The
    /// caller has already asserted the departure itself and removed it from the diff.
    pub fn departure(&mut self, name: &str, why: &str, diffs: Vec<String>) {
        self.departures.push(format!("{name} [{why}]"));
        self.scenario(name, diffs);
    }

    /// Writes the summary line and fails with every mismatch listed.
    pub fn finish(self, kind: &str) {
        std::fs::write(summary_path(kind), self.summary(kind)).unwrap();
        assert!(
            self.failures.is_empty(),
            "{kind}: {} of {} scenarios differ from Anki 26.09.4:\n  {}",
            self.failures.len(),
            self.total,
            self.failures.join("\n  ")
        );
    }
}

/// Structural diff of two JSON values; numbers equal within `rel` relative tolerance.
/// Returns one `path: ours X, anki Y` line per difference.
pub fn diff(ours: &Value, anki: &Value, rel: f64) -> Vec<String> {
    let mut out = Vec::new();
    walk(ours, anki, rel, "$", &mut out);
    out
}

fn walk(ours: &Value, anki: &Value, rel: f64, at: &str, out: &mut Vec<String>) {
    match (ours, anki) {
        (Value::Object(x), Value::Object(y)) => {
            let mut keys: Vec<&String> = x.keys().chain(y.keys()).collect();
            keys.sort();
            keys.dedup();
            for k in keys {
                let path = format!("{at}.{k}");
                match (x.get(k), y.get(k)) {
                    (Some(p), Some(q)) => walk(p, q, rel, &path, out),
                    (p, q) => out.push(format!("{path}: ours {}, anki {}", show(p), show(q))),
                }
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                out.push(format!("{at}: ours {} items, anki {}", x.len(), y.len()));
            }
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                walk(p, q, rel, &format!("{at}[{i}]"), out);
            }
        }
        (Value::Number(p), Value::Number(q)) if p.is_i64() && q.is_i64() => {
            if p != q {
                out.push(format!("{at}: ours {p}, anki {q}"));
            }
        }
        (Value::Number(p), Value::Number(q)) => {
            // Floats (f32 on both sides, printed as f64): relative tolerance.
            let (a, b) = (
                p.as_f64().unwrap_or(f64::NAN),
                q.as_f64().unwrap_or(f64::NAN),
            );
            if (a - b).abs() > rel * b.abs().max(1.0) {
                out.push(format!("{at}: ours {p}, anki {q}"));
            }
        }
        _ if ours == anki => {}
        _ => out.push(format!("{at}: ours {ours}, anki {anki}")),
    }
}

fn show(v: Option<&Value>) -> String {
    v.map_or_else(|| "(missing)".to_owned(), Value::to_string)
}

/// What a Jade error must look like when Anki 26.09.4 raises one pylib exception class
/// (ANKI_ANALYSIS §18.2). Messages are never compared (ARCHITECTURE §5: the UI owns the text).
#[derive(Debug, Clone, Copy)]
pub enum Expect {
    /// Jade fails with this kind.
    Kind(AppErrorKind),
    /// pylib folds several backend kinds into this class (`_backend.py:203-264`), so only "it
    /// failed" can be compared.
    AnyError,
    /// No replayed operation can raise it (sync, network, OS); a fixture holding it is a bug.
    Exception,
}

/// One row of the kind table: Anki's pylib class, the `BackendError.Kind`s behind it
/// (`proto/anki/backend.proto:24-51`) and Jade's counterpart.
pub struct ErrorKindRow {
    pub class: &'static str,
    pub backend: &'static [&'static str],
    pub expect: Expect,
}

/// Anki error class → Jade `AppErrorKind` (ANKI_ANALYSIS §18.2, the same table).
pub const ERROR_KINDS: &[ErrorKindRow] = &[
    row(
        "InvalidInput",
        &["INVALID_INPUT"],
        Expect::Kind(AppErrorKind::InvalidInput),
    ),
    row(
        "UndoEmpty",
        &["UNDO_EMPTY"],
        Expect::Kind(AppErrorKind::InvalidInput),
    ),
    row(
        "Interrupted",
        &["INTERRUPTED"],
        Expect::Kind(AppErrorKind::Interrupted),
    ),
    row(
        "TemplateError",
        &["TEMPLATE_PARSE"],
        Expect::Kind(AppErrorKind::TemplateError),
    ),
    row(
        "CardTypeError",
        &["CARD_TYPE_ERROR"],
        Expect::Kind(AppErrorKind::TemplateError),
    ),
    row(
        "BackendIOError",
        &["IO_ERROR"],
        Expect::Kind(AppErrorKind::Io),
    ),
    row("DBError", &["DB_ERROR"], Expect::Kind(AppErrorKind::Db)),
    row(
        "NotFoundError",
        &["NOT_FOUND_ERROR"],
        Expect::Kind(AppErrorKind::NotFound),
    ),
    row(
        "ExistsError",
        &["EXISTS"],
        Expect::Kind(AppErrorKind::Conflict),
    ),
    row(
        "FilteredDeckError",
        &["FILTERED_DECK_ERROR"],
        Expect::Kind(AppErrorKind::InvalidInput),
    ),
    row(
        "SearchError",
        &["SEARCH_ERROR"],
        Expect::Kind(AppErrorKind::SearchError),
    ),
    row(
        "CustomStudyError",
        &["CUSTOM_STUDY_ERROR"],
        Expect::Kind(AppErrorKind::InvalidInput),
    ),
    row(
        "BackendError",
        &[
            "JSON_ERROR",
            "PROTO_ERROR",
            "IMPORT_ERROR",
            "DELETED",
            "OS_ERROR",
            "SYNC_SERVER_MESSAGE",
            "ANKIDROID_PANIC_ERROR",
            "INVALID_CERTIFICATE_FORMAT",
            "INVALID_CHECKSUM",
        ],
        Expect::AnyError,
    ),
    row("NetworkError", &["NETWORK_ERROR"], Expect::Exception),
    row(
        "SyncError",
        &["SYNC_AUTH_ERROR", "SYNC_OTHER_ERROR"],
        Expect::Exception,
    ),
    row(
        "SchedulerUpgradeRequired",
        &["SCHEDULER_UPGRADE_REQUIRED"],
        Expect::Exception,
    ),
];

const fn row(
    class: &'static str,
    backend: &'static [&'static str],
    expect: Expect,
) -> ErrorKindRow {
    ErrorKindRow {
        class,
        backend,
        expect,
    }
}

/// Compares Jade's outcome (`None` = it succeeded) with a fixture output that may hold Anki's
/// error (`{"error": class, "message": …, "reason": …}`). Checks the kind from [`ERROR_KINDS`],
/// the discriminator in `details` (SearchError: `reason`; CardTypeError: `code = cardType`) and
/// `extra` details the caller knows from the scenario. Panics on a class the table doesn't know.
pub fn error_parity(ours: Option<&AppError>, anki: &Value, extra: &[(&str, &str)]) -> Vec<String> {
    let class = anki.get("error").and_then(Value::as_str);
    match (ours, class) {
        (None, None) => Vec::new(),
        (Some(e), None) => vec![format!(
            "$.error: ours {:?} ({}), anki ok",
            e.kind, e.message
        )],
        (None, Some(class)) => {
            expectation(class);
            vec![format!("$.error: ours ok, anki {class}")]
        }
        (Some(e), Some(class)) => {
            let Expect::Kind(kind) = expectation(class) else {
                return Vec::new();
            };
            let mut out = Vec::new();
            if e.kind != kind {
                out.push(format!(
                    "$.error.kind: ours {:?}, anki {class} (Jade {kind:?})",
                    e.kind
                ));
            }
            let reason = match class {
                "SearchError" => Some((
                    "reason",
                    anki["reason"]
                        .as_str()
                        .unwrap_or_else(|| panic!("SearchError without a reason: {anki}")),
                )),
                "CardTypeError" => Some(("code", "cardType")),
                _ => None,
            };
            for (key, want) in reason.iter().chain(extra) {
                let got = e
                    .details
                    .as_ref()
                    .and_then(|d| d.get(*key))
                    .unwrap_or(&Value::Null);
                if got.as_str() != Some(*want) {
                    out.push(format!(
                        "$.error.details.{key}: ours {got}, anki \"{want}\""
                    ));
                }
            }
            out
        }
    }
}

fn expectation(class: &str) -> Expect {
    let row = ERROR_KINDS
        .iter()
        .find(|r| r.class == class)
        .unwrap_or_else(|| panic!("Anki error class {class} is not in the kind table (§18.2)"));
    if let Expect::Exception = row.expect {
        panic!("Anki error class {class} is a listed exception: no replay can raise it");
    }
    row.expect
}

pub fn int(v: &Value, key: &str) -> i64 {
    v[key]
        .as_i64()
        .unwrap_or_else(|| panic!("{key} missing in {v}"))
}

/// An in-memory collection, fuzz off (the fixtures are unfuzzed: ANKI_TEST_MODE, P04.02).
pub fn collection(clock: &FixedClock, fsrs: bool) -> Collection {
    let mut col = CollectionBuilder::in_memory()
        .clock(Arc::new(clock.clone()))
        .fuzz(FuzzMode::Off)
        .build()
        .unwrap();
    col.set_bool(BoolKey::Fsrs, fsrs).unwrap();
    col
}

/// A one-template "Basic" stand-in (stock note types are P02.06).
pub fn basic_notetype(col: &mut Collection) -> Notetype {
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
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{FrontSide}}<hr id=answer>{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt
}

/// A note with the generator's fixed ids (note `nid`, card `nid*100`), new at `position`.
pub fn add_new_card(col: &mut Collection, nt: &Notetype, nid: i64, position: i32) -> CardId {
    let mut note = Note {
        id: NoteId(nid),
        notetype_id: nt.id,
        fields: vec!["front".into(), "back".into()],
        ..Note::default()
    };
    let mut card = Card {
        id: CardId(nid * 100),
        deck_id: DeckId(1),
        ctype: CardType::New,
        queue: CardQueue::New,
        due: position,
        ..Card::default()
    };
    col.transact(Op::AddNote, |col| {
        col.add_note_only(&mut note)?;
        card.note_id = note.id;
        col.add_card(&mut card)
    })
    .unwrap();
    card.id
}

pub fn card_type(n: i64) -> CardType {
    match n {
        0 => CardType::New,
        1 => CardType::Learn,
        2 => CardType::Review,
        _ => CardType::Relearn,
    }
}

pub fn card_queue(n: i64) -> CardQueue {
    match n {
        0 => CardQueue::New,
        1 => CardQueue::Learn,
        2 => CardQueue::Review,
        3 => CardQueue::DayLearn,
        4 => CardQueue::PreviewRepeat,
        -1 => CardQueue::Suspended,
        -2 => CardQueue::SchedBuried,
        _ => CardQueue::UserBuried,
    }
}

/// The generator's `craft`: fields set directly, no revlog, no `lrt`.
pub fn craft(col: &mut Collection, id: CardId, st: &Value) {
    let mut card = col.get_card(id).unwrap().unwrap();
    let get = |key: &str| st.get(key).and_then(Value::as_i64).unwrap_or(0);
    card.ctype = card_type(get("type"));
    card.queue = card_queue(get("queue"));
    card.interval = u32::try_from(get("ivl")).unwrap();
    card.ease_factor = u16::try_from(get("factor")).unwrap();
    card.reps = u32::try_from(get("reps")).unwrap();
    card.lapses = u32::try_from(get("lapses")).unwrap();
    card.remaining_steps = u32::try_from(get("left")).unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    if let Some(overdue) = st.get("daysOverdue").and_then(Value::as_i64) {
        card.due = i32::try_from(today - overdue).unwrap();
    } else if let Some(secs) = st.get("dueSecs").and_then(Value::as_i64) {
        card.due = i32::try_from(col.now_secs().0 + secs).unwrap();
    }
    if let Some(m) = st.get("memory") {
        card.data.fsrs_stability = Some(m["stability"].as_f64().unwrap() as f32);
        card.data.fsrs_difficulty = Some(m["difficulty"].as_f64().unwrap() as f32);
    }
    if let Some(days) = st.get("lrtDaysAgo").and_then(Value::as_i64) {
        card.data.last_review_time = Some(TimestampSecs(col.now_secs().0 - days * 86_400));
    }
    col.transact(Op::SkipUndo, |col| col.update_card(&card))
        .unwrap();
}

/// The generator's `relative_due`.
fn relative_due(
    out: &mut serde_json::Map<String, Value>,
    key: &str,
    due: i64,
    ctype: i64,
    today: i64,
    now: i64,
) {
    if due > 1_000_000_000 {
        out.insert(format!("{key}SecsFromNow"), (due - now).into());
    } else if due < 0 || ctype == 0 {
        out.insert(format!("{key}Raw"), due.into());
    } else {
        out.insert(format!("{key}DaysFromToday"), (due - today).into());
    }
}

/// The generator's `card_state`: card fields with clock-dependent dues made relative.
pub fn card_state(col: &Collection, id: CardId) -> Value {
    let c = col.get_card(id).unwrap().unwrap();
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let now = col.now_secs().0;
    let deck_name = |id: DeckId| col.get_deck(id).unwrap().map(|d| d.name);
    let mut out = serde_json::Map::new();
    out.insert("id".into(), c.id.0.into());
    out.insert("ord".into(), c.template_idx.into());
    out.insert("deck".into(), deck_name(c.deck_id).into());
    out.insert("type".into(), (c.ctype as i64).into());
    out.insert("queue".into(), (c.queue as i64).into());
    out.insert("ivl".into(), c.interval.into());
    out.insert("factor".into(), c.ease_factor.into());
    out.insert("reps".into(), c.reps.into());
    out.insert("lapses".into(), c.lapses.into());
    out.insert("left".into(), c.remaining_steps.into());
    out.insert("flags".into(), c.flags.into());
    out.insert(
        "odeck".into(),
        if c.original_deck_id.0 != 0 {
            deck_name(c.original_deck_id).into()
        } else {
            Value::Null
        },
    );
    let ctype = c.ctype as i64;
    relative_due(&mut out, "due", c.due.into(), ctype, today, now);
    if c.original_due != 0 {
        relative_due(&mut out, "odue", c.original_due.into(), ctype, today, now);
    }
    if let Some(m) = c.data.memory_state() {
        out.insert(
            "memory".into(),
            serde_json::json!({"stability": m.stability, "difficulty": m.difficulty}),
        );
    }
    Value::Object(out)
}
