# IO-PARITY report (ui-study) · audit #55, #56 and the deck's mask colours

Branch `agent/ui-study/IO-PARITY` on `lane/base-study` (cbb2dfa1). Plan commits 1 to 5; commit 6 is after v1.

## What changed
- **Card frame** (`image-occlusion.ts`): an ellipse is placed by its box's corner; `angle` is 1/10000 of a turn; a polygon is moved to its stored left/top and never turned; an inactive shape shows only with its own `oi=1`; whole pixels.
- **Colours:** read from the canvas: the deck's variables, then `--io-*`, then today's look. A mask's own `fill` applies to inactive shapes only (it was the other way round), unless it is `#ffeba2`. Borders are drawn when the deck sets that kind's colour or border.
- **Labels:** Arial times `scale`, on a white box, own colour or black, line breaks, same on both sides.
- **Editor:** ellipses are read, dragged, moved, resized and stored by their box's corner.
- **Core** (`format.rs`): a polygon is read at its left/top. Before, a save in Jade moved such a mask for good. No contract change; the writer is as it was.
- **Mock and gallery:** two ellipse positions rewritten to the corner form, same place on screen.
- **Docs:** ANKI_ANALYSIS §19 says how stored shapes are read.
- **Fixture:** `io_shapes.apkg` made by real Anki 26.09.4 (already in `.claude/tmp/anki-26.09.4`, nothing installed): turned rect, coloured ellipse, stale polygon, rect without `oi`, scaled label. `io_shapes_cards.json` is the core's rendering of it, pinned by a Rust test and drawn by the browser test.

Merge the commits together: the frame without the editor misplaces new ellipses.

## Evidence
| Test | Before | After |
|---|---|---|
| `image-occlusion.drawing.test.ts` (new) | 17 of 19 fail | 19 pass |
| editor model and UI (4 new tests) | 4 fail | pass |
| Rust `image_occlusion`, `io_tests` (2 new tests) | 2 fail, 18 pass | 20 pass |
| Real Anki note in the real frame, shipped CSP | Chromium and WebKit fail | both pass |

The two drawing tests that pass on the old code are guards: Jade's own look is unchanged, and width 0 draws no border.
- Vitest, card-frame, occlusion, add, study, ipc/mock: 838 pass.
- `image-occlusion-review.spec` and `occlusion-editor.spec` pass, both unedited. Pixel baselines unchanged: 2 occlusion cards and 18 gallery shots.
- Real Anki 26.09.4 imports `io_shapes` after Jade saved and exported it, and reads the expected masks (`check_io_import.py`).
- clippy (jade-core, all targets), cargo fmt, tsc, eslint and prettier are clean.

## Tests changed
No existing assertion changed. `card-media.security.spec.ts`: its helpers take optional files and CSS, and its test iframe is 640 px wide so a 400 px picture fits. `check_io_import.py` and `gen_io_package.py` extended.

## Not run
- The gate, the full suites, macOS and Windows.
- The planned case in `card_media_proof.rs` (the app's own webview): not written, the file is platform's and wasn't granted. WebKit under the shipped CSP is the nearest proof.
- Designer pictures: not taken.

## Known limits
- Ellipses made in Jade before this now show half a mask down and right of where they were drawn (option A, no conversion).
- Imported occlusion cards need CARD-BASE-CSS as well: without it the canvas lies below the picture. This step's tests read the canvas only.
- Brand gate: comments in the frame script say "the reference app", because the word itself isn't allowlisted there.

## Seen, not fixed
- Anki draws active, then inactive, then revealed shapes; Jade draws in document order, so overlapping masks can stack differently.
- Toggle Masks hides labels too; Anki keeps them (already audit #88).
- Saving in Jade writes one `oi` for the whole note, so a mask without `oi` gets it.
