# LATEX-GEN-a review round 1: findings and the approved fix plan (master, 2026-11-30)

Branch `agent/templates/LATEX-GEN-a` @ 2d681e56. Verdict: CHANGES_REQUESTED. The owner approved this plan in plan mode on 2026-11-30 ("/plan solve the latex issue"). Reviews behind it: mp-code-review and a security read (agent a9801a52c0549ea09) and the built-in code-review at high (a19a8203d6a5de9e6).


## Context
LATEX-GEN-a (branch `agent/templates/LATEX-GEN-a` @ 2d681e56, unmerged) lets Jade run `latex`, `dvipng` and `dvisvgm` on LaTeX that can come from a stranger's shared deck. Three reviews today (mp-code-review, a security read, the built-in code review at high) agree on one serious problem and several smaller ones.

**The serious problem.** Dangerous commands are refused by matching their names in the text. TeX can build a command without writing it (`\csname`, `^^5cinput`, `\@@input`, `\InputIfFileExists`, and a trick with `\includegraphics` that the check itself strips). On TeX Live the environment settings (`openin_any=p`, `openout_any=p`, `shell_escape=f`) still confine file access. On MiKTeX those settings are ignored, so a shared deck could typeset any user-readable file into an image that is stored and synced.

**Exposure today: none.** The branch is unmerged, generation is off by default, and no UI calls it. The goal is that it stays safe once the UI step (LATEX-GEN-UI) turns it on.

Plan mode pauses this session's background agents, and a timed measuring slot (PERF-CHECKPOINT round 2) was running when it was turned on; that slot's numbers may need a re-run.

## Approach: containment that does not depend on the text check

All work is in `crates/core/src/latex/` (`process.rs`, `mod.rs`, tests) and `app/src-tauri/src/commands/notes.rs`, on a new branch cut from the existing one. The existing seams are reused: `ProgramRunner` (find / run), `ProcessRenderer`, `supervise` with an injected child and clocks, and the three functions `plan_latex_images` / `render_latex_plan` / `store_latex_images`.

1. **Know the distribution first.** One `latex --version` call through `ProgramRunner` classifies the engine as TeX Live, MiKTeX or unknown. Each known one has a containment recipe.
2. **TeX Live recipe.** Keep the environment settings and pass the same limits on the command line (`-cnf-line=openin_any=p`, `-cnf-line=openout_any=p`, `-no-shell-escape`), which outranks any `texmf.cnf`.
3. **MiKTeX recipe.** Its own switches: shell escape off, the network package installer off, unsafe input and output files refused. The agent must show each from documentation or `--help` output present with the tools, and mark anything from memory as unverified.
4. **Fail closed.** Unknown distribution, or a recipe that cannot be shown to confine reads and writes: generation refuses with a typed error and runs nothing. The text check stays as a first filter only; comments and docs stop calling it the protection. The same file-reading commands are refused in expressions as in headers, and `\includegraphics` is no longer stripped before matching.
5. **Kill the whole tree.** On timeout, size cap or cancel: a process group on Unix (`setsid`, kill the group) and a Job Object on Windows, so `mktexpk`, `gs` or an installer cannot survive. No new dependency if the Windows API is already in the tree; otherwise a dependency request to the master.
6. **Filtered PATH for the children**, built from the same entries `find_program_in` accepts, so helpers are not found in the work folder, the cwd or the media folder.
7. **Validate the output** before it is stored: `symlink_metadata` says regular file, a PNG or SVG signature, within the size cap.
8. **Bind store to plan.** `LatexRendered` carries the planned collection's media folder; `store_latex_images` refuses when the open collection differs (a profile switch during the render) and discards the images. Store in batches so a long run is not lost on cancel.
9. **Restore what the split lost:** cancel and progress in the plan phase (it scans every note under the collection lock); no 100 % report after a cancel; no progress event for an empty plan.
10. **Smaller findings:** one error per cause with a count, not one per expression; errors as codes for the UI to translate (hard rule: i18n); `toolchain_available` becomes "unknown" when nothing was looked for (a contract change the master applies); the user's TeX location variables (`TEXINPUTS` appended after the work folder, `TEXMFHOME`) allowed through; the old entry point that holds the collection during TeX removed from non-test code.

## Order of work
1. The master writes the findings to `docs/orchestration/plans/LATEX-GEN-a-R1.md`, logs `CHANGES_REQUESTED`, and records the trade-off in `OPEN_QUESTIONS.md`.
2. A fresh `templates` agent at high effort runs a read-only plan phase first (the MiKTeX recipe needs evidence), then the build, tests first.
3. Review again: mp-code-review, code-review at high, and a second security read against the same eight questions. Merge only after all three.
4. LATEX-GEN-UI stays blocked until then. Follow-up, not in this round: LATEX-SANDBOX, an OS-level sandbox for the TeX run, which makes the distribution's own settings a second layer.

