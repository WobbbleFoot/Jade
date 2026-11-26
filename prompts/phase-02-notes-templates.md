# Phase 02 — Note types, templates, cloze, card generation, rendering

**Outcome:** notes can be added and edited; cards are generated exactly like Anki; any card can be rendered to question/answer HTML with audio tags extracted.

---

### P02.01 — HTML and text utilities
**Read:** ANALYSIS §3.2 (csum), §15.
**Do:** `text` module: `strip_html` (tags removed, `<br>`/block → space, entities decoded), `strip_html_preserving_media_filenames` (keeps `img src` / `[sound:]` names), `decode_entities`, `normalize_to_nfc`, field normalisation (remove ASCII control chars except `\n` and `\t`), `extract_media_refs(html) -> Vec<MediaRef>` (img/src, `[sound:]`, `<source>`, `<object data>`, CSS `url()`), `html_to_text_line` for the browser. Finish the checksum helper.
**Tests:** table-driven cases incl. nested tags, entities, comments, `<img>` with odd quoting.
**Commit:** `feat(core): HTML/text utilities (P02.01)`

### P02.02 — Template parser
**Read:** ANALYSIS §12.
**Do:** `nom` tokenizer for `{{…}}`, `<!-- -->` comments and the legacy alt syntax `{{=<% %>=}}`; classify handles: `#` open conditional, `^` negated, `/` close, else replacement. Replacement key = last `:`-separated part; filters = remaining parts **right-to-left** (`rsplit(':')`). Build a `ParsedTemplate` tree; errors: unclosed/mismatched conditional, empty key — each with a user-readable message.
**Tests:** `insta` snapshots of parse trees for ~30 templates (incl. whitespace in handles, nested conditionals, comments containing `{{`).
**Commit:** `feat(core): template parser (P02.02)`

### P02.03 — Template renderer and filters
**Read:** ANALYSIS §12, §14.
**Do:**
- `render(template, field_map, context) -> Vec<RenderedNode>` (text + unresolved filter nodes for later JS-side filters), joining to HTML.
- Special fields `Tags, Type, Deck, Subdeck, Card, CardFlag, CardID` (real fields win); `FrontSide` only on the answer side.
- Conditionals use "non-empty after stripping HTML whitespace".
- Filters: `text`, `hint` (unique id per card render), `type` (emit `[[type:…]]` placeholder with `cloze`/`nc`/`ci` modifiers; any other filter before `type` is ignored), `cloze` / `cloze-only` (delegate to P02.04), `furigana` / `kana` / `kanji` (`漢字[かんじ]` → `<ruby>`), `tts` (emit `[anki:tts lang=… voices=…]…[/anki:tts]`-style AV tag), unknown → unchanged.
- Errors render as an inline, styled message (not a panic).
**Tests:** golden renders for Basic, reversed, optional reversed, type-in, furigana, hint, special fields, missing field error.
**Commit:** `feat(core): template renderer and filters (P02.03)`

### P02.04 — Cloze engine
**Read:** ANALYSIS §13.
**Do:** Parser for `{{cN::text::hint}}`, multi-ordinal `c1,2`, **nesting**; `cloze_ordinals(text) -> BTreeSet<u16>`; render question/answer for ordinal N with the exact span markup in §13 (`class="cloze"`, `data-cloze` (HTML-escaped answer, question side only), `data-ordinal`, `cloze-inactive`); `[...]` or `[hint]`; `cloze_only`; MathJax `\(…\)` inside clozes preserved; `image-occlusion:` prefix detection returning shape data.
**Tests:** nested clozes, overlapping ordinals, hints, HTML inside clozes, MathJax, empty cloze.
**Commit:** `feat(core): cloze engine (P02.04)`

