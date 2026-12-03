//! **Process-spawning code** (P12.04, hardened in LATEX-GEN-a). The only place Jade runs external
//! programs for LaTeX.
//!
//! The seam is [`ProgramRunner`] ("find a fixed program" and "run it with these limits");
//! [`ProcessRenderer`] owns everything else (argument lists, the private work folder, the
//! environment, size caps) so those rules are tested with a fake runner and no real program.
//!
//! This module is the boundary. The text filter in `super` is only a first filter (TeX can build
//! any command name without writing it); what stands between a shared deck and the TeX run is
//! the containment here. **Every statement below about TeX's own behaviour is from memory and
//! unverified: no TeX program was run when this was written** (manual check M1 settles it).
//!
//! Containment rules:
//! - **Fail closed by construction.** No code path spawns `latex` without a [`Recipe`], and a
//!   `Recipe` exists only for a recognised pdfTeX-based TeX Live whose release is inside the
//!   checked range, [`MIN_TEXLIVE_YEAR`] to [`MAX_TEXLIVE_YEAR`], on a non-Windows system. MiKTeX,
//!   an unknown or failed probe, an old release, a release newer than the checked range and every
//!   Windows system are refused with a typed `Conflict` (`details.reason`) and spawn nothing but
//!   the one `latex --version` probe (on Windows not even that). The recipe is bound to the
//!   program that was probed: that path, and no later lookup, is what runs.
//! - Only the fixed programs `latex`, `dvipng` and `dvisvgm`, found on the accepted `PATH`
//!   entries ([`accepted_path_entries`]), with fixed arguments. No shell is involved, so field
//!   text can never become a command line; the `.tex` source goes through a file.
//! - The environment is cleared and rebuilt from a per-OS allowlist ([`build_env`]); the
//!   children get the same filtered `PATH` that `find` uses, so helpers are not found in the
//!   work folder, the working directory, the media folder or a world-writable folder.
//! - What TeX Live's own restriction gives, per release (researcher's reading of public
//!   documentation, UNVERIFIED here). **Releases 2024 to 2025:** file reads and writes are
//!   restricted (`openin_any=p`, `openout_any=p`) and shell escape is off (`shell_escape=f`),
//!   given twice, in the environment and on the command line (`-cnf-line=...`,
//!   `-no-shell-escape`), see [`TEXLIVE_LATEX_ARGS`]. **From 2026 on:** the read restriction has
//!   no effect (`openin_any` is ignored), so reads are not confined. That is why those releases
//!   are refused (owner decision A-LATEX-TL-NEW) until LATEX-SANDBOX gives an OS-level file
//!   sandbox. **Before 2024:** refused, because their read restriction is not known to hold for
//!   every name (see [`MIN_TEXLIVE_YEAR`]).
//! - The converters are given argument lists that keep specials away from Ghostscript and turn
//!   off font generation ([`DVIPNG_ARGS`], [`DVISVGM_ARGS`]). Converter inputs named by the
//!   document are not yet confined; tracked by LATEX-SANDBOX.
//! - Every render uses a fresh, unpredictably named folder, mode 0700 on Unix. On Windows the
//!   folder inherits the ACL of the per-user temp directory, but Windows is refused anyway for
//!   now. It is removed on every exit path.
//! - The whole process tree dies on timeout, size cap or cancel (a process group on Unix), and
//!   stragglers are killed after a normal exit.
//! - Each program has a wall-clock limit and a cap on the bytes it may write. The result is
//!   checked by [`validated_output`] before it is trusted.
//!
//! The wall-clock limit uses `Instant`: it is an OS-process timeout, not a business timestamp.

use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::hash::{BuildHasher, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, OnceLock};
use std::time::{Duration, Instant};

use regex::Regex;
use serde_json::json;

use super::LatexRenderer;
use crate::error::{AppError, AppErrorKind, Result};
use crate::text::regex;

/// Per-program wall-clock limit.
pub(crate) const PROGRAM_TIMEOUT: Duration = Duration::from_secs(30);
/// Overall limit for one generation job; the rest is skipped and reported.
pub(crate) const JOB_TIME_CAP: Duration = Duration::from_secs(10 * 60);
/// Largest `.tex` document handed to `latex`.
pub(crate) const MAX_TEX_BYTES: usize = 64 * 1024;
/// Largest image accepted into the media folder.
pub(crate) const MAX_OUTPUT_BYTES: u64 = 5 * 1024 * 1024;
/// A program is killed when its work folder grows past this (logs, aux files, runaway output).
pub(crate) const MAX_DIR_BYTES: u64 = 20 * 1024 * 1024;

/// Limit for the `latex --version` probe.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// Only this much of the probe's output is read.
const PROBE_READ_BYTES: u64 = 4096;
/// Oldest TeX Live release a recipe exists for. LOAD-BEARING, for two reasons (source: the
/// security researcher's reading of the TeX Live sources, UNVERIFIED here: manual check M1):
/// - `-cnf-line` arrived in TeX Live 2020 (web2c NEWS "New cross-engine option -cnf-line=STR",
///   kpathsea 6.3.2), and pdfTeX does not stop on an option it does not know (see
///   [`TEXLIVE_LATEX_ARGS`]). Before 2020 the three `-cnf-line` arguments would be silently
///   ignored and only the environment would remain.
/// - Releases before 2024 are refused because their read restriction is not known to hold for
///   every name a document can give. The guarantee starts with the 2024 release.
pub(crate) const MIN_TEXLIVE_YEAR: u32 = 2024;
/// Newest TeX Live release a recipe exists for: the newest one the recipe was written against.
/// The read restriction (`openin_any=p`) has no effect from the 2026 release on (kpathsea 6.4.2
/// NEWS: the setting "no longer has any effect; any filename is always considered ok for
/// reading"; source: the same researcher, UNVERIFIED here), so on 2026 and later reads are not
/// confined. Owner decision A-LATEX-TL-NEW: refuse every newer
/// release, not just 2026, until the OS-level file sandbox exists (step LATEX-SANDBOX), which is
/// what lifts this bound. Raise it only after someone has checked the new release's behaviour.
pub(crate) const MAX_TEXLIVE_YEAR: u32 = 2025;