## Decision for the owner
If MiKTeX's containment cannot be shown, generation will refuse to run for MiKTeX users until LATEX-SANDBOX lands. Recommended: accept that. The feature is optional, and the alternative is a known file-disclosure path on Windows.

## Verification
- No test launches a real program; everything runs through `ProgramRunner` and `supervise` fakes.
- Per distribution: the exact argument list and environment are asserted; an unknown distribution is refused with nothing spawned.
- A corpus of the bypass forms above is shown to reach the runner only with containment in place (and is refused outright where the text filter catches it).
- Kill-tree, output validation (symlink, wrong signature, oversize), wrong-collection store, cancel during plan, and error counts each have a red-then-green test.
- `just check-fast` and the quick gate on the changed paths; the full suites run in CI at merge.
- One real render per OS is a manual check listed for the owner before LATEX-GEN-UI ships, since CI has no TeX.


---

# The agent's build plan for this round (templates a0978d673a4620f8e, phase 1, 2026-11-30)

PLAN: LATEX-GEN-a review round 1 (templates, PHASE PLAN, read-only)

Skills loaded first: m06-error-handling, codebase-design. Nothing was edited, created, built or run. No TeX program was run. I did not touch docs/orchestration/notes/templates.md (read-only phase); the notes entries are listed in section 8 for the build.

Read: plans/LATEX-GEN-a-R1.md and plans/LATEX-GEN.md with the master's answers, the branch's process.rs, mod.rs, command diff, tests and report, error.rs, the workspace manifests and Cargo.lock, and the vendored rustix 1.1.6 and windows 0.62.2 sources in ~/.cargo/registry (specific files only). Owner answers A-NAME-JADE, A-ANKI-REF, A-P16.01 and A-Q7 ("Confirmed": the error shape stays `{kind, message, details?}`, the UI translates from kind plus details) are applied.

## 0. Evidence on this machine

Verified:
- There is no TeX anywhere here.
  - `latex`, `dvipng`, `dvisvgm` and `kpsewhich` are not on PATH.
  - There is no texmf tree under /usr/share, /usr/local or /opt, and no ~/texmf, ~/.texlive* or ~/.miktex.
  - There are no TeX or kpathsea man pages (man1 has no latex, tex or kpse entries).
  - The only MiKTeX mention in the repo is the plan file itself.
- anki-ref has only `rslib/`. There is no pylib, so Anki's Python (latex.py) arguments cannot be checked here either.

**Consequence: every TeX Live and MiKTeX fact in this plan is "from memory, unverified".** The facts I could verify at a path are about Rust and the tree, and they are labelled where used.

## 1. The recipes

### TeX Live (all from memory, unverified)

Argv for `latex`, in this order, with the cnf lines first:
```
-cnf-line=openin_any=p -cnf-line=openout_any=p -cnf-line=shell_escape=f
-no-shell-escape -interaction=nonstopmode tmp.tex
```
- Spelling: single-dash kpathsea options, `-cnf-line=NAME=VALUE`, one per setting. Placing them first is my choice. As I recall, web2c parses `-cnf-line` before `kpse_set_program_name`.
- The environment stays as built by `build_env`: `openin_any=p`, `openout_any=p`, `shell_escape=f`, `TEXMFOUTPUT=<work>`, `TEXINPUTS=<work><sep>`.
- Two layers is intentional. As I recall, kpathsea looks up the environment variable before the cnf table, and `-cnf-line` entries sit in the cnf table. So the environment is the stronger layer, and the command line protects against a launcher that drops the environment.
- A progname-specific line in the user's own texmf.cnf (`openin_any.latex=a`) could still win in kpathsea's lookup order. I do not defend that: it needs write access to the user's TeX configuration, which a deck does not have. I will note it in the code comment.
- Fails closed by construction. As I recall, an option the engine does not know makes pdfTeX exit non-zero, so nothing renders. The risk that matters is an option that is accepted but ineffective. That is manual check M1 (section 8).
- Not passed, because I cannot show they exist:
  - `-no-mktex=pk`
  - `-no-parse-first-line`
  - a `kpsewhich -var-value` probe. It would add a fourth fixed program to prove only that kpathsea parsed the flag.
- `p` semantics, from memory of texmf.cnf's comments: no absolute paths outside the TeX trees and TEXMFOUTPUT, no `..`, no dot-files. Files found through the search path (the TeX tree, the work folder, the user's TEXINPUTS directories) stay readable.
- Windows TeX Live is the same recipe, because it is chosen by distribution, not by OS.