### P02.05 — Card generation
**Read:** ANALYSIS §11.5.
**Do:** `CardGenContext` per notetype (pre-parsed templates). `cards_required(note) -> Vec<(ord, target_deck)>`: normal = template front renders non-empty (FrontSide empty, conditionals honoured); cloze = one per ordinal. Deck resolution: template deck override → requested deck → (if filtered or missing) Default. New-card due = `nextPos` (increment) or random position when the preset's insert order is Random. Generation is **additive** only. `empty_cards_report()` lists cards whose front now renders empty.
**Tests:** port the scenarios listed in ANALYSIS §11.5 (basic, multi-cloze, `{{#Tags}}`, FrontSide empty, special-field collision, skip existing ords).
**Commit:** `feat(core): card generation (P02.05)`

### P02.06 — Stock note types with beautiful default styling
**Read:** ANALYSIS §11.4; DESIGN_SYSTEM §2.2.
**Do:** Create Basic, Basic (and reversed card), Basic (optional reversed card), Basic (type in the answer), Cloze, Image Occlusion (fields: Occlusions, Image, Header, Back Extra, Comments — tag field configs) in new collections, each with `original_stock_kind`. Default CSS: system font stack, 22 px, line-height 1.5, centered, comfortable max-width, `.nightMode` dark palette, refined `.cloze` (accent colour, semibold), `hr#answer` as a soft hairline, responsive images. Templates use `{{FrontSide}}<hr id=answer>…`.
**Tests:** new collection contains the six types; their templates parse with no errors.
**Commit:** `feat(core): stock note types (P02.06)`

### P02.07 — Note operations
**Read:** ANALYSIS §3.2, §11.5.
**Do:** `add_note(note, deck_id)`, `add_notes(batch)`, `update_note(note)` (normalise fields, recompute `sfld`/`csum`, register tags, generate new cards additively, bump mtime/usn only if changed), `remove_notes(ids)` (graves), `note_fields_check(note) -> Normal | Empty | Duplicate | MissingCloze | NotetypeMismatch…`, `find_duplicates(notetype, field, search)`. All via `transact`.
**Tests:** duplicate detection uses csum then exact stripped comparison within the same notetype; unchanged update is a no-op; undo works.
**Commit:** `feat(core): note operations (P02.07)`

### P02.08 — Note type schema operations
**Read:** ANALYSIS §11, §23 (schema change).
**Do:** Add/rename/remove/reorder fields (rewrite every note's `flds`; rename updates `{{Field}}` references in templates), add/rename/remove/reorder templates (remap card ords; removing deletes those cards after a "N cards will be deleted" check), change sort field (recompute `sfld`), CSS/template text edits, clone notetype, delete notetype (with notes), **change notetype of notes** with field and template mapping. Schema-affecting ops bump `col.scm` and flag "full sync required".
**Tests:** reorder fields keeps data aligned; rename propagates to templates; change-notetype mapping incl. dropped fields.
**Commit:** `feat(core): note type schema operations (P02.08)`

### P02.09 — Card rendering API and type-in comparison
**Read:** ANALYSIS §12, §14; ARCHITECTURE §6.
**Do:** `render_card(card_id, RenderOpts { browser: bool, partial: bool }) -> RenderedCard { question_html, answer_html, css, question_av_tags, answer_av_tags, notetype_kind, ord, template_name }`: extract `[sound:x]` and tts tags into AV lists replaced by `<button class="replay" data-av="q|a" data-idx="n">` markers; answer-side `FrontSide` has audio stripped. `compare_typed_answer(expected, provided, opts{nc, ci}) -> Vec<DiffToken>` producing good/bad/missed tokens. Rendering a *preview* of an unsaved note is supported (for the Add screen).
**Tests:** audio extraction order; FrontSide audio stripped; diff snapshots incl. combining characters.
**Commit:** `feat(core): card rendering and type-in comparison (P02.09)`

### P02.10 — Notetype name normalisation and validation
**Read:** ANALYSIS §11.6 (RULE); notes/anki-notetype-names-source.md
**Do:** Port Anki's prepare_for_update name rules into the notetype save path (added 2026-11-28 after CCR-20 found no validation).
**Tests:** Anki's own example and each rule; duplicates; NFC.
**Commit:** `feat(notetype): name rules (P02.10)`