/// The TeX Live `latex` argument list. Option names and behaviours are from the security
/// researcher's reading of public documentation (pdftex-help.txt, web2c NEWS, kpathsea sources),
/// UNVERIFIED here: no TeX program was run. In order: the same limits the environment carries, as
/// `-cnf-line` entries (single-dash, parsed before the program name is set); `-no-shell-escape`;
/// `-no-parse-first-line` (line 1 of `tmp.tex` is the note type's header, which is deck data, and
/// a `%&name` first line would otherwise select a format file); `-no-mktex=tex|tfm|pk` (no
/// on-the-fly file generation); then Anki's `-interaction=nonstopmode` and the file.
///
/// **An unknown option does NOT stop pdfTeX**: its option parser skips it (texmfmp.c
/// `parse_options`: `if (g == '?') { /* Unknown option. */ continue; }`). What protects is the
/// year floor: `-cnf-line` exists from TeX Live 2020, which is one reason [`MIN_TEXLIVE_YEAR`] is
/// load-bearing and a test pins it. The risk that matters is an option that is accepted but
/// ineffective, or silently skipped: manual check M1.
///
/// Two layers on purpose. Precedence in kpathsea (variable.c): the environment variable
/// `VAR.progname`, then `VAR_progname`, then `VAR`, and only then `texmf.cnf`. `-cnf-line` sets
/// the environment forms, so a line in the user's own `texmf.cnf` cannot win over it; the
/// environment variables below cover a launcher that drops the command line.
///
/// Cost of `-no-mktex=*` with `MKTEXPK`, `MKTEXTFM` and `MKTEXMF` set to 0 in [`build_env`]: a
/// font with no pre-built metrics or bitmaps is not generated on the fly, so it will not render.
///
/// MiKTeX has `--disable-installer`, `--disable-write18` and persistent `[Core]` settings
/// (AllowUnsafeInputFiles/OutputFiles, spelling unsure) set through `initexmf`: UNVERIFIED,
/// deliberately not used, because Jade must not edit the user's MiKTeX configuration.
const TEXLIVE_LATEX_ARGS: &[&str] = &[
    "-cnf-line=openin_any=p",
    "-cnf-line=openout_any=p",
    "-cnf-line=shell_escape=f",
    "-no-shell-escape",
    "-no-parse-first-line",
    "-no-mktex=tex",
    "-no-mktex=tfm",
    "-no-mktex=pk",
    "-interaction=nonstopmode",
    "tmp.tex",
];
/// The `dvipng` argument list (names from the security researcher's reading of the dvipng
/// sources, UNVERIFIED here). `--strict` has no effect: dvipng sets a flag for it that nothing
/// reads, and an unknown option only prints a warning, so a misspelt or removed option is
/// silently ignored (manual check M1 runs a misspelt one). It stays only so the argument list
/// is unchanged; nothing relies on it. `--nogs` (no Ghostscript) and `--norawps` (no raw
/// PostScript) keep the document's specials away from Ghostscript, and `-M` stops PK font
/// generation (no `mktexpk`).
///
/// Converter inputs named by the document are not yet confined; tracked by LATEX-SANDBOX.
const DVIPNG_ARGS: &[&str] = &[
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
    "tmp.png",
];
/// The `dvisvgm` argument list (names from the same researcher's reading of the dvisvgm manual,
/// UNVERIFIED here; long options with a value need `=`). Only the colour and papersize special
/// handlers stay on: `ps`, `pdf`, `dvisvgm`, `html`, `em` and `tpic` are off, so no special
/// reaches Ghostscript and the SVG holds only what the converter draws. `--no-mktexmf` stops
/// font generation. Whether an unknown handler name is ignored silently is not known: M1 checks
/// the list.
const DVISVGM_ARGS: &[&str] = &[
    "--no-specials=ps,pdf,dvisvgm,html,em,tpic",
    "--no-mktexmf",
    "--no-fonts",
    "--exact",
    "-Z",
    "2",
    "tmp.dvi",
    "-o",
    "tmp.svg",
];

/// Host variables passed through, per OS. Everything else is dropped.
const UNIX_HOST_VARS: &[&str] = &["PATH", "HOME"];
const WINDOWS_HOST_VARS: &[&str] = &[
    "PATH",
    "SystemRoot",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
];

/// One program run.
#[derive(Debug, Clone)]
pub(crate) struct RunSpec {
    pub(crate) program: PathBuf,
    pub(crate) args: Vec<String>,
    pub(crate) dir: PathBuf,
    /// The complete environment (the host's is cleared).
    pub(crate) env: Vec<(OsString, OsString)>,
    pub(crate) timeout: Duration,
    pub(crate) max_dir_bytes: u64,
}