### MiKTeX (from memory, unverified): not implemented, fails closed

As I recall, MiKTeX has `--disable-installer`, `--disable-write18` / `-no-shell-escape`, and `[Core]` configuration values (AllowUnsafeInputFiles and AllowUnsafeOutputFiles, spelling unsure) that are persistent settings set through `initexmf`, not per-run switches. I cannot show any of it, and I do not want Jade editing the user's MiKTeX configuration. So:
- Recipe for MiKTeX: none. It refuses with the typed error below, and nothing is spawned.
- A MiKTeX recipe becomes a later step after someone checks it on a real MiKTeX. LATEX-SANDBOX is the other route.
- I will keep the candidate switches above in a code comment marked "unverified, deliberately not used".

## 2. Recognising the distribution, and the typed refusal

Method: one `latex --version` per job, run through the runner seam.
- It runs with the same env, work folder, limits and process group as a real run, with a 5 s timeout.
- stdout goes to a file in a private work folder. Only the first 4 KiB is read, lossy UTF-8.
- It is cached in a `OnceLock` on the renderer, shared by the batches of one job, so there is no repeat probe.
- Seam: a new `ProgramRunner::version_text(&self, spec) -> Result<String>`. The real one is run plus read-file. The fake returns canned text and records it separately from `calls`, so the existing `names == ["latex","dvipng"]` assertion stays untouched.

Classification, as a pure function `classify_distribution(&str) -> Distribution`:
- Text contains `MiKTeX` (checked first, so output mentioning both is MiKTeX): `Distribution::Miktex`.
- Otherwise it matches `\(TeX Live (\d{4})` (this also covers `(TeX Live 2022/Debian)`): `TexLive{year}`. A year below `MIN_TEXLIVE_YEAR = 2020` counts as too old. The 2020 floor is a guess, so it is a named const marked "unverified"; a wrong floor only refuses more.
- Everything else is unknown: empty output, non-zero exit, timeout, a different engine, or a `latex` that is not TeX.

Recipe gate: `Recipe::for_distribution(d) -> Result<Recipe, LatexRefusal>`.
- `ProcessRenderer::render` obtains the `Recipe` before it builds the latex argv, and the argv builder takes `&Recipe`. There is no path to a latex spawn without one, so the gate is structural.
- A lazy `LatexRenderer::check_ready()` has a default `Ok(())`, so the old fakes are unchanged. It surfaces a refusal as a whole-job error, instead of one error per expression.
- A job with nothing to render never probes, as before.

Typed error: no new `AppErrorKind`. That enum is the master's contract file (error.rs), and A-Q7 fixes the shape. I will reuse `AppErrorKind::Conflict` with the codes in `details`, following the repo's convention (`{"reason": ...}` in storage/colpkg; `{"code": ...}` in the template parser):
```
AppError{ kind: Conflict, message: "<English dev text>",
          details: { "reason": "latexToolchainUnknown" | "latexToolchainMiktex" | "latexToolchainTooOld",
                     "year": 2019 /* too old only */ } }
```
- The UI maps `reason` to i18n keys of the form `latex.refusal.<reason>`.
- The kind is my judgement call, because no existing kind fits. NotFound is the alternative. If the master wants a dedicated kind, that is a CCR; I will not add one.
- No card content in the message or details (ADR-0010).

## 3. Kill the whole tree

Constraint found: the workspace has `unsafe_code = "forbid"` (Cargo.toml:22, verified). `pre_exec`/`setsid`, direct libc, and every Win32 Job Object call are unusable in this crate. The Job Object API is `pub unsafe fn` (verified at windows-0.62.2/src/Windows/Win32/System/JobObjects/mod.rs:18 and :83). So the design needs a safe-API crate.

### Unix

- Spawn with std's safe `CommandExt::process_group(0)`. The child becomes its own group leader (the group id equals the child's pid). I use this instead of `setsid` (stable since Rust 1.64, from memory); the signal reach is the same.
- A grandchild that calls `setsid` itself escapes the group. That is a known limit.
- Kill with rustix.
  - Verified at rustix-1.1.6/src/process/kill.rs:35: `pub fn kill_process_group(pid: Pid, sig: Signal) -> io::Result<()>`. It is a safe fn, not `unsafe`.
  - `Signal::KILL` is at src/signal.rs:72. `Pid::from_raw(i32) -> Option<Pid>` is at src/pid.rs:43.
  - Feature `process` is at Cargo.toml:119.
  - Licence: `Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT` (Cargo.toml:52). All of those are in deny.toml's allow list.
