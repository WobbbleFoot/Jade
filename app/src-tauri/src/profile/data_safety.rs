//! A damaged or missing collection is never touched or replaced (DAMAGED-WAY-OUT A), and
//! switching, renaming and quitting survive failures (C). Each kind of damage at the SQLite level
//! is in core's `storage/open_data_safety.rs`; here it is what a launch and the user meet.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, mpsc};
use std::thread::JoinHandle;
use std::time::Duration;

use jade_core::backup::list_backups;
use jade_core::notetype::StockNotetypeKind;
use jade_core::progress::JobContext;
use jade_core::time::{FixedClock, TimestampMillis};
use jade_core::{AppError, AppErrorKind, Collection};

use super::jobs::run_job;
use super::lock::CollectionLock;
use super::periodic::Periodic;
use super::store::{BACKUP_DIR, INDEX_FILE, tests::TempDir};
use super::{AppState, DEFAULT_PROFILE, JobRegistry, ProfileStore, with_col};
use crate::commands::profiles::{BackupCause, OpenFailure};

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

    // Both folders thrown away by hand, and the user makes them again: the index still lists
    // them as opened.
    std::fs::remove_dir_all(dir.path().join("profiles")).unwrap();
    let st = launch(&dir);
    st.create(DEFAULT_PROFILE).unwrap();
    st.open(DEFAULT_PROFILE).unwrap();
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

/// Makes every backup of `name` fail: its folder can't be created.
fn block_backups(dir: &TempDir, name: &str) {
    let backups = folder(dir, name).join(BACKUP_DIR);
    let _ = std::fs::remove_dir_all(&backups);
    std::fs::write(backups, "in the way").unwrap();
}

fn undo_is_there(st: &AppState) -> bool {
    st.with_col_blocking(|col| Ok(col.undo_status().undo.is_some()))
        .unwrap()
}

#[test]
fn a_failed_backup_does_not_stop_a_quit() {
    let dir = TempDir::new("quit");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    add_notes(&st, 5);
    block_backups(&dir, DEFAULT_PROFILE);
    st.close().unwrap();
    // The final checkpoint ran, the lock is free and the notes are there.
    let wal = folder(&dir, DEFAULT_PROFILE).join("collection.db-wal");
    assert!(!wal.exists());
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    assert!(has_deck(&st));
}

#[test]
fn a_failed_backup_does_not_stop_a_switch_or_a_rename() {
    let dir = TempDir::new("switch");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    add_notes(&st, 5);
    block_backups(&dir, DEFAULT_PROFILE);

    st.rename(DEFAULT_PROFILE, "Main").unwrap();
    assert_eq!(st.current().unwrap().as_deref(), Some("Main"));
    assert!(has_deck(&st));

    st.open("Second").unwrap();
    assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
    // The first one was closed: its lock is free and its notes are saved.
    let other = launch(&dir);
    other.open("Main").unwrap();
    assert!(has_deck(&other));
}

/// Damages a page of notes nobody has read yet: the collection opens, its backup fails.
fn break_a_page_of_notes(db: &Path) {
    let mut bytes = std::fs::read(db).unwrap();
    let text = b"The answerThe answer";
    let at = bytes.windows(text.len()).position(|w| w == text).unwrap();
    let page = at / 4096 * 4096;
    bytes[page..page + 4096].fill(0xA5);
    std::fs::write(db, bytes).unwrap();
}

