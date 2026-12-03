//! Tests for the hardened process layer (LATEX-GEN-a). No test runs TeX. Most fake the
//! [`ProgramRunner`] seam, and the supervision loop runs against a fake child. Containment is
//! proved against `KpathseaModel`, a MODEL of TeX Live's read check per release (unverified:
//! manual check M1), by calling the renderer directly. On Unix two tests spawn `/bin/sh` through
//! the real `OsRunner`: one reads a child's exit, the other runs `/bin/sh` stand-ins for the
//! toolchain so the read limit is shown to reach a real child process.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::process::*;
use super::{LatexPlan, LatexRenderer, PlanItem, render_latex_plan_with};
use crate::error::{AppError, AppErrorKind, Result};
use crate::ids::NoteId;
use crate::progress::JobContext;

const TL2024: &str = "pdfTeX 3.141592653-2.6-1.40.26 (TeX Live 2024)\nkpathsea version 6.4.0\n";
/// A minimal PNG and SVG that pass output validation.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nIMG";
const SVG: &[u8] = b"<?xml version='1.0' encoding='UTF-8'?>\n<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0'/></svg>";

#[derive(Default)]
struct FakeRunner {
    found: BTreeMap<&'static str, PathBuf>,
    calls: RefCell<Vec<RunSpec>>,
    finder_asked: RefCell<Vec<String>>,
    /// Bytes the converter writes as its output file; `None` = a valid image per flavour.
    output: Option<Vec<u8>>,
    fail_program: Option<&'static str>,
    /// What `latex --version` prints; `None` = the probe fails.
    version: Option<&'static str>,
    version_specs: RefCell<Vec<RunSpec>>,
    /// The accepted `PATH` entries the child gets.
    path_entries: Vec<PathBuf>,
    /// The converter writes a symlink instead of a file.
    symlink_output: bool,
    /// The version probe is cancelled while it runs.
    probe_interrupted: bool,
    /// Where `latex` is found from the second lookup on (a program swapped after the probe).
    latex_later: Option<PathBuf>,
}

impl FakeRunner {
    fn with_toolchain() -> Self {
        let mut found = BTreeMap::new();
        found.insert("latex", PathBuf::from("/fake/bin/latex"));
        found.insert("dvipng", PathBuf::from("/fake/bin/dvipng"));
        found.insert("dvisvgm", PathBuf::from("/fake/bin/dvisvgm"));
        Self {
            found,
            version: Some(TL2024),
            path_entries: vec![PathBuf::from("/fake/bin")],
            ..Self::default()
        }
    }

    fn with_version(version: Option<&'static str>) -> Self {
        Self {
            version,
            ..Self::with_toolchain()
        }
    }
}

impl ProgramRunner for FakeRunner {
    fn find(&self, name: &str) -> Option<PathBuf> {
        let asked_before = self.finder_asked.borrow().iter().any(|n| n == name);
        self.finder_asked.borrow_mut().push(name.to_owned());
        if name == "latex" && asked_before && self.latex_later.is_some() {
            return self.latex_later.clone();
        }
        self.found.get(name).cloned()
    }
    fn search_path(&self) -> Vec<PathBuf> {
        self.path_entries.clone()
    }
    fn version_text(&self, spec: &RunSpec) -> Result<String> {
        self.version_specs.borrow_mut().push(spec.clone());
        if self.probe_interrupted {
            return Err(AppError::interrupted());
        }
        self.version
            .map(str::to_owned)
            .ok_or_else(|| AppError::io("probe failed"))
    }
    fn run(&self, spec: &RunSpec) -> Result<()> {
        self.calls.borrow_mut().push(spec.clone());
        let name = spec
            .program
            .file_name()
            .and_then(OsStr::to_str)
            .unwrap_or("");
        if self.fail_program == Some(name) {
            return Err(AppError::io("failed"));
        }
        let write = |f: &str, b: &[u8]| std::fs::write(spec.dir.join(f), b).unwrap();
        let image = |default: &[u8]| self.output.clone().unwrap_or_else(|| default.to_vec());
        match name {
            "latex" => write("tmp.dvi", b"DVI"),
            "dvipng" | "dvisvgm" if self.symlink_output => {
                #[cfg(unix)]
                {
                    write("real", PNG);
                    let out = if name == "dvipng" {
                        "tmp.png"
                    } else {
                        "tmp.svg"
                    };
                    std::os::unix::fs::symlink(spec.dir.join("real"), spec.dir.join(out)).unwrap();
                }
            }
            "dvipng" => write("tmp.png", &image(PNG)),
            "dvisvgm" => write("tmp.svg", &image(SVG)),
            other => panic!("unexpected program {other}"),
        }
        Ok(())
    }
}

fn unique() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    )
}

fn renderer(runner: FakeRunner) -> (ProcessRenderer<FakeRunner>, PathBuf) {
    let base = std::env::temp_dir().join(format!("jade-latex-ptest-{}", unique()));
    std::fs::create_dir_all(&base).unwrap();
    // The OS gate is set explicitly: `ProcessRenderer::new` takes the host's flag, and these
    // tests are about the Unix recipe on every host (the Windows refusal has its own test).
    (
        ProcessRenderer::new(runner, base.clone()).for_os(false),
        base,
    )
}

#[test]
fn argv_has_no_shell_and_fixed_programs() {
    let secret = "SECRET_FIELD_TEXT";
    for svg in [false, true] {
        let (r, base) = renderer(FakeRunner::with_toolchain());
        let bytes = r.render(&format!("\\x {secret}"), svg).unwrap();
        assert_eq!(bytes, if svg { SVG } else { PNG });
        let calls = r.runner().calls.borrow();
        let names: Vec<_> = calls
            .iter()
            .map(|c| c.program.file_name().unwrap().to_str().unwrap().to_owned())
            .collect();
        assert_eq!(names, ["latex", if svg { "dvisvgm" } else { "dvipng" }]);
        for c in calls.iter() {
            assert!(
                c.args.iter().all(|a| !a.contains(secret)),
                "tex goes via a file"
            );
            assert!(
                c.args
                    .iter()
                    .all(|a| !a.contains(['|', ';', '&', '`', '$'])),
                "no shell metacharacters in {:?}",
                c.args
            );
        }
        // The finder is only ever asked for the three fixed names.
        for asked in r.runner().finder_asked.borrow().iter() {
            assert!(["latex", "dvipng", "dvisvgm"].contains(&asked.as_str()));
        }
        let _ = std::fs::remove_dir_all(base);
    }
}

