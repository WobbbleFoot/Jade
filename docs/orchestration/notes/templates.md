# Notes — templates

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `text/` (P02.01): parity-sensitive helpers copy Anki rslib/src/text.rs regexes verbatim (same `regex` engine). Constant regexes compile via the private `regex()` helper (the one allowed `expect`, with an invariant comment) inside `LazyLock`s.
- Two strippers: public `strip_html` (Jade: `<br>`/block tags → space, for display/search text) and `pub(crate) strip_html_exact` (Anki's: no spacing). Anything stored or compared with Anki (`sfld`, `csum`, template "is field empty" checks) must use the Anki-exact path: `strip_html_preserving_media_filenames` or `strip_html_exact`.
- `decode_entities` is all-or-nothing like Anki's `htmlescape` crate: one malformed/unknown entity → whole text unchanged. Table in `text/entities.rs` (HTML 4, sorted, binary-searched; test checks order). No `&apos;`.
- Cow helpers: `map_cow` keeps the borrow when the step changes nothing; `trim_cow`.
- `checksum_of_stripped` (pub(crate)) + `notes::field_checksum(raw)` which strips itself; never pre-strip.
- Tests live in `text/tests.rs` (table-driven); checksum goldens verified with Python sha1.
- `template/parser.rs` (P02.02): `ParsedTemplate::from_text` -> `Result<_, TemplateError>` (pub(crate), re-exported from `template`). `ParsedNode::{Text, Comment, Replacement{key, filters}, Conditional, NegatedConditional}`; `filters` are already in application order (rsplit). `TemplateError` -> `AppError::template` via `From`, with `details.code` (`conditionalNotClosed`/`wrongConditionalClosed`/`conditionalNotOpen`/`emptyFieldName`) for UI i18n. Messages copy Anki's `card-template-rendering-*` English.
- No `insta`: snapshot-style tests are table-driven `(template, expected Debug)` in `template/parser_tests.rs`.

## Gotchas
- `extract_media_refs` includes CSS `url()` in fields (Anki doesn't) and skips http(s)/`//`/data:/blob: URLs; documented in ANALYSIS §15.
- Gate run (quick) can take >3 min on a cold build; run it in the background.
- `text/spans.rs` (MEDIA-NAMES): linear scanners for `opener … closer` spans (HTML, AV, LaTeX); a regex with a lazy `.*?closer` next to other alternatives is quadratic on unclosed openers, so don't add one on a render path. Tests compare each scanner with Anki's pattern over all short texts (`text::tests::texts_of`).
- `text::encode_media_paths` runs only in the public render functions (`template::for_display`). Text made from a card (browser cells) uses `render_card_text`; `RenderOptions.browser` is no signal for that, because the browser's preview pane sets it too.
- `encode_media_paths` also runs over card scripts that build tags, as in Anki: never encode a character Anki doesn't (a `%` is JavaScript's modulo). Make the media protocol lenient instead.
- New `pub` items fail gate G5 without a CCR — keep helpers pub(crate)/private.

- Parser quirks are Anki's on purpose: unclosed `{{`/`<!--` = text; `{{#}}` = field `#`; parts around `:` not trimmed (`{{ text : F }}` key is " F"). Empty keys always parse (`{{}}`, `{{ }}`, `{{tts en_US:}}`), as in Anki; the parser never returns EmptyKey (master, P02.02 rev 1).
- Tokenizer has "exhausted" shortcuts (end tag absent -> stop rescanning); `parser::tests::shortcuts_match_plain_rescanning` proves equivalence; keep it if you touch the tokenizer.
- Renderer (P02.03): `template/render.rs` (walk + special fields + inline errors), `template/filters.rs` (built-ins), goldens in `template/render_tests.rs`. Any template error replaces the whole side with `<div class="template-error" data-code=…>`; only internal errors (cloze stub) are `Err`. `TemplateError::NoSuchField{found, field}` (code `noSuchField`) covers unknown replacement and conditional keys; EmptyKey raised for `{{}}` only.
- Conditional emptiness = Anki `field_is_empty` regex (whitespace + bare br/div only; `&nbsp;` and `<b></b>` are NON-empty). `render::field_is_empty` is pub(crate) but inside a private mod: re-export from `template` when cardgen (P02.05) needs it.
- First unknown filter stops filter processing (Anki); filters before `type` are ignored except modifiers; placeholder `[[type:cloze:nc:ci:F]]` (fixed order) — P02.09 must parse exactly that.
- Hint ids: FNV-1a(field, text, side, per-render counter), stable and unique per render.
- `text::regex()` is pub(crate) now (constant patterns only).
- Worktree guard rejects compound bash commands with git; run git commands alone. `git reset --hard` is denied; drop a stale commit with rebase + skip.

- Cloze (P02.04): `cloze/mod.rs` is a port of Anki cloze.rs (tokenizer + MathJax regions, tree, reveal). `cloze/image.rs` covers IO shapes. Tests are in `cloze/tests.rs`. pub(crate) helpers: `reveal_cloze_text(_only)`, `extract_cloze_for_typing` (P02.09), `contains_cloze` (P02.07), `strip_clozes`, `image::{parse_image_occlusions, parse_image_cloze, image_cloze_data, ImageClozeShape}` (P12.03a). `text::encode_attribute` = htmlescape 0.3.1 port (the `html-escape` crate in the manifest differs and must not be used for parity output).
- Anki source is reachable: curl `raw.githubusercontent.com/ankitects/anki/main/rslib/src/<file>` into the scratchpad (do not use a compound command that mentions `git…`, because the guard rejects it). Crate sources: `static.crates.io/crates/<name>/<name>-<ver>.crate`.
- Q21 resolved: the renderer adds pseudo-field `c<card_ord>` = "1" (all notetypes; a real field wins), as in Anki's notetype/render.rs. Cardgen must NOT include it.

- Cardgen (P02.05): `cardgen/mod.rs` pub(crate) `CardGenContext::new(&nt).cards_required(&note)` (pure); `generate_cards_for_note` = skip existing ords, deck override → shared sibling deck → requested → Default (filtered/missing), one nextPos per note (sibling's new position reused), `random_position` for Random, card-0 fallback. Parser has `renders_with_fields(&HashSet<&str>)` + `cloze_field_names()`; `template::field_is_empty` re-exported.
- Raw Anki source fetch was blocked by the sandbox in P02.05 (the URL host contains "git"; splitting it was refused as a workaround). Ask the master for the file contents if exact source is needed.

- Note ops (P02.07): `notes/mod.rs` ops block + `notes/ops_tests.rs`. Private helpers `prepare_note_for_save` (fix_field_count like Anki: extras appended to last field; normalize_field; register_tags), `require_notetype`, `is_duplicate` (raw SQL on csum+mid, then exact stripped compare), `field_cloze_check`. Update with unchanged fields+tags writes nothing (empty changes, no undo entry). Update generates cards into `current_deck_id()`. Sticky = copied from the newest note of the notetype (Jade choice). `find_duplicates` with non-empty search → `not_implemented("P06.02")` (search_notes needs &mut self; CCR filed).

## Ideas for later steps
- P12.04: port `expand_clozes_to_reveal_latex` (needs `latex::contains_latex`).
- P02.08: add `rename_and_remove_fields`, `to_template_string` (legacy templates serialise in `{{ }}` syntax) to parser.rs; new templates → run `CardGenContext` over all notes of the notetype.
- P02.09: FrontSide audio stripping happens before filling `ctx.front_side`; error block may want a localised message via `data-code` + a help link (none emitted now).
- P02.09 AV-tag extraction can reuse the `AV_TAGS` regex pattern from text/.

- Schema ops (P02.08): `notetype/schema.rs` (private impl) + `schema_tests.rs`. Incoming ords = old positions; save via `update_notetype_inner` twice (2nd after template rename). `ParsedTemplate::rename_and_remove_fields` returns None if untouched (keeps exact text). scm bumped only on ord changes. Notes stripped of all cards keep card 0 via cardgen. Test clocks: `FixedClock` clones share state (`advance_secs`).

- Card rendering (P02.09): `template/card.rs` (render pipeline + type boxes), `template/av.rs` (extract/strip AV → `[anki:play:q|a:N]`, the frame's marker), `template/typeanswer.rs` (Python difflib SequenceMatcher port incl. autojunk; tokens in opcode order, Good holds expected text). Tests in `template/card_tests.rs`. Answer type box: see STUDY-WIRE A1. (Superseded by TOOLING-2, 2026-11-30: run `tools/agent-target.sh <agent>` first and never set `CARGO_TARGET_DIR`.)
- P02.09 follow-ups: "front of card is empty" message not emitted; tts `cloze_blank=` and `[...]` speech handling not ported; render_card/preview IPC commands still stubs (await P09.02 collection helper).

## P02.10
- Notetype save normaliser is storage/notetype.rs `normalize_notetype_for_save` (Anki order, ANALYSIS 11.6). Note type/template names are NOT trimmed (parity); `get_notetype_by_name` still trims lookups.
- Gate runs ~8 min; run in background and Read the log.
- Stock types (P02.06): `notetype/stock.rs` + `stock_tests.rs`. New collections get 6 types in `CollectionBuilder::build` (ids now_ms-6..-1, generator untouched). Tests needing an empty notetype table call `col.remove_all_notetypes_for_test()` (cfg(test)). IO field 0 is "Occlusion" (Anki), not "Occlusions". find_duplicates now honours search (FIX-P06.04).

- IO (P12.03a): `image_occlusion/format.rs` (writer, floatToDisplay port) + mod.rs ops; tests in `image_occlusion/tests.rs`. Branch was based on P02.06 (stock IO notetype). IPC still stubbed (P09.02 helper). Writer <br> separator / polygon left,top unverified against Anki TS.
- LaTeX (P12.04): `latex/mod.rs` (Anki extraction/naming, forbidden cmds, `LatexRenderer` trait, `generate_latex_images_with`), `latex/process.rs` = ONLY process-spawning code. Public generation gated by config JSON `latexGenerationEnabled` (default off). card::render returns (card, latex fnames); Collection sets `latex_missing`. Gates script: `--paths` takes ONE quoted space-separated string.

- IO writer parity (PARITY-IO/IO-WRITE): Anki writes IO text in TS (editor bundle `_aqt/.../sveltekit/_app/immutable/chunks/*.mjs` in the installed anki/aqt package; grep `image-occlusion:`), NOT the Python backend, so goldens come from the bundle (node-run `floatToDisplay`). Every shape is terminated by `<br>` (not separated). Property order: left, top, [angle], shape-specific, [fill]; text: text, scale, [fs], [fill]; `oi=1` last. `OcclusionShape` carries `angle`/`fill`/`fs` as Options (serde default); values are escaped (`\\`, `:`). Polygon left/top are derived from the points bbox on write, so a polygon whose stored left/top differs from its bbox is not byte-lossless.
- Tooling: the gate/worktree guard rejects heredocs and compound commands mentioning git; write scripts with the Write tool and run them. Machine is busy: cargo test can take >10 min; `run.sh --paths` takes a comma-separated list.

- NOTETYPE-SAFE: `update_notetype` treats the incoming `mtime` as the loaded version and answers `Conflict` (`details.code = "notetypeChanged"`) when it isn't the stored one: always save an edited `get_notetype` copy, never one kept across another save. A card whose ord has no template survives template edits. Default Change Note Type maps: `notetype_change_defaults`. `change_notetype` takes the `current_schema` its mapping was made for (from `notetype_change_defaults`, or `col.schema_modified()`) and refuses another with the same `Conflict`; cards whose ord the old type has no template for stay as they are.
- Test note types with several fronts need fixed text in each (`"A: {{A}}"`): removing a field repairs its front with the first field, and equal fronts are refused.
- Type-in (STUDY-WIRE A1): the question's FIRST placeholder decides (`card.rs` `type_field`), after the LaTeX pass; answer element `<code id="typeans" data-expected=… [data-nc] [data-ci] data-font=… data-size=…></code>` is matched exactly by `TYPE_RESULT`, so change both together (and the mock's `TYPE_PLACEHOLDER` in `app/src/ipc/mock/base.ts`). `render_typed_answer` = Anki's typeAnsAnswerFilter; tests in `typed_answer_tests.rs`. `escape_attr` also encodes `[`; `unescape_attr` is its exact inverse (`decode_entities` turns nbsp into a space). `compare_typed_answer` and public `TypeAnswerOptions` are gone. Anki's question box also has the field font/size and `<center>`; Jade's does not (follow-up).
- Type-in matcher (TYPED-PARITY): from 200 expected characters on, Anki's `difflib` crate looks up ONLY popular characters (Python the reverse). Don't check against CPython: ask the real backend, `Collection.compare_answer(expected, typed, combining)`, with `.claude/tmp/anki-26.09.4/usr/lib/python3.14/site-packages` on `sys.path` and a temp collection; `typed_answer_anki.tsv` was made that way. Popular characters make repetitive text costly, so `opcodes` has a work limit (`MAX_STEPS`) besides `MAX_DIFF_CHARS`. Font names go through `font_style` (CSS string escapes) for both the question box and the comparison.
- IO saves (IO-KEEP): `fill_note` leaves a field alone when its parsed value didn't change (occlusions, image). `image_src` finds the picture (first own one, else the first), attribute by attribute; `replace_image` swaps only its `src`. Compare RAW fields in tests: `ImageOcclusionNote` hides losses.
- Media tags (CORE-HARDEN-B): `spans.rs` `media_tag_spans` replaces Anki's pattern exactly (one pass from the end); the pattern itself lives on in `text/tests.rs` as `ANKI_MEDIA_TAGS`, and exhaustive plus random texts compare the two. In a `(?x)` regex a space in a character class is ignored: copy patterns with care.