- rustix 1.1.6 is already in Cargo.lock (line 4010). Adding it to athena-core adds a dependency edge, not a new package.
- **Dependency request (master edits the manifest):** in `crates/core/Cargo.toml`, `[target.'cfg(unix)'.dependencies]`: `rustix = { version = "=1.1.6", default-features = false, features = ["process"] }`.
  - Why: killing a process group is not in std, and unsafe is forbidden.
  - I did not check `default-features = false` against the other features. If it does not build, drop it, because the default `std` feature is already in the tree.
- The process-group kill is a dozen lines inside `cfg(unix)`, and it is the only OS-specific code on Unix.

### Windows

- A Job Object with `KILL_ON_JOB_CLOSE`. The child is assigned to the job right after spawn, and every exit path drops or terminates the job, so a crash of the app also reaps the tree.
- The `windows` crate (0.62.2, in the tree) offers only unsafe fns, so I need a safe wrapper. I have no vendored source for the candidates, so all of this is from memory, unverified:
  - **Primary: `process-wrap`** (its `JobObject` wrapper, Apache-2.0 OR MIT as I recall). As I recall, it spawns suspended, assigns, then resumes, which closes the window where a grandchild could start before assignment.
  - **Alternative: `win32job`** (MIT as I recall). It assigns after spawn, so there is a small race window.
- **Dependency request (master verifies):** one of these two under `[target.'cfg(windows)'.dependencies]`, exact-pinned. The master checks with `cargo deny` and `cargo tree` that the licence passes and that its `windows` requirement unifies with the tree's 0.62.2 (otherwise it adds a second `windows` package). `process-wrap` could also supply the Unix group on its own, which would make the rustix request unnecessary; I can't confirm its features.
- If the Job Object assignment fails, I fail closed: kill the child and return an error.
- Fallback if no crate is approved, which I would rather not ship: `taskkill /T /F /PID` from System32, and `kill -KILL -- -<pgid>` from /bin on Unix. These are fixed system programs, they race against exit and pid reuse, and they miss orphans. I list them only so the master has the option.

### Seam and tests (no spawn)

- `Supervised::kill()` keeps its name and is defined as "kill the whole tree". `OsChild` implements it as group kill (Unix) or job terminate (Windows), plus `Child::kill` and `wait`.
- A new `Supervised::reap()` is called after a normal exit to kill stragglers (a daemonised `gs` or `mktexpk`). It is a separate method so the existing test `finished_child_reports_status_without_kill` stays valid.
- `supervise` gains a `cancelled: &dyn Fn() -> bool` argument (checked each poll, killing the tree and returning `Interrupted`). `OsRunner` holds a `&dyn Fn() -> bool` built from the job's `JobContext`, so the `LatexRenderer` trait and the old `latex/tests.rs` are unaffected. The existing `supervise` call sites in process_tests get a mechanical extra argument.
- The `FakeChild` counts `kill` and `reap` calls. The tree-kill logic is tested through it. The real group kill and job termination (about 15 lines each) have no automated test, because that needs a real child. They are manual check M2.
- A `command_for(spec) -> Command` is factored out. Tests inspect program, args, cwd and explicit envs through std's `get_*`. `env_clear` and `process_group` are not inspectable, and that is stated in the test comment.

## 4. Points 6 to 10 as concrete changes

### 6. Filtered child PATH

- Extract `accepted_path_entries(path, excluded, cwd) -> Vec<PathBuf>`, the single rule now inside `find_program_in`: absolute, not excluded (canonicalised comparison), not the cwd.
- Additions to the rule:
  - the entry must be an existing directory;
  - on Unix, the directory must not be world-writable (`mode & 0o002`);
  - the work folder and the temp base are added to `excluded`;
  - duplicates are dropped.
- `find_program_in` and the child's PATH both use it, so they cannot drift. The child PATH is `std::env::join_paths` of the result. If the result is empty, the job fails closed with `latexToolchainUnknown`.
- It is wired without changing `build_env`'s signature: the host-lookup closure returns the filtered value for `"PATH"`. The existing `process_env_is_minimal` is untouched.

### 7. Output validation

- Order, in a function `validated_output(path, svg) -> Result<Vec<u8>>`:
  1. `symlink_metadata`: must be a regular file, not a symlink.
  2. Open it. Re-check `file.metadata()` is a file and `len <= MAX_OUTPUT_BYTES`. Read at most `MAX+1` bytes through `Read::take`, and refuse if more came back (it grew).
  3. Signature:
     - PNG is `\x89PNG\r\n\x1a\n`.
     - SVG: after an optional BOM and whitespace it starts with `<?xml` or `<svg`, and contains `<svg`. It must not contain `<script` or `<foreignObject` (case-insensitive). This is cheap defence in depth, since an `<img>` SVG is inert.
