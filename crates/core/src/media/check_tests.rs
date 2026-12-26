//! Check Media tests (P07.02, ANALYSIS §15).

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use super::check::{CheckStage, list_files};
use super::files::sha1_hex;
use crate::collection::{Collection, CollectionBuilder};
use crate::error::{AppError, Result};
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::notes::Note;
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype};
use crate::ops::Op;
use crate::progress::JobContext;
use crate::text::extract_media_refs;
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

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.missing, vec!["gone.mp3".to_string()]);
    assert_eq!(out.unused, vec!["unused.jpg".to_string()]);
    assert!(out.renamed.is_empty());
    assert_eq!(out.missing_media_notes, vec![n1]);
    assert!(!out.missing_media_notes.contains(&n2));
    assert_eq!(out.trash_count, 0);
}

/// QUIT-KEEPS: a picture put into Add's unsaved draft is in use, and the draft is no note.
#[test]
fn media_of_the_add_draft_is_not_unused() {
    let dir = TempDir::new("draft");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    write(&col, "drafted.png", b"d");
    write(&col, "unused.jpg", b"x");
    write(&col, "second.png", b"a");
    crate::notes::DraftFile::new(&dir.0)
        .save(crate::notes::AddDraft {
            notetype_id: ntid,
            notetype_name: "Basic".into(),
            field_names: vec!["Front".into(), "Back".into()],
            fields: vec![
                "<img src=\"drafted.png\">[sound:gone.mp3]".into(),
                "<img src=\"second.png\">".into(),
            ],
            tags: Vec::new(),
            deck_id: None,
            restoring: false,
        })
        .unwrap();
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.unused, vec!["unused.jpg".to_string()]);
    assert!(out.missing.is_empty() && out.missing_media_notes.is_empty());
    assert!(dir.0.join("collection.media/second.png").exists());
}

/// MEDIA-LATEX-UNUSED: LaTeX pictures are named by a hash of their source, not by the field, and
/// Jade can't always draw them again, so Delete Unused must never see one that is in use.
#[test]
fn latex_pictures_in_use_are_not_unused() {
    for svg in [false, true] {
        let dir = TempDir::new("latex");
        let mut col = open(&dir);
        let ntid = add_notetype(&mut col);
        let mut nt = col.get_notetype(ntid).unwrap().unwrap();
        nt.config.latex_svg = svg;
        col.update_notetype(nt).unwrap();
        add_note(&mut col, ntid, "[latex]x[/latex]", "");
        // A cloze inside the tags has two pictures, one per card side.
        add_note(&mut col, ntid, "[latex]a {{c1::b}} c[/latex]", "");
        add_note(&mut col, ntid, "[latex]d {{c1::e::h}} f[/latex]", "");
        // Two cards: each question hides its own cloze, both answers show the same text.
        let two = "[latex]{{c1::g}} + {{c2::i::j}}[/latex]";
        add_note(&mut col, ntid, two, "");
        // `{{c` with no cloze: the text is shown as it is.
        add_note(&mut col, ntid, r"[latex]\frac{{c}}{k}[/latex]", "");
        add_note(&mut col, ntid, "{{c1::[latex]in[/latex]::hint}}", "");
        let undrawn = add_note(&mut col, ntid, "[$]y[/$]", "");
        let ext = if svg { "svg" } else { "png" };
        let name = |source: &str| format!("latex-{}.{ext}", sha1_hex(source.as_bytes()));
        for source in [
            "x",
            "a [...] c",
            "a b c",
            "d [h] f",
            "d e f",
            "[...] + i",
            "g + [j]",
            "g + i",
            r"\frac{{c}}{k}",
            "in",
        ] {
            write(&col, &name(source), source.as_bytes());
        }
        let stale = name("no note has this");
        write(&col, &stale, b"stale");
        write(&col, "unused.jpg", b"u");

        let out = col.check_media(&JobContext::none()).unwrap().output;
        assert_eq!(
            out.unused,
            vec![stale, "unused.jpg".to_string()],
            "svg {svg}"
        );
        // As Anki: a picture that was never drawn is a missing file. Nothing else is: no name is
        // made up from a hint glued to its answer.
        assert_eq!(out.missing, vec![name("$y$")]);
        assert_eq!(out.missing_media_notes, vec![undrawn]);
    }
}

