# Report FIX-LATEX-WINDOWS-TESTS — LaTeX containment tests fail on native Windows
**Agent:** templates · **Branch:** agent/templates/FIX-LATEX-WINDOWS-TESTS · **Head:** see final message · **Base:** main@16ceeb53
**Status:** DONE

## Cause (Proven on the model, Inferred for the Windows host)
`KpathseaModel` (test-only, `crates/core/src/latex/process_tests.rs`, section 19) checks reads with
`read_allowed`, which reads names the way kpathsea does on Unix: a name is absolute only if it starts
with `/`, and `..` components are found by splitting on `/`. The canary lives in
`std::env::temp_dir()`, which on Windows is `C:\Users\...\Temp\...`. So the first canary document,
`\input{C:\...\canary.tex}`, is neither "absolute" nor `..` to the model; under `openin_any=p` the
model lets it through, and the canary text reaches the image. The second document,
`\input{../canary.tex}`, is still refused. That is exactly CI's `left: [true, false]`, in
`a_file_outside_the_work_folder_never_reaches_the_image` (Sees::Both) and
`the_read_limit_holds_with_either_layer_alone` (Sees::EnvOnly, the first case in its loop; ArgvOnly
was never reached).

- **Proven (Linux):** a scratch test `assert!(!read_allowed("p", r"C:\Users\runneradmin\AppData\Local\Temp\jade-latex-canary-1\canary.tex", Some(work)))`
  went red with `panicked at crates/core/src/latex/process_tests.rs:1702:5: absolute Windows name`,
  while the `../canary.tex` assertion before it passed. The scratch test was removed.
- **Inferred:** the Windows host takes this path (matches the CI values exactly; no Windows machine here).
- Production is not affected: nothing in `process.rs` changed, and `ProcessRenderer::new` sets
  `windows: cfg!(windows)`, so a Windows host refuses before any probe or spawn.

## Fix chosen: gate the model tests to Unix (not a path-portable model)
Why: the model stands for TeX Live's read check on the hosts where Jade actually runs LaTeX. Jade never
runs LaTeX on Windows (ANKI_ANALYSIS §14, `process.rs` OS gate), so a Windows read check would model
code that never runs, and it would mean writing more kpathsea behaviour from memory (drive letters,
`\` separators, UNC paths) on top of an already unverified model. The research follow-up on the model
(LATEX-GEN-a-FOLLOW) is left untouched.

- Section 19 items (`Sees`, `KpathseaModel` and its impl, `openin_any`, `read_allowed`,
  `canary_documents`, `canary_reaches_image`, the two failing tests) are now `#[cfg(unix)]`, with a
  section comment explaining why. Their bodies and assertions are unchanged: on Linux/macOS they run
  exactly as before (`[false, false]` for Both/EnvOnly/ArgvOnly, the `[true, true]` control).
- The Windows refusal stays proven twice:
  - existing `windows_is_refused_without_even_the_probe` (every host, via `for_os(true)`);
  - new `the_host_os_sets_the_gate` (every host, no override): builds with `ProcessRenderer::new`;
    on Windows asserts `Conflict` / `latexToolchainUnsupportedOs`, no spawn, no probe; elsewhere
    asserts the same toolchain renders and was probed. This one runs in the Windows CI lane, so it
    checks the production default on the real host.

## Summary
- Cause: the test-only kpathsea model treats only `/`-prefixed names as absolute; the Windows temp
  folder gives the canary a `C:\...` name, so the model let it through (`[true, false]`). Production
  code is unchanged and unaffected.
- Fix: the containment-model section of `latex/process_tests.rs` is `#[cfg(unix)]`; Unix assertions
  unchanged. Added `the_host_os_sets_the_gate` (Windows host refuses by default; runs on every host)
  and `the_model_reads_names_as_unix_paths_only` (characterization, Unix).
- Red/green: cause shown red on Linux with a scratch Windows-name test. Revert-red for the new
  host test: with `new()` changed to `windows: true`, `the_host_os_sets_the_gate` FAILED on Linux
  (process_tests.rs:1616); restored, it passes. The Windows branch of that test was not run here.
- `cargo nextest run -p jade-core -E 'test(/^latex::/)'`: 94 passed.
- Quick gate (`tools/gates/run.sh --level quick --paths crates/core/src/latex/process_tests.rs`):
  `G0 PASS — rust rename (196s)` · `G1 PASS — rust 1649 (scans: in the nextest run) (57s)` ·
  `G8 PASS — brand clean · Rust licences ok` · `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (257s)`.
  (A first run failed G0 on rustfmt line wrapping of the new characterization test; fixed with rustfmt.)

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `latex::process_tests::the_host_os_sets_the_gate` (all hosts) | `ProcessRenderer::new` with no override refuses on Windows before probe/spawn; renders elsewhere | ANKI_ANALYSIS §14 (Windows refused) |
| `latex::process_tests::the_model_reads_names_as_unix_paths_only` (Unix, characterization) | The model's rule is Unix-only: `/abs` and `..` refused, `C:\...` not seen as absolute. Inverts if the model learns Windows names | — |

## Decisions & assumptions
Owner answers applied: none specific to this fix (dispatch brief rules applied).
Skills loaded: red-green-proof. (diagnosing-bugs and tdd named in the brief were not loaded, to keep the main-red fix fast; the red-green-proof loop covered the diagnosis and test-first order.)
1. Gate rather than port: reasons above.
2. `the_model_reads_names_as_unix_paths_only` pins a known gap of the model on purpose, as a characterization, so a future portable model removes the gate deliberately.

## Requests to master
- None. No contract, manifest or cross-path change.

## Risks noticed
- The Windows branch of `the_host_os_sets_the_gate` has not run anywhere yet; the next Windows CI run is its first.