/// The seam to the operating system: locate a fixed program and run it under limits.
pub(crate) trait ProgramRunner {
    /// `name` on the accepted `PATH` entries, without spawning anything.
    fn find(&self, name: &str) -> Option<PathBuf>;
    /// The `PATH` entries a program may be found in (and the children get): see
    /// [`accepted_path_entries`]. `find` and the child's `PATH` use the same list.
    fn search_path(&self) -> Vec<PathBuf>;
    /// Runs `spec` to completion. A non-zero exit, a timeout, a cancel and a runaway work folder
    /// are errors.
    fn run(&self, spec: &RunSpec) -> Result<()>;
    /// Runs `spec` (`latex --version`) and returns the first [`PROBE_READ_BYTES`] of its
    /// standard output.
    fn version_text(&self, spec: &RunSpec) -> Result<String>;
    /// The host's value of the environment variable `name`, for the allowlist in [`build_env`]
    /// (`PATH` is not asked: the child's `PATH` comes from [`Self::search_path`]). The real
    /// runner reads the process environment; a test runner can give a fixed host.
    fn host_var(&self, name: &str) -> Option<OsString> {
        std::env::var_os(name)
    }
}

/// A running child, as far as the supervision loop cares.
pub(crate) trait Supervised {
    /// `Some(success)` once the child has exited.
    fn try_finish(&mut self) -> std::io::Result<Option<bool>>;
    /// Kills the child and everything it started (the whole process tree) and waits for it.
    /// After a `try_finish` that found the child is no longer ours it only waits: the process id
    /// may name another process.
    fn kill(&mut self);
    /// After a normal exit: kills stragglers the child left behind (a daemonised `gs` or
    /// `mktexpk`).
    fn reap(&mut self);
}

/// Waits for `child`, killing its whole tree on timeout, cancel, error, or when its work folder
/// outgrows `max_dir_bytes`; after a normal exit it reaps stragglers. Time, folder size,
/// cancellation and sleeping are injected so the loop is tested without a process.
pub(crate) fn supervise(
    child: &mut dyn Supervised,
    timeout: Duration,
    max_dir_bytes: u64,
    elapsed: &dyn Fn() -> Duration,
    dir_bytes: &dyn Fn() -> u64,
    cancelled: &dyn Fn() -> bool,
    pause: &dyn Fn(),
) -> Result<()> {
    loop {
        match child.try_finish() {
            Err(e) => {
                child.kill();
                return Err(AppError::io(format!("waiting for a LaTeX program: {e}")));
            }
            Ok(Some(success)) => {
                child.reap();
                return if success {
                    Ok(())
                } else {
                    Err(AppError::io(
                        "a LaTeX program failed; check the LaTeX source and header",
                    ))
                };
            }
            Ok(None) => {}
        }
        if cancelled() {
            child.kill();
            return Err(AppError::interrupted());
        }
        if elapsed() > timeout {
            child.kill();
            return Err(AppError::io(format!(
                "a LaTeX program timed out after {}s",
                timeout.as_secs()
            )));
        }
        if dir_bytes() > max_dir_bytes {
            child.kill();
            return Err(AppError::io("a LaTeX program wrote too much output"));
        }
        pause();
    }
}

/// Which TeX the `latex` on `PATH` is, from its `--version` text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Distribution {
    TexLive { year: u32 },
    Miktex,
    Unknown,
}

static TEXLIVE_YEAR: LazyLock<Regex> = LazyLock::new(|| regex(r"\(TeX Live (\d{4})"));

/// Classifies `latex --version` output (UNVERIFIED, from memory: TeX Live prints
/// `pdfTeX ... (TeX Live 2024)` or `(TeX Live 2022/Debian)` on its first line, MiKTeX prints its
/// own name). MiKTeX is checked first, so text that mentions both is MiKTeX.
///
/// The engine must be named: the first non-empty line has to start with `pdfTeX` and carry the
/// year, and the text must not mention LuaTeX anywhere. A LuaTeX-based `latex` prints a TeX Live
/// year too, and LuaTeX before 1.17.0 has two known holes (CVE-2023-32700, shell commands despite
/// restrictions; CVE-2023-32668, sockets on by default). Source of that fact: the security
/// researcher's reading of public documentation, unverified here. Anything else is unknown.
pub(crate) fn classify_distribution(version_text: &str) -> Distribution {
    let lower = version_text.to_ascii_lowercase();
    if lower.contains("miktex") {
        return Distribution::Miktex;
    }
    if lower.contains("luatex") || lower.contains("luahbtex") {
        return Distribution::Unknown;
    }
    let first = version_text
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or_default();
    if !first.trim_start().starts_with("pdfTeX") {
        return Distribution::Unknown;
    }
    TEXLIVE_YEAR
        .captures(first)
        .and_then(|c| c[1].parse().ok())
        .map_or(Distribution::Unknown, |year| Distribution::TexLive { year })
}

/// Reasons for `details.reason` of a toolchain refusal; the UI maps them to its own text.
const REASON_MIKTEX: &str = "latexToolchainMiktex";
const REASON_UNKNOWN: &str = "latexToolchainUnknown";
const REASON_PROBE_FAILED: &str = "latexToolchainProbeFailed";
const REASON_TOO_OLD: &str = "latexToolchainTooOld";
const REASON_TOO_NEW: &str = "latexToolchainTooNew";
const REASON_UNSUPPORTED_OS: &str = "latexToolchainUnsupportedOs";

