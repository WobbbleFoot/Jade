//! Tests for the three-phase generation, the header check and the size caps (LATEX-GEN-a).
//! No test spawns a process: a counting [`LatexRenderer`] stands in for the toolchain.

use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use super::*;
use crate::collection::CollectionBuilder;
use crate::ids::{DeckId, NotetypeId};
use crate::notetype::{CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig};
use crate::progress::CancellationToken;
use crate::time::FixedClock;

struct Dir(PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn file_col(tag: &str) -> (Collection, Dir) {
    let dir = std::env::temp_dir().join(format!("jade-latex-plan-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let col = CollectionBuilder::new(dir.join("collection.anki2"))
        .clock(Arc::new(FixedClock::at_secs(1_710_000_000)))
        .build()
        .unwrap();
    (col, Dir(dir))
}

fn enable(col: &mut Collection) {
    col.set_config_json(LATEX_ENABLED_KEY, serde_json::Value::Bool(true))
        .unwrap();
}

fn notetype_with(col: &mut Collection, name: &str, pre: &str, post: &str) -> NotetypeId {
    let nt = Notetype {
        name: name.into(),
        config: NotetypeConfig {
            latex_pre: pre.into(),
            latex_post: post.into(),
            ..NotetypeConfig::default()
        },
        fields: ["Front", "Back"]
            .iter()
            .map(|n| NoteField {
                name: (*n).into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.add_notetype(nt).unwrap().output
}

fn add(col: &mut Collection, nt: NotetypeId, front: &str, back: &str) -> NoteId {
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec![front.into(), back.into()];
    col.add_note(&mut note, DeckId(1)).unwrap();
    note.id
}

#[derive(Default)]
struct Counting {
    available: Cell<bool>,
    available_asked: Cell<u32>,
    rendered: RefCell<Vec<String>>,
    cancel_on_render: Option<CancellationToken>,
}

impl LatexRenderer for Counting {
    fn available(&self, _svg: bool) -> bool {
        self.available_asked.set(self.available_asked.get() + 1);
        self.available.get()
    }
    fn render(&self, tex: &str, _svg: bool) -> Result<Vec<u8>> {
        self.rendered.borrow_mut().push(tex.to_owned());
        if let Some(t) = &self.cancel_on_render {
            t.cancel();
        }
        Ok(b"IMG".to_vec())
    }
}

fn working() -> Counting {
    let c = Counting::default();
    c.available.set(true);
    c
}

fn never() -> bool {
    false
}

// ---- Anki's own vectors (anki-ref/rslib/src/latex.rs:116-147) ----

#[test]
fn naming_matches_anki_ref_vectors() {
    let (text, ex) = extract_latex("a[latex]one<br>and<div>two[/latex]b", false);
    let fname = "latex-ef30b3f4141c33a5bf7044b0d1961d3399c05d50.png";
    assert_eq!(
        text,
        format!("a<img class=latex alt=\"one&#x0A;and&#x0A;two\" src=\"{fname}\">b")
    );
    assert_eq!(ex[0].fname, fname);
    assert_eq!(ex[0].latex, "one\nand\ntwo");

    let ex = extract_latex("[$]<b>hello</b>&nbsp; world[/$]", true).1;
    assert_eq!(
        ex[0].fname,
        "latex-060219fbf3ddb74306abddaf4504276ad793b029.svg"
    );
    assert_eq!(ex[0].latex, "$hello  world$");

    let ex = extract_latex("[$$]math &amp; stuff[/$$]", false).1;
    assert_eq!(
        ex[0].fname,
        "latex-8899f3f849ffdef6e4e9f2f34a923a1f608ebc07.png"
    );
    // Cloze notes name their images from the revealed text, same as Anki's cloze path.
    let a = extract_latex_expanding_clozes("{{c1::[$]a[/$]}}", false);
    let b = extract_latex("[$]a[/$]", false).1;
    assert_eq!(a, b);
}

// ---- header check ----

#[test]
fn benign_stock_header_is_accepted() {
    let pre = "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\
               \\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\
               \\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n";
    let post = "\\end{document}";
    assert_eq!(forbidden_header_command(pre), None);
    assert_eq!(forbidden_header_command(post), None);
    for ok in [
        "\\usepackage{amsmath,amssymb}",
        "\\usepackage[utf8]{inputenc}",
        "\\newcommand{\\R}{\\mathbb{R}}",
        "\\newcommand\\vect[1]{\\mathbf{#1}}",
        "\\usepackage{graphicx}\\includegraphics{a.png}",
        "\\def\\x{1}\\loop",
        "\\renewcommand{\\familydefault}{\\sfdefault}",
        "\\end{document}",
    ] {
        assert_eq!(forbidden_header_command(ok), None, "{ok}");
    }
}

#[test]
fn hostile_header_is_refused() {
    for (text, cmd) in [
        ("\\input{/etc/passwd}", "\\input"),
        ("\\input /etc/passwd", "\\input"),
        ("\\include{x}", "\\include"),
        ("\\immediate\\write18{rm -rf ~}", "\\write18"),
        ("\\immediate\\write 5{x}", "\\write"),
        ("\\openout3=x", "\\openout"),
        ("\\openin3=x", "\\openin"),
        ("\\read3 to \\x", "\\read"),
        ("\\readline3 to \\x", "\\readline"),
        ("\\begin{document}\\input", "\\input"), // trailing command: no reliance on a next char
    ] {
        assert_eq!(forbidden_header_command(text), Some(cmd), "{text}");
    }
}

#[test]
fn hostile_header_refuses_generation_for_that_note_type_only() {
    let (mut col, _dir) = file_col("hdr");
    enable(&mut col);
    let bad = notetype_with(&mut col, "Bad", "\\input{/etc/passwd}", "POST");
    let good = notetype_with(&mut col, "Good", "\\usepackage{amsmath}", "\\end{document}");
    let bad_note = add(&mut col, bad, "[$]SECRET[/$]", "");
    let good_note = add(&mut col, good, "[$]y[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let r = working();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    assert_eq!(r.rendered.borrow().len(), 1, "only the good note type");
    assert_eq!(rendered.images.len(), 1);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 1);
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, bad_note);
    assert!(out.errors[0].1.contains("\\input"), "names the command");
    assert!(!out.errors[0].1.contains("SECRET"));
    assert_ne!(bad_note, good_note);
}

// ---- size caps and error text ----

#[test]
fn oversized_expression_is_refused_without_rendering() {
    let (mut col, _dir) = file_col("big");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let big = format!("[latex]{}[/latex]", "q".repeat(MAX_EXPRESSION_BYTES + 1));
    let id = add(&mut col, nt, &big, "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let r = working();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    assert!(r.rendered.borrow().is_empty());
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, id);
    assert!(!out.errors[0].1.contains("qqqq"));
}

#[test]
fn errors_do_not_leak_field_text() {
    let (mut col, _dir) = file_col("leak");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[latex]TOPSECRET \\input{x} [/latex]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.errors.len(), 1);
    assert!(out.errors[0].1.contains("'\\input' is not allowed"));
    assert!(!out.errors[0].1.contains("TOPSECRET"));
}

// ---- nothing to do: no process, no program lookup ----

#[test]
fn nothing_to_generate_never_looks_for_programs() {
    let (mut col, _dir) = file_col("nothing");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "plain text", "no latex here");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    assert!(plan.is_empty());
    let r = Counting::default();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    assert_eq!(r.available_asked.get(), 0);
    assert!(r.rendered.borrow().is_empty());
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 0);
    assert!(out.errors.is_empty());
}

#[test]
fn all_images_present_never_looks_for_programs() {
    let (mut col, _dir) = file_col("present");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]x^2[/$]", "");
    let first = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&first, &JobContext::none(), &working(), &never).unwrap();
    col.store_latex_images(rendered).unwrap();
    let again = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    assert!(again.is_empty());
    let r = Counting::default();
    render_latex_plan_with(&again, &JobContext::none(), &r, &never).unwrap();
    assert_eq!(r.available_asked.get(), 0);
}