#[test]
fn latex_argv_contains_no_shell_escape() {
    let (r, base) = renderer(FakeRunner::with_toolchain());
    r.render("x", false).unwrap();
    let calls = r.runner().calls.borrow();
    // Unverified (TeX behaviour from memory, not run): cnf lines first, then the old three.
    assert_eq!(
        calls[0].args,
        [
            "-cnf-line=openin_any=p",
            "-cnf-line=openout_any=p",
            "-cnf-line=shell_escape=f",
            "-no-shell-escape",
            "-no-parse-first-line",
            "-no-mktex=tex",
            "-no-mktex=tfm",
            "-no-mktex=pk",
            "-interaction=nonstopmode",
            "tmp.tex"
        ]
    );
    assert_eq!(calls[0].timeout, PROGRAM_TIMEOUT);
    assert_eq!(calls[0].max_dir_bytes, MAX_DIR_BYTES);
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn dvipng_argv_is_exact_and_hands_nothing_to_ghostscript() {
    // Round 2, finding 2. Names from the security researcher's reading of the dvipng sources and
    // manual (public documentation, UNVERIFIED here): `--strict` has no effect (nothing reads its
    // flag; an unknown option only warns) and is pinned only as part of the exact list;
    // `--nogs` and `--norawps` keep PostScript specials away from Ghostscript, `-M` stops PK
    // font generation.
    let (r, base) = renderer(FakeRunner::with_toolchain());
    r.render("x", false).unwrap();
    let calls = r.runner().calls.borrow();
    assert_eq!(
        calls[1].args,
        [
            "--strict",
            "--nogs",
            "--norawps",
            "-M",
            "-bg",
            "Transparent",
            "-D",
            "200",
            "-T",
            "tight",
            "tmp.dvi",
            "-o",
            "tmp.png"
        ]
    );
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn dvisvgm_argv_is_exact_and_keeps_only_the_colour_and_papersize_handlers() {
    // Round 2, finding 2. From the researcher's reading of the dvisvgm manual (UNVERIFIED here):
    // long options need `=`; only the colour and papersize special handlers stay on, so no
    // special reaches Ghostscript. `--no-mktexmf` stops font generation.
    let (r, base) = renderer(FakeRunner::with_toolchain());
    r.render("x", true).unwrap();
    let calls = r.runner().calls.borrow();
    assert_eq!(
        calls[1].args,
        [
            "--no-specials=ps,pdf,dvisvgm,html,em,tpic",
            "--no-mktexmf",
            "--no-fonts",
            "--exact",
            "-Z",
            "2",
            "tmp.dvi",
            "-o",
            "tmp.svg"
        ]
    );
    let _ = std::fs::remove_dir_all(base);
}

fn host(name: &str) -> Option<OsString> {
    Some(OsString::from(format!("host-{name}")))
}

fn names(env: &[(OsString, OsString)]) -> Vec<String> {
    let mut n: Vec<String> = env
        .iter()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .collect();
    n.sort();
    n
}

fn value<'a>(env: &'a [(OsString, OsString)], key: &str) -> Option<&'a OsString> {
    env.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

#[test]
fn process_env_is_minimal() {
    let work = Path::new("/work/dir");
    let unix = build_env(false, work, &host);
    assert_eq!(
        names(&unix),
        [
            "HOME",
            "MKTEXMF",
            "MKTEXPK",
            "MKTEXTFM",
            "PATH",
            "TEXINPUTS",
            "TEXMFOUTPUT",
            "TMPDIR",
            "openin_any",
            "openout_any",
            "shell_escape"
        ]
    );
    assert_eq!(value(&unix, "openout_any").unwrap(), "p");
    assert_eq!(value(&unix, "openin_any").unwrap(), "p");
    assert_eq!(value(&unix, "shell_escape").unwrap(), "f");
    // On-the-fly font generation is off (kpathsea enables it only for a value starting with 1).
    for k in ["MKTEXPK", "MKTEXTFM", "MKTEXMF"] {
        assert_eq!(value(&unix, k).unwrap(), "0", "{k}");
        assert_eq!(value(&build_env(true, work, &host), k).unwrap(), "0", "{k}");
    }
    assert_eq!(value(&unix, "TEXMFOUTPUT").unwrap(), work.as_os_str());
    assert_eq!(value(&unix, "TMPDIR").unwrap(), work.as_os_str());
    // TEXINPUTS starts with the work folder and ends with a separator, so TeX still finds
    // its own packages.
    let ti = value(&unix, "TEXINPUTS")
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert!(ti.starts_with("/work/dir"));
    assert!(ti.ends_with(':') || ti.ends_with(';'));
    assert_eq!(value(&unix, "HOME").unwrap(), "host-HOME");

    let win = build_env(true, work, &host);
    assert_eq!(
        names(&win),
        [
            "APPDATA",
            "LOCALAPPDATA",
            "MKTEXMF",
            "MKTEXPK",
            "MKTEXTFM",
            "PATH",
            "SystemRoot",
            "TEMP",
            "TEXINPUTS",
            "TEXMFOUTPUT",
            "TMP",
            "USERPROFILE",
            "openin_any",
            "openout_any",
            "shell_escape"
        ]
    );
    assert_eq!(value(&win, "TEMP").unwrap(), work.as_os_str());
    assert_eq!(value(&win, "TMP").unwrap(), work.as_os_str());

    // A variable the host does not have is simply absent; nothing else leaks in.
    let none = build_env(false, work, &|_| None);
    assert!(value(&none, "HOME").is_none());
    assert!(value(&none, "LD_PRELOAD").is_none());
}

#[test]
fn workdir_is_private_unique_and_removed() {
    let base = std::env::temp_dir().join(format!("jade-latex-wd-{}", unique()));
    std::fs::create_dir_all(&base).unwrap();
    let a = PrivateDir::create_in(&base).unwrap();
    let b = PrivateDir::create_in(&base).unwrap();
    assert_ne!(a.path(), b.path());
    assert!(a.path().starts_with(&base));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(a.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
    }
    std::fs::write(a.path().join("f"), b"x").unwrap();
    let pa = a.path().to_path_buf();
    drop(a);
    assert!(!pa.exists(), "removed with its content");
    drop(b);
    // Removal also happens when rendering fails.
    let mut runner = FakeRunner::with_toolchain();
    runner.fail_program = Some("latex");
    let r = ProcessRenderer::new(runner, base.clone()).for_os(false);
    assert!(r.render("x", false).is_err());
    assert_eq!(std::fs::read_dir(&base).unwrap().count(), 0, "no leftovers");
    let _ = std::fs::remove_dir_all(base);
}

// ---- supervision loop against a fake child ----

struct FakeChild {
    finish_after_polls: Option<u32>,
    polls: Cell<u32>,
    killed: bool,
    /// How often the whole tree was killed / reaped after a normal exit.
    kills: u32,
    reaps: u32,
    success: bool,
    wait_fails: bool,
}

impl FakeChild {
    fn new(finish_after_polls: Option<u32>, success: bool) -> Self {
        Self {
            finish_after_polls,
            polls: Cell::new(0),
            killed: false,
            kills: 0,
            reaps: 0,
            success,
            wait_fails: false,
        }
    }
}

impl Supervised for FakeChild {
    fn try_finish(&mut self) -> std::io::Result<Option<bool>> {
        if self.wait_fails {
            return Err(std::io::Error::other("wait failed"));
        }
        self.polls.set(self.polls.get() + 1);
        Ok(match self.finish_after_polls {
            Some(n) if self.polls.get() > n => Some(self.success),
            _ => None,
        })
    }
    fn kill(&mut self) {
        self.killed = true;
        self.kills += 1;
    }
    fn reap(&mut self) {
        self.reaps += 1;
    }
}

#[test]
fn timeout_kills_child_and_reports() {
    let ticks = Cell::new(0u64);
    let mut child = FakeChild::new(None, true);
    let err = supervise(
        &mut child,
        Duration::from_millis(100),
        1000,
        &|| Duration::from_millis(ticks.get()),
        &|| 0,
        &|| false,
        &|| ticks.set(ticks.get() + 20),
    )
    .unwrap_err();
    assert!(child.killed);
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(err.message.contains("timed out"));
}

#[test]
fn runaway_output_directory_kills_child() {
    let mut child = FakeChild::new(None, true);
    let err = supervise(
        &mut child,
        Duration::from_secs(30),
        1000,
        &|| Duration::ZERO,
        &|| 1001,
        &|| false,
        &|| {},
    )
    .unwrap_err();
    assert!(child.killed);
    assert_eq!(err.kind, AppErrorKind::Io);
    assert!(err.message.contains("too much output"));
}

#[test]
fn finished_child_reports_status_without_kill() {
    let mut ok = FakeChild::new(Some(2), true);
    supervise(
        &mut ok,
        Duration::from_secs(1),
        10,
        &|| Duration::ZERO,
        &|| 0,
        &|| false,
        &|| {},
    )
    .unwrap();
    assert!(!ok.killed);
    let mut bad = FakeChild::new(Some(0), false);
    let err = supervise(
        &mut bad,
        Duration::from_secs(1),
        10,
        &|| Duration::ZERO,
        &|| 0,
        &|| false,
        &|| {},
    )
    .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Io);
}

#[test]
fn oversized_output_is_rejected() {
    let mut runner = FakeRunner::with_toolchain();
    runner.output = Some(vec![0; usize::try_from(MAX_OUTPUT_BYTES).unwrap() + 1]);
    let (r, base) = renderer(runner);
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    // An empty result is rejected too.
    let mut runner = FakeRunner::with_toolchain();
    runner.output = Some(Vec::new());
    let (r2, base2) = renderer(runner);
    assert!(r2.render("x", false).is_err());
    let _ = std::fs::remove_dir_all(base);
    let _ = std::fs::remove_dir_all(base2);
}