- Residual: the symlink-versus-open race. Nothing in the run can create a symlink (no shell escape), so I accept it and write it in a comment.
- Refusal reasons are codes for the issue list (section 4, item 10): `outputInvalid`, `outputTooLarge`.

### 8. Store bound to the planned collection, stored in batches

- **Identity of "the same collection":** `CollectionIdentity { collection_path, media_folder, crt }`.
  - The path comes from `Collection::paths()`.
  - `crt` comes from `Collection::creation_stamp()` (public, collection/mod.rs:204).
  - Reason: the media folder path alone is the same for a closed and reopened profile, and for a backup restored over the same path. The creation stamp changes on restore, and a profile switch changes the paths.
- **I found nothing stronger in my paths.** CollectionState has no session id, and adding one is outside my paths. If the master wants one, that is a CCR.
- Content-addressed names make a wrong-collection store low-severity pollution, not disclosure.
- The plan carries the identity. `store_latex_images` compares it and refuses with `AppError::conflict` carrying `{"reason":"latexCollectionChanged"}`, discarding the images.
- Batches: instead of changing `render_latex_plan`, the plan splits into batches of 25 (`LatexPlan::batches(n)`). Each batch carries a progress offset and the grand total, so progress stays global.
- **Deep module.** A new function `run_latex_generation(access: &dyn LatexCollectionAccess, note_ids, job) -> Result<LatexOutput>` sits in core. `LatexCollectionAccess::with(&self, f: &mut dyn FnMut(&mut Collection) -> Result<()>)` is the seam. Real adapter: `with_col_blocking`. Fake adapter: a `Mutex<Collection>` in tests. Two adapters make it a real seam.
  - It owns: plan under the lock, then per batch render with no lock and store with the lock, merge, cancel, and the identity check.
  - The command shrinks to a small adapter, and `generate_latex_in_three_phases` stays as a thin wrapper, so its existing test is unchanged.
  - Locality: the lock rules are tested once in core. The Tauri command keeps no rule.

### 9. Cancel and progress in the plan phase

- `plan_latex_images(ids, job: &JobContext)` checks `check_cancelled` every 256 notes and reports a "latex-scan" progress event. The existing tests get a mechanical `&JobContext::none()` argument.
- After a cancel, render does not report 100 %. An empty plan reports no progress event at all.
- Rejected: chunking the scan into several lock holds. The lock stays free across the render, and the scan is a SQL read plus note decoding. Cancel every 256 notes is enough.

### 10. Errors, `toolchain_available`, TeX location variables, the old entry point

- **Error shape (CCR, bindings.ts):**
```
LatexOutput { generated: u32,
              toolchain_available: Option<bool>,   // None = nothing was looked for
              errors: Vec<LatexIssue> }
LatexIssue  { code: LatexIssueCode,                // camelCase string enum
              count: u32,                          // one issue per cause, with a count
              note_ids: Vec<NoteId>,               // first <= 10 affected notes
              detail: Option<String> }             // only a fixed command name, never field text
```
- Codes: `forbiddenCommand`, `headerForbiddenCommand`, `expressionTooLarge`, `renderFailed`, `renderTimedOut`, `outputInvalid`, `outputTooLarge`, `nameConflict`, `timeLimitSkipped`. Grouping is by `(code, detail)`, in a deterministic order.
- The per-expression runner errors carry `details.reason` (`latexTimedOut`, `latexOutputTooLarge`, ...) and are mapped once by `issue_from_error`. Unknown becomes `renderFailed`.
- The `errors` field name stays, but its element type changes. Tests that read message tuples change to assert code, count, detail, and (still) that no field text appears. That is tightening, not weakening, and I will list every touched assertion in the report.
- **Contract effect:** the `LatexOutput` type in bindings.ts changes, which the master regenerates. The `notesGenerateLatex` mock in `app/src/ipc/mock/base.ts:628` (`toolchainAvailable: false, errors: []`) still type-checks. Nothing in the UI consumes the type yet. The `notes_generate_latex` doc comment stays byte-identical (the bindings test caught it last time).
- **`toolchain_available` (CCR, same change):** `None` when nothing was looked for (switch off, no LaTeX, all images present); `Some(true/false)` once looked, cached per flavour (png/svg) instead of per item.
- **TeX location variables:**
  - `TEXINPUTS` becomes `<work><sep><user TEXINPUTS entries that are absolute><sep>`. The trailing separator keeps the default tree, and relative entries are dropped.
  - `TEXMFHOME` passes through if it is an absolute path.
  - `TEXMFCNF` is deliberately not passed, because it would let the environment replace texmf.cnf.
  - Effect: `openin_any=p` does not restrict files found through a user-declared TEXINPUTS directory. Those are the user's own, and that is the point. It goes into the docs.