#[test]
fn disabled_plan_is_empty_and_looks_for_nothing() {
    let (mut col, _dir) = file_col("off");
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]z[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    assert!(plan.is_empty());
    let r = Counting::default();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    assert_eq!(r.available_asked.get(), 0);
    assert_eq!(col.store_latex_images(rendered).unwrap().generated, 0);
}

// ---- the three phases ----

#[test]
fn render_phase_needs_no_collection_and_dedupes_expressions() {
    let (mut col, _dir) = file_col("dedupe");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]same[/$]", "[$]same[/$]");
    add(&mut col, nt, "[$]same[/$]", "[$]other[/$]");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    drop(col); // phase 2 runs with the collection gone: it cannot touch it
    let r = working();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    assert_eq!(
        r.rendered.borrow().len(),
        2,
        "one render per distinct image"
    );
    assert_eq!(rendered.images.len(), 2);
}

#[test]
fn generation_never_touches_the_undo_stack() {
    let (mut col, _dir) = file_col("undo");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]x[/$]", "");
    let before = col.undo_status();
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!(col.store_latex_images(rendered).unwrap().generated, 1);
    assert_eq!(col.undo_status(), before);
}

#[test]
fn cancel_stops_between_expressions_and_keeps_finished_images() {
    let (mut col, _dir) = file_col("cancel");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "[$]two[/$]");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let token = CancellationToken::new();
    let job = JobContext::new(token.clone(), |_| {});
    let r = Counting {
        cancel_on_render: Some(token),
        ..working()
    };
    let rendered = render_latex_plan_with(&plan, &job, &r, &never).unwrap();
    assert!(rendered.cancelled());
    assert_eq!(
        r.rendered.borrow().len(),
        1,
        "second expression not started"
    );
    assert_eq!(col.store_latex_images(rendered).unwrap().generated, 1);
}