/// On a case-insensitive folder `Cat.JPG` in a note opens `cat.jpg`, so the file is used (Anki's
/// `References::Insensitive`, `rslib/src/media/check.rs:66-113`). On a case-sensitive one the
/// symlink, which no listing shows, makes the folder open both spellings.
#[test]
fn a_reference_the_folder_opens_in_another_case_is_used() {
    let dir = TempDir::new("case");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    add_note(&mut col, ntid, "<img src=\"Cat.JPG\">", "");
    write(&col, "cat.jpg", b"cat");
    write(&col, "dog.jpg", b"dog");
    #[cfg(unix)]
    {
        let folder = col.media_folder().unwrap();
        if !folder.join("Cat.JPG").exists() {
            std::os::unix::fs::symlink("cat.jpg", folder.join("Cat.JPG")).unwrap();
        }
    }

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.missing_media_notes.is_empty());
    assert_eq!(out.unused, vec!["dog.jpg".to_string()]);
}

/// Two files that differ only in case are two files where the folder says so.
#[test]
fn a_reference_in_another_case_is_missing_on_a_case_sensitive_folder() {
    let dir = TempDir::new("casesens");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    add_note(&mut col, ntid, "<img src=\"Cat.JPG\">", "");
    write(&col, "cat.jpg", b"cat");
    if col.media_folder().unwrap().join("Cat.JPG").exists() {
        return; // Case-insensitive: covered by the test above.
    }

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.missing, vec!["Cat.JPG".to_string()]);
    assert_eq!(out.unused, vec!["cat.jpg".to_string()]);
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

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.renamed, vec![(bad.to_string(), good.to_string())]);
    assert!(out.missing.is_empty());
    assert!(out.unused.is_empty());
    let folder = col.media_folder().unwrap();
    assert!(folder.join(good).is_file());
    assert!(!folder.join(bad).exists());
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    // A second check is a no-op.
    let again = col.check_media(&JobContext::none()).unwrap().output;
    assert!(again.renamed.is_empty() && again.missing.is_empty() && again.unused.is_empty());
}

/// MEDIA-CHECK-OPCHANGES: a check that rewrites notes reports its `SkipUndo` changes (so the
/// other windows and the Undo label refresh); a clean check reports nothing and keeps undo.
#[test]
fn a_rewriting_check_reports_its_changes_and_a_clean_one_reports_none() {
    let (_dir, mut col, nid) = one_bad_reference("opchanges");
    let ntid = col.get_note(nid).unwrap().unwrap().notetype_id;
    assert!(
        col.undo_status().undo.is_some(),
        "adding the note is undoable"
    );

    let out = col.check_media(&JobContext::none()).unwrap();
    assert!(!out.output.renamed.is_empty());
    assert_eq!(out.op, Op::SkipUndo);
    assert!(out.changes.notes, "{:?}", out.changes);
    assert!(out.changes.mtime, "{:?}", out.changes);
    assert!(col.undo_status().undo.is_none(), "the rewrite clears undo");

    add_note(&mut col, ntid, "plain", "");
    let clean = col.check_media(&JobContext::none()).unwrap();
    assert!(clean.changes.is_empty(), "{:?}", clean.changes);
    assert_eq!(clean.op, Op::CheckMedia);
    assert!(col.undo_status().undo.is_some(), "a clean check keeps undo");
}

/// MEDIA-CHECK-OPCHANGES r1: when the only removal is an original that was there before the
/// check (its note is gone), the `SkipUndo` transaction writes no row but still clears undo, so
/// the result must not be empty or nobody hears that undo went.
#[test]
fn a_check_that_only_clears_undo_still_reports_a_change() {
    let (_dir, mut col, nid) = one_bad_reference("opchanges-norows");
    col.remove_notes(&[nid]).unwrap();
    assert!(
        col.undo_status().undo.is_some(),
        "removing the note is undoable"
    );

    let out = col.check_media(&JobContext::none()).unwrap();
    assert_eq!(out.op, Op::SkipUndo);
    assert!(out.changes.mtime, "{:?}", out.changes);
    assert!(col.undo_status().undo.is_none(), "the check cleared undo");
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

    let out = col.check_media(&JobContext::none()).unwrap().output;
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
    let out = col.check_media(&JobContext::none()).unwrap().output;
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
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.unused, vec!["a.png".to_string(), "b.png".to_string()]);
    assert_eq!(col.trash_unused_media(&out.unused).unwrap().output, 2);
    let after = col.check_media(&JobContext::none()).unwrap().output;
    assert!(after.unused.is_empty());
    assert_eq!(after.trash_count, 2);

    assert_eq!(col.restore_media_trash().unwrap(), 2);
    let folder = col.media_folder().unwrap();
    assert_eq!(std::fs::read(folder.join("a.png")).unwrap(), b"a");
    assert_eq!(
        col.check_media(&JobContext::none())
            .unwrap()
            .output
            .trash_count,
        0
    );

    col.trash_unused_media(&["a.png".into()]).unwrap();
    assert_eq!(col.empty_media_trash().unwrap(), 1);
    assert!(!folder.join("a.png").exists());
    assert_eq!(
        col.check_media(&JobContext::none())
            .unwrap()
            .output
            .trash_count,
        0
    );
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

