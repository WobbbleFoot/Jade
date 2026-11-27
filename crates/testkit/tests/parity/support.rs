//! Shared replay plumbing: fixture loading, readable diffs and the per-kind summary G2 prints.

use std::path::PathBuf;
use std::sync::Arc;

use athena_core::cards::{Card, CardQueue, CardType};
use athena_core::collection::{Collection, CollectionBuilder};
use athena_core::config::BoolKey;
use athena_core::ids::{CardId, DeckId, NoteId};
use athena_core::notes::Note;
use athena_core::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use athena_core::ops::Op;
use athena_core::scheduler::fuzz::FuzzMode;
use athena_core::time::FixedClock;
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
    /// Scenarios where Athena deliberately differs from Anki (owner answers; documented in
    /// ANKI_ANALYSIS "Parity departures"): the differing field is asserted, never ignored.
    departures: Vec<String>,
}

impl Report {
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
        let passed = self.total - self.failures.len();
        let line = if self.failures.is_empty() {
            if self.departures.is_empty() {
                format!("{kind} REPLAYED {passed}/{}\n", self.total)
            } else {
                format!(
                    "{kind} REPLAYED {passed}/{} ({} with an intentional departure: {})\n",
                    self.total,
                    self.departures.len(),
                    self.departures.join(", ")
                )
            }
        } else {
            format!("{kind} MISMATCH {passed}/{} (unnoted)\n", self.total)
        };
        std::fs::write(summary_path(kind), line).unwrap();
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