#[test]
fn a_cancel_during_planning_stops_it_before_the_next_note() {
    let (mut col, _dir) = file_col("plan-cancel");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    for front in ["[$]a[/$]", "[$]b[/$]", "[$]c[/$]"] {
        add(&mut col, nt, front, "");
    }
    let token = CancellationToken::new();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let (cancel, sink) = (token.clone(), Arc::clone(&seen));
    // The user cancels as soon as the first note is reported.
    let job = JobContext::new(token, move |p| {
        sink.lock().unwrap().push((p.current, p.total));
        cancel.cancel();
    });
    let err = col.plan_latex_images(&[], &job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(
        *seen.lock().unwrap(),
        [(0, Some(3))],
        "one note reported, then stopped"
    );
}

#[test]
fn job_time_cap_skips_the_rest_and_says_so() {
    let (mut col, _dir) = file_col("cap");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let id = add(&mut col, nt, "[$]one[/$]", "[$]two[/$]");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let r = working();
    let calls = Cell::new(0);
    let over = || {
        calls.set(calls.get() + 1);
        calls.get() > 1 // the budget is gone after the first expression
    };
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &over).unwrap();
    assert_eq!(r.rendered.borrow().len(), 1);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 1);
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, id);
    assert!(out.errors[0].1.contains("time limit"));
}

#[test]
fn store_never_deletes_a_media_file_it_did_not_write() {
    let (mut col, _dir) = file_col("notmine");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]x^2[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    let (fname, bytes, _) = rendered.images[0].clone();
    // Before phase 3, other content holds the name, and an earlier add already kept these
    // bytes under the media API's hashed name.
    let taken = col.media_file_path(&fname).unwrap();
    std::fs::create_dir_all(taken.parent().unwrap()).unwrap();
    std::fs::write(taken, b"OTHER").unwrap();
    let theirs = col.add_media_file(&fname, &bytes).unwrap();
    assert_ne!(theirs, fname);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 0);
    assert_eq!(out.errors.len(), 1);
    assert!(
        col.media_file_path(&theirs).unwrap().exists(),
        "a file phase 3 did not write is never removed"
    );
}

#[test]
fn store_refuses_images_planned_for_another_collection() {
    let (mut planned, _a) = file_col("bind-a");
    enable(&mut planned);
    let nt = notetype_with(&mut planned, "T", "PRE", "POST");
    add(&mut planned, nt, "[$]x^2[/$]", "");
    let plan = planned.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    let fname = rendered.images[0].0.clone();
    let (mut other, _b) = file_col("bind-b"); // the collection open when phase 3 runs
    let err = other.store_latex_images(rendered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(
        err.details.as_ref().and_then(|d| d.get("reason")),
        Some(&serde_json::json!("latexOtherCollection")),
        "the UI translates by reason"
    );
    assert!(!other.media_file_path(&fname).unwrap().exists());
}

#[test]
fn store_reports_an_unreadable_name_for_its_note_and_stores_the_rest() {
    let (mut col, _dir) = file_col("unreadable");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let blocked = add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!(rendered.images[0].2, blocked);
    // Before phase 3, a folder appears under the first image's name: reading it fails, and not
    // with "not found".
    std::fs::create_dir_all(col.media_file_path(&rendered.images[0].0).unwrap()).unwrap();
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(
        out.generated, 1,
        "the other image is still stored and counted"
    );
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, blocked);
}

