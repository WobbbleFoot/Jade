Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: LATEX-GEN-a R1-a — containment for LaTeX generation (security fix). FINISH an interrupted build.
PHASE: BUILD. PLAN APPROVED. The plan is docs/orchestration/plans/LATEX-GEN-a-R1.md on main, in three parts: the owner-approved design, the build plan (sections 0–8), and "Master's answers" at the very end (9 items), which override anything above them. Read all three. Scope is R1-a ONLY: build-plan sections 1, 2, 3, section 4 items 6 and 7 and the TeX location variables, section 5, and tests 1–22. R1-b (store binding, batches, issue codes, the contract change) is a later dispatch.

WHAT HAPPENED: the agent that was building this (a823aa80fb707996a) was killed at 19:05Z when the previous master's process restarted. It had committed the manifest line (bfccc205) and tests 1–22 red on purpose (f023d92c) on branch agent/templates/LATEX-GEN-a-r1a. Its implementation was written but NOT committed. I saved that uncommitted work as a patch:
  /home/wobbblefoot/Projects/project-hercules/.claude/tmp/LATEX-GEN-a-r1a/uncommitted-at-f023d92c.patch
  (981 lines, sha256 starts c2e798b6ddf594e4; touches crates/core/src/latex/{mod.rs,process.rs,process_tests.rs} and docs/ANKI_ANALYSIS.md)
Its last actions: the revert-red check of the gate had passed (tests 5, 6 and 19 failed without the recipe requirement, then restored), it was fixing clippy findings in process.rs and had just started `just check-fast`. Nothing after that is known. Its notes, its cargo deny output and its report text are lost.

BASE: branch agent/templates/LATEX-GEN-a-r1a @ f023d92c
BRANCH TO CREATE: agent/templates/LATEX-GEN-a-r1a2 (`git checkout -b agent/templates/LATEX-GEN-a-r1a2 agent/templates/LATEX-GEN-a-r1a`). Then `git apply` the patch above (it was taken at exactly this commit, so it applies cleanly; if it does not, stop and report). Leave the old worktree and the old branch alone.
OWNED PATHS: yours per ORCHESTRATION §1 (crates/core/src/latex/, notes/, commands/notes.rs). The one-off manifest grant (one rustix line under `[target.'cfg(unix)'.dependencies]` in crates/core/Cargo.toml and the Cargo.lock edge) is already committed in bfccc205: add no other manifest line.
OWNER ANSWERS: A-NAME-JADE, A-ANKI-REF, A-P16.01, A-Q7. The owner approved in plan mode that generation fails closed where containment cannot be shown. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: m06-error-handling, codebase-design
FIRST COMMAND: `tools/agent-target.sh templates`, before any cargo command. Leave CARGO_TARGET_DIR unset.

TREAT THE PATCH AS A COLLEAGUE'S UNREVIEWED DRAFT. You own what you commit, so read every line of it against the plan before you build on it. It is done when each of these five points holds in the code you commit, and your report says for each one where (file and function):
1. The gate is structural: no code path can spawn latex without a `Recipe`, and a `Recipe` exists only for a recognised TeX Live at or above the year floor on a Unix system. MiKTeX, an unknown or failed probe, an old release, and every Windows system return a typed refusal (`Conflict` with `details.reason`: latexToolchainMiktex, latexToolchainUnknown, latexToolchainTooOld, latexToolchainUnsupportedOs) and spawn nothing but the version probe (on Windows, not even that).
2. Every statement about TeX's behaviour is from memory. The "unverified" label stays in comments and docs, and your report prints, as one paste-ready block, the exact argument list and environment the latex run gets: the owner's manual check M1 uses it.
3. The text filter is a first filter, with the approved comment wording. The `\includegraphics` strip is removed. The bypass corpus tests (18 and 19) prove that containment, and the filter only second, stands between a deck and the runner.
4. The tree is killed: `process_group(0)` at spawn, rustix `kill_process_group` on timeout, size cap and cancel, and `reap()` after a normal exit. The workspace forbids unsafe code: if you find you need it, stop and report.
5. Every test uses the runner seam. You run no TeX program at any point, `--version` included.

ORDER OF WORK
1. Branch, apply the patch, read it in full against the plan. List in your report anything in it you changed or removed, and why.
2. `cargo fmt --all`, clippy clean for athena-core (`-D warnings`), tests 1–22 green, the existing latex tests green.
3. Redo the revert-red check yourself (remove the recipe requirement locally, see tests 5, 6 and 19 fail by name, restore) and record the output. The dead agent's run is hearsay.
4. `cargo deny check` and keep its output for the report (the rustix line's licence).
5. `just check-fast`, then commit the implementation. Then `git merge --no-edit main` (main moved: BATCH-22 landed; keep both sides if the notes file conflicts) and run `just check-fast` again.
6. `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string). Report every G-line.
7. The report and the notes file, then the final message.

RULES THAT APPLY
- You cannot message the master mid-run; your final message must carry the whole status.
- Quick gate only. The existing tests in latex/tests.rs stay as they are; the one assertion the plan names (`latex_argv_contains_no_shell_escape`) is updated to the new exact list and shown before and after in the report. Every test stays active and as strict as it was.
- `AppError` kinds for every error; `unwrap()`/`expect()` only in tests; errors and logs carry no field text.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Run check-fast before every commit that touches code.
- A refused command: follow the refusal's own instruction if it gives one (for example use the Write tool instead of a heredoc); otherwise stop and report it.
- The report follows the protocol's template in full (header with Status, tests table, requests to master) and names anything from R1-a's list that is absent from the diff. Its "Owner answers applied" and "Skills loaded" lines must be true.
- If the diff passes about 650 changed lines beyond the red-test commit, stop at a clean commit and say what is left.

PARALLEL WORK RIGHT NOW: core-storage prepares the PERF-CHECKPOINT proof (crates/core/src/storage and backup, release build); ui-study finishes CARD-WRAP (app/src/card-frame, Playwright). apple-designer is on AW-PRIM. A security researcher session (an equal lead) is reviewing the whole repo read-only and will test this code after it merges. Nobody else edits latex/ or the notes commands. The master may ask the machine to go quiet for a timed run: you are not told, so a slow build is load, and you carry on.

DELIVER: commits on agent/templates/LATEX-GEN-a-r1a2, docs/orchestration/reports/LATEX-GEN-a-R1.md, updated docs/orchestration/notes/templates.md, and the final message in the report format.