/// A typed refusal: `Conflict` with `details.reason`. No card content, ever (ADR-0010).
fn refusal(reason: &str, message: &str) -> AppError {
    AppError::conflict(message).with_details(json!({ "reason": reason }))
}

fn unknown_toolchain() -> AppError {
    refusal(
        REASON_UNKNOWN,
        "the LaTeX toolchain could not be recognised as a supported TeX Live, so nothing was run",
    )
}

/// The proof that containment is known for the installed TeX. A `latex` run cannot be built
/// without one, and it has no public constructor: it comes only out of [`Recipe::for_distribution`].
#[derive(Debug)]
pub(crate) struct Recipe {
    latex_args: &'static [&'static str],
}

impl Recipe {
    /// The recipe for `distribution`, or the typed refusal. Only a TeX Live from
    /// [`MIN_TEXLIVE_YEAR`] to [`MAX_TEXLIVE_YEAR`] on a non-Windows system has one: a Windows
    /// system has no kill-tree for the TeX run yet (LATEX-WINDOWS), MiKTeX's containment cannot be
    /// shown, and a release newer than the checked range is not known to be contained.
    pub(crate) fn for_distribution(distribution: &Distribution, windows: bool) -> Result<Self> {
        if windows {
            return Err(refusal(
                REASON_UNSUPPORTED_OS,
                "LaTeX image generation is not supported on this operating system yet",
            ));
        }
        match distribution {
            Distribution::TexLive { year }
                if (MIN_TEXLIVE_YEAR..=MAX_TEXLIVE_YEAR).contains(year) =>
            {
                Ok(Self {
                    latex_args: TEXLIVE_LATEX_ARGS,
                })
            }
            Distribution::TexLive { year } if *year < MIN_TEXLIVE_YEAR => Err(AppError::conflict(
                "this TeX Live release is too old to run LaTeX image generation safely",
            )
            .with_details(json!({ "reason": REASON_TOO_OLD, "year": year }))),
            Distribution::TexLive { year } => Err(AppError::conflict(
                "this TeX Live release is newer than the ones LaTeX image generation was \
                 checked against, so nothing was run",
            )
            .with_details(json!({ "reason": REASON_TOO_NEW, "year": year }))),
            Distribution::Miktex => Err(refusal(
                REASON_MIKTEX,
                "LaTeX image generation does not support MiKTeX yet, so nothing was run",
            )),
            Distribution::Unknown => Err(unknown_toolchain()),
        }
    }

    /// The `latex` argument list.
    pub(crate) fn latex_args(&self) -> Vec<String> {
        self.latex_args.iter().map(|a| (*a).to_owned()).collect()
    }
}

/// Whether `path` is absolute under the rules of the target OS (`windows`), not the host's: a
/// drive letter with a separator, or a UNC / extended prefix on Windows; a leading `/` elsewhere.
fn is_absolute_for(windows: bool, path: &str) -> bool {
    if !windows {
        return path.starts_with('/');
    }
    let drive = matches!(path.as_bytes(), [d, b':', b'\\' | b'/', ..] if d.is_ascii_alphabetic());
    drive || path.starts_with("\\\\")
}

/// The environment for a LaTeX program: the allowlisted host variables, TeX's file-access limits
/// (the recipe relies on them for releases 2024 to 2025 only, see the module doc), no
/// on-the-fly font generation, and the work folder as the only writable place. `host` looks up
/// host variables.
///
/// The user's TeX location variables pass through narrowly: `TEXINPUTS` keeps the work folder
/// first and appends only the user's absolute entries (so `openin_any=p` does not restrict the
/// user's own declared directories, on purpose), and `TEXMFHOME` passes if absolute. `TEXMFCNF`
/// is never passed: it would let the environment replace `texmf.cnf`.
pub(crate) fn build_env(
    windows: bool,
    workdir: &Path,
    host: &dyn Fn(&str) -> Option<OsString>,
) -> Vec<(OsString, OsString)> {
    let allow = if windows {
        WINDOWS_HOST_VARS
    } else {
        UNIX_HOST_VARS
    };
    let mut env: Vec<(OsString, OsString)> = allow
        .iter()
        .filter_map(|name| host(name).map(|v| (OsString::from(*name), v)))
        .collect();
    let work = workdir.as_os_str();
    let temp_vars: &[&str] = if windows {
        &["TEMP", "TMP"]
    } else {
        &["TMPDIR"]
    };
    for name in temp_vars {
        env.push((OsString::from(*name), work.to_owned()));
    }
    // Work folder first; the trailing separator keeps TeX's default search path.
    let sep = if windows { ";" } else { ":" };
    let mut texinputs = work.to_owned();
    texinputs.push(sep);
    if let Some(user) = host("TEXINPUTS") {
        // Split and judged by the flag's rules, not the host's, so the result is the same on every
        // machine. A value that is not valid UTF-8 is dropped whole (it fails closed).
        for entry in user
            .to_str()
            .into_iter()
            .flat_map(|v| v.split(sep))
            .filter(|e| is_absolute_for(windows, e))
        {
            texinputs.push(entry);
            texinputs.push(sep);
        }
    }
    env.push((OsString::from("TEXINPUTS"), texinputs));
    if let Some(home) = host("TEXMFHOME")
        && home.to_str().is_some_and(|h| is_absolute_for(windows, h))
    {
        env.push((OsString::from("TEXMFHOME"), home));
    }
    env.push((OsString::from("TEXMFOUTPUT"), work.to_owned()));
    env.push((OsString::from("openout_any"), OsString::from("p")));
    env.push((OsString::from("openin_any"), OsString::from("p")));
    env.push((OsString::from("shell_escape"), OsString::from("f")));
    // No on-the-fly font generation: kpathsea enables it only for a value starting with 1
    // (tex-file.c; researcher's reading, UNVERIFIED here). The converters honour these too.
    for name in ["MKTEXPK", "MKTEXTFM", "MKTEXMF"] {
        env.push((OsString::from(name), OsString::from("0")));
    }
    env
}

