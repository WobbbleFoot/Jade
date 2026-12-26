//! Add's draft file (QUIT-KEEPS).

use std::io::Read;

use super::*;
use crate::collection::{Collection, CollectionBuilder};
use crate::import_export::package::test_writer::TestDir;
use crate::import_export::{ExportAnkiPackageOptions, ExportScope};
use crate::notes::Note;
use crate::progress::JobContext;

const TEXT: &str = "zqx unsaved draft text zqx";

fn draft(text: &str) -> AddDraft {
    AddDraft {
        notetype_id: NotetypeId(5),
        notetype_name: "Basic".into(),
        field_names: vec!["Front".into(), "Back".into()],
        fields: vec![text.into(), String::new()],
        tags: vec!["verbs".into()],
        deck_id: Some(DeckId(1)),
        restoring: false,
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_draft_comes_back_whole_and_goes_when_cleared() {
    let dir = TestDir::new();
    let file = DraftFile::new(dir.path());
    fs::write(file.unfinished(), TEXT).unwrap();
    assert_eq!(file.begin_restore(), None);
    assert!(names(dir.path()).is_empty());
    file.save(draft("old")).unwrap();
    file.save(draft(TEXT)).unwrap();
    assert_eq!(names(dir.path()), [DraftFile::FILE_NAME]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&file.path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    assert_eq!(file.begin_restore(), Some(draft(TEXT)));
    file.clear().unwrap();
    file.clear().unwrap();
    assert_eq!(file.begin_restore(), None);
    assert!(names(dir.path()).is_empty());
}

/// A draft that freezes the editor must not do so at every start.
#[test]
fn a_restore_that_never_ended_is_known_the_next_time() {
    let dir = TestDir::new();
    let file = DraftFile::new(dir.path());
    file.save(draft(TEXT)).unwrap();
    assert!(!file.begin_restore().unwrap().restoring);
    assert!(file.begin_restore().unwrap().restoring);
    file.save(draft(TEXT)).unwrap();
    assert!(!file.begin_restore().unwrap().restoring);
}

#[test]
fn a_file_that_cant_be_read_is_set_aside_and_kept() {
    let dir = TestDir::new();
    let file = DraftFile::new(dir.path());
    let newer = format!(r#"{{"version":2,"draft":"{TEXT}"}}"#);
    let huge = vec![b' '; usize::try_from(MAX_BYTES).unwrap() + 1];
    for bad in [b"{ cut off".as_slice(), newer.as_bytes(), &huge] {
        fs::write(&file.path, bad).unwrap();
        assert!(!file.read().unwrap_err().message.contains("zqx"));
        assert_eq!(file.begin_restore(), None);
    }
    let kept = [1, 2, 3].map(|n| format!("add-draft.unreadable-{n}.json"));
    assert_eq!(names(dir.path()), kept);
    assert_eq!(fs::read(dir.path().join(&kept[0])).unwrap(), b"{ cut off");
    file.save(draft(TEXT)).unwrap();
    assert_eq!(file.begin_restore(), Some(draft(TEXT)));
}

#[test]
fn a_draft_that_cant_be_kept_leaves_the_last_one_whole() {
    let dir = TestDir::new();
    let file = DraftFile::new(dir.path());
    file.save(draft(TEXT)).unwrap();
    let large = "x".repeat(usize::try_from(MAX_BYTES).unwrap());
    assert!(file.save(draft(&large)).is_err());
    // Something in the way of the new file.
    let blocker = dir.path().join("add-draft.json.tmp");
    fs::create_dir(&blocker).unwrap();
    assert!(file.save(draft("newer")).is_err());
    fs::remove_dir(blocker).unwrap();
    assert_eq!(file.begin_restore(), Some(draft(TEXT)));
}

#[cfg(unix)]
#[test]
fn no_link_is_read_or_written_through() {
    let dir = TestDir::new();
    let file = DraftFile::new(dir.path());
    let other = dir.path().join("other");
    file.save(draft(TEXT)).unwrap();
    fs::rename(&file.path, &other).unwrap();
    let before = fs::read(&other).unwrap();
    let link = |at: &Path| std::os::unix::fs::symlink(&other, at).unwrap();
    link(&file.path);
    assert_eq!(file.begin_restore(), None);
    link(&file.path);
    link(&dir.path().join("add-draft.json.tmp"));
    file.save(draft("new")).unwrap();
    assert!(fs::symlink_metadata(&file.path).unwrap().is_file());
    assert_eq!(fs::read(&other).unwrap(), before);
}

/// Every byte of a package or a backup, unpacked.
fn unpacked(path: &Path) -> Vec<u8> {
    let mut all = fs::read(path).unwrap();
    let mut zip = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    for i in 0..zip.len() {
        let mut entry = Vec::new();
        zip.by_index(i).unwrap().read_to_end(&mut entry).unwrap();
        all.extend(zstd::decode_all(entry.as_slice()).unwrap_or_default());
        all.extend(entry);
    }
    all
}

#[test]
fn no_package_and_no_backup_has_the_draft() {
    let dir = TestDir::new();
    let mut col: Collection = CollectionBuilder::new(dir.path().join("collection.db"))
        .build()
        .unwrap();
    let nt = col.get_notetype_names().unwrap()[0].id;
    let mut note = Note {
        notetype_id: nt,
        fields: col.new_note(nt).unwrap().fields,
        ..Note::default()
    };
    note.fields[0] = "stored note text".into();
    col.add_note(&mut note, DeckId(1)).unwrap();
    let modified = col.modified().unwrap();
    DraftFile::new(dir.path()).save(draft(TEXT)).unwrap();
    assert_eq!(col.modified().unwrap(), modified);

    let out = TestDir::new();
    let (apkg, colpkg) = (out.path().join("a.apkg"), out.path().join("a.colpkg"));
    let options = ExportAnkiPackageOptions {
        scope: ExportScope::WholeCollection,
        with_scheduling: true,
        with_deck_configs: true,
        with_media: true,
        legacy: false,
    };
    col.export_apkg(&apkg, options, &JobContext::none())
        .unwrap();
    col.export_colpkg(&colpkg, true, false, &JobContext::none())
        .unwrap();
    let backup = col.maybe_backup(out.path(), true).unwrap().unwrap();
    for package in [apkg, colpkg, backup] {
        let bytes = unpacked(&package);
        let has = |text: &str| bytes.windows(text.len()).any(|w| w == text.as_bytes());
        assert!(has("stored note text"), "{}", package.display());
        assert!(!has(TEXT), "{}", package.display());
    }
}
