//! Check Media tests (P07.02, ANALYSIS §15).

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use crate::collection::{Collection, CollectionBuilder};
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use crate::ops::Op;
use crate::progress::JobContext;
use crate::time::{FixedClock, TimestampMillis};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("jade-mcheck-{tag}-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open(dir: &TempDir) -> Collection {
    CollectionBuilder::new(dir.0.join("collection.db"))
        .clock(Arc::new(FixedClock::new(TimestampMillis(
            1_710_084_600_000,
        ))))
        .build()
        .unwrap()
}

fn add_notetype(col: &mut Collection) -> NotetypeId {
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
                q_format: "{{Front}}<script src=\"_script.js\"></script>".into(),
                a_format: "{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    nt.config.css = "@font-face { src: url(_font.ttf); }".into();
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn add_note(col: &mut Collection, ntid: NotetypeId, front: &str, back: &str) -> NoteId {
    let mut note = Note {
        notetype_id: ntid,
        fields: vec![front.into(), back.into()],
        ..Note::default()
    };
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

fn write(col: &Collection, name: &str, data: &[u8]) {
    let folder = col.media_folder().unwrap();
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join(name), data).unwrap();
}

#[test]
fn reports_missing_unused_and_keeps_deck_assets() {
    let dir = TempDir::new("check");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let n1 = add_note(&mut col, ntid, "<img src=\"used.png\">", "[sound:gone.mp3]");
    let n2 = add_note(&mut col, ntid, "plain", "<img src=\"https://x/y.png\">");
    write(&col, "used.png", b"u");
    write(&col, "unused.jpg", b"x");
    // Referenced from CSS / template, and an unreferenced `_` file: never unused.
    write(&col, "_font.ttf", b"f");
    write(&col, "_script.js", b"s");
    write(&col, "_orphan.js", b"o");

    let out = col.check_media(&JobContext::none()).unwrap();
    assert_eq!(out.missing, vec!["gone.mp3".to_string()]);
    assert_eq!(out.unused, vec!["unused.jpg".to_string()]);
    assert!(out.renamed.is_empty());
    assert_eq!(out.missing_media_notes, vec![n1]);
    assert!(!out.missing_media_notes.contains(&n2));
    assert_eq!(out.trash_count, 0);
}

#[test]
fn renames_bad_names_and_rewrites_references() {
    let dir = TempDir::new("rename");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    // Windows cannot create `a:b.png` (`:` is illegal there), so use a name it can store
    // that still needs normalising: NFD `e` + combining acute -> NFC `\u{e9}`.
    let (bad, good) = if cfg!(windows) {
        ("cafe\u{301}.png", "caf\u{e9}.png")
    } else {
        ("a:b.png", "ab.png")
    };
    let nid = add_note(&mut col, ntid, &format!("<img src=\"{bad}\">"), "");
    write(&col, bad, b"img");

    let out = col.check_media(&JobContext::none()).unwrap();
    assert_eq!(out.renamed, vec![(bad.to_string(), good.to_string())]);
    assert!(out.missing.is_empty());
    assert!(out.unused.is_empty());
    let folder = col.media_folder().unwrap();
    assert!(folder.join(good).is_file());
    assert!(!folder.join(bad).exists());
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    // A second check is a no-op.
    let again = col.check_media(&JobContext::none()).unwrap();
    assert!(again.renamed.is_empty() && again.missing.is_empty() && again.unused.is_empty());
}

#[test]
fn a_rename_rewrites_whole_references_only() {
    // COLPKG-MEDIA-ANKI-NAMES round 1, finding 5 (MEDIA-CHECK-REWRITE-WHOLE): Anki's
    // normaliser renames `con.tar.gz` to `con_.tar.gz`; `falcon.tar.gz` contains the old name
    // but is another file, and text that merely mentions the name is not a reference. (Windows
    // 11 and Server 2025, CI's runner, store `con.tar.gz` as an ordinary file.)
    let dir = TempDir::new("whole");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let nid = add_note(
        &mut col,
        ntid,
        "<img src=\"con.tar.gz\"><img src=\"falcon.tar.gz\">",
        "[sound:falcon.tar.gz] [sound:con.tar.gz] see con.tar.gz",
    );
    write(&col, "con.tar.gz", b"console");
    write(&col, "falcon.tar.gz", b"bird");

    let out = col.check_media(&JobContext::none()).unwrap();
    assert_eq!(
        out.renamed,
        vec![("con.tar.gz".to_string(), "con_.tar.gz".to_string())]
    );
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(
        note.fields,
        vec![
            "<img src=\"con_.tar.gz\"><img src=\"falcon.tar.gz\">".to_string(),
            "[sound:falcon.tar.gz] [sound:con_.tar.gz] see con.tar.gz".to_string(),
        ]
    );
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
}

#[test]
fn tags_notes_with_missing_media_undoably() {
    let dir = TempDir::new("tag");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let nid = add_note(&mut col, ntid, "[sound:none.mp3]", "");
    let out = col.check_media(&JobContext::none()).unwrap();
    let tagged = col.tag_missing_media(&out).unwrap();
    assert_eq!(tagged.output, 1);
    assert!(tagged.changes.notes);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.tags, vec!["missing-media".to_string()]);
    // Idempotent.
    assert_eq!(col.tag_missing_media(&out).unwrap().output, 0);
    col.undo().unwrap();
    assert!(col.get_note(nid).unwrap().unwrap().tags.is_empty());
    col.redo().unwrap();
    assert_eq!(
        col.get_note(nid).unwrap().unwrap().tags,
        vec!["missing-media".to_string()]
    );
}

#[test]
fn trash_restore_and_empty() {
    let dir = TempDir::new("trashops");
    let mut col = open(&dir);
    write(&col, "a.png", b"a");
    write(&col, "b.png", b"b");
    let out = col.check_media(&JobContext::none()).unwrap();
    assert_eq!(out.unused, vec!["a.png".to_string(), "b.png".to_string()]);
    assert_eq!(col.trash_unused_media(&out.unused).unwrap().output, 2);
    let after = col.check_media(&JobContext::none()).unwrap();
    assert!(after.unused.is_empty());
    assert_eq!(after.trash_count, 2);

    assert_eq!(col.restore_media_trash().unwrap(), 2);
    let folder = col.media_folder().unwrap();
    assert_eq!(std::fs::read(folder.join("a.png")).unwrap(), b"a");
    assert_eq!(col.check_media(&JobContext::none()).unwrap().trash_count, 0);

    col.trash_unused_media(&["a.png".into()]).unwrap();
    assert_eq!(col.empty_media_trash().unwrap(), 1);
    assert!(!folder.join("a.png").exists());
    assert_eq!(col.check_media(&JobContext::none()).unwrap().trash_count, 0);
}

#[test]
fn cancellation_stops_the_check() {
    let dir = TempDir::new("cancel");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    add_note(&mut col, ntid, "x", "");
    let job = JobContext::none();
    job.token().cancel();
    assert!(col.check_media(&job).is_err());
}
