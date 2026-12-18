//! READ-SOURCE-TIMING: the package collection's "today" (deck today-limits, review-due shift) is
//! computed with the package's own crt, creationOffset and rollover, as Anki does
//! (`rslib/src/import_export/gather.rs:42`, `scheduler/mod.rs:58-108`,
//! `apkg/import/decks.rs:88-107`, `apkg/import/cards.rs:48`, `:69-71`). The expected values are
//! what real Anki 26.09.4 reported (`tools/parity/gen_apkg_timing.py` ->
//! `crates/testkit/fixtures/parity/packages/apkg_timing.json`); the generator's header explains
//! the packages and scenarios.

use std::sync::Arc;

use super::tests::fixture;
use super::*;
use crate::collection::CollectionBuilder;
use crate::import_export::package::test_writer::{TestDir, sha1};
use crate::scheduler::timing::sched_timing;
use crate::time::FixedClock;

const DAY: i64 = 86_400;

fn timing_fixture() -> serde_json::Value {
    serde_json::from_slice(&std::fs::read(fixture("apkg_timing.json")).unwrap()).unwrap()
}

fn read_set(path: &std::path::Path) -> ImportSet {
    let mut reader = PackageReader::open(path).unwrap();
    ImportSet::read_package(&mut reader, &crate::progress::JobContext::none()).unwrap()
}

/// A collection without stock note types, at `now` with local offset `west`, with the given
/// rollover and creationOffset (`None`: removed) and `crt` moved so that its today is `today`.
fn target(
    dir: &TestDir,
    now: i64,
    west: i32,
    rollover: u8,
    offset: Option<i32>,
    today: i64,
) -> Collection {
    let clock = FixedClock::with_offset(TimestampSecs(now).as_millis(), west);
    let mut col = CollectionBuilder::new(dir.file("col.anki2"))
        .clock(Arc::new(clock))
        .build()
        .unwrap();
    col.remove_all_notetypes_for_test().unwrap();
    col.set_config_json("rollover", serde_json::json!(rollover))
        .unwrap();
    match offset {
        Some(mins) => col.set_config_json("creationOffset", serde_json::json!(mins)),
        None => col.remove_config("creationOffset"),
    }
    .unwrap();
    let mut crt = now - today * DAY;
    for _ in 0..5 {
        col.storage
            .db()
            .execute("UPDATE col SET crt = ?1", [crt])
            .unwrap();
        let diff = i64::from(col.timing_today().unwrap().days_elapsed) - today;
        if diff == 0 {
            return col;
        }
        crt += diff * DAY;
    }
    panic!("cannot give the target today {today}");
}

