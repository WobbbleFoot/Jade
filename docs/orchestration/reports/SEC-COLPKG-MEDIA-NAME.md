# Report SEC-COLPKG-MEDIA-NAME — a package media name stays inside the media folder on .colpkg restore
**Agent:** interop-parity · **Branch:** agent/interop-parity/SEC-COLPKG-MEDIA-NAME · **Head:** see the branch tip · **Base:** main@3be3e771
**Status:** DONE

## Summary
- A `.colpkg` restore now writes each media file under a name decided before anything is written: the package name run through `normalize_filename`, which is also what the `.apkg` import uses (Option R, A-P08.02).
- A name with nothing usable left refuses the whole restore with `ImportFailed`, `details = { reason: "unsafeMediaName", zipName }`. That covers a name that is empty, `.` or `..`, fails `validate_filename`, or is not exactly one `Component::Normal`. Every name is checked right after `read_package`, before the temp collection is built, so a refused package leaves the collection and the media folder byte-identical (master change 1).
- `media_target` checks again before each write: the name has to pass all of the above and the joined path's parent has to equal the media folder. A failure gives the same `UnsafeMediaName` error, never a panic (master change 2). The old separator check in `restore_media` is gone.
- Two package names that normalise to the same name: the last one wins, as in Anki's legacy restore. This is pinned by a test.
- `package/media.rs`: doc comment only. The reader is unchanged, so the `.apkg` `renamed` map keys stay the same.
- "Done when":
  - ✔ Normalised names for Latest and Legacy: tests `…illegal_characters…`, `…windows_device_name…` and `…decomposed_unicode…`. They were red on the old behaviour and are green now.
  - ✔ A refused package writes nothing: `…nothing_usable_refuses_the_restore_and_writes_nothing` covers 10 names × 2 formats, comparing the profile folder before and after.
  - ✔ Containment is an error, not a panic: `a_media_target_outside_the_media_folder_is_an_error_not_a_panic`.
  - ✔ Compatibility guard: `…already_in_normal_form_is_restored_unchanged`, green both before and after.
  - ✔ The existing restore guard tests (`colpkg_guard_tests`, 3) are still green.
- `just check-fast`: `check-fast: OK (7 changed files)`. fmt and `clippy -p jade-core` clean; nextest 1063 run, 1063 passed, 3 skipped.
- Quick gate (`tools/gates/run.sh --level quick --paths <the 5 changed Rust files>`):
  - `G0 PASS — rust rename (155s)`
  - `G1 PASS — rust 1063 (56s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (6s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (217s)`
- Parity replay (`just parity` = `cargo nextest run -p jade-testkit --test parity`): `15 tests run: 15 passed, 0 skipped`.
- G2 itself (the full gate, which includes the Python real-Anki export checks) is not part of the quick level and was NOT RUN. The step does not touch export code.

## Tests added (`crates/core/src/import_export/colpkg_media_name_tests.rs`)
The packages are the committed real-Anki fixtures `crates/testkit/fixtures/parity/packages/{latest,legacy}.colpkg` with their media map and media files replaced. Latest uses a zstd protobuf `MediaEntries` with size and SHA-1; legacy uses a JSON map.

| Test | What it proves | Red on base? |
|---|---|---|
| `a_package_media_name_with_illegal_characters_is_restored_under_its_normalised_name` | Illegal characters are removed and trailing dots/spaces trimmed (Latest + Legacy) | red |
| `a_package_media_name_that_is_a_windows_device_name_is_restored_with_a_suffix` | `con.png` → `con_.png`, `LPT1.mp3` → `LPT1_.mp3` | red |
| `a_package_media_name_in_decomposed_unicode_is_restored_in_nfc` | NFD → NFC | red |
| `a_package_media_name_already_in_normal_form_is_restored_unchanged` | Compatibility guard: normal names, non-ASCII and leading-dot names are untouched | green both sides (guard) |
| `a_package_media_name_with_nothing_usable_refuses_the_restore_and_writes_nothing` | Dots only, illegal characters only, empty, `.`, `..` and separators only: refused, profile folder byte-identical, error names the `zipName` | red (dots and illegal-only names were written before) |
| `a_media_target_outside_the_media_folder_is_an_error_not_a_panic` | The final containment check returns `unsafeMediaName` | red (the stub only joined the name) |
| `two_package_media_names_that_normalise_to_one_name_keep_the_last_file` | Collision: no error, one stored file, the last content wins, the count is 2 | added after PLAN revision 1 (master item 3); pins the behaviour |

The red runs used the step's first commit with `media_target` as a plain join: 5 red and 1 green, as planned.

## Decisions & assumptions
Owner answers applied:
- A-P08.02: normalise rather than refuse. This is why Option R was chosen, in `checked_media_names`.
- A-Q6: the error names the object: `zipName`, the package entry, not the file name.
- ADR-0010: no card content in errors.
- A-P08.04 and A-Q20: nothing changes for add-on data or deck names.
- A-P16.01, A-ANKI-REF (Anki quoted from the local reference), A-NAME-JADE: no names added.

Skills loaded: m13-domain-error, test-scenarios, tdd.

1. **Cross-path grant (master, PLAN revision 1):** one line in core-storage's `crates/core/src/media/mod.rs`: `pub(crate) use files::{normalize_filename, validate_filename};`. Nothing else in that file. The functions sat in the private `media::files` module, which the approved plan had not noticed.
2. **Master change 3, confirmed by the master:** the renamed count is not computed. `import_colpkg` returns `u32` with no details field, and core has no `log` or `tracing` dependency, so the count can be neither returned nor logged without a contract or manifest change. MEDIA-RENAME-NOTICE carries it.
3. **Collisions keep last-wins** (master item 3). It matches Anki's legacy path, which writes each normalised entry in order. The restored count still counts both entries.
4. Anki 26.09.4, as relied on:
   - `rslib/io/src/lib.rs:313-321` (read with `git show 071f4f09:tools/parity/anki-ref/rslib/io/src/lib.rs`, not on main yet): `filename_is_safe` = "first component is `Component::Normal` and there is no second". `media_target` applies the same rule and also checks the parent.
   - `tools/parity/anki-ref/rslib/src/import_export/package/media.rs:64-79` (`from_entry`): a Latest name that normalisation would change is refused as `Corrupt`.
   - `:81-94` (`from_legacy`): a legacy name is replaced by its normalised form.
   - Jade normalises both formats. Our normaliser is stricter than Anki's in two places (C1 controls, long extensions), so refusing like Anki does for Latest would refuse real-Anki packages. That is the plan's reason for choosing R over S.

## Requests to master
- MEDIA-RENAME-NOTICE (existing follow-up), extended: the notice should report the renamed count **and collisions** (several package names stored as one file, last one wins).
- MEDIA-DEVICE-NAME-FIRST-DOT and ANKI-REF-ADD stay as planned. No new items.

## Risks noticed
- A package with one unusable media name is now refused as a whole. Before this change, the restore wrote such a name raw. I did not check what Anki does with a name its normaliser empties. Real-Anki fixtures restore unchanged (the guard test).
- If `normalize_filename` changes later (MEDIA-DEVICE-NAME-FIRST-DOT), the restored names change with it, and this suite pins those names.