// The failed backup of the collection that was replaced says nothing about the new one.
#[test]
fn a_restored_collection_is_not_blamed_for_the_old_one() {
    let dir = used_profile("blamed");
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    let good = std::fs::read(&db).unwrap();
    break_a_page_of_notes(&db);
    let clock = FixedClock::new(TimestampMillis(1_700_100_000_000));
    let st = AppState::new(ProfileStore::new(dir.path()).unwrap(), Arc::new(clock));
    st.open_on_launch().unwrap();
    st.with_col_blocking(|col| col.add_deck("Newest").map(|_| ()))
        .unwrap();
    let mut periodic = Periodic::new();
    assert!(periodic.tick(&st).backed_up, "its thread runs now");
    st.replace_collection(DEFAULT_PROFILE, |file, _| {
        std::fs::write(file, &good).unwrap();
        Ok(())
    })
    .unwrap();
    // Until that thread has ended, been read, and the new collection has its backup.
    for _ in 0..100 {
        periodic.tick(&st);
        assert_eq!(st.health().unwrap().backup_trouble, None);
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

#[test]
fn an_open_collection_that_cannot_be_backed_up_keeps_its_old_backups() {
    let dir = used_profile("broken-notes");
    let profile = folder(&dir, DEFAULT_PROFILE);
    break_a_page_of_notes(&profile.join("collection.db"));
    let backups = files(&profile.join(BACKUP_DIR));

    // The periodic one finds it on its own thread, and says so once.
    let clock = FixedClock::new(TimestampMillis(1_700_100_000_000));
    let st = AppState::new(ProfileStore::new(dir.path()).unwrap(), Arc::new(clock));
    st.open_on_launch().unwrap();
    st.with_col_blocking(|col| col.add_deck("Newest").map(|_| ()))
        .unwrap();
    let mut periodic = Periodic::new();
    let mut told = 0;
    let trouble = (0..500).find_map(|_| {
        told += u32::from(periodic.tick(&st).health_changed);
        std::thread::sleep(std::time::Duration::from_millis(10));
        st.health().unwrap().backup_trouble
    });
    let trouble = trouble.expect("nobody was told");
    assert_eq!(
        (trouble.profile.as_str(), trouble.cause),
        (DEFAULT_PROFILE, BackupCause::Data)
    );
    assert_eq!(told, 1);
    st.close().unwrap();
    assert_eq!(files(&profile.join(BACKUP_DIR)), backups);

    let clock = FixedClock::new(TimestampMillis(1_700_100_000_000));
    let st = AppState::new(ProfileStore::new(dir.path()).unwrap(), Arc::new(clock));
    st.open_on_launch().unwrap();
    st.with_col_blocking(|col| col.add_deck("Later").map(|_| ()))
        .unwrap();
    st.with_profile_blocking(|_, folder, col| col.maybe_backup(folder, false))
        .expect_err("the page can't be read");
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    assert_eq!(files(&profile.join(BACKUP_DIR)), backups);
}

// Once another profile is open, trying to switch is the only way left to a damaged one.
#[test]
fn a_profile_that_cannot_be_switched_to_can_be_restored() {
    let dir = used_profile("switch-restore");
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    let good = std::fs::read(&db).unwrap();
    std::fs::write(&db, "Not a database.").unwrap();
    let st = launch(&dir);
    for name in ["Second", "Third"] {
        st.create(name).unwrap();
    }
    st.open("Second").unwrap();
    assert_eq!(st.health().unwrap().switch_problem, None);
    st.open(DEFAULT_PROFILE).unwrap_err();

    let health = st.health().unwrap();
    assert_eq!(
        health.open_problem, None,
        "the app goes on with the other one"
    );
    let problem = health.switch_problem.expect("nobody offers its backups");
    assert_eq!(
        (problem.profile.as_str(), problem.reason),
        (DEFAULT_PROFILE, OpenFailure::Damaged)
    );
    assert_eq!(problem.backups.unwrap().len(), 1);

    // Nothing is closed unless it works.
    let failed = st.replace_collection(DEFAULT_PROFILE, |_, _| {
        Err::<(), _>(AppError::io("the package is unreadable"))
    });
    assert_eq!(failed.unwrap_err().kind, AppErrorKind::Io);
    assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
    let other = st.replace_collection("Third", |_, _| Ok(())).unwrap_err();
    assert_eq!(reason(&other), "otherProfile");

    let (_, raw_copy) = st
        .replace_collection(DEFAULT_PROFILE, |file, _| {
            std::fs::write(file, &good).unwrap();
            Ok(())
        })
        .unwrap();
    assert_eq!(
        std::fs::read(raw_copy.unwrap()).unwrap(),
        b"Not a database."
    );
    assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
    assert!(has_deck(&st));
    assert_eq!(st.health().unwrap().switch_problem, None);
    // The other one was closed.
    launch(&dir).open("Second").unwrap();
}

// It may be the one the user gave up: with another one open it can go, and nothing is left of it.
#[test]
fn a_profile_that_cannot_be_switched_to_can_be_renamed_and_deleted() {
    let dir = used_profile("switch-delete");
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    std::fs::write(&db, "Not a database.").unwrap();
    let st = launch(&dir);
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    st.open(DEFAULT_PROFILE).unwrap_err();
    st.rename(DEFAULT_PROFILE, "Old").unwrap();
    assert_eq!(st.health().unwrap().switch_problem, None);
    st.open("Old").unwrap_err();
    st.remove("Old").unwrap();
    assert_eq!(st.health().unwrap().switch_problem, None);
}

#[test]
fn a_profile_that_cannot_be_opened_leaves_the_current_one_open() {
    let dir = used_profile("switch-damaged");
    let st = launch(&dir);
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    add_notes(&st, 5);
    let damaged = folder(&dir, DEFAULT_PROFILE);
    std::fs::write(damaged.join("collection.db"), "Not a database.").unwrap();
    let before = files(&damaged);

    let err = st.open(DEFAULT_PROFILE).unwrap_err();
    assert_eq!(reason(&err), "damaged");
    assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
    // It was never closed: Undo still has its history.
    assert!(undo_is_there(&st));
    assert_eq!(files(&damaged), before);
    // Next time the app opens the one that worked.
    st.close().unwrap();
    assert_eq!(launch(&dir).open_on_launch().unwrap(), "Second");
}

// That process goes on by the old name: pictures and backups would go to a new folder.
#[test]
fn a_profile_open_elsewhere_is_not_renamed() {
    let dir = used_profile("rename-elsewhere");
    let first = launch(&dir);
    first.open_on_launch().unwrap();
    let second = launch(&dir);
    second.create("Other").unwrap();
    second.open("Other").unwrap();
    let err = second.rename(DEFAULT_PROFILE, "Job").unwrap_err();
    assert_eq!(reason(&err), "inUse");
    assert!(folder(&dir, DEFAULT_PROFILE).exists() && !folder(&dir, "Job").exists());
    assert_eq!(first.list().unwrap().len(), 2);
    first.close().unwrap();
    second.rename(DEFAULT_PROFILE, "Job").unwrap();
    first.open("Job").unwrap();
    assert!(has_deck(&first));
}

#[test]
fn a_refused_rename_leaves_the_profile_open() {
    let dir = TempDir::new("rename");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Taken").unwrap();
    add_notes(&st, 5);
    for bad in ["Taken", "a/b", ""] {
        st.rename(DEFAULT_PROFILE, bad).unwrap_err();
        assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
        assert!(undo_is_there(&st), "closed and reopened for {bad:?}");
    }
}

// A folder that was only moved, or a disk that isn't mounted: a launch is not the user starting over.
#[test]
fn a_used_profile_whose_folder_is_gone_is_not_made_anew() {
    for others in [false, true] {
        let dir = used_profile("folder-gone");
        if others {
            launch(&dir).create("Other").unwrap();
        }
        let away = dir.path().join("moved away");
        std::fs::rename(folder(&dir, DEFAULT_PROFILE), &away).unwrap();
        let index = std::fs::read(dir.path().join(INDEX_FILE)).unwrap();

        for _ in 0..2 {
            let st = launch(&dir);
            let err = st.open_on_launch().unwrap_err();
            assert_eq!(reason(&err), "missing", "{}", err.message);
            assert_eq!(st.current().unwrap(), None);
        }
        assert!(!folder(&dir, DEFAULT_PROFILE).exists());
        assert_eq!(std::fs::read(dir.path().join(INDEX_FILE)).unwrap(), index);

        std::fs::rename(&away, folder(&dir, DEFAULT_PROFILE)).unwrap();
        let st = launch(&dir);
        assert_eq!(st.open_on_launch().unwrap(), DEFAULT_PROFILE);
        assert!(has_deck(&st));
    }
}

#[test]
fn a_profile_is_removed_whole_or_not_at_all() {
    let dir = used_profile("removed");
    let st = launch(&dir);
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    let profiles = dir.path().join("profiles");
    let entries = || {
        let mut names: Vec<_> = std::fs::read_dir(&profiles)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    };

    // Nothing is half removed: with an index that can't be written the profile stays.
    let blocker = dir.path().join(format!("{INDEX_FILE}.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    st.remove(DEFAULT_PROFILE).unwrap_err();
    assert_eq!(entries(), ["Second", DEFAULT_PROFILE]);
    std::fs::remove_dir(&blocker).unwrap();

    st.remove(DEFAULT_PROFILE).unwrap();
    assert_eq!(entries(), ["Second"]);
}

// Core tries a file with a `-journal` on a copy first; a killed start leaves that copy.
#[test]
fn an_old_trial_copy_is_deleted() {
    let dir = used_profile("trial-copy");
    let profile = folder(&dir, DEFAULT_PROFILE);
    let old = profile.join("collection.db.check-123");
    std::fs::create_dir(&old).unwrap();
    std::fs::write(old.join("collection.db"), "a copy").unwrap();
    std::fs::write(profile.join("collection.db.check-list.txt"), "not ours").unwrap();
    launch(&dir).open_on_launch().unwrap();
    assert!(!old.exists());
    assert!(profile.join("collection.db.check-list.txt").exists());
}

// Failing to write `profiles.json` never closes the profile. A rename it can't record is undone:
// the next start would look for the old name.
#[test]
fn an_unwritable_index_does_not_close_the_profile() {
    let dir = TempDir::new("index");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    add_notes(&st, 5);
    std::fs::create_dir(dir.path().join(format!("{INDEX_FILE}.tmp"))).unwrap();

    st.rename(DEFAULT_PROFILE, "Main").unwrap_err();
    assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
    assert!(has_deck(&st));
    assert!(!folder(&dir, "Main").exists());
    st.open("Second").unwrap();
    assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
}

// "user" → "User" goes through a temporary name, which the profile list hides.
#[test]
fn a_failed_case_rename_puts_the_folder_back() {
    let dir = TempDir::new("case");
    let st = launch(&dir);
    st.create("user").unwrap();
    st.open("user").unwrap();
    add_notes(&st, 5);
    // A file, so not a profile. On macOS and Windows this is the same name and nothing is written.
    let _ = std::fs::write(folder(&dir, "User"), "in the way");
    if folder(&dir, "user").is_dir() && folder(&dir, "User").is_file() {
        st.rename("user", "User").unwrap_err();
        assert_eq!(st.current().unwrap().as_deref(), Some("user"));
        assert!(has_deck(&st));
    }
}

#[test]
fn a_delete_that_was_cut_off_is_finished_at_the_next_start() {
    let dir = used_profile("cut-off");
    let store = ProfileStore::new(dir.path()).unwrap();
    store.create("Second").unwrap();
    let hidden = store.remove(DEFAULT_PROFILE).unwrap();
    assert!(hidden.join("collection.db").exists());
    let names: Vec<_> = store.list().unwrap().into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["Second"]);
    // A second one, while the first is still there.
    store.create("Third").unwrap();
    assert_ne!(store.remove("Third").unwrap(), hidden);

    store.clean_up();
    assert!(!hidden.exists());
    let left = std::fs::read_dir(dir.path().join("profiles")).unwrap();
    assert_eq!(left.count(), 1);
}

#[test]
fn a_quit_a_switch_and_another_process_wait_for_a_restore() {
    let dir = used_profile("replace-waits");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let restore = {
        let st = st.clone();
        std::thread::spawn(move || {
            st.replace_collection(DEFAULT_PROFILE, |file, safety| {
                started_tx.send((file.exists(), safety.exists())).unwrap();
                release_rx.recv().unwrap();
                Ok(())
            })
        })
    };
    assert_eq!(started_rx.recv().unwrap(), (true, true));

    let err = launch(&dir).open(DEFAULT_PROFILE).unwrap_err();
    assert_eq!(
        reason(&err),
        "inUse",
        "the lock is held while nothing is open"
    );
    let switch = {
        let st = st.clone();
        std::thread::spawn(move || st.open("Second").and_then(|()| st.current()))
    };
    let quit = {
        let st = st.clone();
        std::thread::spawn(move || st.close())
    };
    std::thread::sleep(Duration::from_millis(200));
    assert!(!switch.is_finished() && !quit.is_finished());
    release_tx.send(()).unwrap();
    assert_eq!(restore.join().unwrap().unwrap().1, None, "a normal backup");
    switch.join().unwrap().unwrap();
    quit.join().unwrap().unwrap();
    // Closed properly, whichever came first.
    launch(&dir).open(DEFAULT_PROFILE).unwrap();
}

// Under the profile's lock, when it is opened: nobody is restoring one of its backups then.
#[test]
fn a_restore_that_was_cut_off_leaves_no_second_name() {
    let dir = used_profile("pinned");
    let backups = folder(&dir, DEFAULT_PROFILE).join(BACKUP_DIR);
    let own = std::path::PathBuf::from(&list_backups(&backups).unwrap()[0].path);
    let name = own.file_name().unwrap().to_string_lossy().into_owned();
    let second = backups.join(format!(".restoring-{name}"));
    let half = backups.join(format!(".pinning-{name}"));

    std::fs::copy(&own, &second).unwrap();
    std::fs::write(&half, "half a copy").unwrap();
    // The background job at a start doesn't touch them: a restore may be running.
    ProfileStore::new(dir.path()).unwrap().clean_up();
    assert!(second.exists());
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    assert!(own.exists() && !second.exists() && !half.exists());
    st.close().unwrap();
    // Its own name was thinned away meanwhile.
    std::fs::rename(&own, &second).unwrap();
    launch(&dir).open_on_launch().unwrap();
    assert!(own.exists() && !second.exists());
}

// DAMAGED-WAY-OUT D: what the recovery screen is told, and when a backup may be put in place.
#[test]
fn the_health_says_why_nothing_is_open_and_what_there_is_to_restore() {
    type Damage = (&'static str, OpenFailure, fn(&Path));
    let mut cases: Vec<Damage> = vec![
        ("0 bytes, backups beside it", OpenFailure::Missing, |db| {
            std::fs::write(db, "").unwrap();
        }),
        ("text file", OpenFailure::Damaged, |db| {
            std::fs::write(db, "Not a database.").unwrap();
        }),
        ("newer app", OpenFailure::Newer, |db| {
            let mut bytes = std::fs::read(db).unwrap();
            let version = b"schemaVersion2";
            let at = bytes
                .windows(version.len())
                .position(|w| w == version)
                .unwrap();
            bytes[at + version.len() - 1] = b'9';
            std::fs::write(db, bytes).unwrap();
        }),
    ];
    if cfg!(unix) {
        cases.push(("not a file", OpenFailure::Unreadable, |db| {
            std::fs::remove_file(db).unwrap();
            std::fs::create_dir(db).unwrap();
        }));
    }
    for (name, reason, damage) in cases {
        let dir = used_profile("health");
        let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
        damage(&db);
        let st = launch(&dir);
        assert_eq!(st.health().unwrap().open_problem, None, "nothing tried yet");
        st.open_on_launch().expect_err(name);

        let problem = st.health().unwrap().open_problem.expect(name);
        assert_eq!(
            (problem.profile.as_str(), problem.reason),
            (DEFAULT_PROFILE, reason),
            "{name}"
        );
        assert_eq!(problem.folder, db.display().to_string(), "{name}");
        let backups = problem.backups.expect(name);
        assert_eq!(backups.len(), 1, "{name}");
        assert_eq!(st.list_backups().unwrap(), backups, "{name}");
        // A collection that may be fine is not replaced.
        let before = std::fs::read(&db).ok();
        let replaced = st.replace_collection(DEFAULT_PROFILE, |_, _| Ok(()));
        if !matches!(reason, OpenFailure::Missing | OpenFailure::Damaged) {
            assert_eq!(replaced.unwrap_err().kind, AppErrorKind::Conflict, "{name}");
        }
        assert_eq!(std::fs::read(&db).ok(), before, "{name}");

        // With another profile open all is well.
        st.create("Fresh").unwrap();
        st.open("Fresh").unwrap();
        assert_eq!(st.health().unwrap().open_problem, None, "{name}");
        assert!(st.list_backups().unwrap().is_empty(), "{name}");
    }
}

// "There are no backups" would send the user away from the ones they have.
#[test]
fn a_backups_folder_that_cannot_be_read_is_not_an_empty_one() {
    let dir = used_profile("health-no-folder");
    let profile = folder(&dir, DEFAULT_PROFILE);
    std::fs::write(profile.join("collection.db"), "Not a database.").unwrap();
    let elsewhere = profile.join("elsewhere");
    std::fs::rename(profile.join(BACKUP_DIR), &elsewhere).unwrap();
    std::fs::write(profile.join(BACKUP_DIR), "in the way").unwrap();
    let st = launch(&dir);
    st.open_on_launch().unwrap_err();
    let problem = st.health().unwrap().open_problem.unwrap();
    assert_eq!(problem.backups, None);
    // Show Folder: the file beside that folder.
    let db = profile.join("collection.db");
    assert_eq!(problem.folder, db.display().to_string());
    // The user puts it right and tries again.
    std::fs::remove_file(profile.join(BACKUP_DIR)).unwrap();
    std::fs::rename(&elsewhere, profile.join(BACKUP_DIR)).unwrap();
    st.open(DEFAULT_PROFILE).unwrap_err();
    let problem = st.health().unwrap().open_problem.unwrap();
    assert_eq!(problem.backups.unwrap().len(), 1);
    // Without one there are none.
    std::fs::remove_dir_all(profile.join(BACKUP_DIR)).unwrap();
    let problem = st.health().unwrap().open_problem.unwrap();
    assert_eq!(problem.backups, Some(Vec::new()));
}

#[test]
fn the_health_of_a_profile_in_use_or_without_its_folder() {
    let dir = used_profile("health-elsewhere");
    let first = launch(&dir);
    first.open_on_launch().unwrap();
    let second = launch(&dir);
    second.open_on_launch().unwrap_err();
    let problem = second.health().unwrap().open_problem.unwrap();
    assert_eq!(problem.reason, OpenFailure::InUse);
    second
        .replace_collection(DEFAULT_PROFILE, |_, _| Ok(()))
        .unwrap_err();
    // Try Again, once the other one is closed.
    first.close().unwrap();
    second.open(DEFAULT_PROFILE).unwrap();
    assert_eq!(second.health().unwrap().open_problem, None);
    second.close().unwrap();

    std::fs::remove_dir_all(folder(&dir, DEFAULT_PROFILE)).unwrap();
    let st = launch(&dir);
    st.open_on_launch().unwrap_err();
    let problem = st.health().unwrap().open_problem.unwrap();
    assert_eq!(problem.reason, OpenFailure::Missing);
    assert_eq!(problem.backups, Some(Vec::new()));
    // The nearest place that is left.
    assert_eq!(
        problem.folder,
        dir.path().join("profiles").display().to_string()
    );
}

// With nothing open, only a collection that is gone or damaged may be replaced: any other may be
// fine, and another program may be writing to it.
#[test]
fn a_collection_that_may_be_fine_is_not_replaced() {
    let dir = used_profile("may-be-fine");
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    let good = std::fs::read(&db).unwrap();
    let mut newer = good.clone();
    let version = b"schemaVersion2";
    let at = newer
        .windows(version.len())
        .position(|w| w == version)
        .unwrap();
    newer[at + version.len() - 1] = b'9';
    std::fs::write(&db, &newer).unwrap();
    let st = launch(&dir);
    assert_eq!(reason(&st.open_on_launch().unwrap_err()), "newer");
    let mut called = false;
    let err = st
        .replace_collection(DEFAULT_PROFILE, |_, _| {
            called = true;
            Ok(())
        })
        .unwrap_err();
    assert_eq!(reason(&err), "newer");
    assert!(!called);
    assert!(std::fs::read(&db).unwrap() == newer);

    // Open elsewhere.
    std::fs::write(&db, &good).unwrap();
    let first = launch(&dir);
    first.open_on_launch().unwrap();
    let st = launch(&dir);
    st.open_on_launch().unwrap_err();
    assert_eq!(
        reason(
            &st.replace_collection(DEFAULT_PROFILE, |_, _| Ok(()))
                .unwrap_err()
        ),
        "inUse"
    );
}

/// A profile whose file was gone or damaged when it was tried, and the file as it is meant to be.
fn failed_to_open(tag: &str, now: Option<&str>) -> (TempDir, AppState, PathBuf, Vec<u8>) {
    let dir = used_profile(tag);
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    let good = std::fs::read(&db).unwrap();
    match now {
        Some(text) => std::fs::write(&db, text).unwrap(),
        None => std::fs::remove_file(&db).unwrap(),
    }
    let st = launch(&dir);
    st.open_on_launch().unwrap_err();
    assert!(
        st.health()
            .unwrap()
            .open_problem
            .unwrap()
            .reason
            .needs_a_backup()
    );
    (dir, st, db, good)
}

// While the user reads the question, a sync tool or the user puts the real file back.
#[test]
fn a_collection_that_opens_again_is_not_replaced() {
    for now in [None, Some("Not a database.")] {
        let (dir, st, db, good) = failed_to_open("opens-again", now);
        let backups = files(&folder(&dir, DEFAULT_PROFILE).join(BACKUP_DIR));
        std::fs::write(&db, &good).unwrap();
        let mut called = false;
        let err = st
            .replace_collection(DEFAULT_PROFILE, |_, _| {
                called = true;
                Ok(())
            })
            .unwrap_err();
        assert!(!called, "a healthy collection was replaced");
        assert_eq!(reason(&err), "opensAgain");
        assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
        assert_eq!(st.health().unwrap().open_problem, None);
        assert!(has_deck(&st));
        assert_eq!(
            files(&folder(&dir, DEFAULT_PROFILE).join(BACKUP_DIR)),
            backups
        );
    }
}

// Or it was synced from a machine with a newer version, or something else is wrong by now.
#[test]
fn a_restore_goes_by_what_is_wrong_now() {
    let (_dir, st, db, good) = failed_to_open("newer-by-now", None);
    let mut newer = good;
    let version = b"schemaVersion2";
    let at = newer
        .windows(version.len())
        .position(|w| w == version)
        .unwrap();
    newer[at + version.len() - 1] = b'9';
    std::fs::write(&db, &newer).unwrap();
    let mut called = false;
    let mut swap = |st: &AppState| {
        st.replace_collection(DEFAULT_PROFILE, |_, _| {
            called = true;
            Ok(())
        })
        .unwrap_err()
    };
    assert_eq!(reason(&swap(&st)), "newer");
    assert!(std::fs::read(&db).unwrap() == newer);
    let now = |st: &AppState| st.health().unwrap().open_problem.unwrap().reason;
    assert_eq!(now(&st), OpenFailure::Newer);

    // Another process has it.
    let (dir, st, _, _) = failed_to_open("held-by-now", Some("Not a database."));
    let held = CollectionLock::acquire(&folder(&dir, DEFAULT_PROFILE)).unwrap();
    assert_eq!(reason(&swap(&st)), "inUse");
    assert_eq!(
        now(&st),
        OpenFailure::InUse,
        "the screen goes on calling it damaged"
    );
    drop(held);
    assert!(!called);
}

// The user agreed to replace one profile: whichever is current by now must not be hit instead.
#[test]
fn only_the_profile_the_user_was_asked_about_is_replaced() {
    let dir = used_profile("which-profile");
    let st = launch(&dir);
    st.create("Second").unwrap();
    let swap = |st: &AppState, profile: &str| st.replace_collection(profile, |_, _| Ok(()));
    let second = folder(&dir, "Second").join("collection.db");
    for db in [
        &folder(&dir, DEFAULT_PROFILE).join("collection.db"),
        &second,
    ] {
        std::fs::write(db, "Not a database.").unwrap();
    }
    // Both fail to open, the second one last.
    st.open_on_launch().unwrap_err();
    st.open("Second").unwrap_err();
    let err = swap(&st, DEFAULT_PROFILE).unwrap_err();
    assert_eq!(reason(&err), "otherProfile");
    assert!(!folder(&dir, "Second").join(BACKUP_DIR).exists());
    // The right one is copied, then found still damaged.
    let err = swap(&st, "Second").unwrap_err();
    assert_eq!(reason(&err), "replacedNotOpened");

    st.create("Third").unwrap();
    st.open("Third").unwrap();
    assert_eq!(reason(&swap(&st, "Second").unwrap_err()), "otherProfile");
    swap(&st, "Third").unwrap();
}

fn typed(col: &mut Collection) -> Result<(), AppError> {
    col.add_deck("Typed").map(|_| ())
}

fn has_typed(st: &AppState) -> bool {
    st.with_col_blocking(|col| Ok(col.get_deck_by_name("Typed")?.is_some()))
        .unwrap()
}

type Way = fn(&AppState) -> Result<(), AppError>;

/// Every way in which what a window sends reaches the open profile.
const WAYS: [(&str, Way); 5] = [
    ("with_col", |st| {
        tauri::async_runtime::block_on(with_col(st, typed))
    }),
    ("run_job", |st| {
        let jobs = JobRegistry::new();
        tauri::async_runtime::block_on(run_job(st, &jobs, 7, |_| {}, |col, _| typed(col)))
    }),
    ("with_col_blocking", |st| st.with_col_blocking(typed)),
    ("with_profile_blocking", |st| {
        st.with_profile_blocking(|_, _, col| typed(col))
    }),
    ("current_dir", |st| st.current_dir().map(|_| ())),
];

/// Sends an edit in each way while something holds the collection; `let_go` once they all wait.
fn edits_that_wait(
    st: &AppState,
    let_go: impl FnOnce(),
) -> Vec<(&'static str, Result<(), AppError>)> {
    let (sending, sent) = mpsc::channel();
    let edits = WAYS.map(|(name, way)| {
        let (st, sending) = (st.clone(), sending.clone());
        std::thread::spawn(move || {
            sending.send(()).unwrap();
            (name, way(&st))
        })
    });
    for _ in &edits {
        sent.recv().unwrap();
    }
    std::thread::sleep(Duration::from_millis(300));
    assert!(edits.iter().all(|edit| !edit.is_finished()), "nothing held");
    let_go();
    edits.map(|edit| edit.join().unwrap()).into()
}

/// None of `edits` ran, and none is in the collection that is open now. The next ones go there.
fn refused(st: &AppState, edits: Vec<(&'static str, Result<(), AppError>)>) {
    for (way, edit) in edits {
        let err = edit.expect_err(way);
        assert_eq!(err.kind, AppErrorKind::Conflict, "{way}");
        assert_eq!(reason(&err), "anotherCollection", "{way}");
    }
    assert!(!has_typed(st), "written into the other collection");
    for (name, way) in WAYS {
        way(st).expect(name);
    }
    assert!(has_typed(st));
}

fn done(st: &AppState, edits: Vec<(&'static str, Result<(), AppError>)>) {
    for (way, edit) in edits {
        edit.expect(way);
    }
    assert!(has_typed(st));
}

/// A restore of `profile` that stops in its swap until the sender is used; `swap` then ends it.
fn held_restore(
    st: &AppState,
    profile: &'static str,
    swap: impl FnOnce(&Path) -> Result<(), AppError> + Send + 'static,
) -> (JoinHandle<Result<(), AppError>>, mpsc::Sender<()>) {
    let (started_tx, started) = mpsc::channel();
    let (release, released) = mpsc::channel();
    let st = st.clone();
    let restore = std::thread::spawn(move || {
        let replaced = st.replace_collection(profile, |file, _| {
            started_tx.send(()).unwrap();
            released.recv().unwrap();
            swap(file)
        });
        replaced.map(|_| ())
    });
    started.recv().unwrap();
    (restore, release)
}

// Preset 1 is in every collection, and two profiles can have the same shared deck: what was typed
// in one of them would be saved in the other.
#[test]
fn an_edit_that_waited_for_a_restore_is_not_saved_in_the_restored_profile() {
    let dir = used_profile("waited-restore");
    let db = folder(&dir, DEFAULT_PROFILE).join("collection.db");
    let good = std::fs::read(&db).unwrap();
    std::fs::write(&db, "Not a database.").unwrap();
    let st = launch(&dir);
    st.create("Second").unwrap();
    st.open("Second").unwrap();
    st.open(DEFAULT_PROFILE).unwrap_err();

    let (restore, release) = held_restore(&st, DEFAULT_PROFILE, move |file| {
        std::fs::write(file, &good).unwrap();
        Ok(())
    });
    let edits = edits_that_wait(&st, || release.send(()).unwrap());
    restore.join().unwrap().unwrap();
    assert_eq!(st.current().unwrap().as_deref(), Some(DEFAULT_PROFILE));
    assert!(has_deck(&st));
    refused(&st, edits);
}

/// A backup that isn't finished: whoever closes the profile waits for it, holding the collection.
fn unfinished_backup(st: &AppState) -> jade_core::backup::BackupJob {
    st.with_profile_blocking(|_, folder, col| col.start_backup(folder, true))
        .unwrap()
        .unwrap()
}

// The other one is open before this one is closed, and closing takes a backup.
#[test]
fn an_edit_that_waited_for_a_switch_is_not_saved_in_the_other_profile() {
    let dir = used_profile("waited-switch");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    let backup = unfinished_backup(&st);
    let switch = {
        let st = st.clone();
        std::thread::spawn(move || st.open("Second"))
    };
    let opened = folder(&dir, "Second").join("collection.db");
    while !opened.exists() {
        std::thread::sleep(Duration::from_millis(5));
    }
    // Until it is in the place of the first one, which is only being closed.
    std::thread::sleep(Duration::from_millis(500));
    let edits = edits_that_wait(&st, || {
        backup.run(&JobContext::none()).unwrap();
    });
    switch.join().unwrap().unwrap();
    assert_eq!(st.current().unwrap().as_deref(), Some("Second"));
    refused(&st, edits);
}

// Also under the same name: the backup, or the file that another program put there meanwhile, is
// not what was on screen. After a restore that changed nothing it is.
#[test]
fn an_edit_that_waited_for_a_restore_of_its_own_profile() {
    let changed = || {
        let details = serde_json::json!({ "reason": "changedMeanwhile" });
        Err(AppError::conflict("another program").with_details(details))
    };
    type Swap = fn() -> Result<(), AppError>;
    let cases: [(Swap, bool); 3] = [
        (|| Err(AppError::interrupted()), true),
        (|| Ok(()), false),
        (changed, false),
    ];
    for (swap, same) in cases {
        let dir = used_profile("waited-same");
        let st = launch(&dir);
        st.open_on_launch().unwrap();
        let (restore, release) = held_restore(&st, DEFAULT_PROFILE, move |_| swap());
        let edits = edits_that_wait(&st, || release.send(()).unwrap());
        assert_eq!(restore.join().unwrap().is_ok(), swap().is_ok());
        if same {
            done(&st, edits);
        } else {
            refused(&st, edits);
        }
    }
}

// It is closed and opened again, and stays what the windows show.
#[test]
fn an_edit_that_waited_for_a_rename_is_saved() {
    let dir = used_profile("waited-rename");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    let backup = unfinished_backup(&st);
    let rename = {
        let st = st.clone();
        std::thread::spawn(move || st.rename(DEFAULT_PROFILE, "Main"))
    };
    std::thread::sleep(Duration::from_millis(300));
    let edits = edits_that_wait(&st, || {
        backup.run(&JobContext::none()).unwrap();
    });
    rename.join().unwrap().unwrap();
    done(&st, edits);
    assert_eq!(st.current().unwrap().as_deref(), Some("Main"));
}

// The automatic backup of the renamed profile still fails: nothing says otherwise.
#[test]
fn a_rename_keeps_what_is_known_about_the_backups() {
    let dir = used_profile("rename-trouble");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    let opening = |st: &AppState| st.with_opening_blocking(|opening, _, _, _| Ok(opening));
    let first = opening(&st).unwrap();
    st.note_backup(first, Some(BackupCause::Disk)).unwrap();
    st.rename(DEFAULT_PROFILE, "Main").unwrap();
    let trouble = st.health().unwrap().backup_trouble.expect("forgotten");
    assert_eq!(
        (trouble.profile.as_str(), trouble.cause),
        ("Main", BackupCause::Disk)
    );
}

// While nothing was open yet, no window showed anything another collection could be mistaken for.
#[test]
fn a_command_that_waited_for_the_first_profile_runs() {
    let (_dir, st, _, good) = failed_to_open("waited-first", None);
    let (restore, release) = held_restore(&st, DEFAULT_PROFILE, move |file| {
        std::fs::write(file, &good).unwrap();
        Ok(())
    });
    let edits = edits_that_wait(&st, || release.send(()).unwrap());
    restore.join().unwrap().unwrap();
    done(&st, edits);
}

// A drop of many files, or a sync that reads the account first.
#[test]
fn a_pinned_state_stays_with_its_collection() {
    let dir = used_profile("pinned-state");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    let mine = st.pinned();
    tauri::async_runtime::block_on(with_col(&mine, typed)).unwrap();
    st.open("Second").unwrap();
    for (name, way) in WAYS {
        // Pinned once more, as every step is, it stays the same.
        let err = way(&mine.pinned()).unwrap_err();
        assert_eq!(reason(&err), "anotherCollection", "{name}");
    }
    assert!(!has_typed(&st));
}

// Generating LaTeX images lets go of the collection while TeX runs.
#[test]
fn a_command_that_comes_back_to_the_collection_finds_its_own() {
    let dir = used_profile("comes-back");
    let st = launch(&dir);
    st.open_on_launch().unwrap();
    st.create("Second").unwrap();
    let user = st.clone();
    let command = st.run_blocking(move |st| {
        st.with_col_blocking(|_| Ok(()))?;
        user.open("Second")?;
        st.with_col_blocking(typed)
    });
    let err = tauri::async_runtime::block_on(command).unwrap_err();
    assert_eq!(reason(&err), "anotherCollection");
    assert!(!has_typed(&st));
}