// MEDIA-CHECK-ATOMIC: Check Media must never leave a note pointing at a deleted file, whatever
// stops it (crash, cancel, I/O error) and whatever the rewrite declines.

/// A badly named file and the name Check Media gives it. Windows cannot create `a:b.png`. An NFD
/// name would not do either: fields are NFC-normalised on save, so the note would already name
/// the new file. Windows 11 and Server 2025 (CI) store `con.tar.gz` as an ordinary file (see
/// `a_rename_rewrites_whole_references_only`).
fn bad_pair() -> (&'static str, &'static str) {
    if cfg!(windows) {
        ("con.tar.gz", "con_.tar.gz")
    } else {
        ("a:b.png", "ab.png")
    }
}

/// Every media reference in every note, and every `_` deck-asset reference in a template or the
/// CSS, names a file in the media folder.
fn assert_every_reference_resolves(col: &Collection) {
    let folder = col.media_folder().unwrap();
    let flds: Vec<String> = {
        let mut stmt = col.storage.db().prepare("SELECT flds FROM notes").unwrap();
        let rows = stmt.query_map([], |row| row.get(0)).unwrap();
        rows.collect::<std::result::Result<_, _>>().unwrap()
    };
    let mut templates: Vec<String> = Vec::new();
    for nt in col.storage.get_notetype_names_with_use().unwrap() {
        let notetype = col.storage.get_notetype(nt.id).unwrap().unwrap();
        templates.push(notetype.config.css.clone());
        for template in &notetype.templates {
            templates.push(template.config.q_format.clone());
            templates.push(template.config.a_format.clone());
        }
    }
    let asset_refs = templates
        .iter()
        .flat_map(|t| extract_media_refs(t))
        .map(|media| media.fname)
        .filter(|name| name.starts_with('_'));
    let dangling: Vec<String> = flds
        .iter()
        .flat_map(|f| extract_media_refs(f))
        .map(|media| media.fname)
        .chain(asset_refs)
        .filter(|name| !folder.join(name).is_file())
        .collect();
    assert!(
        dangling.is_empty(),
        "notes or templates point at missing files {dangling:?}; folder holds {:?}",
        list_files(&folder).unwrap()
    );
}

/// The deck assets `add_notetype`'s template and CSS name.
fn write_deck_assets(col: &Collection) {
    write(col, "_font.ttf", b"f");
    write(col, "_script.js", b"s");
}

/// `names` plus the deck assets, sorted as `list_files` returns them.
fn with_deck_assets(names: &[&str]) -> Vec<String> {
    let mut all: Vec<String> = ["_font.ttf", "_script.js"]
        .iter()
        .chain(names)
        .map(|name| (*name).to_string())
        .collect();
    all.sort();
    all
}

/// A collection with one note referencing the bad name, and that file on disk.
fn one_bad_reference(tag: &str) -> (TempDir, Collection, NoteId) {
    let dir = TempDir::new(tag);
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let (bad, _) = bad_pair();
    let nid = add_note(&mut col, ntid, &format!("<img src=\"{bad}\">"), "");
    write(&col, bad, b"img");
    write_deck_assets(&col);
    (dir, col, nid)
}

fn stop_at(at: CheckStage) -> impl FnMut(CheckStage) -> Result<()> {
    move |stage| {
        if stage == at {
            Err(AppError::interrupted())
        } else {
            Ok(())
        }
    }
}

#[test]
fn interrupted_before_the_note_pass_leaves_every_reference_resolving() {
    let (_dir, mut col, _) = one_bad_reference("int-notes");
    let result = col.check_media_inner(&JobContext::none(), &mut stop_at(CheckStage::BeforeNotes));
    assert!(result.is_err());
    assert_every_reference_resolves(&col);
}

#[test]
fn cancel_during_the_note_pass_leaves_every_reference_resolving() {
    let (_dir, mut col, _) = one_bad_reference("cancel-notes");
    let job = JobContext::none();
    let result = col.check_media_inner(&job, &mut |stage| {
        if stage == CheckStage::BeforeNotes {
            job.token().cancel();
        }
        Ok(())
    });
    assert!(result.is_err(), "the cancel must stop the check");
    assert_every_reference_resolves(&col);
}