#[test]
fn oversized_tex_is_refused() {
    let (r, base) = renderer(FakeRunner::with_toolchain());
    let big = "a".repeat(MAX_TEX_BYTES + 1);
    let err = r.render(&big, false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert!(r.runner().calls.borrow().is_empty(), "nothing spawned");
    assert!(!err.message.contains("aaaa"), "no field text in the error");
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn missing_program_is_not_found() {
    let (r, base) = renderer(FakeRunner::default());
    assert!(!r.available(false));
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::NotFound);
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn find_program_ignores_relative_and_media_dirs() {
    let root = std::env::temp_dir().join(format!("jade-latex-find-{}", unique()));
    let good = root.join("good");
    let media = root.join("collection.media");
    let cwd = root.join("cwd");
    for d in [&good, &media, &cwd] {
        std::fs::create_dir_all(d).unwrap();
        std::fs::write(d.join("latex"), b"").unwrap();
    }
    let sep = if cfg!(windows) { ";" } else { ":" };
    let path = OsString::from(format!(
        "relative/bin{sep}{sep}{}{sep}{}{sep}{}",
        media.display(),
        cwd.display(),
        good.display()
    ));
    let found = find_program_in("latex", &path, std::slice::from_ref(&media), Some(&cwd)).unwrap();
    assert_eq!(found, good.join("latex"));
    // Only unsafe entries: nothing found.
    let path = OsString::from(format!("relative/bin{sep}{}", media.display()));
    assert_eq!(find_program_in("latex", &path, &[media], Some(&cwd)), None);
    let _ = std::fs::remove_dir_all(root);
}

// ======================================================================================
// LATEX-GEN-a R1-a. Every statement about TeX's behaviour behind these tests (the version
// text, `-cnf-line`, the `p` semantics, the year floor) is from memory and UNVERIFIED: no TeX
// program was run. The tests pin what Jade sends, not what TeX does with it (manual check M1).
// ======================================================================================

fn reason(err: &AppError) -> Option<&str> {
    err.details.as_ref()?.get("reason")?.as_str()
}

/// A real-shaped pdfTeX banner below the floor (the engine name is required, see below).
const OLD_TL2019: &str = "pdfTeX 3.14159265-2.6-1.40.20 (TeX Live 2019)\n";
const MIKTEX: &str = "MiKTeX-pdfTeX 4.17 (MiKTeX 24.1)\n";

fn plan_with_one_render() -> LatexPlan {
    LatexPlan {
        media_folder: PathBuf::new(),
        items: vec![PlanItem::Render {
            note: NoteId(1),
            fname: "latex-x.png".to_owned(),
            tex: "x".to_owned(),
            svg: false,
        }],
    }
}

// ---- 1, 2: classification and the year floor ----

#[test]
fn classify_texlive_miktex_and_unknown_outputs() {
    use Distribution::*;
    for (text, want) in [
        (TL2024, TexLive { year: 2024 }),
        (
            "pdfTeX 3.14159265-2.6-1.40.24 (TeX Live 2022/Debian)\n",
            TexLive { year: 2022 },
        ),
        (MIKTEX, Miktex),
        // Output that mentions both is MiKTeX: refusing is the safe side.
        ("MiKTeX ... (TeX Live 2024)", Miktex),
        ("", Unknown),
        ("garbage", Unknown),
        ("This is not TeX at all (TeX Live)", Unknown),
        ("Python 3.12", Unknown),
    ] {
        assert_eq!(classify_distribution(text), want, "{text:?}");
    }
}

#[test]
fn texlive_year_floor_refuses_old_releases() {
    let old = Recipe::for_distribution(
        &Distribution::TexLive {
            year: MIN_TEXLIVE_YEAR - 1,
        },
        false,
    )
    .unwrap_err();
    assert_eq!(old.kind, AppErrorKind::Conflict);
    assert_eq!(reason(&old), Some("latexToolchainTooOld"));
    assert_eq!(old.details.as_ref().unwrap()["year"], MIN_TEXLIVE_YEAR - 1);
    assert!(
        Recipe::for_distribution(
            &Distribution::TexLive {
                year: MIN_TEXLIVE_YEAR
            },
            false
        )
        .is_ok()
    );
}

#[test]
fn year_floor_is_load_bearing_at_2024_because_unknown_options_do_not_stop_pdftex() {
    // Round 2, finding 3. pdfTeX skips an option it does not know (researcher's reading of
    // texmfmp.c, UNVERIFIED here), so on a release without `-cnf-line` the three limits on the
    // command line would be silently ignored. `-cnf-line` arrived in TeX Live 2020.
    // LATEX-GEN-a-FOLLOW: the floor is 2024; releases before it are refused because their read
    // restriction is not known to hold for every name (see M1). The years are literals on
    // purpose: lowering the constant must fail this test, not follow it.
    let recipe = Recipe::for_distribution(&Distribution::TexLive { year: 2024 }, false).unwrap();
    assert!(
        recipe
            .latex_args()
            .iter()
            .any(|a| a.starts_with("-cnf-line=")),
        "the recipe passes -cnf-line, so the floor must stay at 2024"
    );
    for year in [2023u32, 2022, 2021, 2020, 2019, 2015, 2000] {
        // Below the floor: these must stay refused.
        let err = Recipe::for_distribution(&Distribution::TexLive { year }, false)
            .expect_err("TeX Live releases before 2024 are refused");
        assert_eq!(reason(&err), Some("latexToolchainTooOld"), "{year}");
    }
}

#[test]
fn texlive_year_ceiling_refuses_releases_newer_than_the_checked_range() {
    // Owner decision A-LATEX-TL-NEW: a release newer than the ones checked is refused, not just
    // 2026. Source for why (the security researcher, public documentation, UNVERIFIED here):
    // from the 2026 release on kpathsea ignores `openin_any`, so the read restriction does nothing.
    // The years are literals on purpose: the test pins the range, not the constants.
    assert!(Recipe::for_distribution(&Distribution::TexLive { year: 2025 }, false).is_ok());
    for year in [2026u32, 2027, 2031, 9999] {
        let err = Recipe::for_distribution(&Distribution::TexLive { year }, false).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict, "{year}");
        assert_eq!(reason(&err), Some("latexToolchainTooNew"), "{year}");
        assert_eq!(err.details.as_ref().unwrap()["year"], year);
    }
}

#[test]
fn a_texlive_newer_than_the_checked_range_spawns_nothing_but_the_probe() {
    for (banner, year) in [
        ("pdfTeX 3.141592653-2.6-1.40.29 (TeX Live 2026)\n", 2026),
        ("pdfTeX 3.141592653-2.6-1.40.31 (TeX Live 2031)\n", 2031),
    ] {
        let (r, base) = renderer(FakeRunner::with_version(Some(banner)));
        for svg in [false, true] {
            let err = r.render("x", svg).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::Conflict, "{year}");
            assert_eq!(reason(&err), Some("latexToolchainTooNew"), "{year}");
            assert_eq!(err.details.as_ref().unwrap()["year"], year);
        }
        assert!(
            r.runner().calls.borrow().is_empty(),
            "{year}: only the probe may run"
        );
        assert_eq!(r.runner().version_specs.borrow().len(), 1, "{year}");
        // The whole job refuses once, with the same typed reason.
        let job =
            render_latex_plan_with(&plan_with_one_render(), &JobContext::none(), &r, &|| false);
        assert_eq!(reason(&job.unwrap_err()), Some("latexToolchainTooNew"));
        assert!(r.runner().calls.borrow().is_empty());
        let _ = std::fs::remove_dir_all(base);
    }
}

#[test]
fn only_a_pdftex_banner_is_accepted() {
    // Source: the security researcher's reading of public documentation (UNVERIFIED, from memory
    // here): a LuaTeX-based `latex` prints a TeX Live year too, and LuaTeX before 1.17.0 has
    // CVE-2023-32700 (shell commands despite restrictions) and CVE-2023-32668 (sockets on by
    // default). So the engine name is required, not just the year.
    use Distribution::*;
    for (text, want) in [
        (TL2024, TexLive { year: 2024 }),
        ("This is LuaTeX, Version 1.18.0 (TeX Live 2024)\n", Unknown),
        (
            "This is LuaHBTeX, Version 1.18.0 (TeX Live 2024)\n",
            Unknown,
        ),
        ("LuaTeX 1.16.0 (TeX Live 2023)\n", Unknown),
        // A year and no engine name.
        ("(TeX Live 2024)\n", Unknown),
        ("latex (TeX Live 2024)\n", Unknown),
        // pdfTeX named only after the first line, or alongside LuaTeX: refused.
        ("This is LuaTeX (TeX Live 2024)\npdfTeX\n", Unknown),
        ("pdfTeX 3.14 (TeX Live 2024)\nLuaTeX 1.18\n", Unknown),
        // pdfTeX without a year (a different distribution): unknown.
        ("pdfTeX 3.14159265-2.6-1.40.24\n", Unknown),
        // MiKTeX still wins.
        ("MiKTeX-pdfTeX 4.17 (MiKTeX 24.1)\n", Miktex),
    ] {
        assert_eq!(classify_distribution(text), want, "{text:?}");
    }
}

// ---- 3, 4: the TeX Live recipe, argv and environment together ----

#[test]
fn texlive_argv_has_cnf_lines_first_and_no_shell_escape() {
    let recipe = Recipe::for_distribution(&Distribution::TexLive { year: 2024 }, false).unwrap();
    assert_eq!(
        recipe.latex_args(),
        [
            "-cnf-line=openin_any=p",
            "-cnf-line=openout_any=p",
            "-cnf-line=shell_escape=f",
            "-no-shell-escape",
            "-no-parse-first-line",
            "-no-mktex=tex",
            "-no-mktex=tfm",
            "-no-mktex=pk",
            "-interaction=nonstopmode",
            "tmp.tex"
        ]
    );
}

#[test]
fn texlive_env_and_argv_are_asserted_together() {
    let (r, base) = renderer(FakeRunner::with_toolchain());
    r.render("x", false).unwrap();
    let calls = r.runner().calls.borrow();
    let latex = &calls[0];
    assert_eq!(
        latex.args.first().map(String::as_str),
        Some("-cnf-line=openin_any=p")
    );
    assert!(latex.args.contains(&"-no-shell-escape".to_owned()));
    for (k, v) in [
        ("openin_any", "p"),
        ("openout_any", "p"),
        ("shell_escape", "f"),
        ("MKTEXPK", "0"),
        ("MKTEXTFM", "0"),
        ("MKTEXMF", "0"),
    ] {
        assert_eq!(value(&latex.env, k).unwrap(), v, "{k}");
    }
    assert_eq!(
        value(&latex.env, "TEXMFOUTPUT").unwrap(),
        latex.dir.as_os_str()
    );
    assert_eq!(value(&latex.env, "TMPDIR").unwrap(), latex.dir.as_os_str());
    let ti = value(&latex.env, "TEXINPUTS")
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert!(ti.starts_with(&*latex.dir.to_string_lossy()));
    // The child's PATH is the accepted entries, nothing else.
    assert_eq!(value(&latex.env, "PATH").unwrap(), "/fake/bin");
    let _ = std::fs::remove_dir_all(base);
}

// ---- 5, 6, 7: refusals spawn nothing but the probe ----

#[test]
fn miktex_is_refused_and_nothing_is_spawned() {
    let (r, base) = renderer(FakeRunner::with_version(Some(MIKTEX)));
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(reason(&err), Some("latexToolchainMiktex"));
    assert!(
        r.runner().calls.borrow().is_empty(),
        "only the probe may run"
    );
    assert_eq!(r.runner().version_specs.borrow().len(), 1);
    // The whole job refuses once, instead of one error per expression.
    let job = render_latex_plan_with(&plan_with_one_render(), &JobContext::none(), &r, &|| false);
    assert_eq!(reason(&job.unwrap_err()), Some("latexToolchainMiktex"));
    assert!(r.runner().calls.borrow().is_empty());
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn unknown_distribution_is_refused_and_nothing_is_spawned() {
    // Probe failure, empty output, a different engine, and a release below the floor.
    for version in [
        None,
        Some(""),
        Some("This is LuaTeX 1.18"),
        Some(OLD_TL2019),
    ] {
        let (r, base) = renderer(FakeRunner::with_version(version));
        let err = r.render("x", true).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict, "{version:?}");
        let want = match version {
            Some(OLD_TL2019) => "latexToolchainTooOld",
            None => "latexToolchainProbeFailed",
            Some(_) => "latexToolchainUnknown",
        };
        assert_eq!(reason(&err), Some(want), "{version:?}");
        assert!(r.runner().calls.borrow().is_empty(), "{version:?}");
        let _ = std::fs::remove_dir_all(base);
    }
}