#[test]
fn an_unreadable_name_is_reported_with_the_reason_it_could_not_be_read() {
    let (mut col, _dir) = file_col("unreadable-why");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    let path = col.media_file_path(&rendered.images[0].0).unwrap();
    std::fs::create_dir_all(&path).unwrap();
    // The operating system's own reason, read independently.
    let why = std::fs::read(&path).unwrap_err().to_string();
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.errors.len(), 1);
    assert!(
        out.errors[0].1.contains(&why),
        "{:?} lacks {why:?}",
        out.errors[0].1
    );
}

#[test]
fn a_failed_media_write_is_reported_for_its_note_and_the_rest_are_stored() {
    let (mut col, _dir) = file_col("write-fails");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let blocked = add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!(rendered.images[0].2, blocked);
    block_media_write(&col, &rendered.images[0].0);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(
        out.generated, 1,
        "the image after the failed one is still stored"
    );
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, blocked);
}

#[test]
fn store_refuses_errors_planned_for_another_collection() {
    let (mut planned, _a) = file_col("bind-err-a");
    enable(&mut planned);
    let nt = notetype_with(&mut planned, "T", "PRE", "POST");
    add(&mut planned, nt, "[latex]\\input{x}[/latex]", "");
    let plan = planned.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert!(rendered.images.is_empty());
    assert_eq!(rendered.errors.len(), 1);
    let (mut other, _b) = file_col("bind-err-b");
    let err = other.store_latex_images(rendered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(
        err.details.as_ref().and_then(|d| d.get("reason")),
        Some(&serde_json::json!("latexOtherCollection"))
    );
}

#[test]
fn store_refuses_a_taken_name_and_keeps_no_copy() {
    let (mut col, _dir) = file_col("rename");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]x^2[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    // Between phase 2 and 3 something else claims the name with other content.
    let fname = rendered.images[0].0.clone();
    let taken = col.media_file_path(&fname).unwrap();
    std::fs::create_dir_all(taken.parent().unwrap()).unwrap();
    std::fs::write(taken, b"OTHER").unwrap();
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 0);
    assert_eq!(out.errors.len(), 1);
    let folder = col
        .media_file_path("x")
        .unwrap()
        .parent()
        .unwrap()
        .to_owned();
    let names: Vec<_> = std::fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(
        names,
        [fname],
        "the renamed copy is gone; the other file is untouched"
    );
}

/// Makes the media API's write of `fname` fail: it writes through `<name>.athena-tmp`
/// (media/files.rs `write_atomically`), and a folder there makes that write fail while the name
/// itself still reads as "not found".
fn block_media_write(col: &Collection, fname: &str) {
    let mut tmp = col.media_file_path(fname).unwrap().into_os_string();
    tmp.push(".athena-tmp");
    std::fs::create_dir_all(&tmp).unwrap();
}