- **Old lock-holding entry point:** `Collection::generate_latex_images` becomes `#[cfg(test)]`. Its only non-test caller is none (the command already moved), and the old tests in tests.rs keep working. `generate_latex_images_with` is already test-only.

## 5. The text filter

All of it is a first filter, and the comment says so. Proposed wording (placed above `BAD_COMMANDS`, in `forbidden_command`, and in the module docs):

> "This check is a first filter. It catches honest mistakes and the obvious spellings. It is not a security boundary: TeX can build any command name without writing it (`\csname`, `^^5c` notation, catcode changes, `\scantokens`). The boundary is the containment in `process.rs`: a recognised distribution with a verified recipe, paranoid file access, no shell escape, a filtered PATH, a private work folder, a killed process tree, and validated output. Never rely on this list for safety."

The docs in ANKI_ANALYSIS and the module header stop calling the filter "the protection".

**`\includegraphics` stripping is removed** from `forbidden_command` and `forbidden_header_command`. The strip was a hole: in `\def\includegraphicsx`, the strip joins `\def` to `x`, so the regex `\\def[^a-zA-Z]` no longer matches, and TeX still reads a real `\def`. No stripping is needed. `\includegraphics{x}` is not matched by `\\include[^a-zA-Z]` anyway, since `g` follows. A test pins that, and `\includegraphics[width=2cm]{pic.png}` stays accepted.

Expression list after the change (refused):
- Anki's 10: `\write18 \readline \input \include \catcode \openout \write \loop \def \shipout`.
- New: `\openin`, `\read`, `\csname`, `\scantokens`, `\InputIfFileExists`, `\makeatletter`, `\@`-names (the regex `\\@+@?i?input`, which covers `\@input`, `\@@input`, `\@iinput`), and the notation `^^`.

Header and footer list after the change (refused):
- Round 0's eight: `\write18 \readline \input \include \openout \openin \write \read`.
- New: `\InputIfFileExists`, `\@input`/`\@@input`/`\@iinput`, `\scantokens`.
- Still allowed in headers: `\def`, `\loop`, `\catcode`, `\shipout`, `\csname`, `\makeatletter`, `\usepackage`, `\newcommand`, `^^`. Real headers and packages use them, and refusing them buys nothing when containment is the boundary.

Corpus tests (below) keep common math and stock headers green. I extend the list only where the corpus stays green.

## 6. Tests first (names; red before, green after; no test launches a real program)

Process layer (`process_tests.rs`):
1. `classify_texlive_miktex_and_unknown_outputs`: a table of version texts (TeX Live 2024, `2022/Debian`, MiKTeX, both words, empty, garbage). Red: no `classify_distribution`.
2. `texlive_year_floor_refuses_old_releases`: red: no floor.
3. `texlive_argv_has_cnf_lines_first_and_no_shell_escape`: exact argv equals the six items in section 1. **This is the one existing assertion that must change** (`latex_argv_contains_no_shell_escape` asserts the old three-item list exactly); I update it and say so in the report.
4. `texlive_env_and_argv_are_asserted_together`: the env of the latex spec has `openin_any=p`, `openout_any=p`, `shell_escape=f`, the private temp variables, and `TEXINPUTS` starting with the work folder.
5. `miktex_is_refused_and_nothing_is_spawned`: `Conflict` with `reason=latexToolchainMiktex`; `calls` is empty (only the probe ran).
6. `unknown_distribution_is_refused_and_nothing_is_spawned`: probe failure, empty, timeout.
7. `refusal_error_carries_codes_not_text`: serialised shape `{kind: Conflict, details.reason}`, no field text.
8. `version_probe_runs_once_per_job_and_never_for_an_empty_plan`.
9. `render_has_no_path_to_latex_without_a_recipe`: the argv builder takes `&Recipe`, and a unit test builds it only through the gate.
10. `supervise_kills_tree_on_timeout_dircap_error_and_cancel`: red: the cancel argument and the `kill`/`reap` counters do not exist.
11. `supervise_reaps_stragglers_after_normal_exit` (and `finished_child_reports_status_without_kill` stays green).
12. `supervise_cancel_returns_interrupted`.
13. `command_for_sets_program_args_cwd_and_env`.
14. `child_path_uses_the_same_entries_find_accepts`: a property over a table (relative, `.`, empty, media folder and parent, work folder, temp base, symlink to media, non-directory, world-writable on Unix, duplicates).
15. `child_path_empty_after_filtering_refuses`.
16. `texinputs_puts_work_first_and_keeps_only_absolute_user_entries`, `texmfhome_passes_if_absolute`, `texmfcnf_is_never_passed`.
17. `output_symlink_is_refused`, `output_wrong_signature_is_refused` (PNG and SVG), `output_oversize_is_refused`, `output_growing_while_read_is_refused`, `svg_with_script_is_refused`. The existing `oversized_output_is_rejected` stays.

