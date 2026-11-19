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
- P02.03 must raise EmptyKey/emptyFieldName at render time.
- Tokenizer has "exhausted" shortcuts (end tag absent -> stop rescanning); `parser::tests::shortcuts_match_plain_rescanning` proves equivalence; keep it if you touch the tokenizer.
- `#[allow(dead_code)]` on `ParsedNode`/`nodes()` until P02.03 reads them — remove then.

## Ideas for later steps
- P02.03: renderer walks `ParsedTemplate::nodes()`; Comment renders as `<!--{text}-->`; empty key + filters renders filters on "" (Anki); unknown field -> inline error "Found '{{filters:key}}', but there is no field called 'key'".
- P02.05/P02.08: add `renders_with_fields`, `rename_and_remove_fields`, `to_template_string` (legacy templates serialise in `{{ }}` syntax) to parser.rs.
- P02.03 filters (`text:`, field-empty check) should reuse `strip_html_exact`, not `strip_html`.
- P02.09 AV-tag extraction can reuse the `AV_TAGS` regex pattern from text/.