#[test]
fn a_check_after_an_interrupted_one_converges_and_delete_unused_is_safe() {
    let (_dir, mut col, nid) = one_bad_reference("converge");
    let (bad, good) = bad_pair();
    let first = col.check_media_inner(&JobContext::none(), &mut stop_at(CheckStage::BeforeNotes));
    assert!(first.is_err(), "the first check is interrupted");

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.renamed, vec![(bad.to_string(), good.to_string())]);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    let folder = col.media_folder().unwrap();
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[good]));
    col.trash_unused_media(&out.unused).unwrap();
    assert!(folder.join(good).is_file());
    assert_every_reference_resolves(&col);
}

/// GUARD (green on the base code too): the base removed the originals before the note pass, so
/// a stop after the note commit was already safe. It pins that the new order keeps it safe.
#[test]
fn interrupted_after_the_note_commit_leaves_every_reference_resolving() {
    let (_dir, mut col, nid) = one_bad_reference("int-cleanup");
    let (_, good) = bad_pair();
    let result =
        col.check_media_inner(&JobContext::none(), &mut stop_at(CheckStage::BeforeCleanup));
    assert!(result.is_err());
    assert_every_reference_resolves(&col);

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    let folder = col.media_folder().unwrap();
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[good]));
}

#[test]
fn a_reference_the_rewrite_leaves_keeps_its_file() {
    // H2: renaming `url(BAD)` would change the `<img src>` around it, so the rewrite declines
    // (ANALYSIS §15) and the note keeps the old name: the old file must stay.
    let dir = TempDir::new("declined");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let (bad, _) = bad_pair();
    let field = format!("<img src=\"url({bad})\">");
    let nid = add_note(&mut col, ntid, &field, "");
    write(&col, bad, b"img");
    write_deck_assets(&col);

    let out = col.check_media(&JobContext::none()).unwrap().output;
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], field, "the rewrite is declined");
    let folder = col.media_folder().unwrap();
    assert!(
        folder.join(bad).is_file(),
        "the still-referenced file is kept"
    );
    assert!(!out.missing.contains(&bad.to_string()), "{:?}", out.missing);
    // MEDIA-CHECK-ATOMIC-r1 finding 4: no note was rewritten, so nothing is reported renamed,
    // and the copy made this run is removed rather than reported unused (Delete Unused would
    // trash it and the next check would copy it again, every run).
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    // (No `assert_every_reference_resolves` here: the `src` itself, `url(a:b.png)`, never named
    // a file.)
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[bad]));
}

/// MEDIA-CHECK-ATOMIC-r1 finding 4 for a deck asset: templates are never rewritten, so a badly
/// named `_` file a template names keeps its name, and the copy is not left behind (`_` files are
/// never reported unused, so it would stay for good). Windows cannot store `:`; the Windows pair
/// is MEDIA-CHECK-WIN-TEST.
#[cfg(not(windows))]
#[test]
fn a_badly_named_deck_asset_a_template_names_keeps_its_file_and_gains_no_copy() {
    let dir = TempDir::new("asset");
    let mut col = open(&dir);
    let mut nt = Notetype {
        name: "Styled".into(),
        fields: vec![NoteField {
            name: "Front".into(),
            ..NoteField::default()
        }],
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{Front}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    nt.config.css = "@font-face { src: url(_a:b.ttf); }".into();
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    write(&col, "_a:b.ttf", b"font");

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_every_reference_resolves(&col);
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    let folder = col.media_folder().unwrap();
    assert_eq!(list_files(&folder).unwrap(), vec!["_a:b.ttf".to_string()]);
}

/// MEDIA-CHECK-ATOMIC-r1 finding 1: on a case-insensitive folder (NTFS, APFS by default) the new
/// name `Ab.png` opens the different file `ab.png`; when its bytes match, nothing is written. The
/// check must not take that for the original under another spelling. On a case-sensitive folder
/// the hook removes the copy, so the listing looks as it would on a case-insensitive one.
#[test]
fn a_case_variant_of_the_new_name_is_not_taken_for_the_original() {
    let (bad, new, holder) = if cfg!(windows) {
        ("CON.tar.gz", "CON_.tar.gz", "con_.tar.gz")
    } else {
        ("A:b.png", "Ab.png", "ab.png")
    };
    let dir = TempDir::new("casevariant");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let nid = add_note(&mut col, ntid, &format!("<img src=\"{bad}\">"), "");
    write(&col, bad, b"img");
    write(&col, holder, b"img");
    write_deck_assets(&col);
    let folder = col.media_folder().unwrap();

    let out = col
        .check_media_inner(&JobContext::none(), &mut |stage| {
            if stage == CheckStage::BeforeNotes
                && list_files(&folder).unwrap().contains(&new.to_string())
            {
                std::fs::remove_file(folder.join(new)).unwrap();
            }
            Ok(())
        })
        .unwrap()
        .output;
    // The note now names the entry that really holds the bytes, so later checks see it too.
    assert_eq!(out.renamed, vec![(bad.to_string(), holder.to_string())]);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{holder}\">"));
    col.trash_unused_media(&out.unused).unwrap();
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[holder]));
    assert_every_reference_resolves(&col);
}