#[test]
fn a_failed_probe_is_its_own_refusal() {
    // A probe that could not run to the end (a crash, a timeout, a program gone at run time) is
    // refused under its own reason; a probe that ran but printed no supported banner stays
    // "unknown". A cancel during the probe stays a cancel (its own test).
    let (r, base) = renderer(FakeRunner::with_version(None));
    for svg in [false, true] {
        let err = r.render("x", svg).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_eq!(reason(&err), Some("latexToolchainProbeFailed"));
        // Review round 1, finding 4: the underlying error stays readable, so a problem in our
        // own work folder (disk full, no permission) does not read as a toolchain problem.
        let details = err.details.as_ref().unwrap();
        assert_eq!(details["cause"], "probe failed");
        assert_eq!(details["causeKind"], "Io");
    }
    assert!(r.runner().calls.borrow().is_empty(), "only the probe ran");
    assert_eq!(r.runner().version_specs.borrow().len(), 1, "probed once");
    let job = render_latex_plan_with(&plan_with_one_render(), &JobContext::none(), &r, &|| false);
    assert_eq!(reason(&job.unwrap_err()), Some("latexToolchainProbeFailed"));
    assert!(r.runner().calls.borrow().is_empty());
    let (ran, base2) = renderer(FakeRunner::with_version(Some("")));
    assert_eq!(
        reason(&ran.render("x", false).unwrap_err()),
        Some("latexToolchainUnknown")
    );
    let _ = std::fs::remove_dir_all(base);
    let _ = std::fs::remove_dir_all(base2);
}

#[test]
fn windows_is_refused_without_even_the_probe() {
    let (r, base) = renderer(FakeRunner::with_toolchain());
    let r = r.for_os(true);
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Conflict);
    assert_eq!(reason(&err), Some("latexToolchainUnsupportedOs"));
    assert!(r.runner().calls.borrow().is_empty());
    assert!(
        r.runner().version_specs.borrow().is_empty(),
        "no probe on Windows"
    );
    assert!(r.check_ready().is_err());
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn refusal_error_carries_codes_not_text() {
    let secret = "SECRET_FIELD_TEXT";
    for runner in [
        FakeRunner::with_version(Some(MIKTEX)),
        FakeRunner::with_version(None),
    ] {
        let (r, base) = renderer(runner);
        let err = r.render(&format!("\\x {secret}"), false).unwrap_err();
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["kind"], "Conflict");
        assert!(
            json["details"]["reason"]
                .as_str()
                .unwrap()
                .starts_with("latexToolchain")
        );
        assert!(!json.to_string().contains(secret));
        let _ = std::fs::remove_dir_all(base);
    }
}

#[test]
fn cancel_during_the_probe_is_a_cancel_not_a_refusal() {
    let mut runner = FakeRunner::with_toolchain();
    runner.probe_interrupted = true;
    let (r, base) = renderer(runner);
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert!(r.runner().calls.borrow().is_empty());
    // At the plan level it is a cancellation without an error entry, like a cancel mid-render.
    let rendered =
        render_latex_plan_with(&plan_with_one_render(), &JobContext::none(), &r, &|| false)
            .unwrap();
    assert!(rendered.cancelled());
    assert!(rendered.errors.is_empty());
    let _ = std::fs::remove_dir_all(base);
}

// ---- 8, 9: one probe per job; no path to latex without a recipe ----

#[test]
fn version_probe_runs_once_per_job_and_never_for_an_empty_plan() {
    let (r, base) = renderer(FakeRunner::with_toolchain());
    for _ in 0..3 {
        r.render("x", false).unwrap();
    }
    assert!(r.check_ready().is_ok());
    let specs = r.runner().version_specs.borrow();
    assert_eq!(specs.len(), 1, "cached for the job");
    let probe = &specs[0];
    assert_eq!(probe.program, PathBuf::from("/fake/bin/latex"));
    assert_eq!(probe.args, ["--version"]);
    assert!(probe.timeout <= Duration::from_secs(5));
    assert_eq!(
        value(&probe.env, "openin_any").unwrap(),
        "p",
        "same env as a real run"
    );
    // An empty plan never looks for the programs and never probes.
    let (idle, base2) = renderer(FakeRunner::with_toolchain());
    let empty = LatexPlan {
        media_folder: PathBuf::new(),
        items: Vec::new(),
    };
    render_latex_plan_with(&empty, &JobContext::none(), &idle, &|| false).unwrap();
    assert!(idle.runner().version_specs.borrow().is_empty());
    assert!(idle.runner().finder_asked.borrow().is_empty());
    let _ = std::fs::remove_dir_all(base);
    let _ = std::fs::remove_dir_all(base2);
}

