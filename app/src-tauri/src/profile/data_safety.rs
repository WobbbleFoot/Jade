//! A damaged or missing collection is never touched or replaced (DAMAGED-WAY-OUT A). Each kind of
//! damage at the SQLite level is in core's `storage/open_data_safety.rs`; here it is what a launch
//! and the user meet.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use jade_core::backup::list_backups;
use jade_core::notetype::StockNotetypeKind;
use jade_core::time::{FixedClock, TimestampMillis};
use jade_core::{AppError, AppErrorKind};

use super::store::{BACKUP_DIR, INDEX_FILE, tests::TempDir};
use super::{AppState, DEFAULT_PROFILE, ProfileStore};

/// Starts the app over `dir` (nothing opened yet).
fn launch(dir: &TempDir) -> AppState {
    let clock = FixedClock::new(TimestampMillis(1_700_000_000_000));
    AppState::new(ProfileStore::new(dir.path()).unwrap(), Arc::new(clock))
}

fn folder(dir: &TempDir, name: &str) -> PathBuf {
    dir.path().join("profiles").join(name)
}

fn add_notes(st: &AppState, count: usize) {
    st.with_col_blocking(|col| {
        let basic = col.stock_notetype(StockNotetypeKind::Basic)?.name;
        let id = col.get_notetype_by_name(&basic)?.unwrap().id;
        let deck = col.add_deck("Mine")?.output;
        for i in 0..count {
            let mut note = col.new_note(id)?;
            note.fields = vec![format!("Front {i}"), "The answer".repeat(20)];
            col.add_note(&mut note, deck)?;
        }
        Ok(())
    })
    .unwrap();
}

fn has_deck(st: &AppState) -> bool {
    st.with_col_blocking(|col| Ok(col.get_deck_by_name("Mine")?.is_some()))
        .unwrap()
}

/// A profile that was used and closed: notes, one backup, listed in `profiles.json`.
fn used_profile(tag: &str) -> TempDir {
    let dir = TempDir::new(tag);
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    add_notes(&st, 200);
    st.close().unwrap();
    let backups = folder(&dir, DEFAULT_PROFILE).join(BACKUP_DIR);
    assert_eq!(list_backups(&backups).unwrap().len(), 1);
    dir
}

/// Every file of a profile and its bytes, except `-shm` (no data) and our lock file.
fn files(folder: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut out = BTreeMap::new();
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        if path.is_dir() {
            out.extend(files(&path));
        } else if !name.ends_with("-shm") && name != super::lock::LOCK_FILE {
            out.insert(path.clone(), std::fs::read(&path).unwrap());
        }
    }
    out
}

fn reason(err: &AppError) -> &str {
    let details = err.details.as_ref();
    details
        .and_then(|d| d["reason"].as_str())
        .unwrap_or("none given")
}

#[test]
fn a_used_profile_is_never_replaced_by_a_new_collection() {
    type Damage = (&'static str, &'static str, fn(&Path));
    let cases: [Damage; 6] = [
        ("missing", "missing", |db| {
            std::fs::remove_file(db).unwrap();
        }),
        ("0 bytes", "missing", |db| std::fs::write(db, "").unwrap()),
        ("0 bytes with a -wal", "missing", |db| {
            std::fs::write(db, "").unwrap();
            std::fs::write(db.with_file_name("collection.db-wal"), "rows").unwrap();
        }),
        ("zeroed header", "damaged", |db| {
            let mut bytes = std::fs::read(db).unwrap();
            bytes[..100].fill(0);
            std::fs::write(db, bytes).unwrap();
        }),
        ("truncated to half", "damaged", |db| {
            let bytes = std::fs::read(db).unwrap();
            std::fs::write(db, &bytes[..bytes.len() / 2]).unwrap();
        }),
        ("text file", "damaged", |db| {
            std::fs::write(db, "Not a database.").unwrap();
        }),
    ];
    let mut found = Vec::new();
    for (name, expected, damage) in cases {
        let dir = used_profile("damaged");
        let profile = folder(&dir, DEFAULT_PROFILE);
        let db = profile.join("collection.db");
        let good = std::fs::read(&db).unwrap();
        damage(&db);
        let before = files(&profile);

        let st = launch(&dir);
        // The launch, and "Open" pressed again in the Profiles sheet.
        for attempt in [st.open_on_launch().map(|_| ()), st.open(DEFAULT_PROFILE)] {
            match attempt {
                Ok(()) => found.push(format!("{name}: opened")),
                Err(err) if reason(&err) != expected => {
                    found.push(format!("{name}: {} ({})", reason(&err), err.message));
                }
                Err(_) => {}
            }
        }
        // Quit, which backs up whatever is open.
        st.close().unwrap();
        if files(&profile) != before {
            let now: Vec<_> = files(&profile)
                .into_iter()
                .map(|(path, bytes)| (path.file_name().unwrap().to_owned(), bytes.len()))
                .collect();
            found.push(format!("{name}: the profile's files changed: {now:?}"));
        }

        // Putting the good file back by hand is all it takes.
        let _ = std::fs::remove_file(profile.join("collection.db-wal"));
        std::fs::write(&db, good).unwrap();
        let st = launch(&dir);
        st.open_on_launch().unwrap();
        if !has_deck(&st) {
            found.push(format!("{name}: the notes are gone"));
        }
    }
    assert!(found.is_empty(), "\n{}", found.join("\n"));
}