/// MEDIA-CHECK-ATOMIC-r1 finding 2: a write to the original after it was copied must not be lost;
/// the original stays (reported unused: the notes name the copy) for the user to look at.
#[test]
fn an_original_written_during_the_check_is_kept() {
    let (_dir, mut col, nid) = one_bad_reference("rewritten");
    let (bad, good) = bad_pair();
    let folder = col.media_folder().unwrap();
    let out = col
        .check_media_inner(&JobContext::none(), &mut |stage| {
            if stage == CheckStage::BeforeCleanup {
                std::fs::write(folder.join(bad), b"edited").unwrap();
            }
            Ok(())
        })
        .unwrap()
        .output;
    assert_eq!(std::fs::read(folder.join(bad)).unwrap(), b"edited");
    assert_eq!(std::fs::read(folder.join(good)).unwrap(), b"img");
    assert_eq!(out.renamed, vec![(bad.to_string(), good.to_string())]);
    assert_eq!(out.unused, vec![bad.to_string()]);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    assert_every_reference_resolves(&col);
}

/// MEDIA-HASH-CHECK: the original goes only once its copy is known to hold the same bytes.
#[test]
fn an_original_is_kept_when_the_hash_name_holds_another_file() {
    let (_dir, mut col, nid) = one_bad_reference("hash-name");
    let (bad, good) = bad_pair();
    let folder = col.media_folder().unwrap();
    let (stem, ext) = good.rsplit_once('.').unwrap();
    let hashed = format!("{stem}-{}.{ext}", sha1_hex(b"img"));
    std::fs::write(folder.join(good), b"first").unwrap();
    std::fs::write(folder.join(&hashed), b"edited").unwrap();
    let out = col.check_media(&JobContext::none()).unwrap().output;
    let [(old, new)] = &out.renamed[..] else {
        panic!("{:?}", out.renamed);
    };
    assert_eq!(old, bad);
    assert_eq!(std::fs::read(folder.join(new)).unwrap(), b"img");
    assert_eq!(std::fs::read(folder.join(good)).unwrap(), b"first");
    assert_eq!(std::fs::read(folder.join(&hashed)).unwrap(), b"edited");
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{new}\">"));
}

#[test]
fn an_original_is_kept_when_its_copy_changes_during_the_check() {
    let (_dir, mut col, _) = one_bad_reference("copy-changed");
    let (bad, good) = bad_pair();
    let folder = col.media_folder().unwrap();
    col.check_media_inner(&JobContext::none(), &mut |stage| {
        if stage == CheckStage::BeforeCleanup {
            std::fs::write(folder.join(good), b"").unwrap();
        }
        Ok(())
    })
    .unwrap();
    assert_eq!(std::fs::read(folder.join(bad)).unwrap(), b"img");
}

/// MEDIA-CHECK-ATOMIC-r1 finding 3: an original that cannot be removed (a locked file on Windows;
/// here a read-only folder) is left behind and shown, and the check still returns its report.
/// A process that can write into a read-only folder (root) can't run this test: it is skipped
/// there (MEDIA-CHECK-ATOMIC-r2 finding 5).
#[cfg(unix)]
#[test]
fn an_original_that_cannot_be_removed_does_not_fail_the_check() {
    use std::os::unix::fs::PermissionsExt;
    let probe = TempDir::new("locked-probe");
    std::fs::set_permissions(&probe.0, std::fs::Permissions::from_mode(0o555)).unwrap();
    let bypasses_permissions = std::fs::write(probe.0.join("probe"), b"p").is_ok();
    std::fs::set_permissions(&probe.0, std::fs::Permissions::from_mode(0o755)).unwrap();
    if bypasses_permissions {
        eprintln!("skipped: this process writes into read-only folders (root)");
        return;
    }
    let (_dir, mut col, _) = one_bad_reference("locked");
    let (bad, good) = bad_pair();
    let folder = col.media_folder().unwrap();
    let result = col.check_media_inner(&JobContext::none(), &mut |stage| {
        if stage == CheckStage::BeforeCleanup {
            std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o555)).unwrap();
        }
        Ok(())
    });
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
    let out = result
        .expect("a leftover original does not fail the check")
        .output;
    assert_eq!(out.renamed, vec![(bad.to_string(), good.to_string())]);
    assert_eq!(out.unused, vec![bad.to_string()]);
    assert_every_reference_resolves(&col);
}

