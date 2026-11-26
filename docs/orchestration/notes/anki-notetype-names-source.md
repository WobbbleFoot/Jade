# Anki notetype name rules — source facts (read by master 2026-11-28)
Source: ankitects/anki rslib/src/notetype/{mod,fields,templates}.rs (main). `prepare_for_update` order:
1. Notetype name: remove `"`; require non-empty ("Empty notetype name"). Not trimmed.
2. normalize_names: NFC for notetype, field and template names.
3. Field fix_name: require non-empty; remove `:` `{` `}` `"` anywhere; then trim() and trim_start_matches(`#` `/` `^` whitespace); require non-empty after ("Field name: …"). Example: `"  # /^ t:e{s\"t} field name #/^  "` → `"test field name #/^"`.
4. Template fix_name: require non-empty; remove `"`; require non-empty ("Template name contains only quotes"). Not trimmed.
5. ensure_names_unique: templates then fields (separately), case-insensitive (UniCase); append `+` until unique.
6. Notetype name unique vs storage (skip own id): append `+`.
7. require ≥1 field, ≥1 template.
SPECIAL_FIELDS {FrontSide, Card, CardFlag, Deck, Subdeck, Tags, Type, CardID} only affect template-reference validation — never reject field/template names.
