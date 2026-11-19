# Notes — templates

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `text/` (P02.01): parity-sensitive helpers copy Anki rslib/src/text.rs regexes verbatim (same `regex` engine). Constant regexes compile via the private `regex()` helper (the one allowed `expect`, with an invariant comment) inside `LazyLock`s.
- Two strippers: public `strip_html` (Athena: `<br>`/block tags → space, for display/search text) and `pub(crate) strip_html_exact` (Anki's: no spacing). Anything stored or compared with Anki (`sfld`, `csum`, template "is field empty" checks) must use the Anki-exact path: `strip_html_preserving_media_filenames` or `strip_html_exact`.
- `decode_entities` is all-or-nothing like Anki's `htmlescape` crate: one malformed/unknown entity → whole text unchanged. Table in `text/entities.rs` (HTML 4, sorted, binary-searched; test checks order). No `&apos;`.
- Cow helpers: `map_cow` keeps the borrow when the step changes nothing; `trim_cow`.
- `checksum_of_stripped` (pub(crate)) + `notes::field_checksum(raw)` which strips itself; never pre-strip.
- Tests live in `text/tests.rs` (table-driven); checksum goldens verified with Python sha1.
- `template/parser.rs` (P02.02): `ParsedTemplate::from_text` -> `Result<_, TemplateError>` (pub(crate), re-exported from `template`). `ParsedNode::{Text, Comment, Replacement{key, filters}, Conditional, NegatedConditional}`; `filters` are already in application order (rsplit). `TemplateError` -> `AppError::template` via `From`, with `details.code` (`conditionalNotClosed`/`wrongConditionalClosed`/`conditionalNotOpen`/`emptyFieldName`) for UI i18n. Messages copy Anki's `card-template-rendering-*` English.
- No `insta`: snapshot-style tests are table-driven `(template, expected Debug)` in `template/parser_tests.rs`.

## Gotchas
- `extract_media_refs` includes CSS `url()` in fields (Anki doesn't) and skips http(s)/`//`/data:/blob: URLs; documented in ANALYSIS §15.
- Gate run (quick) can take >3 min on a cold build; run it in the background.
- New `pub` items fail gate G5 without a CCR — keep helpers pub(crate)/private.

- Parser quirks are Anki's on purpose: unclosed `{{`/`<!--` = text; `{{#}}` = field `#`; parts around `:` not trimmed (`{{ text : F }}` key is " F"). Empty keys always parse (`{{}}`, `{{ }}`, `{{tts en_US:}}`), as in Anki; the parser never returns EmptyKey (master, P02.02 rev 1).
- Tokenizer has "exhausted" shortcuts (end tag absent -> stop rescanning); `parser::tests::shortcuts_match_plain_rescanning` proves equivalence; keep it if you touch the tokenizer.
- Renderer (P02.03): `template/render.rs` (walk + special fields + inline errors), `template/filters.rs` (built-ins), goldens in `template/render_tests.rs`. Any template error replaces the whole side with `<div class="template-error" data-code=…>`; only internal errors (cloze stub) are `Err`. `TemplateError::NoSuchField{found, field}` (code `noSuchField`) covers unknown replacement and conditional keys; EmptyKey raised for `{{}}` only.
- Conditional emptiness = Anki `field_is_empty` regex (whitespace + bare br/div only; `&nbsp;` and `<b></b>` are NON-empty). `render::field_is_empty` is pub(crate) but inside a private mod: re-export from `template` when cardgen (P02.05) needs it.
- First unknown filter stops filter processing (Anki); filters before `type` are ignored except modifiers; placeholder `[[type:cloze:nc:ci:F]]` (fixed order) — P02.09 must parse exactly that.
- Hint ids: FNV-1a(field, text, side, per-render counter), stable and unique per render.
- `text::regex()` is pub(crate) now (constant patterns only).
- Worktree guard rejects compound bash commands with git; run git commands alone. `git reset --hard` is denied; drop a stale commit with rebase + skip.

## Ideas for later steps
- P02.04: replace the `STUB(P02.04)` dispatch test in `render_tests.rs` (`cloze_filters_dispatch_to_cloze_engine`) with real cloze goldens. Cloze fns get `ctx.card_ord` (1-based). Consider `{{#c1}}` truthiness (Anki may set cN non-empty for cloze notetypes; currently always false) — verify against Anki source.
- P02.05/P02.08: add `renders_with_fields`, `rename_and_remove_fields`, `to_template_string` (legacy templates serialise in `{{ }}` syntax) to parser.rs.
- P02.09: FrontSide audio stripping happens before filling `ctx.front_side`; error block may want a localised message via `data-code` + a help link (none emitted now).
- P02.09 AV-tag extraction can reuse the `AV_TAGS` regex pattern from text/.