fn same_dir(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(x), Ok(y)) => x == y,
        _ => a == b,
    }
}

#[cfg(unix)]
fn world_writable(dir: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    // Unreadable metadata counts as unsafe.
    std::fs::metadata(dir).map_or(true, |m| m.permissions().mode() & 0o002 != 0)
}

#[cfg(not(unix))]
fn world_writable(_dir: &Path) -> bool {
    false
}

/// The entries of `path` a program may be found in, and the children get as their `PATH`: the
/// one rule for both. An entry is kept when it is an absolute, existing directory, is not in
/// `excluded` (the collection, media and temp folders; compared after resolving symlinks), is not
/// the current directory, is not world-writable on Unix, and has not been seen already.
pub(crate) fn accepted_path_entries(
    path: &OsStr,
    excluded: &[PathBuf],
    cwd: Option<&Path>,
) -> Vec<PathBuf> {
    let mut accepted: Vec<PathBuf> = Vec::new();
    for dir in std::env::split_paths(path) {
        if !dir.is_absolute()
            || !dir.is_dir()
            || excluded.iter().any(|e| same_dir(&dir, e))
            || cwd.is_some_and(|c| same_dir(&dir, c))
            || world_writable(&dir)
            || accepted.contains(&dir)
        {
            continue;
        }
        accepted.push(dir);
    }
    accepted
}

fn program_in_dirs(program: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    dirs.iter().find_map(|dir| {
        [dir.join(program), dir.join(format!("{program}.exe"))]
            .into_iter()
            .find(|p| p.is_file())
    })
}

/// `program` in the accepted entries of `path` ([`accepted_path_entries`]). Nothing is spawned.
/// The runner does the same through `search_path`; this form is for tests.
#[cfg(test)]
pub(crate) fn find_program_in(
    program: &str,
    path: &OsStr,
    excluded: &[PathBuf],
    cwd: Option<&Path>,
) -> Option<PathBuf> {
    program_in_dirs(program, &accepted_path_entries(path, excluded, cwd))
}

/// A budget check for one generation job: `true` once [`JOB_TIME_CAP`] has passed.
pub(crate) fn job_budget() -> impl Fn() -> bool {
    let started = Instant::now();
    move || started.elapsed() > JOB_TIME_CAP
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// A fresh work folder, removed on drop.
#[derive(Debug)]
pub(crate) struct PrivateDir(PathBuf);

impl PrivateDir {
    /// Creates `base/jade-latex-<random>` (mode 0700 on Unix), retrying on a name clash.
    pub(crate) fn create_in(base: &Path) -> Result<Self> {
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        for _ in 0..16 {
            // `RandomState` is randomly seeded per process, so names are unpredictable.
            let mut h = std::hash::RandomState::new().build_hasher();
            h.write_u32(std::process::id());
            h.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
            let dir = base.join(format!("jade-latex-{:016x}", h.finish()));
            match builder.create(&dir) {
                Ok(()) => return Ok(Self(dir)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(AppError::io(format!("creating a LaTeX work folder: {e}"))),
            }
        }
        Err(AppError::io("could not create a unique LaTeX work folder"))
    }

    pub(crate) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for PrivateDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The real [`ProgramRunner`].
pub(crate) struct OsRunner<'job> {
    /// Folders `PATH` entries must not point at (collection, media and temp folders).
    pub(crate) excluded: Vec<PathBuf>,
    /// Asked on every poll; `true` kills the run's process tree.
    pub(crate) cancelled: &'job dyn Fn() -> bool,
}

impl std::fmt::Debug for OsRunner<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OsRunner")
            .field("excluded", &self.excluded)
            .finish_non_exhaustive()
    }
}

/// The leader of a process group, as far as the tree supervision cares: the seam that lets the
/// order of "signal the group" and "reap the leader" be tested without a process.
///
/// The order matters. The group id is the leader's process id. While the leader is exited but not
/// yet reaped (a zombie) it still holds that id, so the id cannot belong to anything else and a
/// signal to the group reaches only our own tree. Once the leader is reaped the id may be reused.
/// So the exit check must not reap, the group is signalled, and only then is the leader reaped.
pub(crate) trait GroupLeader {
    /// `Some(success)` once the leader has exited, WITHOUT reaping it; `None` while it runs.
    fn exit_without_reaping(&mut self) -> Result<Option<bool>, ExitCheckError>;
    /// Sends SIGKILL to the whole group (best effort: an error only means it is already gone).
    fn signal_group(&mut self);
    /// Kills the leader itself (best effort).
    fn kill_leader(&mut self);
    /// Waits for the leader, releasing its process id.
    fn reap_leader(&mut self);
}

/// Why the exit check could not tell whether the leader has exited.
#[derive(Debug)]
pub(crate) enum ExitCheckError {
    /// The process is not our child (`ECHILD`): it may already be reaped and its id reused, so
    /// nothing may be signalled.
    NotOurChild,
    /// Any other failure. The leader is still our unreaped child, so its id is still reserved
    /// and the tree is killed, which keeps the time limit.
    Other(std::io::Error),
}