#[test]
fn every_image_failing_to_store_is_a_job_error() {
    // When not one image could be written, the media folder itself is the problem: one job
    // error, not the same message on every note.
    let (mut col, _dir) = file_col("store-all-fail");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!(rendered.images.len(), 2);
    for (fname, _, _) in &rendered.images {
        block_media_write(&col, fname);
    }
    let err = col.store_latex_images(rendered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(
        err.message
            .starts_with("No LaTeX image could be saved to the media folder: "),
        "{}",
        err.message
    );
    let details = err.details.as_ref().unwrap();
    assert_eq!(details["reason"], "latexStoreFailed");
    assert_eq!(details["failed"], 2);
    assert_eq!(details["droppedNoteErrors"], 0, "nothing else to drop");
}

#[test]
fn the_job_error_counts_the_other_note_errors_it_drops() {
    // Review round 1, finding 2: a phase-two refusal on another note is not lost silently when
    // every write fails; the job error says how many per-note errors it replaces.
    let (mut col, _dir) = file_col("store-all-fail-dropped");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    add(&mut col, nt, "[latex]\\input{x}[/latex]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!((rendered.images.len(), rendered.errors.len()), (2, 1));
    for (fname, _, _) in &rendered.images {
        block_media_write(&col, fname);
    }
    let err = col.store_latex_images(rendered).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
    let details = err.details.as_ref().unwrap();
    assert_eq!(details["reason"], "latexStoreFailed");
    assert_eq!(details["failed"], 2);
    assert_eq!(details["droppedNoteErrors"], 1);
}

#[test]
fn a_cancelled_run_stays_interrupted_when_its_one_image_cannot_be_saved() {
    // Review round 1, finding 1: cancel after one image is rendered, then that one write fails.
    // The cancel outcome wins over the "nothing could be saved" job error.
    let (mut col, _dir) = file_col("cancel-store-fails");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    // The file names are fixed by the content, so the write can be blocked before the run.
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    for item in &plan.items {
        if let PlanItem::Render { fname, .. } = item {
            block_media_write(&col, fname);
        }
    }
    let token = CancellationToken::new();
    let (job, _) = recording_job(token.clone());
    let r = Counting {
        cancel_on_render: Some(token),
        ..working()
    };
    let err = col.generate_latex_images_with(&[], &job, &r).unwrap_err();
    assert_eq!(r.rendered.borrow().len(), 1, "cancelled after one image");
    assert_eq!(err.kind, AppErrorKind::Interrupted, "{err:?}");
}

#[test]
fn a_cancelled_store_leaves_the_cancel_to_its_caller() {
    // The same run through phase three alone (the app command's path): no job error, so the
    // caller's own cancel check decides; the failed write stays reported for its note.
    let (mut col, _dir) = file_col("cancel-store-alone");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let first = add(&mut col, nt, "[$]one[/$]", "");
    add(&mut col, nt, "[$]two[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let token = CancellationToken::new();
    let (job, _) = recording_job(token.clone());
    let r = Counting {
        cancel_on_render: Some(token),
        ..working()
    };
    let rendered = render_latex_plan_with(&plan, &job, &r, &never).unwrap();
    assert!(rendered.cancelled());
    assert_eq!(rendered.images.len(), 1);
    block_media_write(&col, &rendered.images[0].0);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 0);
    assert_eq!(out.errors.len(), 1);
    assert_eq!(out.errors[0].0, first);
}

#[test]
fn a_taken_name_and_a_failed_write_stay_per_note() {
    // Review round 1, finding 7: not every image failed in the write, so no job error.
    let (mut col, _dir) = file_col("taken-and-fail");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let taken_note = add(&mut col, nt, "[$]one[/$]", "");
    let failed_note = add(&mut col, nt, "[$]two[/$]", "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &working(), &never).unwrap();
    assert_eq!(rendered.images[0].2, taken_note);
    assert_eq!(rendered.images[1].2, failed_note);
    let taken = col.media_file_path(&rendered.images[0].0).unwrap();
    std::fs::create_dir_all(taken.parent().unwrap()).unwrap();
    std::fs::write(taken, b"OTHER").unwrap();
    block_media_write(&col, &rendered.images[1].0);
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(out.generated, 0);
    let notes: Vec<_> = out.errors.iter().map(|(note, _)| *note).collect();
    assert_eq!(notes, [taken_note, failed_note]);
}

/// Progress reports seen so far, as `(label, current, total)`.
type Reports = Arc<Mutex<Vec<(String, u32, Option<u32>)>>>;

/// Every progress report of a job.
fn recording_job(token: CancellationToken) -> (JobContext, Reports) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&seen);
    let job = JobContext::new(token, move |p| {
        sink.lock()
            .unwrap()
            .push((p.label.clone(), p.current, p.total));
    });
    (job, seen)
}

#[test]
fn scan_and_render_report_under_their_own_labels() {
    let (mut col, _dir) = file_col("labels");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "[$]two[/$]");
    let (scan, scanned) = recording_job(CancellationToken::new());
    let plan = col.plan_latex_images(&[], &scan).unwrap();
    // A completed scan ends at n/n (review round 1, finding 6).
    assert_eq!(
        *scanned.lock().unwrap(),
        [
            ("latex.progress.scan".to_owned(), 0, Some(1)),
            ("latex.progress.scan".to_owned(), 1, Some(1))
        ]
    );
    let (render, rendered_reports) = recording_job(CancellationToken::new());
    render_latex_plan_with(&plan, &render, &working(), &never).unwrap();
    let label = "latex.progress.render".to_owned();
    assert_eq!(
        *rendered_reports.lock().unwrap(),
        [
            (label.clone(), 0, Some(2)),
            (label.clone(), 1, Some(2)),
            (label, 2, Some(2))
        ]
    );
}

