# Notes — templates

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- `text/` (P02.01): parity-sensitive helpers copy Anki rslib/src/text.rs regexes verbatim (same `regex` engine). Constant regexes compile via the private `regex()` helper (the one allowed `expect`, with an invariant comment) inside `LazyLock`s.
- Two strippers: public `strip_html` (Athena: `<br>`/block tags → space, for display/search text) and `pub(crate) strip_html_exact` (Anki's: no spacing). Anything stored or compared with Anki (`sfld`, `csum`, template "is field empty" checks) must use the Anki-exact path: `strip_html_preserving_media_filenames` or `strip_html_exact`.
- `decode_entities` is all-or-nothing like Anki's `htmlescape` crate: one malformed/unknown entity → whole text unchanged. Table in `text/entities.rs` (HTML 4, sorted, binary-searched; test checks order). No `&apos;`.
- Cow helpers: `map_cow` keeps the borrow when the step changes nothing; `trim_cow`.
- `checksum_of_stripped` (pub(crate)) + `notes::field_checksum(raw)` which strips itself; never pre-strip.
- Tests live in `text/tests.rs` (table-driven); checksum goldens verified with Python sha1.

## Gotchas
- `extract_media_refs` includes CSS `url()` in fields (Anki doesn't) and skips http(s)/`//`/data:/blob: URLs; documented in ANALYSIS §15.
- Gate run (quick) can take >3 min on a cold build; run it in the background.
- New `pub` items fail gate G5 without a CCR — keep helpers pub(crate)/private.

## Ideas for later steps
- P02.03 filters (`text:`, field-empty check) should reuse `strip_html_exact`, not `strip_html`.
- P02.09 AV-tag extraction can reuse the `AV_TAGS` regex pattern from text/.
