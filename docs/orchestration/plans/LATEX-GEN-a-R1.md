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