/// MEDIA-CHECK-ATOMIC-r1 finding 5: an undo entry recorded before the check could bring back a
/// note naming an original the check removed, so a check that removes files clears the undo
/// stack even when it rewrites no note.
#[test]
fn a_check_that_removes_an_original_clears_undo() {
    let (_dir, mut col, nid) = one_bad_reference("undo");
    col.remove_notes(&[nid]).unwrap();
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.renamed.len(), 1, "{:?}", out.renamed);
    assert!(
        col.undo().is_err(),
        "the note delete can no longer be undone"
    );
    assert_every_reference_resolves(&col);
}

/// H3: on a normalisation-insensitive folder (APFS) the NFC name of an NFD file is the same
/// file, so removing the NFD "original" would remove the only copy.
#[cfg(target_vendor = "apple")]
#[test]
fn an_nfd_name_on_a_normalisation_insensitive_folder_keeps_its_file() {
    let dir = TempDir::new("nfd");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let (bad, good) = ("cafe\u{301}.png", "caf\u{e9}.png");
    let nid = add_note(&mut col, ntid, &format!("<img src=\"{bad}\">"), "");
    write(&col, bad, b"img");
    write_deck_assets(&col);

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{good}\">"));
    let folder = col.media_folder().unwrap();
    assert_eq!(std::fs::read(folder.join(good)).unwrap(), b"img");
    assert_every_reference_resolves(&col);
}

// MEDIA-CHECK-ATOMIC-r2: second review of round 1.

/// Sets a note's fields as stored, bypassing the NFC normalisation `add_note` applies (a note
/// synced or imported with an NFD name keeps it).
fn set_fields_raw(col: &Collection, nid: NoteId, fields: &[&str]) {
    col.storage
        .db()
        .execute(
            "UPDATE notes SET flds = ?1 WHERE id = ?2",
            rusqlite::params![fields.join("\x1f"), nid.0],
        )
        .unwrap();
}

/// Finding 1: NTFS is case-insensitive but keeps normalisation forms apart. The NFC new name of an
/// NFD original opens the different NFC file `Café.png` when that holds the same bytes, so nothing
/// is written. NFC of the old name equals the new name, yet they are two files: the check must
/// point the notes at `Café.png`, or it reports `Café.png` unused and Delete Unused trashes the
/// file the note relies on. On Linux the hook removes the NFC copy, so the listing looks as it
/// would on NTFS. APFS can't hold both names (one file there).
#[cfg(not(target_vendor = "apple"))]
#[test]
fn an_nfd_original_beside_a_case_variant_of_its_nfc_name_is_not_taken_for_the_same_file() {
    let (old, new, holder) = ("cafe\u{301}.png", "caf\u{e9}.png", "Caf\u{e9}.png");
    let dir = TempDir::new("nfdcase");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let nid = add_note(&mut col, ntid, "x", "");
    set_fields_raw(&col, nid, &[&format!("<img src=\"{old}\">"), ""]);
    write(&col, old, b"img");
    write(&col, holder, b"img");
    write_deck_assets(&col);
    let folder = col.media_folder().unwrap();

    let out = col
        .check_media_inner(&JobContext::none(), &mut |stage| {
            if stage == CheckStage::BeforeNotes
                && list_files(&folder).unwrap().contains(&new.to_string())
            {
                std::fs::remove_file(folder.join(new)).unwrap();
            }
            Ok(())
        })
        .unwrap()
        .output;
    assert_eq!(out.renamed, vec![(old.to_string(), holder.to_string())]);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let note = col.get_note(nid).unwrap().unwrap();
    assert_eq!(note.fields[0], format!("<img src=\"{holder}\">"));
    col.trash_unused_media(&out.unused).unwrap();
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[holder]));
    assert_every_reference_resolves(&col);
}

