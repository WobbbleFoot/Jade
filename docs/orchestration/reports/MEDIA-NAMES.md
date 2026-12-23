# Report MEDIA-NAMES: media names on cards, and linear scans
**Agent:** templates · **Branch:** agent/templates/MEDIA-NAMES · **Base:** lane/base-study cbb2dfa1 · **Status:** DONE

## Findings
| Finding | Verdict | Red (before) | Green (after) | Anki |
|---|---|---|---|---|
| 56: a sound with `]` (or NBSP) in its name | proven | `song[1].mp3` was stored as is, so its tag read back as `song[1` | stored as `song1.mp3`; the tag reads back as the stored file | `rslib/src/media/files.rs:74-81, 105-113` |
| 57: pictures with `#` or `%` | proven, on all four render paths | `<img src="Q#1.png">` reached the web view as written | `Q%231.png`, `50%25.png`; the resolved URL names the stored file | `rslib/src/text.rs:546-600`, `qt/aqt/main.py:640-643` |
| C11 and the LaTeX scan | proven at 1 MB (debug build) | speech 38 s, comment 37 s, style 36 s, script 30 s, LaTeX 27 s, math 91 s | all under 1 s (0.03 s to 0.8 s) | same results on normal input: `rslib/src/text.rs:81-90`, `rslib/src/latex.rs:14-25` |

## What changed
- 56: `Collection::add_user_media_file` cleans the name; `media_add_file` calls it. Packages, restore and Check Media keep the lenient rule (ANALYSIS §15). `files.rs` gets one new function, away from the lines MEDIA-LATEX-UNUSED changes.
- 57: `text::encode_media_paths`, applied in the three public render functions, so Study, Add, the note type editor, the browser pane and Insights share it. Browser cells use `render_card_text` and still show the plain name. The browser pane renders with `browser: true`, so that flag could not decide it.
- C11: scanners in `text/spans.rs` replace the HTML, AV and LaTeX patterns; the MathJax tokenizer remembers a missing closer.

## Differences from Anki in 57 (ANALYSIS §15)
- A `%` that starts no escape becomes `%25`. Jade's media protocol refuses a broken escape; Anki's server file is not in anki-ref.
- The `#` of a character reference (`&#39;`) is left alone, and only the attribute value changes; Anki also rewrites the same text in `alt`.
- As in Anki, a file whose real name holds an escape (`a%20b.png`) is asked for as `a b.png` and does not show.

## Existing tests changed
- `image_occlusion::tests::rendering_snapshot_has_frame_data_attributes`: expects `heart%20&amp;%20lungs.png` (was unencoded). Anki `rslib/src/text.rs:546-563` encodes the space.

## Tests added
`media::tests::a_file_the_user_adds_…`; `text::tests::media_paths_…` (2), `a_long_media_path_…`, `html_is_stripped_as_ankis_pattern_does`; `latex::tests::expressions_are_found_as_ankis_pattern_does`; `template::card_tests::media_paths_are_encoded_wherever_…`, `av_tags_are_found_as_the_pattern_does`, `rendering_time_is_linear_in_the_field`; `cloze::tests::a_mathjax_opener_…`; `browser::table::tests::question_cell_shows_…`; `protocols::media::tests::a_card_picture_is_served_whatever_its_name`. The three pattern comparisons, the cloze test and the browser cell test also passed on the old code: they guard against regressions. `a_long_media_path_…` and the protocol test were only run with the fix in place.

## Checks
- Red: 5 of the 10 new tests then written failed on the old code (names, paths ×3, time); the other 5 are the guards named above.
- Green: 766 `jade-core` unit tests (text, template, latex, cloze, cardgen, media, notes, browser, import_export, image_occlusion); clippy on `jade-core` and `jade-app` (all targets) and `cargo fmt --check` clean.
- 77 `jade-app` tests (protocols, media, render) and all 30 parity tests passed before one last edit: a faster check in `media_paths.rs::needs_encoding`. After it, only the core tests and clippy were run again.

## Speed (release build, best of 20)
- Stripping tags from an 820-character field: 12.1 µs with the pattern, 4.2 µs now.
- Encoding media paths is new work: about 2 to 4 µs per side for that field, 0.3 ms for a side holding a 1.1 MB embedded picture. Browser cells skip it.
- The LaTeX scan was not timed alone; searching the same field for its closer takes 0.37 µs, the old pattern took 0.34 µs. The sound and speech scanner was not timed against its pattern.

## Not run
- No real web view: the URL is resolved with the `url` crate (WHATWG rules) and the protocol's own name parser. No Playwright, Vitest, tsc or eslint (no app TypeScript changed). No full Rust suite or gates (master).
- No test calls the `media_add_file` command itself (one line); the core method it calls is tested.

## Other bugs seen, not fixed
- `HTML_MEDIA_TAGS` and the underscore-file patterns (`text/mod.rs`) can still be quadratic on odd quoting: field checksums, import, Check Media and export, not card rendering.
- `text::media_filename` trims names, so Check Media does not match a file whose name starts with a space (Anki does not trim, `rslib/src/text.rs:283-312`). From reading only.
- `[sound:]x]` plays `]x` in Jade; it is text in Anki (`card_rendering/parser.rs:112-117`).
- Jade keeps `}}` inside MathJax as text in a cloze; Anki 26.09.4 in anki-ref closes the cloze there (`rslib/src/cloze.rs:82-110`). Not listed as a deviation in ANALYSIS §13.

## Notes
- `public-api.txt` was behind the base: regenerating it also records the typed-answer functions of STUDY-WIRE.
- Skills loaded: none. Owner answers applied: A-COLPKG-MEDIA-ANKI-NAMES (package names stay), A-Q12 (CSS `url()` untouched).
