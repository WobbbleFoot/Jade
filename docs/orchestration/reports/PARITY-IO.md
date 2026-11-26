# PARITY-IO — verify Image Occlusion details against Anki 26.09.4

Branch `agent/templates/PARITY-IO` (on `agent/templates/P12.03a`). Owner answers applied: none indexed for this step (read the file on main; nothing overrides these details).

## Method
The IO shape writer lives in Anki's TypeScript editor, not in the Python backend, so the `anki` package cannot generate Occlusion text from shapes (its `add_image_occlusion_note` stores the string it is handed). Used instead:
1. The compiled 26.09.4 editor bundle shipped with the installed `anki`/`aqt` 26.9.4 package: the real `floatToDisplay` and `exportShapesToClozeDeletions` code, and `floatToDisplay` executed in node for goldens.
2. The real `anki` 26.09.4 backend for the IO notetype (fields, roles, templates, CSS) and to confirm the stored field text is kept verbatim and generates cards.

Evidence in `docs/orchestration/reports/assets/PARITY-IO/`: `bundle_excerpt.txt`, `io_probe.py`, `anki_io_probe.txt`.

## Findings
| Detail | Result |
|---|---|
| `<br>` between shapes | **MISMATCH, fixed.** Anki appends `<br>` after EVERY shape (terminator, including the last), via `map(...).join("")`. We joined with `<br>` (no trailing one). `occlusions_to_text` now terminates each shape. |
| Polygon left/top from bounding box | Confirmed. `toDataForCloze` writes the object's `left`/`top` (fabric bbox min) then `points`. Order left, top, points matches. |
| `floatToDisplay` incl. negatives | Confirmed identical: `toFixed(4).replace(/^0+\|0+$/g,"")`, NaN/0 -> `.0000`. Negatives keep `-0.` prefix (`-0.25`), tiny values give `.` / `-0.`. 14 node-derived goldens added. |
| Notetype fields and roles | Confirmed identical: Occlusion/Image/Header/Back Extra/Comments, tags 0..4, preventDeletion on the first four only, sortf 0, Arial 20, cloze type. |
| Templates | Same structure. Intentional differences: error text drops "Is your Anki version up to date?" (brand rule); `class="extra"` on Back Extra; CSS differs (Athena styling). |

## Changes
- `crates/core/src/image_occlusion/format.rs`: per-shape `<br>` terminator; doc comment.
- `crates/core/src/image_occlusion/tests.rs`: updated golden; added `float_to_display_matches_anki_bundle_goldens`, `negative_and_fractional_shapes_golden`.

## Notes / residual
- Our shapes are `f32`; JS is f64, so a value sitting exactly on a 4-decimal rounding tie could differ in the last digit. Not observable in practice (coordinates come from the editor already normalised); not changed.
- Our `OcclusionShape` has no `angle`, `fill` or text `fs` properties that Anki can emit (angle after top, fill at end, fs after scale). Reading them is fine (parser keeps unknown properties); writing them is a feature gap for the editor step, not a mismatch.
- A trailing `<br>` also means notes written by us now round-trip byte-identically with Anki-written notes.

## Gates
See Summary below.

Gate: `tools/gates/run.sh --level quick` -> G0 PASS (rust, fmt/clippy/tests). `cargo test -p athena-core image_occlusion`: 11 passed.
