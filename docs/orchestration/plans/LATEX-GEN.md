# LATEX-GEN: plan (agent ab193fdd571d3972c phase 1, 2026-11-30)

The planner's worktree is gone; this file is the plan as the agent sent it. The master's answers are at the end.

PLAN — LATEX-GEN (templates). Read-only phase: no branch, no edit, no build, no LaTeX run. Today's names used (athena-core, athena_core).

## 0. What is verified against what
- Checked against anki-ref (quoted):
  - `tools/parity/anki-ref/rslib/src/latex.rs` (149 lines): regex, `extract_latex`, `extract_latex_expanding_clozes` (lines 48-63), the sha1 naming, and the link format. Our `latex/mod.rs:51-150` is already a port.
  - `rslib/src/media/check.rs:450-451` and `:602-604` (`extract_latex_refs`): Media Check treats `latex-*.png|svg` as referenced, so generated images are never reported unused. This is the only rslib consumer that cares about the files.
  - `rslib/src/card_rendering/service.rs:44-62`: Anki exposes only extraction to Python (`extract_latex`).
  - `rslib/src/config/bool.rs:28` plus `proto/anki/config.proto:136`: `BoolKey::RenderLatex` (`render_latex`) exists, and `rslib/src/preferences.rs:139` reads it. The rslib part of Anki therefore has only the switch, not the generator.
  - `notetype/render.rs:22,154`: `latex_svg` is a notetype field.
- NOT in anki-ref (the Python layer `pylib/anki/latex.py`, `aqt` hooks):
  - When Anki generates images, the program arguments and the forbidden-command list. These rest on `docs/ANKI_ANALYSIS.md` (only line 603 says LaTeX is "pre-rendered images in media"), on P12.04's text (`prompts/phase-12-advanced.md` §P12.04) and on my memory of Anki's Python.
  - From memory (unverified here): Anki generates on card render. A `card_did_render` hook calls `render_latex`, which writes any missing image to media. So it happens on first render of a card (reviewer, preview, browser), gated by `render_latex`, which defaults to true. It is not done at add or edit time, and it has no batch step; the editor shows images through that same render path.
  - ANKI_ANALYSIS has no section on the trigger. I propose a one-paragraph doc addition in the same commit, marked "from memory of pylib, not in anki-ref".

## 1. What exists today
- `crates/core/src/latex/mod.rs`
  - Extraction, `latex-<sha1>.png|svg` naming, and the `<img class=latex alt=… src=…>` link, all ported.
  - The forbidden-command check and the `.tex` assembly from `latex_pre`, the text, and `latex_post`.
  - A `LatexRenderer` trait, which is the existing test seam.
  - `Collection::generate_latex_images(note_ids, job)`. It is off unless the raw config JSON key `latexGenerationEnabled` is true. With an empty id list it scans every note. It checks cancel and reports progress, and it skips files that already exist.
  - `latex_images_missing`, which feeds `RenderedCard.latex_missing`.
- `latex/process.rs`
  - `ProcessRenderer` runs `latex -no-shell-escape -interaction=nonstopmode tmp.tex`, then `dvipng` or `dvisvgm`, with Anki's arguments. It uses an argument vector (no shell), null stdio, a 30 s kill timeout, and a fresh temp directory per render. It finds programs by scanning `PATH`.
- `app/src-tauri/src/commands/notes.rs:161`: `notes_generate_latex(note_ids, job_id)` runs via `with_col_job`, so progress and cancel already work.
- `latex/tests.rs`: 238 lines, no process is spawned, and the fake renderer is covered.
- P12.04's deferred list (report "Follow-ups"):
  - There is no `BoolKey` or Settings toggle.
  - Nothing runs on add or edit.
  - There is no editor hint when the toolchain is missing.
- Exact gap, from the audit and the code:
  1. Nothing calls `notes_generate_latex`. The UI never sends the command.
  2. `latexGenerationEnabled` has no UI and is not a typed `BoolKey`. It is also not Anki's key (`renderLatex`).
  3. `Reviewer.tsx:83`, `gallery.tsx` and `test-fixtures.ts` hard-code `latexMissing: false` and nothing consumes it. The study UI cannot say "toolchain missing" or "images not generated".
  4. Hardening gaps (section 3).
  5. No test pins the file-name rule against an Anki-computed value other than the golden strings in `extraction_matches_anki_naming_and_links`.