Text filter (`tests.rs` is untouched; new tests go in a new `filter_tests.rs`):
18. `bypass_corpus_is_refused_by_the_text_filter`, with every one of these refused and the message naming the command:
    - `\csname @@input\endcsname{/etc/hostname}`
    - `^^5cinput{/etc/hostname}`
    - `\makeatletter\@@input{x}`
    - `\InputIfFileExists{x}{}{}`
    - `\def\includegraphicsx{/etc/hostname}` and `\input\includegraphicsx` (red before: the strip hid both)
    - `\openin5=/etc/passwd \read5 to\x \x`
    - `\scantokens{...}`
    Red: today most of them pass the filter.
19. `bypass_corpus_that_passes_the_filter_reaches_the_runner_only_contained`: forms the filter cannot see (the test asserts `forbidden_command` is `None` for each), run through `ProcessRenderer` with a fake. The latex spec must carry the recipe argv and env, and an unknown distribution must spawn nothing.
20. `includegraphics_is_accepted_and_not_stripped`.
21. `common_math_and_stock_headers_still_pass`: `\frac`, `\sum`, `\begin{align}`, `\newcommand`, `\mathbb`, `\text{}`, `\usepackage[utf8]{inputenc}`, Anki's stock header and footer.
22. `header_list_refuses_file_read_primitives_but_allows_csname_and_def`.

Plan/store layer (`plan_tests.rs`, plus a new file for the run function):
23. `store_refuses_when_collection_changed` (different `crt`, different path) and `store_accepts_same_collection`. Red: no identity.
24. `store_runs_in_batches_and_keeps_finished_batches_on_cancel`.
25. `run_generation_holds_the_lock_only_inside_plan_and_store`: fake `LatexCollectionAccess` counting lock holds; the render runs while the access is not held.
26. `cancel_during_plan_stops_the_scan_and_reports_nothing_done` and `empty_plan_reports_no_progress_event`.
27. `cancelled_run_never_reports_one_hundred_percent`.
28. `errors_are_grouped_by_cause_with_counts`: 40 identical forbidden expressions give one issue with count 40, 10 `note_ids`.
29. `issues_carry_codes_and_no_field_text` (replaces the message-reading half of `errors_do_not_leak_field_text`, plus a secret-in-field check).
30. `toolchain_available_is_none_when_nothing_was_looked_for`, and `Some(false)` when it was looked for and missing.
31. `generate_latex_images_is_not_compiled_outside_tests`: an ordinary grep-style assertion is not possible in Rust, so this is verified by the dead-code lint and the gate, and is not a test. I list it as evidence, not as a test.
32. In `commands/notes.rs`: the existing `three_phase_generation_with_nothing_to_do_looks_for_no_program` changes its asserts from `toolchain_available == true` to `None` (a contract-follow test update). Plus a thin-adapter test that the command passes the job through.

## 7. Size and split

Estimate for the whole round: about 1100 changed lines (about 550 production, about 550 tests). That is above 600, so I propose two builds. Each leaves the branch safe.

- **R1-a: containment first (about 600 lines).** Needs the dependency requests first.
  - Section 1 and 2: recipe, version probe, classification, refusal, `check_ready`.
  - Section 3: kill tree, cancel into `supervise`.
  - Section 4 item 6 (child PATH), item 7 (output validation), and the TeX location variables.
  - Section 5: the filter changes and comments.
  - Tests 1–22.
  - No contract change. After this, the exposure found by the reviews is closed.
- **R1-b: store binding and contract (about 500 lines).**
  - Section 4 items 8 to 10: identity and batches via `run_generation`, plan-phase cancel and progress, `LatexIssue`, `Option<bool>`, the old entry point `cfg(test)`, and the command adapter.
  - Tests 23–32.
  - Contains the CCR for bindings.ts.
- Order: R1-a first, because it closes the security finding. If the dependency decision is slow, R1-a's pure parts (recipe, probe, filter, PATH, validation) can start, and the kill-tree part waits on the manifest.
- Which of the two is dispatched, and to whom, is the master's call.

## 8. What I could not determine by reading, and the manual checks

Could not determine, all from memory:
- Every TeX Live detail: exact `latex --version` text (and whether a "kpathsea" line exists), `-cnf-line` spelling and position, `p` semantics, precedence of the environment, cnf-line and a progname entry, the 2020 floor.
- Every MiKTeX detail (hence no recipe).
- Safety details of `dvipng` and `dvisvgm` specials (`psfile`, PostScript through Ghostscript): I could not say whether Ghostscript runs with `-dSAFER`, and I could not verify `--no-specials`/`--no-ps` options exist. This is outside the plan file's points, so I did not add flags. I flag it for LATEX-SANDBOX.
- Whether the Windows safe-wrapper crates have a version and licence that fit. The master verifies that.
- Whether `default-features = false` builds for rustix. Whether Windows assignment races matter, which depends on the wrapper chosen.