#[test]
fn a_cancelled_scan_reports_no_finished_scan() {
    let (mut col, _dir) = file_col("cancel-scan");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "");
    let token = CancellationToken::new();
    token.cancel();
    let (job, seen) = recording_job(token);
    let err = col.plan_latex_images(&[], &job).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    let reports = seen.lock().unwrap();
    assert!(
        reports
            .iter()
            .all(|(_, current, total)| Some(*current) != *total),
        "a cancelled scan never reports itself finished: {reports:?}"
    );
}

#[test]
fn a_cancel_reports_no_finished_render() {
    let (mut col, _dir) = file_col("cancel-report");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    add(&mut col, nt, "[$]one[/$]", "[$]two[/$]");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let token = CancellationToken::new();
    let (job, seen) = recording_job(token.clone());
    let r = Counting {
        cancel_on_render: Some(token),
        ..working()
    };
    let rendered = render_latex_plan_with(&plan, &job, &r, &never).unwrap();
    assert!(rendered.cancelled());
    let reports = seen.lock().unwrap();
    assert!(
        reports
            .iter()
            .all(|(_, current, total)| Some(*current) != *total),
        "a cancelled render never reports itself finished: {reports:?}"
    );
}

// ---- large cloze fields ----

/// A picture of 1 MB kept in the field, and 17 clozes, one of them in an expression.
#[test]
fn a_large_cloze_field_plans_the_pictures_its_cards_show() {
    let (mut col, _dir) = file_col("large-cloze");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let mut front = format!(
        "<img src=\"data:image/png;base64,{}\">",
        "A".repeat(1 << 20)
    );
    front.push_str(r"[$]\frac{ {{c1::a}} }{b}[/$]");
    for n in 2..=17 {
        front.push_str(&format!(" {{{{c{n}::word}}}}"));
    }
    add(&mut col, nt, &front, "");
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    let r = working();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    let out = col.store_latex_images(rendered).unwrap();
    assert!(out.errors.is_empty(), "{:?}", out.errors);
    assert_eq!(
        *r.rendered.borrow(),
        [r"$\frac{ [...] }{b}$", r"$\frac{ a }{b}$"].map(|tex| tex_document("PRE", tex, "POST"))
    );
}

/// More sides than are looked at: no picture is made up, and the note says so.
#[test]
fn a_field_with_too_many_clozes_in_latex_is_reported() {
    let (mut col, _dir) = file_col("many-cloze");
    enable(&mut col);
    let nt = notetype_with(&mut col, "T", "PRE", "POST");
    let mut front = String::from("[$]x[/$][$]");
    for n in 0..100_000 {
        front.push_str(&format!("{{{{c{}::a}}}}", n % 65_535 + 1));
    }
    front.push_str("[/$]");
    let id = add(&mut col, nt, &front, "");
    let start = std::time::Instant::now();
    let plan = col.plan_latex_images(&[], &JobContext::none()).unwrap();
    assert!(start.elapsed() < std::time::Duration::from_secs(60));
    let r = working();
    let rendered = render_latex_plan_with(&plan, &JobContext::none(), &r, &never).unwrap();
    let out = col.store_latex_images(rendered).unwrap();
    assert_eq!(*r.rendered.borrow(), [tex_document("PRE", "$x$", "POST")]);
    let too_many = out
        .errors
        .iter()
        .filter(|(note, message)| *note == id && message.contains("too many cloze deletions"));
    assert_eq!(too_many.count(), 1, "{:?}", out.errors.last());
}