## 2. When generation runs — recommendation
Options:
- on add or edit: not what Anki does, but what P12.04 asks for
- on first render: what Anki does (from memory)
- explicit: P12.04 also asks for it

Recommendation: a core-owned background job that the commands layer starts after a note add or edit commits, plus the existing explicit action.
- Do not run it inside `render`. Render stays a pure function and never spawns a process. Anki's render-time trigger blocks the reviewer on a TeX run, and with a 30 s timeout that is too risky. `latex_missing` is the render-time signal. The UI answers it by calling `notesGenerateLatex([noteId])` for that card's note, which gives Anki's first-render behaviour without a process in the render path.
- Add and edit: `notes_add` and `notes_update` in `commands/notes.rs` stay thin. After the op commits, they check whether the generation switch is on and whether the saved note's fields contain latex. The check is `contains_latex` plus the cloze-expanding extract, with no process spawned. If so, the command starts the same job. Pure-DB ops stay inside `col.transact`. Generation is not a collection mutation (it writes media files only), so it is deliberately outside `transact`. `OpChanges` is unchanged. The media write goes through `add_media_file`, which owns its own journal and usn handling, and that is the "existing media API".
- Explicit: "Generate LaTeX images" (Tools menu or Settings) calls the existing command with an empty id list for all notes.
- Why not "on add" only: edits, imports and the first render of imported decks would be missed, and the explicit action covers imported decks.
- Naming interchange: the name is `latex-` + sha1 hex of the HTML-stripped, newline-normalised LaTeX text (before the pre/post header), with the extension from the notetype's `latex_svg`. Names are the same as Anki's in both directions because the stripped text is the hash input, not the whole document. Anki's media check keeps them (check.rs:602). Tests:
  - Existing: `latex/tests.rs::extraction_matches_anki_naming_and_links`, with sha1 values checked with Python.
  - New: `naming_matches_anki_ref_vectors`, which copies the three vectors from `anki-ref/rslib/src/latex.rs:116-147` (those expected values are the cross-check against real Anki). It adds cloze, `[$$]` and `<div>` cases.
  - New: `generated_name_survives_apkg_round_trip`. An exported note with a latex image and an imported one resolve to the same media file name. This needs only the existing import/export code, with no process.

## 3. Security (external programs on text from shared decks)
Defaults and switch:
- Off by default. Anki defaults to on (from memory). This is a deliberate divergence, and I will record it in `docs/OPEN_QUESTIONS.md` for the owner.
- Turned on by one typed bool, `BoolKey::RenderLatex`, stored under Anki's own key `renderLatex` (config key defaults to false in our collection, so imported Anki collections keep their meaning). This replaces the raw `latexGenerationEnabled`. A migration shim reads the old key once. `restore_tests.rs:101` references the old key, so the shim keeps backup restore working. That touches `config/mod.rs`, which is not my path, so it is a CCR or cross-path request (section 6). If the master prefers no shim, I keep `latexGenerationEnabled` and only add a getter and setter method in my own `latex/` module. That alternative needs no request and is my fallback.
- A deck's first latex note must not enable it. Only an explicit Settings toggle turns it on, with a one-line explanation. The editor shows a hint (via `LatexOutput` and `latexMissing`) only when it is off.