#[test]
fn the_latex_that_was_probed_is_the_latex_that_runs() {
    // Round 2, finding 7: the recipe is decided for one program. A later lookup (the program
    // replaced, or `PATH` changed, after the probe) must not choose what runs.
    let mut runner = FakeRunner::with_toolchain();
    runner.latex_later = Some(PathBuf::from("/other/bin/latex"));
    let (r, base) = renderer(runner);
    r.check_ready().unwrap();
    for svg in [false, true, false] {
        r.render("x", svg).unwrap();
    }
    let probed = PathBuf::from("/fake/bin/latex");
    assert_eq!(r.runner().version_specs.borrow()[0].program, probed);
    let calls = r.runner().calls.borrow();
    let latex_runs: Vec<_> = calls
        .iter()
        .filter(|c| c.args.last().is_some_and(|a| a == "tmp.tex"))
        .map(|c| c.program.clone())
        .collect();
    assert_eq!(latex_runs, [probed.clone(), probed.clone(), probed]);
    let latex_lookups = r
        .runner()
        .finder_asked
        .borrow()
        .iter()
        .filter(|n| *n == "latex")
        .count();
    assert_eq!(latex_lookups, 1, "latex is looked up once per job");
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn render_has_no_path_to_latex_without_a_recipe() {
    // A `Recipe` has no public constructor: it comes only out of the gate.
    for d in [
        Distribution::Miktex,
        Distribution::Unknown,
        Distribution::TexLive { year: 2001 },
    ] {
        assert!(Recipe::for_distribution(&d, false).is_err(), "{d:?}");
    }
    assert!(Recipe::for_distribution(&Distribution::TexLive { year: 2024 }, true).is_err());
    let err = Recipe::for_distribution(&Distribution::TexLive { year: 2024 }, true).unwrap_err();
    assert_eq!(reason(&err), Some("latexToolchainUnsupportedOs"));
    assert!(Recipe::for_distribution(&Distribution::TexLive { year: 2024 }, false).is_ok());
}

// ---- 10, 11, 12: kill the tree ----

#[test]
fn supervise_kills_tree_on_timeout_dircap_error_and_cancel() {
    let run = |child: &mut FakeChild, dir: u64, cancel: bool, elapsed_ms: u64| {
        supervise(
            child,
            Duration::from_millis(100),
            1000,
            &|| Duration::from_millis(elapsed_ms),
            &|| dir,
            &|| cancel,
            &|| {},
        )
    };
    let mut timeout = FakeChild::new(None, true);
    assert!(run(&mut timeout, 0, false, 500).is_err());
    let mut dircap = FakeChild::new(None, true);
    assert!(run(&mut dircap, 5000, false, 0).is_err());
    let mut cancel = FakeChild::new(None, true);
    assert!(run(&mut cancel, 0, true, 0).is_err());
    let mut broken = FakeChild::new(None, true);
    broken.wait_fails = true;
    assert!(run(&mut broken, 0, false, 0).is_err());
    for (name, c) in [
        ("timeout", &timeout),
        ("dircap", &dircap),
        ("cancel", &cancel),
        ("wait", &broken),
    ] {
        assert_eq!(
            (c.kills, c.reaps),
            (1, 0),
            "{name}: the tree is killed once"
        );
    }
}

#[test]
fn supervise_reaps_stragglers_after_normal_exit() {
    for success in [true, false] {
        let mut child = FakeChild::new(Some(1), success);
        let res = supervise(
            &mut child,
            Duration::from_secs(1),
            10,
            &|| Duration::ZERO,
            &|| 0,
            &|| false,
            &|| {},
        );
        assert_eq!(res.is_ok(), success);
        assert_eq!((child.kills, child.reaps), (0, 1), "exit {success}");
    }
}

/// A group leader that records the order of what is done to it.
struct FakeLeader {
    /// Polls before it has exited (`None` = never).
    exits_after: Option<u32>,
    polls: u32,
    success: bool,
    /// The exit check returns this error.
    check_error: Option<fn() -> ExitCheckError>,
    events: Vec<&'static str>,
}

impl FakeLeader {
    fn new(exits_after: Option<u32>, success: bool) -> Self {
        Self {
            exits_after,
            polls: 0,
            success,
            check_error: None,
            events: Vec::new(),
        }
    }
}

impl GroupLeader for FakeLeader {
    fn exit_without_reaping(&mut self) -> Result<Option<bool>, ExitCheckError> {
        if let Some(error) = self.check_error {
            return Err(error());
        }
        self.polls += 1;
        if self.exits_after.is_some_and(|n| self.polls > n) {
            self.events.push("exited");
            return Ok(Some(self.success));
        }
        Ok(None)
    }
    fn signal_group(&mut self) {
        self.events.push("signal_group");
    }
    fn kill_leader(&mut self) {
        self.events.push("kill_leader");
    }
    fn reap_leader(&mut self) {
        self.events.push("reap_leader");
    }
}

fn run_tree(leader: FakeLeader, elapsed_ms: u64) -> (Result<()>, Vec<&'static str>) {
    let mut tree = ProcessTree::new(leader);
    let res = supervise(
        &mut tree,
        Duration::from_millis(100),
        1000,
        &|| Duration::from_millis(elapsed_ms),
        &|| 0,
        &|| false,
        &|| {},
    );
    (res, tree.leader.events)
}

#[test]
fn stragglers_are_signalled_before_the_leader_is_reaped() {
    // Round 2, finding 8. The group id is the leader's pid. Once the leader is reaped the pid
    // may be reused, and a signal to the group would hit an unrelated process. So the exit check
    // must not reap, the group is signalled while the exited leader still holds its pid, and only
    // then is it reaped.
    for success in [true, false] {
        let (res, events) = run_tree(FakeLeader::new(Some(1), success), 0);
        assert_eq!(res.is_ok(), success);
        assert_eq!(
            events,
            ["exited", "signal_group", "reap_leader"],
            "{success}"
        );
    }
}

#[test]
fn killing_the_tree_signals_the_group_while_the_leader_is_still_unreaped() {
    // Timeout: the leader never exits. Group first, then the leader, then the reap.
    let (res, events) = run_tree(FakeLeader::new(None, true), 500);
    assert!(res.is_err());
    assert_eq!(events, ["signal_group", "kill_leader", "reap_leader"]);
}

#[test]
fn an_exit_check_that_finds_no_child_signals_nothing_and_only_reaps() {
    // ECHILD: the leader may already be reaped and its process id reused, so neither the group
    // nor the leader is signalled.
    let mut leader = FakeLeader::new(None, true);
    leader.check_error = Some(|| ExitCheckError::NotOurChild);
    let (res, events) = run_tree(leader, 0);
    assert!(res.is_err());
    assert_eq!(events, ["reap_leader"]);
}

#[test]
fn an_exit_check_that_fails_otherwise_still_kills_the_tree() {
    // Any other error leaves the leader our unreaped child, holding its id: the tree is killed,
    // so the time limit holds.
    let mut leader = FakeLeader::new(None, true);
    leader.check_error = Some(|| ExitCheckError::Other(std::io::Error::other("check failed")));
    let (res, events) = run_tree(leader, 0);
    assert!(res.is_err());
    assert_eq!(events, ["signal_group", "kill_leader", "reap_leader"]);
}

#[test]
fn supervise_cancel_returns_interrupted() {
    let polls = Cell::new(0);
    let mut child = FakeChild::new(None, true);
    let err = supervise(
        &mut child,
        Duration::from_secs(30),
        1000,
        &|| Duration::ZERO,
        &|| 0,
        &|| polls.get() >= 3,
        &|| polls.set(polls.get() + 1),
    )
    .unwrap_err();
    assert_eq!(err.kind, AppErrorKind::Interrupted);
    assert_eq!(child.kills, 1);
}

struct InterruptedRenderer;

impl LatexRenderer for InterruptedRenderer {
    fn available(&self, _svg: bool) -> bool {
        true
    }
    fn render(&self, _tex: &str, _svg: bool) -> Result<Vec<u8>> {
        Err(AppError::interrupted())
    }
}

#[test]
fn interrupted_render_stops_the_plan_without_an_error() {
    let rendered = render_latex_plan_with(
        &plan_with_one_render(),
        &JobContext::none(),
        &InterruptedRenderer,
        &|| false,
    )
    .unwrap();
    assert!(rendered.cancelled());
    assert!(
        rendered.errors.is_empty(),
        "a cancel is not a per-expression error"
    );
}

// ---- 13: the command ----

#[test]
fn command_for_sets_program_args_cwd_and_env() {
    // `env_clear` and `process_group(0)` are not visible through std's `get_*`; they are part of
    // `command_for` and covered by manual check M2 (no process survives a cancel).
    let spec = RunSpec {
        program: PathBuf::from("/fake/bin/latex"),
        args: vec!["-a".to_owned(), "tmp.tex".to_owned()],
        dir: PathBuf::from("/work/dir"),
        env: vec![(OsString::from("K"), OsString::from("V"))],
        timeout: PROGRAM_TIMEOUT,
        max_dir_bytes: MAX_DIR_BYTES,
    };
    let cmd = command_for(&spec, std::process::Stdio::null());
    assert_eq!(cmd.get_program(), "/fake/bin/latex");
    assert_eq!(cmd.get_args().collect::<Vec<_>>(), ["-a", "tmp.tex"]);
    assert_eq!(cmd.get_current_dir(), Some(Path::new("/work/dir")));
    let envs: Vec<_> = cmd.get_envs().collect();
    assert_eq!(envs, [(OsStr::new("K"), Some(OsStr::new("V")))]);
}

// ---- 14, 15: the child's PATH ----

#[test]
fn child_path_uses_the_same_entries_find_accepts() {
    let root = std::env::temp_dir().join(format!("jade-latex-path-{}", unique()));
    let mk = |n: &str| {
        let d = root.join(n);
        std::fs::create_dir_all(&d).unwrap();
        d
    };
    let (good, good2, media, work, cwd) =
        (mk("good"), mk("good2"), mk("media"), mk("work"), mk("cwd"));
    let file = root.join("a-file");
    std::fs::write(&file, b"").unwrap();
    let missing = root.join("missing");
    let mut cases = vec![
        PathBuf::from("relative/bin"),
        PathBuf::from("."),
        PathBuf::new(),
        media.clone(),
        media.parent().unwrap().to_path_buf(),
        work.clone(),
        cwd.clone(),
        file,
        missing,
        good.clone(),
        good.clone(),
        good2.clone(),
    ];
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let open = mk("world-writable");
        std::fs::set_permissions(&open, std::fs::Permissions::from_mode(0o777)).unwrap();
        cases.push(open);
        let link = root.join("link-to-media");
        std::os::unix::fs::symlink(&media, &link).unwrap();
        cases.push(link);
    }
    let joined = std::env::join_paths(&cases).unwrap();
    // The media folder's parent is `root`: it is excluded, like the plan does.
    let excluded = [media.clone(), root.clone(), work.clone()];
    let accepted = accepted_path_entries(&joined, &excluded, Some(&cwd));
    assert_eq!(
        accepted,
        [good.clone(), good2.clone()],
        "order kept, duplicates dropped"
    );
    // `find` accepts exactly these entries: a program in any other entry is never found.
    for dir in cases.iter().filter(|d| d.is_absolute() && d.is_dir()) {
        std::fs::write(dir.join("latex"), b"").unwrap();
        let one = std::env::join_paths([dir]).unwrap();
        let found = find_program_in("latex", &one, &excluded, Some(&cwd)).is_some();
        assert_eq!(found, accepted.contains(dir), "{}", dir.display());
    }
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn child_path_empty_after_filtering_refuses() {
    let mut runner = FakeRunner::with_toolchain();
    runner.path_entries = Vec::new();
    let (r, base) = renderer(runner);
    let err = r.render("x", false).unwrap_err();
    assert_eq!(reason(&err), Some("latexToolchainUnknown"));
    assert!(r.runner().calls.borrow().is_empty());
    assert!(
        r.runner().version_specs.borrow().is_empty(),
        "not even the probe"
    );
    // The renderer's own temp base is dropped from the child's PATH.
    let mut runner = FakeRunner::with_toolchain();
    let (_, tmp) = renderer(FakeRunner::default());
    runner.path_entries = vec![tmp.clone(), PathBuf::from("/fake/bin")];
    let r = ProcessRenderer::new(runner, tmp.clone()).for_os(false);
    r.render("x", false).unwrap();
    assert_eq!(
        value(&r.runner().calls.borrow()[0].env, "PATH").unwrap(),
        "/fake/bin"
    );
    let _ = std::fs::remove_dir_all(base);
    let _ = std::fs::remove_dir_all(tmp);
}

// ---- 16: TeX location variables ----

#[test]
fn texinputs_puts_work_first_and_keeps_only_absolute_user_entries() {
    let work = Path::new("/work/dir");
    let host = |n: &str| match n {
        "TEXINPUTS" => Some(OsString::from("/home/u/tex//:relative/dir::/opt/x")),
        _ => None,
    };
    let env = build_env(false, work, &host);
    assert_eq!(
        value(&env, "TEXINPUTS").unwrap(),
        "/work/dir:/home/u/tex//:/opt/x:"
    );
    // Nothing from the host: just the work folder and the trailing separator.
    let env = build_env(false, work, &|_| None);
    assert_eq!(value(&env, "TEXINPUTS").unwrap(), "/work/dir:");
}

#[test]
fn texmfhome_passes_if_absolute() {
    let work = Path::new("/work/dir");
    let abs = build_env(false, work, &|n| {
        (n == "TEXMFHOME").then(|| OsString::from("/home/u/texmf"))
    });
    assert_eq!(value(&abs, "TEXMFHOME").unwrap(), "/home/u/texmf");
    let rel = build_env(false, work, &|n| {
        (n == "TEXMFHOME").then(|| OsString::from("texmf"))
    });
    assert!(value(&rel, "TEXMFHOME").is_none());
}

#[test]
fn build_env_applies_the_flags_path_rules_on_any_host() {
    // The `windows` flag decides the separator AND what "absolute" means, so the result does not
    // depend on the machine the test (or the code) runs on. Round 2, finding 6.
    let win_work = Path::new("C:\\work");
    let env = build_env(true, win_work, &|n| match n {
        "TEXINPUTS" => Some(OsString::from(
            "C:\\Users\\u\\tex;relative\\dir;;D:/x;\\\\server\\share\\t;/rooted-no-drive;E:rel",
        )),
        "TEXMFHOME" => Some(OsString::from("D:\\texmf")),
        _ => None,
    });
    assert_eq!(
        value(&env, "TEXINPUTS").unwrap(),
        "C:\\work;C:\\Users\\u\\tex;D:/x;\\\\server\\share\\t;"
    );
    assert_eq!(value(&env, "TEXMFHOME").unwrap(), "D:\\texmf");
    let env = build_env(true, win_work, &|n| {
        (n == "TEXMFHOME").then(|| OsString::from("/texmf"))
    });
    assert!(value(&env, "TEXMFHOME").is_none(), "no drive: not absolute");

    let unix_work = Path::new("/work/dir");
    let env = build_env(false, unix_work, &|n| match n {
        "TEXINPUTS" => Some(OsString::from("C:\\foo:/opt/x:relative:~/y")),
        "TEXMFHOME" => Some(OsString::from("C:\\texmf")),
        _ => None,
    });
    assert_eq!(value(&env, "TEXINPUTS").unwrap(), "/work/dir:/opt/x:");
    assert!(
        value(&env, "TEXMFHOME").is_none(),
        "a drive path is not absolute here"
    );
}

#[test]
fn texmfcnf_is_never_passed() {
    // The host has it; it would let the environment replace texmf.cnf.
    let env = build_env(false, Path::new("/work/dir"), &|n| {
        matches!(n, "TEXMFCNF" | "TEXMFVAR" | "TEXMFCONFIG" | "LD_PRELOAD")
            .then(|| OsString::from("/x"))
    });
    for n in ["TEXMFCNF", "TEXMFVAR", "TEXMFCONFIG", "LD_PRELOAD"] {
        assert!(value(&env, n).is_none(), "{n}");
    }
}

// ---- 17: output validation ----

#[test]
fn output_wrong_signature_is_refused() {
    for (svg, bytes) in [
        (false, b"IMG".to_vec()),
        (false, SVG.to_vec()),
        (true, PNG.to_vec()),
        (true, b"<html><svg></svg></html>".to_vec()),
    ] {
        let mut runner = FakeRunner::with_toolchain();
        runner.output = Some(bytes);
        let (r, base) = renderer(runner);
        let err = r.render("x", svg).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput, "svg={svg}");
        assert_eq!(reason(&err), Some("latexOutputInvalid"));
        let _ = std::fs::remove_dir_all(base);
    }
}