/// A [`Supervised`] child that is the leader of its own process group.
pub(crate) struct ProcessTree<L> {
    pub(crate) leader: L,
    /// The exit check found the leader is no longer our child, so its id may name another
    /// process.
    not_our_child: bool,
}

impl<L> ProcessTree<L> {
    pub(crate) fn new(leader: L) -> Self {
        Self {
            leader,
            not_our_child: false,
        }
    }
}

impl<L: GroupLeader> Supervised for ProcessTree<L> {
    fn try_finish(&mut self) -> std::io::Result<Option<bool>> {
        self.leader.exit_without_reaping().map_err(|e| match e {
            ExitCheckError::NotOurChild => {
                self.not_our_child = true;
                std::io::Error::other("the LaTeX program is no longer our child")
            }
            ExitCheckError::Other(e) => e,
        })
    }
    fn kill(&mut self) {
        // When the leader is no longer our child it may already be reaped, so its process id
        // (and group id) may name an unrelated process: signal nothing, only reap (that fails
        // fast). Otherwise the leader is unreaped and holds its id, so the tree is killed.
        if !self.not_our_child {
            self.leader.signal_group();
            self.leader.kill_leader();
        }
        self.leader.reap_leader();
    }
    fn reap(&mut self) {
        self.leader.signal_group();
        self.leader.reap_leader();
    }
}

/// The real leader: a spawned child that is its own group leader, see [`command_for`].
struct StdLeader(std::process::Child);

impl GroupLeader for StdLeader {
    #[cfg(unix)]
    fn exit_without_reaping(&mut self) -> Result<Option<bool>, ExitCheckError> {
        use rustix::io::Errno;
        use rustix::process::{Pid, WaitId, WaitIdOptions, waitid};
        let Some(pid) = i32::try_from(self.0.id()).ok().and_then(Pid::from_raw) else {
            return Err(ExitCheckError::Other(std::io::Error::other(
                "process id out of range",
            )));
        };
        // `NOWAIT` leaves the exited child waitable, so its pid stays reserved until `reap_leader`.
        let options = WaitIdOptions::EXITED | WaitIdOptions::NOWAIT | WaitIdOptions::NOHANG;
        match waitid(WaitId::Pid(pid), options) {
            Ok(None) | Err(Errno::INTR) => Ok(None),
            // Killed by a signal: no exit status, not a success.
            Ok(Some(status)) => Ok(Some(status.exit_status() == Some(0))),
            Err(Errno::CHILD) => Err(ExitCheckError::NotOurChild),
            Err(e) => Err(ExitCheckError::Other(e.into())),
        }
    }

    /// Windows is refused before any spawn (no kill-tree yet, LATEX-WINDOWS); this keeps the
    /// seam complete for the Job Object adapter. `try_wait` reaps, which is harmless without a
    /// group signal.
    #[cfg(not(unix))]
    fn exit_without_reaping(&mut self) -> Result<Option<bool>, ExitCheckError> {
        self.0
            .try_wait()
            .map(|s| s.map(|s| s.success()))
            .map_err(ExitCheckError::Other)
    }

    fn signal_group(&mut self) {
        kill_group(&self.0);
    }

    fn kill_leader(&mut self) {
        let _ = self.0.kill();
    }

    fn reap_leader(&mut self) {
        let _ = self.0.wait();
    }
}

/// Kills the child's process group (the child is its own group leader, see [`command_for`]), so
/// `mktexpk`, `gs` or an installer started by TeX die with it. A grandchild that makes its own
/// session escapes; that is a known limit. Only ever called while the leader is not yet reaped
/// (see [`GroupLeader`]), so the id is still reserved and cannot name an unrelated group.
#[cfg(unix)]
fn kill_group(child: &std::process::Child) {
    use rustix::process::{Pid, Signal, kill_process_group};
    if let Some(pid) = i32::try_from(child.id()).ok().and_then(Pid::from_raw) {
        // An error only means the group is already gone.
        let _ = kill_process_group(pid, Signal::KILL);
    }
}

/// Windows has no kill-tree yet (a Job Object needs a vetted dependency, LATEX-WINDOWS), which is
/// why nothing is spawned there: the renderer refuses before any run.
#[cfg(not(unix))]
fn kill_group(_child: &std::process::Child) {}

fn dir_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok()?.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

/// The command for `spec`: cleared environment, no stdin or stderr, its own process group on
/// Unix. `stdout` is `Stdio::null()` except for the version probe, which reads it from a file.
pub(crate) fn command_for(spec: &RunSpec, stdout: Stdio) -> Command {
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args)
        .current_dir(&spec.dir)
        .env_clear()
        .envs(spec.env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::null())
        .stdout(stdout)
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd
}

impl OsRunner<'_> {
    fn execute(&self, spec: &RunSpec, stdout: Stdio) -> Result<()> {
        // The renderer refuses before this; this keeps the runner safe on its own.
        if cfg!(windows) {
            return Err(refusal(
                REASON_UNSUPPORTED_OS,
                "LaTeX image generation is not supported on this operating system yet",
            ));
        }
        let child = command_for(spec, stdout)
            .spawn()
            .map_err(|e| AppError::io(format!("could not start a LaTeX program: {e}")))?;
        let started = Instant::now();
        supervise(
            &mut ProcessTree::new(StdLeader(child)),
            spec.timeout,
            spec.max_dir_bytes,
            &|| started.elapsed(),
            &|| dir_size(&spec.dir),
            self.cancelled,
            &|| std::thread::sleep(Duration::from_millis(20)),
        )
    }
}