Invocation, with a test for each rule (all use fakes or inspect the argument lists, none spawn the real programs except where marked):
1. Argument vector, no shell, fixed program names: `argv_has_no_shell_and_fixed_programs`. It asserts the program names are exactly `latex`, `dvipng`, `dvisvgm`, that no argument contains field text, and that the `.tex` goes via a file.
2. `-no-shell-escape` always present: `latex_argv_contains_no_shell_escape`.
3. Extra hardening to add (new, small), as environment: `openout_any=p`, `openin_any=p` (paranoid file access: no writing outside the working directory, no reading of parent paths) and `shell_escape=f`, plus `TEXMFOUTPUT` and `TEXINPUTS` pointing only at the temp directory. The environment is cleared apart from `PATH` and `HOME`. Test: `process_env_is_minimal` on a pure function that builds the `Command` environment list.
4. Private working directory: today it is a predictable path in the shared temp dir. Change it to a `tempfile`-style unique directory with an unpredictable name and mode 0700 (std only: `create_dir` plus `set_permissions`, with retry on collision, no new dependency). Test: `workdir_is_private_unique_and_removed`, a pure helper that checks the mode and the removal on success and on error.
5. Time limit: keep 30 s per program, and add an overall cap per job (for example 10 minutes, then the job stops with a `Timeout` error and reports the rest as skipped). The timeout becomes a parameter so the test uses 100 ms against a fake child. Test: `timeout_kills_child_and_reports`. This one does spawn a trivial real program (`sleep`), so it is a Unix test. I prefer to put the child runner behind the trait seam instead (below) and test the loop with a fake `Child`-like. Decision for the build phase: if the seam is clean, no real spawning in any test.
6. Output size limit: new. After the converter exits, `metadata().len()` of the result must be at most 5 MiB (configurable const) and non-zero, else `AppError` (`Validation`/`Io`), and the file is not copied to media. Also cap the `.tex` input at 64 KiB per expression and refuse longer ones. Tests: `oversized_output_is_rejected`, `oversized_tex_is_refused`. The `.log` and `.aux` size is bounded by the same directory cap: kill the child if the directory exceeds 20 MiB (polled in the same 20 ms loop). Test: `runaway_output_directory_kills_child`.
7. Program lookup: `PATH` scan stays, but refuse relative `PATH` entries and an entry equal to the current directory or the collection or media folder (a shared deck cannot place a `latex` there, but a user could run from a media-like folder). Test: `find_program_ignores_relative_and_media_dirs`, via a function that takes the PATH string as an argument.
8. Forbidden commands: keep Anki's list (port of Anki's Python list). Add a second layer that Anki lacks and that applies to the header and footer too: today only the expression is checked and `latex_pre`/`latex_post` are not (Anki trusts the header since it is the notetype owner's, but notetypes arrive in shared decks). So check pre and post against the same list but allow `\usepackage` and `\documentclass`, and refuse `\write18`, `\immediate\write`, `\openout`, `\input` and `\include` in the header as well. Anki allows `\input` in the header, but that is exactly the file-read vector for a shared deck. This is a deliberate hardening divergence and it will be logged. Test: `hostile_header_is_refused` and `benign_stock_header_is_accepted`. Also add `\openin`, `\read`, `\csname`, `\usepackage` with a path outside the TeX tree is not attempted (out of scope); add `\openin`, `\read`, `\closeout`, `\immediate` to the list only if they are safe to add without breaking Anki's known-good notes. Decide in the build with a corpus test of common math (`\frac`, `\sum`, `\begin{align}`, `\newcommand` stays allowed).
9. Refused outright: any expression over the size cap, any forbidden command (note-level error with Anki's message, no process spawned), a missing toolchain (reported, nothing spawned), a note type with a hostile header, and a collection with the switch off. `LatexOutput.errors` carries per-note text. Errors never contain card content beyond the snippet's note id (existing doc comment). Test: `errors_do_not_leak_field_text`.
10. No network: no program here touches the network (TeX with `-no-shell-escape` cannot), and nothing in this step does either (A-P16.01).

## 4. Architecture fit
- Job: the existing `with_col_job` path (progress via `job.report("latex", done, total)`, cancel via `check_cancelled`). Auto-start after add or edit: the command layer calls `generate_latex_images(&[id], job)` through a `JobRegistry` job with a fresh id, the same function the explicit command runs. One entry point, so one behaviour. The registry limits it to one latex job at a time (a second request returns the running job's result, i.e. is queued behind it, decided by what `JobRegistry` offers; I need to read `jobs.rs` in the build phase).
- Order and locking: `with_col_job` holds the collection while it runs. Rendering a 30 s expression would block the UI's other collection commands. To avoid this, change the loop to three phases: (a) under the lock, read notes and compute the list of missing `(fname, tex, svg)` items and drop the lock, (b) render with no collection access, (c) take the lock again and write results with `add_media_file`. This needs a way for the job to release the lock. If `with_col_job` does not allow it, the fallback is rendering in short per-expression lock holds. This is the main design risk. I will check `profile/jobs.rs` before building, and report in the build report which variant I used.
- Results land in the media folder through `add_media_file` (existing). The returned name is checked equal to the requested `fname`, because `add_media_file` may rename on conflict. A rename would break the link, so a mismatch is an error and the file is removed.
- Errors map to `AppError` kinds: `NotFound` (toolchain), `Io` (spawn, timeout), `Validation` (forbidden command, oversized), `Cancelled` from `check_cancelled`.
- Time: the process timeout uses `Instant` in `process.rs` only (that is not a business timestamp, and `process.rs` already does it). I will route it through a `Clock`-style value only if `Clock` has a monotonic method. Otherwise I record in the report that the wall-clock kill timer is `Instant`, exempt like any OS timeout. No `SystemTime::now()` anywhere.
- Deep-module shape (codebase-design): the one interface to the rest of the app stays `generate_latex_images(note_ids, job) -> LatexOutput`. The seam moves from `LatexRenderer` (3 methods) to a smaller `ProgramRunner` (run one fixed program with args, workdir, limits) so that argv building, workdir handling and limits are in the tested implementation, not in the adapter. Two adapters (real, fake) make it a real seam. Domain terms to add to the glossary only if a GLOSSARY.md exists (none found).

## 5. Tests first, and CI without LaTeX
- No real TeX anywhere in CI. `FakeRunner` records every argv, environment, working directory and limits, and writes canned output files. Nothing is skipped or `#[ignore]`d.
- One real-spawn test only for the process loop (timeout and directory cap) using a tiny program that exists on every CI runner. I prefer not to have one: the loop takes a `Child`-like trait object, and the fake simulates "still running" and exit. Decision in build.
- Test list: those named in sections 2 and 3, plus: `add_note_with_latex_starts_generation_when_enabled`, `add_note_with_latex_does_nothing_when_disabled`, `edit_adds_only_missing_images` (skip-existing), `cancel_stops_between_expressions`, `generation_never_inside_transact` (the op count and undo stack are unchanged), `existing_P12.04_tests_unchanged` (I do not edit any of the 8 existing ones).
- Command-level tests go in `commands/notes.rs` as the existing ones do (through `with_col`).

## 6. Contract and cross-path needs
- New core API (not a signature change): `Collection::note_needs_latex(&Note) -> bool` or similar (pure, no process). Existing signatures are untouched.
- No new Tauri command is required. `notes_generate_latex` stays. If auto-start is chosen in `notes_add` and `notes_update`, their return types stay the same. The new part is a background job, so the UI needs to know its job id. Options: (a) emit the existing progress event with a new job id, which needs a new `bindings.ts` entry (event payload), or (b) keep generation purely UI-driven: the UI calls `notesGenerateLatex([id])` after add or edit when `renderLatex` is on and the note has latex. Recommendation: (b) for the first commit (fewer contract changes, and the UI already owns job ids), and (a) only if the master wants it without UI changes. This changes my "auto after commit" wording above: the auto trigger lives in the UI, and core supplies the pure check `note_needs_latex` and the command.
- Setting: `BoolKey::RenderLatex` in `crates/core/src/config/mod.rs` (not my path; CCR or a dispatch grant), plus the config commands' typed getter and setter (existing generic bool commands may already cover it; to check). Plus the `bindings.ts` regeneration if a new type or command appears (master only).
- `docs/OPEN_QUESTIONS.md`: log the default-off divergence and the stricter header check. `docs/ANKI_ANALYSIS.md`: one paragraph on the trigger (marked as from memory of pylib).
- Dependencies: none. `std`, `sha1`, `regex` already present.
- Follow-up for ui-authoring (separate step, I plan only what it needs from me):
  1. A Settings toggle "Generate LaTeX images" (default off) with a short note on what it runs.
  2. After note add or save in the editor, if enabled and `note_needs_latex`, call `notesGenerateLatex([id], jobId)`, show progress and cancel, and show `LatexOutput.errors` and `toolchainAvailable=false` as an inline hint in the editor preview ("LaTeX is not installed").
  3. A Tools menu item that calls it with an empty id list.
  4. The reviewer: use `RenderedCard.latexMissing` to show a one-line hint and a "Generate images" button instead of the hard-coded `false`.
  What they need from me: `note_needs_latex` exposed (a tiny command or a field on the render or note result, to be decided with the master, because it changes a contract), the bool key, and the existing `LatexOutput`.

## 7. Size and split
Estimated 550-700 lines including tests: hardening in `process.rs` and the runner seam about 180, header check about 40, three-phase locking about 80, `note_needs_latex` and the config key about 40, tests about 300. Proposed split:
- LATEX-GEN-a (core, my paths only, about 450 lines): runner seam, the hardening in section 3, the header check, three-phase generation, `note_needs_latex`, tests, doc paragraphs. No contract change.
- LATEX-GEN-b (about 120 lines, needs `config/` and, if chosen, `bindings.ts`): `BoolKey::RenderLatex` with the migration shim, the command exposure, and tests.
- LATEX-GEN-c: the ui-authoring step above.
If the master prefers one step, the fallback of keeping `latexGenerationEnabled` removes -b entirely.

## 8. Decisions and risks for the master to confirm
1. Default off (differs from Anki's default on). Recommended, since decks are shared.
2. Stricter header check than Anki (refuse `\input` and file writes in the notetype header). Recommended.
3. Trigger lives in the UI after add or edit and on `latexMissing`, not in render, and not inside the core's add and update ops.
4. Setting key: typed `renderLatex` (needs a config path grant) versus keeping the raw key.
5. Risk: whether `with_col_job` lets generation release the collection lock while TeX runs. I will read `profile/jobs.rs` first in the build phase and send a revised plan if the answer forces a bigger change.
6. Unverified against anki-ref: Anki's Python trigger, its default for `render_latex`, and the exact program arguments (they are what P12.04 shipped and match my memory).

## Master's answers (PLAN-OK for part a, 2026-11-30)
Checked myself: `with_col_job` (`app/src-tauri/src/profile/jobs.rs:164`) hands the closure `&mut Collection` for its whole run, so one job holds the collection while TeX runs. anki-ref `config/bool.rs:59-71` does not list `RenderLatex` among the keys that default to true, so the Rust side's default is false; the claim "Anki defaults to on" is unverified and must not go into the docs.
1. **Default off: approved.** It is what P12.04 shipped.
2. **Stricter header check: approved.** The error names the refused command. Anki's stock header and footer, and a corpus of common headers (`\usepackage{amsmath,amssymb}`, `\usepackage[utf8]{inputenc}`, `\newcommand` in the header) must pass; add them as tests. Extend the list beyond the plan's named commands only where the corpus stays green.
3. **Trigger:** the UI calls `notesGenerateLatex([id])` after an add or save when the switch is on, and from the `latexMissing` hint. Core decides whether there is anything to do. No `note_needs_latex` API and no contract change. Add the test: with nothing to generate, the call spawns no process and does not look for the programs.
4. **Setting key: keep `latexGenerationEnabled`.** Do not adopt Anki's `renderLatex` key: an Anki collection must never switch this on by being imported. Part b (config key, shim) is dropped. Follow-up queued by the master: LATEX-COLPKG-GUARD (interop-parity): a collection restored or imported from a file comes in with the switch off, and the summary says so.
5. **The collection lock:** split the work into three core functions (plan the missing images under the lock; render with no collection access; store results under the lock) and have `notes_generate_latex` call them so the collection is free while TeX runs. Read `profile/jobs.rs` first. If that needs a new helper there (platform's file), stop and send a revised PLAN naming the helper's signature; do not fall back to holding the lock per expression.
6. **Environment:** a per-OS allowlist, not "PATH and HOME only": Windows TeX needs `SystemRoot`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and a temp variable (point `TEMP`/`TMP` at the private work folder). Say in the docs that `openin_any`/`openout_any` are honoured by TeX Live and not by MiKTeX. The 0700 mode is Unix-only; say what protects the folder on Windows.
7. **Docs:** anything not checked against anki-ref is marked "not verified against Anki's Python layer" in ANKI_ANALYSIS. The default-off and header differences go in the report as paste-ready OPEN_QUESTIONS wording; the master applies it.
8. No test spawns a real program; use the runner seam.
9. Split: LATEX-GEN-a (this plan with these answers, templates paths only, about 450 lines). The UI step (your section 6, items 1–4, without `note_needs_latex`) is LATEX-GEN-UI for ui-authoring, planned separately.
10. Build: fresh agent, effort medium, skills codebase-design, domain-modeling, m06-error-handling. It starts after the two quiet slots.