One manual check per OS before LATEX-GEN-UI ships (the build will print the exact argv and env as a paste-ready block in its report):
- **M1 (Linux and macOS, TeX Live, and Windows TeX Live):** run the printed latex command line by hand in a scratch folder against a `.tex` that does `\openin1=` and `\input` of a canary file in the home directory, and of an absolute path. Expect TeX to refuse both (an "openin_any" or "not allowed" message). Then render `[$]x^2[/$]` once in Jade and confirm an image appears. M1 is the check that settles whether the unverified flags are effective, not just accepted.
- **M2 (all three OS):** start a generation, cancel it mid-run, and look at `ps` / Task Manager: no `latex`, `dvipng`, `dvisvgm`, `gs` or `mktexpk` process remains. On Windows also close the app mid-run and confirm the tree dies with it (Job Object).
- **M3 (Windows with MiKTeX installed):** generation returns the `latexToolchainMiktex` refusal, and no `latex.exe` starts except the `--version` probe.

## Decisions to confirm, and logging for the build

- MiKTeX fails closed, per the owner's approval, because its recipe rests on memory.
- Reuse `AppErrorKind::Conflict` plus `details.reason`; no new kind.
- Unix uses `process_group(0)` (setsid needs unsafe).
- Dependencies: rustix on Unix (verified), and a Windows safe-wrapper crate chosen by the master (unverified).
- `LatexOutput` shape and `Option<bool>` are a CCR; the master regenerates bindings.ts.
- A fresh plan is needed if the master rejects the dependency requests: the fallback is the system-tool kill described in section 3, which weakens the guarantee.
- In the build, I record in `docs/orchestration/notes/templates.md` every decision above, plus the paste-ready OPEN_QUESTIONS wording for the MiKTeX trade-off and the tightened filter. ANKI_ANALYSIS §14 gets the corrected "first filter, not the boundary" wording, with every TeX behaviour marked "not verified".

## Master's answers (PLAN-OK, 2026-11-30)
1. **Approved, split as proposed:** R1-a (containment: recipe, probe, classification, refusal, kill tree, child PATH, output validation, TeX location variables, the filter; tests 1–22; no contract change), then R1-b (store binding and batches, plan-phase cancel and progress, issue codes, `Option<bool>`, the old entry point; tests 23–32; the CCR).
2. **Every TeX fact is unverified, and the plan says so.** Keep that label in the code comments and the docs. MiKTeX fails closed (owner-approved). The TeX Live recipe ships as planned, and the owner's manual check M1 is a gate for LATEX-GEN-UI: the UI step is not dispatched before M1 passes on a machine with TeX Live.
3. **Unix kill tree:** `process_group(0)` plus rustix `kill_process_group`. One-off grant: you add `rustix = { version = "=1.1.6", features = ["process"] }` under `[target.'cfg(unix)'.dependencies]` in `crates/core/Cargo.toml` on your branch, with the commit line the hard rule asks for (why it is needed, licence). It is already in the lock file (1.1.6), so it is a new edge, not a new package; `Cargo.lock` may change only by that edge. Run `cargo deny check` and report its output. No other manifest line changes. Merge main into your branch first.
4. **Windows: fail closed in this round.** No Job Object crate can be vetted without the network, and a kill that misses the tree is not acceptable for this feature. On Windows the gate returns the refusal `latexToolchainUnsupportedOs` and spawns nothing. Keep the `Supervised` seam so a Job Object adapter can be added later. Follow-up queued by the master: LATEX-WINDOWS (a vetted Job Object dependency, then the Windows recipe and M2/M3). The master records this for the owner in OPEN_QUESTIONS.
5. `AppErrorKind::Conflict` with `details.reason`: approved; no new kind. The 2020 floor as a named, marked constant: approved.
6. Header list as proposed (allowing `\csname`, `\def`, `\catcode`, `\makeatletter` there): approved, since containment is the boundary.
7. The Ghostscript and specials question for `dvipng`/`dvisvgm` goes to LATEX-SANDBOX; add no flag you cannot show exists.
8. CCR-LATEX-1 for R1-b (the `LatexOutput` shape with issue codes and counts; `toolchain_available: Option<bool>`): granted; the master regenerates bindings and updates the mock and `ipc.md` at integration.
9. Builds: fresh templates agents, effort high, skills m06-error-handling and codebase-design; R1-a is dispatched when the machine is free of timed runs.