impl ProgramRunner for OsRunner<'_> {
    fn find(&self, name: &str) -> Option<PathBuf> {
        program_in_dirs(name, &self.search_path())
    }

    fn search_path(&self) -> Vec<PathBuf> {
        let Some(path) = std::env::var_os("PATH") else {
            return Vec::new();
        };
        let cwd = std::env::current_dir().ok();
        accepted_path_entries(&path, &self.excluded, cwd.as_deref())
    }

    fn run(&self, spec: &RunSpec) -> Result<()> {
        self.execute(spec, Stdio::null())
    }

    fn version_text(&self, spec: &RunSpec) -> Result<String> {
        let io = |e: std::io::Error| AppError::io(format!("reading the LaTeX version: {e}"));
        // Stdout goes to a file in the private work folder; only the first bytes are read.
        let out = spec.dir.join("version.txt");
        let file = File::create(&out).map_err(io)?;
        self.execute(spec, Stdio::from(file))?;
        let mut bytes = Vec::new();
        File::open(&out)
            .and_then(|f| f.take(PROBE_READ_BYTES).read_to_end(&mut bytes))
            .map_err(io)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

fn output_error(kind: AppErrorKind, message: &str, reason: &str) -> AppError {
    AppError::new(kind, message).with_details(json!({ "reason": reason }))
}

fn output_invalid(message: &str) -> AppError {
    output_error(AppErrorKind::InvalidInput, message, "latexOutputInvalid")
}

fn output_too_large() -> AppError {
    output_error(
        AppErrorKind::InvalidInput,
        "the LaTeX output is too large",
        "latexOutputTooLarge",
    )
}

/// Reads at most `max` bytes; a reader that yields more (a file that grew after its size was
/// checked) is refused.
pub(crate) fn read_capped(reader: impl Read, max: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader
        .take(max.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| AppError::io(format!("reading the LaTeX output: {e}")))?;
    if u64::try_from(bytes.len()).is_ok_and(|n| n > max) {
        return Err(output_too_large());
    }
    Ok(bytes)
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// PNG signature, or an SVG that starts like one and has no script or foreign content. An SVG
/// shown through `<img>` is inert; this is cheap defence in depth.
fn has_signature(bytes: &[u8], svg: bool) -> bool {
    if !svg {
        return bytes.starts_with(b"\x89PNG\r\n\x1a\n");
    }
    let body = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let body = body.trim_ascii_start();
    let lower = body.to_ascii_lowercase();
    (lower.starts_with(b"<?xml") || lower.starts_with(b"<svg"))
        && contains(&lower, b"<svg")
        && !contains(&lower, b"<script")
        && !contains(&lower, b"<foreignobject")
}

/// The converter's output file, checked before it is trusted: a regular file (not a symlink),
/// non-empty, at most [`MAX_OUTPUT_BYTES`], with the right signature. Residual: a symlink swapped
/// in between the check and the open; nothing in a run can create one (no shell escape), so that
/// race is accepted.
pub(crate) fn validated_output(path: &Path, svg: bool) -> Result<Vec<u8>> {
    let io = |e: std::io::Error| AppError::io(format!("reading the LaTeX output: {e}"));
    if !std::fs::symlink_metadata(path)
        .map_err(io)?
        .file_type()
        .is_file()
    {
        return Err(output_invalid("the LaTeX output is not a regular file"));
    }
    let file = File::open(path).map_err(io)?;
    let meta = file.metadata().map_err(io)?;
    if !meta.is_file() {
        return Err(output_invalid("the LaTeX output is not a regular file"));
    }
    if meta.len() > MAX_OUTPUT_BYTES {
        return Err(output_too_large());
    }
    let bytes = read_capped(file, MAX_OUTPUT_BYTES)?;
    if bytes.is_empty() || !has_signature(&bytes, svg) {
        return Err(output_invalid("the LaTeX output is not a valid image"));
    }
    Ok(bytes)
}

/// Renders `.tex` to PNG/SVG bytes through a [`ProgramRunner`].
#[derive(Debug)]
pub(crate) struct ProcessRenderer<R> {
    runner: R,
    temp_base: PathBuf,
    windows: bool,
    /// The gate, decided once per job (the probe runs at most once) and shared by every render.
    gate: OnceLock<Result<Probed>>,
}

/// A [`Recipe`] together with the path of the `latex` program it was decided for. Every `latex`
/// run uses this path and no later lookup, so a `PATH` change after the probe cannot redirect the
/// run. It binds the path, not the file: what runs is whatever is at that path then.
#[derive(Debug)]
struct Probed {
    latex: PathBuf,
    recipe: Recipe,
}

impl<R: ProgramRunner> ProcessRenderer<R> {
    pub(crate) fn new(runner: R, temp_base: PathBuf) -> Self {
        Self {
            runner,
            temp_base,
            windows: cfg!(windows),
            gate: OnceLock::new(),
        }
    }

    #[cfg(test)]
    pub(crate) fn runner(&self) -> &R {
        &self.runner
    }

    /// Pretends to be `windows` (or not), so the OS gate is tested on any machine.
    #[cfg(test)]
    pub(crate) fn for_os(mut self, windows: bool) -> Self {
        self.windows = windows;
        self
    }

    fn converter(svg: bool) -> (&'static str, &'static [&'static str], &'static str) {
        if svg {
            ("dvisvgm", DVISVGM_ARGS, "tmp.svg")
        } else {
            ("dvipng", DVIPNG_ARGS, "tmp.png")
        }
    }

    /// The child's `PATH`: the runner's accepted entries minus the work folder and the temp base.
    /// Nothing usable left is a refusal.
    fn child_path(&self, work: &Path) -> Result<OsString> {
        let entries: Vec<PathBuf> = self
            .runner
            .search_path()
            .into_iter()
            .filter(|d| !same_dir(d, work) && !same_dir(d, &self.temp_base))
            .collect();
        if entries.is_empty() {
            return Err(unknown_toolchain());
        }
        std::env::join_paths(entries).map_err(|_| unknown_toolchain())
    }

    fn env_for(&self, work: &Path) -> Result<Vec<(OsString, OsString)>> {
        let path = self.child_path(work)?;
        Ok(build_env(self.windows, work, &|name| {
            if name == "PATH" {
                Some(path.clone())
            } else {
                self.runner.host_var(name)
            }
        }))
    }

    /// The gate. `latex` is looked up once, on the first call (a program that is not found is not
    /// cached). On Windows it then refuses before anything runs; elsewhere one `latex --version`
    /// probe of that same program (same environment, work folder and limits as a real run)
    /// decides, once per job. The result keeps the probed path.
    fn gate(&self) -> Result<&Probed> {
        if let Some(done) = self.gate.get() {
            return done.as_ref().map_err(Clone::clone);
        }
        let latex = self
            .runner
            .find("latex")
            .ok_or_else(|| AppError::not_found("latex not found"))?;
        self.gate
            .get_or_init(|| {
                if self.windows {
                    return Recipe::for_distribution(&Distribution::Unknown, true)
                        .map(|recipe| Probed { latex, recipe });
                }
                let dir = PrivateDir::create_in(&self.temp_base)?;
                let spec = RunSpec {
                    program: latex.clone(),
                    args: vec!["--version".to_owned()],
                    dir: dir.path().to_path_buf(),
                    env: self.env_for(dir.path())?,
                    timeout: PROBE_TIMEOUT,
                    max_dir_bytes: MAX_DIR_BYTES,
                };
                // A probe that did not run to the end is refused under its own reason; a cancel
                // is a cancel, not a refusal.
                let text = match self.runner.version_text(&spec) {
                    Ok(text) => text,
                    Err(err) if err.kind == AppErrorKind::Interrupted => return Err(err),
                    // The underlying error rides along, so a problem in the work folder (disk
                    // full, no permission) does not read as a toolchain problem.
                    Err(err) => {
                        return Err(AppError::conflict(
                            "the LaTeX toolchain could not be checked (`latex --version` did not \
                             run to the end), so nothing was run",
                        )
                        .with_details(json!({
                            "reason": REASON_PROBE_FAILED,
                            "causeKind": err.kind,
                            "cause": err.message,
                        })));
                    }
                };
                Recipe::for_distribution(&classify_distribution(&text), self.windows)
                    .map(|recipe| Probed { latex, recipe })
            })
            .as_ref()
            .map_err(Clone::clone)
    }
}

impl<'job> ProcessRenderer<OsRunner<'job>> {
    /// The production renderer, refusing `PATH` entries in `excluded` (and the temp folder).
    pub(crate) fn os(mut excluded: Vec<PathBuf>, cancelled: &'job dyn Fn() -> bool) -> Self {
        let temp = std::env::temp_dir();
        excluded.push(temp.clone());
        Self::new(
            OsRunner {
                excluded,
                cancelled,
            },
            temp,
        )
    }
}

impl<R: ProgramRunner> LatexRenderer for ProcessRenderer<R> {
    fn available(&self, svg: bool) -> bool {
        self.runner.find("latex").is_some() && self.runner.find(Self::converter(svg).0).is_some()
    }

    fn check_ready(&self) -> Result<()> {
        self.gate().map(|_| ())
    }

    fn render(&self, tex: &str, svg: bool) -> Result<Vec<u8>> {
        if tex.len() > MAX_TEX_BYTES {
            return Err(AppError::invalid_input("the LaTeX source is too large"));
        }
        let (conv_name, conv_args, out_name) = Self::converter(svg);
        let conv = self
            .runner
            .find(conv_name)
            .ok_or_else(|| AppError::not_found(format!("{conv_name} not found")))?;
        // No path to a `latex` run without the recipe, and only the program that was probed.
        let probed = self.gate()?;
        let dir = PrivateDir::create_in(&self.temp_base)?;
        let env = self.env_for(dir.path())?;
        let spec = |program: PathBuf, args: Vec<String>| RunSpec {
            program,
            args,
            dir: dir.path().to_path_buf(),
            env: env.clone(),
            timeout: PROGRAM_TIMEOUT,
            max_dir_bytes: MAX_DIR_BYTES,
        };
        std::fs::write(dir.path().join("tmp.tex"), tex)
            .map_err(|e| AppError::io(format!("writing the LaTeX source: {e}")))?;
        self.runner
            .run(&spec(probed.latex.clone(), probed.recipe.latex_args()))?;
        let conv_args = conv_args.iter().map(|a| (*a).to_owned()).collect();
        self.runner.run(&spec(conv, conv_args))?;
        validated_output(&dir.path().join(out_name), svg)
    }
}