/// D's today-limits and the card, in the fixture's form.
fn outcome(col: &Collection) -> serde_json::Value {
    let deck = col.get_deck_by_name("D").unwrap().unwrap();
    let DeckKind::Normal(n) = &deck.kind else {
        panic!("D is normal")
    };
    let limit = |l: Option<crate::decks::DayLimit>| {
        l.map_or(
            serde_json::Value::Null,
            |l| serde_json::json!({"limit": l.limit, "today": l.today}),
        )
    };
    let today = i64::from(col.timing_today().unwrap().days_elapsed);
    let (due, ivl, ctype, queue): (i64, i64, i64, i64) = col
        .storage
        .db()
        .query_row("SELECT due, ivl, type, queue FROM cards", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap();
    let mut card = serde_json::json!({"ivl": ivl, "type": ctype, "queue": queue});
    if ctype == 2 {
        card["dueMinusToday"] = (due - today).into();
    }
    serde_json::json!({
        "newLimitToday": limit(n.new_limit_today),
        "reviewLimitToday": limit(n.review_limit_today),
        "card": card,
    })
}

/// Replays one scenario: the generator ran at local hour `localHour`; the v1 packages' crt is at
/// 18:00 local, the others' at 18:00 UTC, which gives the local offset to replay with. The
/// instant is the day at `localHour`:30 where the package's day computed with the TARGET's
/// settings is the one Anki reported (independent of the code under test).
fn replay(dir: &TestDir, input: &serde_json::Value) -> Collection {
    let pkg = fixture(&format!(
        "apkg_timing_{}.apkg",
        input["package"].as_str().unwrap()
    ));
    let crt = read_set(&pkg).crt.0;
    let west = i32::try_from(((crt.rem_euclid(DAY) - 18 * 3600) / 60 + 720).rem_euclid(1440) - 720)
        .unwrap();
    let rollover = u8::try_from(input["targetRollover"].as_u64().unwrap()).unwrap();
    let offset = input["targetCreationOffset"]
        .as_i64()
        .map(|m| i32::try_from(m).unwrap());
    let with_target_settings = input["targetSettingsSourceToday"].as_i64().unwrap();
    let hour = input["localHour"].as_i64().unwrap();
    let now = (crt.div_euclid(DAY) + with_target_settings - 3
        ..=crt.div_euclid(DAY) + with_target_settings + 3)
        .map(|day| day * DAY + hour * 3600 + 1800 + i64::from(west) * 60)
        .find(|&now| {
            let t = sched_timing(
                TimestampSecs(crt),
                offset,
                TimestampSecs(now),
                west,
                rollover,
            )
            .unwrap();
            i64::from(t.days_elapsed) == with_target_settings
        })
        .expect("an instant where the target's settings give the reported day");
    let mut col = target(
        dir,
        now,
        west,
        rollover,
        offset,
        input["targetToday"].as_i64().unwrap(),
    );
    col.import_apkg(
        &pkg,
        ImportAnkiPackageOptions::default(),
        &JobContext::none(),
    )
    .unwrap();
    col
}

/// t7 (a v1 package without scheduled cards: Anki keeps v1 timing, whole days since crt) is a
/// known gap: our `sched_timing` has no v1 mode (READ-SOURCE-TIMING report, S3).
const KNOWN_GAPS: &[&str] = &["t7/v1-new-cards-only"];

#[test]
fn apkg_source_timing_matches_real_anki() {
    let doc = timing_fixture();
    let mut failures = Vec::new();
    let mut ran = 0;
    for scenario in doc["scenarios"].as_array().unwrap() {
        let name = scenario["name"].as_str().unwrap();
        if KNOWN_GAPS.contains(&name) {
            continue;
        }
        let dir = TestDir::new();
        let col = replay(&dir, &scenario["input"]);
        let ours = outcome(&col);
        if ours != scenario["output"] {
            failures.push(format!(
                "{name}:\n  ours {ours}\n  anki {}",
                scenario["output"]
            ));
        }
        ran += 1;
    }
    assert_eq!(ran, 6);
    assert!(
        failures.is_empty(),
        "{} scenario(s) differ from Anki 26.09.4:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// Every row of `table`, ordered, as JSON text.
fn rows(col: &Collection, table: &str) -> String {
    let mut stmt = col
        .storage
        .db()
        .prepare(&format!("SELECT * FROM {table} ORDER BY 1, 2"))
        .unwrap();
    let n = stmt.column_count();
    let out: Vec<Vec<String>> = stmt
        .query_map([], |r| {
            (0..n)
                .map(|i| {
                    r.get::<_, rusqlite::types::Value>(i)
                        .map(|v| format!("{v:?}"))
                })
                .collect()
        })
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    serde_json::to_string(&out).unwrap()
}

fn digest(col: &Collection) -> String {
    let all: Vec<String> = ["cards", "notes", "decks", "deck_config", "revlog"]
        .iter()
        .map(|t| rows(col, t))
        .collect();
    sha1(all.join("\n").as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// MASTER'S GUARD (data safety): a package whose rollover and creationOffset are the same as
/// ours imports byte for byte as before this change. The digests were recorded on the base
/// (a6117e70, our rollover/offset) with the same packages, clock and targets.
#[test]
fn same_settings_import_rows_are_unchanged() {
    let mut ours = Vec::new();
    let mut want = Vec::new();
    for (package, today, digest_on_base) in [
        (
            "apkg_timing_modern.apkg",
            1100,
            "db3df3bbff7b8b6df3f937a4b8f94729ef0ec0ce",
        ),
        (
            "latest.apkg",
            50,
            "5b96e70865c3e72a8e8b33b6099fa959b63214af",
        ),
    ] {
        let pkg = fixture(package);
        let set = read_set(&pkg);
        let now = set.crt.0 + 400 * DAY + 13 * 3600;
        let dir = TestDir::new();
        let mut col = target(
            &dir,
            now,
            0,
            set.rollover.unwrap_or(4),
            set.creation_offset,
            today,
        );
        col.import_apkg(
            &pkg,
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
        ours.push(format!("{package} {}", digest(&col)));
        want.push(format!("{package} {digest_on_base}"));
    }
    assert_eq!(ours, want);
}