/// A collection whose one note names the bad file only in a way the rewrite declines (see
/// `a_reference_the_rewrite_leaves_keeps_its_file`), with that file on disk.
fn one_declined_reference(tag: &str) -> (TempDir, Collection, NotetypeId) {
    let dir = TempDir::new(tag);
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let (bad, _) = bad_pair();
    add_note(&mut col, ntid, &format!("<img src=\"url({bad})\">"), "");
    write(&col, bad, b"img");
    write_deck_assets(&col);
    (dir, col, ntid)
}

/// Finding 2: a stopped check leaves the copy of a declined pair. The next check finds it already
/// there; it still holds the original's bytes and nothing uses it, so it is removed, not left for
/// good (a `_` one is never shown) or reported unused on every check.
#[test]
fn a_copy_a_stopped_check_left_for_a_declined_rename_is_removed_by_the_next_check() {
    let (_dir, mut col, _) = one_declined_reference("declined-leftover");
    let (bad, good) = bad_pair();
    let folder = col.media_folder().unwrap();
    let first = col.check_media_inner(&JobContext::none(), &mut stop_at(CheckStage::BeforeNotes));
    assert!(first.is_err(), "the first check is interrupted");
    assert!(
        folder.join(good).is_file(),
        "the stopped check left its copy"
    );

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[bad]));
}

/// Finding 3: no reference was rewritten to the new name; another note naming that name directly
/// does not make it a rename. The copy stays (that note now resolves) and the original stays.
#[test]
fn a_rename_no_reference_was_rewritten_to_is_not_reported_when_another_note_names_the_target() {
    let (_dir, mut col, ntid) = one_declined_reference("declined-target-named");
    let (bad, good) = bad_pair();
    add_note(&mut col, ntid, &format!("<img src=\"{good}\">"), "");

    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    let folder = col.media_folder().unwrap();
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[bad, good]));
}

/// Finding 4: a check whose renames were all declined rewrites no note and removes nothing that
/// was there before it ran, so the undo stack survives.
#[test]
fn a_check_with_only_declined_renames_keeps_undo() {
    let (_dir, mut col, ntid) = one_declined_reference("declined-undo");
    let added = add_note(&mut col, ntid, "later", "");
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    col.undo().expect("the note add can still be undone");
    assert!(col.get_note(added).unwrap().is_none());
}

/// Finding 6: `.athena-tmp` files are Jade's write temporaries, which `list_files` hides. A bad
/// name that normalises to one must not get a copy there: nothing would ever list or remove it.
/// The file keeps its name. Windows cannot store `:`.
#[cfg(not(windows))]
#[test]
fn a_bad_name_that_normalises_to_a_temp_name_gets_no_hidden_copy() {
    let (bad, hidden) = ("x.athena-tmp:", "x.athena-tmp");
    let dir = TempDir::new("tmpname");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    add_note(&mut col, ntid, &format!("<img src=\"{bad}\">"), "");
    write(&col, bad, b"img");
    write_deck_assets(&col);

    let out = col.check_media(&JobContext::none()).unwrap().output;
    let folder = col.media_folder().unwrap();
    assert!(!folder.join(hidden).exists(), "a hidden copy was left");
    assert!(out.renamed.is_empty(), "{:?}", out.renamed);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.unused.is_empty(), "{:?}", out.unused);
    assert_eq!(list_files(&folder).unwrap(), with_deck_assets(&[bad]));
    assert_every_reference_resolves(&col);
}

/// A large field is read card by card too: neither picture of its expression is unused.
#[test]
fn latex_pictures_of_a_large_cloze_field_are_not_unused() {
    let words: String = (2..=17).map(|n| format!(" {{{{c{n}::word}}}}")).collect();
    let picture = format!(
        "<img src=\"data:image/png;base64,{}\">",
        "A".repeat(1 << 20)
    );
    let long: String = (2..=420)
        .map(|n| format!(" {{{{c{n}::{}}}}}", "w".repeat(40)))
        .collect();
    for rest in [format!("{picture}{words}"), long] {
        let dir = TempDir::new("latex-large");
        let mut col = open(&dir);
        let ntid = add_notetype(&mut col);
        let front = format!(r"[$]\frac{{ {{{{c1::a}}}} }}{{b}}[/$]{rest}");
        add_note(&mut col, ntid, &front, "");
        let name = |source: &str| format!("latex-{}.png", sha1_hex(source.as_bytes()));
        for source in [r"$\frac{ [...] }{b}$", r"$\frac{ a }{b}$"] {
            write(&col, &name(source), b"used");
        }
        let stale = name("no note has this");
        write(&col, &stale, b"stale");
        let out = col.check_media(&JobContext::none()).unwrap().output;
        assert_eq!(out.unused, vec![stale]);
        assert!(out.missing.is_empty(), "{:?}", out.missing);
    }
}