#[test]
fn svg_with_script_is_refused() {
    for bad in [
        "<svg><script>alert(1)</script></svg>",
        "<svg><SCRIPT>x</SCRIPT></svg>",
        "<svg><foreignObject><p/></foreignObject></svg>",
        "<svg><FOREIGNOBJECT/></svg>",
    ] {
        let mut runner = FakeRunner::with_toolchain();
        runner.output = Some(bad.as_bytes().to_vec());
        let (r, base) = renderer(runner);
        assert!(r.render("x", true).is_err(), "{bad}");
        let _ = std::fs::remove_dir_all(base);
    }
    // A BOM and leading whitespace are fine.
    let mut runner = FakeRunner::with_toolchain();
    runner.output = Some(b"\xEF\xBB\xBF \n<svg xmlns='http://www.w3.org/2000/svg'/>".to_vec());
    let (r, base) = renderer(runner);
    assert!(r.render("x", true).is_ok());
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn oversize_output_reports_its_code() {
    let mut runner = FakeRunner::with_toolchain();
    runner.output = Some(vec![0; usize::try_from(MAX_OUTPUT_BYTES).unwrap() + 1]);
    let (r, base) = renderer(runner);
    assert_eq!(
        reason(&r.render("x", false).unwrap_err()),
        Some("latexOutputTooLarge")
    );
    let _ = std::fs::remove_dir_all(base);
}

#[cfg(unix)]
#[test]
fn output_symlink_is_refused() {
    let mut runner = FakeRunner::with_toolchain();
    runner.symlink_output = true;
    let (r, base) = renderer(runner);
    let err = r.render("x", false).unwrap_err();
    assert_eq!(err.kind, AppErrorKind::InvalidInput);
    assert_eq!(reason(&err), Some("latexOutputInvalid"));
    let _ = std::fs::remove_dir_all(base);
}

#[test]
fn output_growing_while_read_is_refused() {
    // The metadata said "small", but the reader keeps producing bytes.
    let err = read_capped(std::io::repeat(7), 1024).unwrap_err();
    assert_eq!(reason(&err), Some("latexOutputTooLarge"));
    assert_eq!(read_capped(&b"abc"[..], 1024).unwrap(), b"abc");
}

// ---- 19: containment, proved against a model of TeX Live's read check ----
//
// Unix only (FIX-LATEX-WINDOWS-TESTS). The model reads names the way kpathsea does on Unix:
// absolute means a leading `/`, and components split on `/`. A Windows temp folder gives the
// canary a `C:\...` name, which that rule does not see as absolute, so on a Windows host the
// model let the canary through. Jade never runs LaTeX on Windows (the OS gate refuses before
// anything is spawned: `windows_is_refused_without_even_the_probe` on every host and
// `the_host_os_sets_the_gate` on the host itself), so there is no Windows read check to model.

/// Which of the two places that carry the read limit a modelled `latex` sees: the environment
/// (`openin_any`), the command line (`-cnf-line=openin_any=`), both, or neither (the control).
#[cfg(unix)]
#[derive(Clone, Copy, Debug, PartialEq)]
enum Sees {
    Both,
    EnvOnly,
    ArgvOnly,
    Neither,
}

/// **A MODEL, not TeX.** A test-only runner standing in for the TeX Live toolchain of one
/// release (`year`; its `latex --version` banner carries that year, so the renderer's gate
/// decides on it). Its `latex` reads `tmp.tex`, opens each `\input{name}` only when the modelled
/// kpathsea check allows it, and writes the bytes it read into `tmp.dvi`; its converter copies
/// `tmp.dvi` into the image. So a file the check lets through shows up in the image the renderer
/// returns. Its host has only `HOME` (= `home`), see [`ProgramRunner::host_var`].
///
/// The check follows kpathsea's `kpathsea_name_ok` per release (the security researcher's reading
/// of the TeX Live sources; no TeX was run here: manual check M1), see [`read_target`] and
/// [`openin_any`]. Known gaps, where real kpathsea differs and this model does not follow:
/// - a name equal to `TEXMFOUTPUT` itself, and `TEXMF_OUTPUT_DIRECTORY`, are not modelled; nor is
///   `TEXMFOUTPUT` from `texmf.cnf`;
/// - relative names are opened in the work folder only: real TeX also searches `TEXINPUTS` and
///   the texmf trees, and never checks font reads or what the converters read.
#[cfg(unix)]
struct KpathseaModel {
    toolchain: FakeRunner,
    sees: Sees,
    year: u32,
    home: Option<PathBuf>,
}

#[cfg(unix)]
impl KpathseaModel {
    fn new(sees: Sees, year: u32, home: Option<PathBuf>) -> Self {
        Self {
            toolchain: FakeRunner::with_toolchain(),
            sees,
            year,
            home,
        }
    }
}

/// The `openin_any` value a modelled `latex` acts on. kpathsea looks up `openin_any.latex`, then
/// `openin_any_latex`, then `openin_any` in the environment, then `texmf.cnf` (whose default is
/// `a`); an empty value counts as unset. `-cnf-line=openin_any=v` sets both `openin_any` and
/// `openin_any_latex` after the environment is read, so it beats a plain environment value.
#[cfg(unix)]
fn openin_any(spec: &RunSpec, sees: Sees) -> String {
    const FORMS: [&str; 3] = ["openin_any.latex", "openin_any_latex", "openin_any"];
    let mut vars: BTreeMap<&str, String> = BTreeMap::new();
    if matches!(sees, Sees::Both | Sees::EnvOnly) {
        for form in FORMS {
            if let Some(v) = value(&spec.env, form) {
                vars.insert(form, v.to_string_lossy().into_owned());
            }
        }
    }
    if matches!(sees, Sees::Both | Sees::ArgvOnly)
        && let Some(v) = spec
            .args
            .iter()
            .find_map(|a| a.strip_prefix("-cnf-line=openin_any="))
    {
        vars.insert("openin_any", v.to_owned());
        vars.insert("openin_any_latex", v.to_owned());
    }
    FORMS
        .iter()
        .find_map(|form| vars.get(form).filter(|v| !v.is_empty()).cloned())
        .unwrap_or_else(|| "a".to_owned())
}

/// `~` at the start and `$NAME` / `${NAME}` anywhere, from the child's variables (`var`); an
/// unset variable expands to nothing.
#[cfg(unix)]
fn expand(name: &str, var: &dyn Fn(&str) -> Option<String>) -> String {
    let mut out = String::new();
    let mut rest = name;
    if let Some(after) = rest.strip_prefix('~')
        && (after.is_empty() || after.starts_with('/'))
    {
        out.push_str(&var("HOME").unwrap_or_default());
        rest = after;
    }
    while let Some(at) = rest.find('$') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let (var_name, tail) = if let Some(braced) = after.strip_prefix('{') {
            let end = braced.find('}').unwrap_or(braced.len());
            (&braced[..end], braced.get(end + 1..).unwrap_or(""))
        } else {
            let end = after
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(after.len());
            (&after[..end], &after[end..])
        };
        out.push_str(&var(var_name).unwrap_or_default());
        rest = tail;
    }
    out.push_str(rest);
    out
}

/// The modelled per-release name check on `name` under `choice` (`out` = `TEXMFOUTPUT`).
#[cfg(unix)]
fn name_ok(year: u32, choice: &str, name: &str, out: Option<&str>) -> bool {
    let mode = choice.chars().next();
    if matches!(mode, Some('a' | 'y' | '1')) {
        return true;
    }
    // Dot parts, anywhere in the name: refused unless `./` or `../`; a last part `.tex` is
    // allowed up to the 2024 release.
    let parts: Vec<&str> = name.split('/').collect();
    let last = parts.len() - 1;
    for (i, part) in parts.iter().enumerate() {
        if !part.starts_with('.') {
            continue;
        }
        let dir_part = i < last && (*part == "." || *part == "..");
        let tex_exception = i == last && *part == ".tex" && year <= 2024;
        if !(dir_part || tex_exception) {
            return false;
        }
    }
    if matches!(mode, Some('r' | 'n' | '0')) {
        return true;
    }
    if name.starts_with('/') {
        let inside_output = out
            .and_then(|out| name.strip_prefix(out))
            .is_some_and(|rest| rest.starts_with('/'));
        if !inside_output {
            return false;
        }
    }
    !(name.starts_with("../") || name.contains("/../"))
}