// One sign of use is enough: the index can be lost, and backups can be deleted.
#[test]
fn either_the_index_or_the_backups_show_a_profile_was_used() {
    for gone in [BACKUP_DIR, INDEX_FILE] {
        let dir = used_profile("evidence");
        let profile = folder(&dir, DEFAULT_PROFILE);
        std::fs::remove_file(profile.join("collection.db")).unwrap();
        if gone == BACKUP_DIR {
            std::fs::remove_dir_all(profile.join(BACKUP_DIR)).unwrap();
        } else {
            std::fs::remove_file(dir.path().join(INDEX_FILE)).unwrap();
        }
        let err = launch(&dir).open_on_launch().expect_err(gone);
        assert_eq!(reason(&err), "missing", "without {gone}");
        assert!(!profile.join("collection.db").exists());
    }
}

#[test]
fn a_new_profile_still_opens() {
    // A clean machine.
    let dir = TempDir::new("new-profile");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    // A profile made in the sheet.
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    st.close().unwrap();
    drop(st);

    // Both folders thrown away by hand: the index still lists them as opened.
    std::fs::remove_dir_all(dir.path().join("profiles")).unwrap();
    let st = launch(&dir);
    assert_eq!(st.open_on_launch().unwrap(), DEFAULT_PROFILE);
    st.create("Third").unwrap();
    st.rename("Third", "Second").unwrap();
    st.open("Second").unwrap();
    st.close().unwrap();

    // A first launch that stopped right after SQLite made the file.
    let dir = TempDir::new("new-profile");
    let st = launch(&dir);
    st.create(DEFAULT_PROFILE).unwrap();
    std::fs::write(folder(&dir, DEFAULT_PROFILE).join("collection.db"), "").unwrap();
    st.open_on_launch().unwrap();
}

#[test]
fn a_profile_open_elsewhere_says_so() {
    let dir = used_profile("elsewhere");
    let first = launch(&dir);
    first.open_on_launch().unwrap();
    let err = launch(&dir).open_on_launch().unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(reason(&err), "inUse");
}

// A restore will look for the damaged file, and its backups, where they are.
#[test]
fn the_profile_that_failed_to_open_is_not_moved_or_deleted() {
    let dir = used_profile("failed");
    let profile = folder(&dir, DEFAULT_PROFILE);
    std::fs::write(profile.join("collection.db"), "Not a database.").unwrap();
    let before = files(&profile);
    let st = launch(&dir);
    st.open_on_launch().unwrap_err();
    for refused in [
        st.remove(DEFAULT_PROFILE),
        st.rename(DEFAULT_PROFILE, "Elsewhere"),
    ] {
        assert_eq!(refused.unwrap_err().kind, AppErrorKind::Conflict);
    }
    assert_eq!(files(&profile), before);
    // With another profile open it is one like any other.
    st.create("Fresh").unwrap();
    st.open("Fresh").unwrap();
    st.remove(DEFAULT_PROFILE).unwrap();
}