/// When a field has more sides than are looked at, no LaTeX picture is called unused.
#[test]
fn latex_pictures_stay_when_a_field_has_too_many_clozes() {
    let dir = TempDir::new("latex-many");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let mut front = String::from("[$]");
    for n in 0..100_000 {
        front.push_str(&format!("{{{{c{}::a}}}}", n % 65_535 + 1));
    }
    front.push_str("[/$]");
    add_note(&mut col, ntid, &front, "");
    write(&col, "latex-0123.png", b"perhaps used");
    write(&col, "unused.jpg", b"u");
    let start = std::time::Instant::now();
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert!(start.elapsed() < std::time::Duration::from_secs(60));
    assert_eq!(out.unused, ["unused.jpg"]);
}

/// Reading a field's LaTeX can take long, so a stop is looked for at every such note.
#[test]
fn check_media_stops_at_the_next_note_with_latex() {
    use crate::error::AppErrorKind;
    use crate::progress::CancellationToken;
    let run = |field: &str| {
        let dir = TempDir::new("latex-cancel");
        let mut col = open(&dir);
        let ntid = add_notetype(&mut col);
        for _ in 0..3 {
            add_note(&mut col, ntid, field, "b");
        }
        let token = CancellationToken::new();
        let stop = token.clone();
        // The user stops while the first note is read.
        let job = JobContext::new(token, move |progress| {
            if progress.label == "media.check.notes" {
                stop.cancel();
            }
        });
        col.check_media(&job).map_err(|err| err.kind).map(|_| ())
    };
    assert_eq!(run("[latex]x[/latex]"), Err(AppErrorKind::Interrupted));
    // A short check without any is over before the next look.
    assert_eq!(run("plain"), Ok(()));
}

/// Notes hold names in more forms than the folder does, and the card shows the picture all the
/// same: what the media address opens is used, not unused, and nothing is missing.
#[test]
fn a_file_the_card_shows_under_another_spelling_is_used() {
    let dir = TempDir::new("spelling");
    let mut col = open(&dir);
    let ntid = add_notetype(&mut col);
    let files = ["my cat.png", "\u{e9}.png", "100% sure.png", "ab.png"];
    for name in files {
        write(&col, name, name.as_bytes());
    }
    write(&col, "other.png", b"other");
    let field = "<img src=\"my%20cat.png\"><img src=\"e\u{301}.png\">\
                 <img src=\"100%%20sure.png\"><img src=\"a:b.png\">";
    let note = add_note(&mut col, ntid, "front", "back");
    // As another program or a sync could have stored it: saving a note joins the accents.
    let raw = |col: &Collection, note: NoteId, field: &str| {
        let db = col.storage.db();
        let flds = format!("{field}\u{1f}back");
        db.execute(
            "UPDATE notes SET flds = ?1 WHERE id = ?2",
            rusqlite::params![flds, note.0],
        )
        .unwrap();
    };
    raw(&col, note, field);
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.unused, ["other.png"]);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    assert!(out.missing_media_notes.is_empty());

    // The page opens the decoded name also when a file has the coded one: both stay.
    write(&col, "my%20cat.png", b"coded");
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.unused, ["other.png"]);

    // What follows a `?` or `#` is no part of the file's name, unless it is written `%23`.
    let field = "<img src=\"my%20cat.png?v=2\"><img src=\"e\u{301}.png#top\">\
                 <img src=\"100%%20sure.png\"><img src=\"ab.png?a#b\"><img src=\"no%231.png\">";
    raw(&col, note, field);
    write(&col, "no#1.png", b"number");
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.unused, ["my%20cat.png", "other.png"]);
    assert!(out.missing.is_empty(), "{:?}", out.missing);
    raw(&col, note, "[sound:ab.png?v=2]");
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.missing, ["ab.png?v=2"]);

    // A sound's name is read as it is.
    raw(&col, note, "[sound:my%20song.mp3][sound:e\u{301}.png]");
    write(&col, "my song.mp3", b"song");
    let out = col.check_media(&JobContext::none()).unwrap().output;
    assert_eq!(out.missing, ["my%20song.mp3"]);
    assert_eq!(out.missing_media_notes, [note]);
    assert!(out.unused.contains(&"my song.mp3".to_owned()));
    assert!(!out.unused.contains(&"\u{e9}.png".to_owned()));
}
