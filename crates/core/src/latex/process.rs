//! **Process-spawning code** (P12.04). The only place Athena runs external programs for LaTeX.
//!
//! Safety rules:
//! - Only the fixed programs `latex`, `dvipng` and `dvisvgm`, found on `PATH`, with fixed
//!   arguments. No shell is involved, so field text can never become a command line.
//! - `latex` runs with `-no-shell-escape` (blocks `\write18`) and `-interaction=nonstopmode`.
//! - Every program runs in a fresh private temp directory and is killed after [`TIMEOUT`].
//! - The `.tex` source has passed [`super::forbidden_command`] before it gets here.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use super::LatexRenderer;
use crate::error::{AppError, Result};

/// Per-program wall-clock limit.
const TIMEOUT: Duration = Duration::from_secs(30);

/// Anki's argument lists (latex.py), plus `-no-shell-escape`.
const LATEX_ARGS: &[&str] = &["-no-shell-escape", "-interaction=nonstopmode", "tmp.tex"];
const DVIPNG_ARGS: &[&str] = &[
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
const DVISVGM_ARGS: &[&str] = &[
    "--no-fonts",
    "--exact",
    "-Z",
    "2",
    "tmp.dvi",
    "-o",
    "tmp.svg",
];

static COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Default)]
pub(crate) struct ProcessRenderer;

/// `program` on `PATH` (no process is spawned to find it).
fn find_program(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).find_map(|dir| {
        let candidates = [dir.join(program), dir.join(format!("{program}.exe"))];
        candidates.into_iter().find(|p| p.is_file())
    })
}

fn run(program: &Path, args: &[&str], dir: &Path) -> Result<()> {
    let mut child = Command::new(program)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| AppError::io(format!("could not start {}: {e}", program.display())))?;
    let started = Instant::now();
    loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|e| AppError::io(format!("waiting for {}: {e}", program.display())))?
        {
            return if status.success() {
                Ok(())
            } else {
                Err(AppError::io(format!(
                    "{} failed ({status}); check the LaTeX source and header",
                    program.display()
                )))
            };
        }
        if started.elapsed() > TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return Err(AppError::io(format!(
                "{} timed out after {}s",
                program.display(),
                TIMEOUT.as_secs()
            )));
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

impl LatexRenderer for ProcessRenderer {
    fn available(&self, svg: bool) -> bool {
        find_program("latex").is_some()
            && find_program(if svg { "dvisvgm" } else { "dvipng" }).is_some()
    }

    fn render(&self, tex: &str, svg: bool) -> Result<Vec<u8>> {
        let latex = find_program("latex").ok_or_else(|| AppError::not_found("latex not found"))?;
        let (conv, args, out) = if svg {
            ("dvisvgm", DVISVGM_ARGS, "tmp.svg")
        } else {
            ("dvipng", DVIPNG_ARGS, "tmp.png")
        };
        let conv =
            find_program(conv).ok_or_else(|| AppError::not_found(format!("{conv} not found")))?;
        let dir = std::env::temp_dir().join(format!(
            "athena-latex-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).map_err(|e| AppError::io(e.to_string()))?;
        let result = (|| {
            std::fs::write(dir.join("tmp.tex"), tex).map_err(|e| AppError::io(e.to_string()))?;
            run(&latex, LATEX_ARGS, &dir)?;
            run(&conv, args, &dir)?;
            std::fs::read(dir.join(out)).map_err(|e| AppError::io(e.to_string()))
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    }
}