/// What a modelled `latex` of release `year` opens for `\input{name}`, or `None` when its read
/// check refuses the name. In the accepted range (2024 to 2025) the check runs on the expanded
/// name. Release outside the accepted range: read rule differs; see M1.
#[cfg(unix)]
fn read_target(
    year: u32,
    choice: &str,
    name: &str,
    out: Option<&str>,
    var: &dyn Fn(&str) -> Option<String>,
) -> Option<String> {
    let expanded = expand(name, var);
    if year >= 2026 {
        return Some(expanded);
    }
    let checked = if year >= 2024 { &expanded } else { name };
    name_ok(year, choice, checked, out).then_some(expanded)
}

/// The model's check for the release the plain canary tests use (2024), as a yes/no.
#[cfg(unix)]
fn read_allowed(choice: &str, name: &str, texmfoutput: Option<&str>) -> bool {
    read_target(2024, choice, name, texmfoutput, &|_| None).is_some()
}

#[cfg(unix)]
impl ProgramRunner for KpathseaModel {
    fn find(&self, name: &str) -> Option<PathBuf> {
        self.toolchain.find(name)
    }
    fn search_path(&self) -> Vec<PathBuf> {
        self.toolchain.search_path()
    }
    fn version_text(&self, spec: &RunSpec) -> Result<String> {
        self.toolchain.version_specs.borrow_mut().push(spec.clone());
        Ok(format!(
            "pdfTeX 3.141592653-2.6-1.40.26 (TeX Live {})\n",
            self.year
        ))
    }
    fn host_var(&self, name: &str) -> Option<OsString> {
        (name == "HOME")
            .then(|| self.home.clone().map(PathBuf::into_os_string))
            .flatten()
    }
    fn run(&self, spec: &RunSpec) -> Result<()> {
        self.toolchain.calls.borrow_mut().push(spec.clone());
        let in_dir = |f: &str| spec.dir.join(f);
        if !spec.program.ends_with("latex") {
            let mut image = PNG.to_vec();
            image.extend(std::fs::read(in_dir("tmp.dvi")).unwrap());
            std::fs::write(in_dir("tmp.png"), image).unwrap();
            return Ok(());
        }
        let tex = std::fs::read_to_string(in_dir("tmp.tex")).unwrap();
        let choice = openin_any(spec, self.sees);
        let out = value(&spec.env, "TEXMFOUTPUT").and_then(|v| v.to_str());
        let var = |name: &str| value(&spec.env, name).map(|v| v.to_string_lossy().into_owned());
        let mut dvi = b"DVI".to_vec();
        for chunk in tex.split(r"\input{").skip(1) {
            let name = chunk.split('}').next().unwrap_or("");
            if let Some(target) = read_target(self.year, &choice, name, out, &var) {
                dvi.extend(std::fs::read(in_dir(&target)).unwrap_or_default());
            }
        }
        std::fs::write(in_dir("tmp.dvi"), dvi).unwrap();
        Ok(())
    }
}

/// The documents that read the canary at `base/canary.tex` from outside the work folder (a
/// fresh folder inside `base`): by absolute name, through `..`, and (with `HOME` = `base`)
/// through `~` and `$HOME`. Each is refused by the text filter; the tests call the renderer
/// directly, so only containment stands in the way.
#[cfg(unix)]
fn canary_documents(base: &Path) -> Vec<String> {
    let absolute = base.join("canary.tex");
    [absolute.to_str().unwrap(), "../canary.tex"]
        .iter()
        .map(|name| format!(r"\input{{{name}}}"))
        .inspect(|tex| {
            assert!(
                super::forbidden_command(tex).is_some(),
                "the text filter refuses {tex}"
            );
        })
        .collect()
}

/// [`canary_documents`] plus the two that name the canary through the home folder.
#[cfg(unix)]
fn canary_documents_with_home(base: &Path) -> Vec<String> {
    let mut docs = canary_documents(base);
    for name in ["~/canary.tex", "$HOME/canary.tex"] {
        let tex = format!(r"\input{{{name}}}");
        assert!(
            super::forbidden_command(&tex).is_some(),
            "the text filter refuses {tex}"
        );
        docs.push(tex);
    }
    docs
}

/// Renders each canary document with a modelled `latex` that sees `sees`; `true` per document
/// when the canary's text is in the returned image.
#[cfg(unix)]
fn canary_reaches_image(sees: Sees) -> Vec<bool> {
    let base = std::env::temp_dir().join(format!("jade-latex-canary-{}", unique()));
    std::fs::create_dir_all(&base).unwrap();
    let secret = format!("CANARY-{}", unique());
    std::fs::write(base.join("canary.tex"), &secret).unwrap();
    let model = KpathseaModel::new(sees, 2024, None);
    let r = ProcessRenderer::new(model, base.clone()).for_os(false);
    let leaked = canary_documents(&base)
        .iter()
        .map(|tex| {
            let image = r.render(tex, false).unwrap();
            image.windows(secret.len()).any(|w| w == secret.as_bytes())
        })
        .collect();
    let _ = std::fs::remove_dir_all(base);
    leaked
}

#[cfg(unix)]
#[test]
fn the_read_limit_holds_on_every_release_the_recipe_accepts() {
    // Every release from 2019 to 2027, with the host's HOME outside the work folder: the gate
    // refuses the release (and nothing but the probe runs), or the rendered image holds no byte
    // of the canary. Literal years on purpose: moving either bound of the range must fail here.
    for year in 2019u32..=2027 {
        let base = std::env::temp_dir().join(format!("jade-latex-release-{}", unique()));
        std::fs::create_dir_all(&base).unwrap();
        let secret = format!("CANARY-{}", unique());
        std::fs::write(base.join("canary.tex"), &secret).unwrap();
        let model = KpathseaModel::new(Sees::Both, year, Some(base.clone()));
        let r = ProcessRenderer::new(model, base.clone()).for_os(false);
        for (row, tex) in canary_documents_with_home(&base).iter().enumerate() {
            match r.render(tex, false) {
                Ok(image) => assert!(
                    !image.windows(secret.len()).any(|w| w == secret.as_bytes()),
                    "TeX Live {year}, canary row {row}: accepted, but the read rule does not hold; \
                     see M1"
                ),
                Err(err) => {
                    let why = reason(&err);
                    assert!(
                        matches!(why, Some("latexToolchainTooOld" | "latexToolchainTooNew")),
                        "TeX Live {year}, canary row {row}: unexpected refusal {why:?}"
                    );
                    assert!(
                        r.runner().toolchain.calls.borrow().is_empty(),
                        "TeX Live {year}: a refused release runs nothing but the probe"
                    );
                }
            }
        }
        let _ = std::fs::remove_dir_all(base);
    }
}

#[cfg(unix)]
#[test]
fn the_model_follows_kpathsea_per_release() {
    // Characterisation of the model (the control for the test above): per-release rule, see M1.
    let var = |name: &str| (name == "HOME").then(|| "/h".to_owned());
    let out = Some("/w");
    let target = |year, choice, name| read_target(year, choice, name, out, &var);
    let s = |p: &str| Some(p.to_owned());
    for (year, choice, name, want) in [
        // Release outside the accepted range: read rule differs; see M1.
        (2023, "p", "~/x", s("/h/x")),
        (2023, "p", "$HOME/x", s("/h/x")),
        (2023, "p", "${HOME}/x", s("/h/x")),
        // Accepted range: the check runs on the expanded name.
        (2024, "p", "~/x", None),
        (2025, "p", "$HOME/x", None),
        (2025, "p", "${HOME}/x", None),
        (2024, "a", "~/x", s("/h/x")),
        // A dot folder is refused.
        (2023, "p", "~/.ssh/k", None),
        (2024, "p", "~/.ssh/k", None),
        // Release outside the accepted range: read rule differs; see M1.
        (2026, "p", "/etc/x", s("/etc/x")),
        (2027, "p", "../x", s("../x")),
        (2026, "p", "a/.git/config", s("a/.git/config")),
        // Absolute names: only inside TEXMFOUTPUT, as a prefix followed by `/`.
        (2024, "p", "/w/x", s("/w/x")),
        (2024, "p", "/wx", None),
        (2024, "p", "/etc/x", None),
        (2024, "r", "/etc/x", s("/etc/x")),
        // Dot parts anywhere, under `r` and `p`; `./` and `../` are not dot files.
        (2024, "p", "a/.hidden/x", None),
        (2024, "r", "a/.hidden/x", None),
        (2024, "a", "a/.hidden/x", s("a/.hidden/x")),
        (2024, "p", "./x", s("./x")),
        (2024, "p", "a/./x", s("a/./x")),
        (2024, "p", ".x", None),
        // The `.tex` exception ends with the 2025 release.
        (2024, "p", ".tex", s(".tex")),
        (2025, "p", ".tex", None),
        // `..` is a string test: a leading `../` or an inner `/../`.
        (2024, "p", "../x", None),
        (2024, "p", "a/../x", None),
        (2024, "r", "../x", s("../x")),
        (2024, "p", "a..b/x", s("a..b/x")),
    ] {
        assert_eq!(target(year, choice, name), want, "{year} {choice} {name}");
    }

    // Which setting applies: `-cnf-line` beats the plain environment form, the `.latex` form
    // beats both, an empty value is unset, and nothing set means `a`.
    let spec = |env: &[(&str, &str)], argv: Option<&str>| RunSpec {
        program: PathBuf::from("/fake/bin/latex"),
        args: argv
            .map(|v| vec![format!("-cnf-line=openin_any={v}")])
            .unwrap_or_default(),
        dir: PathBuf::from("/w"),
        env: env
            .iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v)))
            .collect(),
        timeout: PROGRAM_TIMEOUT,
        max_dir_bytes: MAX_DIR_BYTES,
    };
    for (spec, sees, want) in [
        (spec(&[("openin_any", "a")], Some("p")), Sees::Both, "p"),
        (
            spec(&[("openin_any_latex", "a")], Some("p")),
            Sees::Both,
            "p",
        ),
        (
            spec(&[("openin_any.latex", "a")], Some("p")),
            Sees::Both,
            "a",
        ),
        (spec(&[("openin_any", "a")], Some("p")), Sees::EnvOnly, "a"),
        (spec(&[("openin_any", "a")], Some("p")), Sees::ArgvOnly, "p"),
        (spec(&[("openin_any", "")], None), Sees::Both, "a"),
        (spec(&[("openin_any", "p")], Some("")), Sees::Both, "a"),
        (spec(&[("openin_any", "p")], Some("p")), Sees::Neither, "a"),
    ] {
        assert_eq!(
            openin_any(&spec, sees),
            want,
            "{sees:?} {:?} {:?}",
            spec.env,
            spec.args
        );
    }
}

#[cfg(unix)]
#[test]
fn a_file_outside_the_work_folder_never_reaches_the_image() {
    assert_eq!(canary_reaches_image(Sees::Both), [false, false]);
    // The control: a `latex` that sees no read limit puts the canary in the image, so the
    // assertion above can see a leak.
    assert_eq!(canary_reaches_image(Sees::Neither), [true, true]);
}

#[cfg(unix)]
#[test]
fn the_read_limit_holds_with_either_layer_alone() {
    // A launcher may drop the command line, and the environment form may be overridden: each
    // layer on its own must still contain the run.
    for sees in [Sees::EnvOnly, Sees::ArgvOnly] {
        assert_eq!(canary_reaches_image(sees), [false, false], "{sees:?}");
    }
}

/// Characterization, not a regression test: the model's rule is kpathsea's Unix rule, so a
/// Windows drive name is not absolute to it. This is why section 19 is Unix only; if the model
/// ever learns Windows names, this inverts and the gate above can go.
#[cfg(unix)]
#[test]
fn the_model_reads_names_as_unix_paths_only() {
    let work = "/tmp/jade-latex-canary-1/jade-latex-x";
    assert!(!read_allowed(
        "p",
        "/tmp/jade-latex-canary-1/canary.tex",
        Some(work)
    ));
    assert!(!read_allowed("p", "../canary.tex", Some(work)));
    assert!(read_allowed(
        "p",
        r"C:\Temp\jade-latex-canary-1\canary.tex",
        Some(work)
    ));
}

/// `ProcessRenderer::new` takes the gate from the host, with no test override: on Windows it
/// refuses before the probe; elsewhere the same toolchain renders. Runs on every CI host, so the
/// Windows lane proves the production default still refuses there.
#[test]
fn the_host_os_sets_the_gate() {
    let base = std::env::temp_dir().join(format!("jade-latex-host-{}", unique()));
    std::fs::create_dir_all(&base).unwrap();
    let r = ProcessRenderer::new(FakeRunner::with_toolchain(), base.clone());
    let result = r.render("x", false);
    if cfg!(windows) {
        let err = result.unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Conflict);
        assert_eq!(reason(&err), Some("latexToolchainUnsupportedOs"));
        assert!(r.runner().calls.borrow().is_empty());
        assert!(r.runner().version_specs.borrow().is_empty(), "no probe");
    } else {
        assert!(result.is_ok(), "{result:?}");
        assert!(!r.runner().version_specs.borrow().is_empty(), "probed");
    }
    let _ = std::fs::remove_dir_all(base);
}

// ---- the real runner, with /bin/sh only (no TeX needed) ----

#[cfg(unix)]
#[test]
fn os_runner_reads_a_real_childs_exit_through_the_group_leader() {
    let dir = std::env::temp_dir().join(format!("jade-latex-sh-{}", unique()));
    std::fs::create_dir_all(&dir).unwrap();
    let never = || false;
    let runner = OsRunner {
        excluded: Vec::new(),
        cancelled: &never,
    };
    let sh = |script: &str| RunSpec {
        program: PathBuf::from("/bin/sh"),
        args: vec!["-c".to_owned(), script.to_owned()],
        dir: dir.clone(),
        env: Vec::new(),
        timeout: Duration::from_secs(20),
        max_dir_bytes: 1 << 20,
    };
    assert!(runner.run(&sh("exit 0")).is_ok());
    for script in ["exit 3", "kill -KILL $$"] {
        let err = runner.run(&sh(script)).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::Io, "{script}");
        assert!(
            err.message.contains("program failed"),
            "{script}: {}",
            err.message
        );
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// The real [`OsRunner`] running `/bin/sh` stand-ins for the toolchain, found in `bin`. Each
/// stand-in is a script that `/bin/sh` reads (`/bin/sh <script> args...`), never executed itself:
/// executing a file this process has just written can fail with ETXTBSY while another test thread
/// forks with the write handle still open.
#[cfg(unix)]
struct StandIns<'a> {
    os: OsRunner<'a>,
    bin: PathBuf,
}

#[cfg(unix)]
fn through_sh(spec: &RunSpec) -> RunSpec {
    let mut args = vec![spec.program.to_string_lossy().into_owned()];
    args.extend(spec.args.iter().cloned());
    RunSpec {
        program: PathBuf::from("/bin/sh"),
        args,
        ..spec.clone()
    }
}

#[cfg(unix)]
impl ProgramRunner for StandIns<'_> {
    fn find(&self, name: &str) -> Option<PathBuf> {
        Some(self.bin.join(name))
    }
    fn search_path(&self) -> Vec<PathBuf> {
        vec![self.bin.clone()]
    }
    fn version_text(&self, spec: &RunSpec) -> Result<String> {
        self.os.version_text(&through_sh(spec))
    }
    fn run(&self, spec: &RunSpec) -> Result<()> {
        self.os.run(&through_sh(spec))
    }
}

/// The [`KpathseaModel`] rule as a POSIX `/bin/sh` script (shell builtins only: the child's
/// `PATH` holds nothing else; CI's `/bin/sh` is dash, so no bash features). `sees` picks which
/// layer's setting the script reads. As in kpathsea, an empty value counts as unset and the
/// command line is read last, so `-cnf-line` beats the environment. The release, dot-part and
/// expansion rules are tested in the Rust model only.
#[cfg(unix)]
fn latex_stand_in(sees: Sees) -> String {
    const PROBE: &str = "#!/bin/sh\n[ \"$1\" = --version ] && \
        { printf 'pdfTeX 3.141592653-2.6-1.40.26 (TeX Live 2024)\\n'; exit 0; }\nc=a\n";
    const ARGV: &str = "for a in \"$@\"; do case $a in -cnf-line=openin_any=*) \
        c=${a#-cnf-line=openin_any=};; esac; done\n[ -n \"$c\" ] || c=a\n";
    const ENV: &str = "[ -n \"${openin_any-}\" ] && c=$openin_any\n";
    const RULE: &str = r#"read -r t < tmp.tex; n=${t#?input?}; n=${n%?}; ok=1
case $c in a*|y*|1*) ;; *) case ${n##*/} in .tex) ;; .*) ok=0;; esac
  case $c in r*|n*|0*) ;; *) case $n in "$TEXMFOUTPUT"/*) ;; /*) ok=0;; esac
    case /$n/ in */../*) ok=0;; esac;; esac;; esac
{ printf DVI; [ $ok = 1 ] && while IFS= read -r l || [ -n "$l" ]; do printf '%s' "$l"; done < "$n"; } > tmp.dvi
exit 0
"#;
    let argv = matches!(sees, Sees::Both | Sees::ArgvOnly);
    let env = matches!(sees, Sees::Both | Sees::EnvOnly);
    // The command line is read last, so it wins, as in the model.
    [
        PROBE,
        if env { ENV } else { "" },
        if argv { ARGV } else { "" },
        RULE,
    ]
    .concat()
}

#[cfg(unix)]
#[test]
fn a_real_child_gets_the_read_limit_through_both_layers() {
    use std::os::unix::fs::PermissionsExt;
    let never = || false;
    for (sees, leaks) in [
        (Sees::Both, false),
        (Sees::EnvOnly, false),
        (Sees::ArgvOnly, false),
        (Sees::Neither, true),
    ] {
        let root = std::env::temp_dir().join(format!("jade-latex-real-{}", unique()));
        let (bin, base) = (root.join("bin"), root.join("work"));
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&base).unwrap();
        let dvipng = "#!/bin/sh\n{ printf '\\211PNG\\r\\n\\032\\n'; while IFS= read -r l || [ -n \"$l\" ]; do \
                      printf '%s' \"$l\"; done < tmp.dvi; } > tmp.png\n";
        for (name, script) in [
            ("latex", latex_stand_in(sees)),
            ("dvipng", dvipng.to_owned()),
        ] {
            std::fs::write(bin.join(name), script).unwrap();
            // Read by `/bin/sh`, never executed itself (see `StandIns`).
            std::fs::set_permissions(bin.join(name), std::fs::Permissions::from_mode(0o600))
                .unwrap();
        }
        let secret = format!("CANARY-{}", unique());
        std::fs::write(base.join("canary.tex"), format!("{secret}\n")).unwrap();
        let os = OsRunner {
            excluded: Vec::new(),
            cancelled: &never,
        };
        let r = ProcessRenderer::new(StandIns { os, bin }, base.clone()).for_os(false);
        for tex in canary_documents(&base) {
            let image = r.render(&tex, false).unwrap();
            let leaked = image.windows(secret.len()).any(|w| w == secret.as_bytes());
            assert_eq!(leaked, leaks, "{sees:?} {tex}");
        }
        let _ = std::fs::remove_dir_all(root);
    }
}
