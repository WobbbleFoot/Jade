# CCR-20 — Render a preview from an unsaved note type

## Summary
- Added `Collection::render_notetype_preview(&mut self, notetype: &Notetype, note: &Note, template_idx: usize, options: RenderOptions) -> Result<RenderedCard>` in `crates/core/src/template/mod.rs`. It reuses the P02.09 `card::render` pipeline (AV markers, type-in boxes), with templates, fields and CSS taken from the argument. No transact, no writes. `&mut self` matches `render_note_preview`.
- Validation (`InvalidInput`): note field count != notetype field count; `template_idx` out of range (cloze: any idx < 65536, since the single template serves all ordinals); no templates.
- Tauri stub `notetypes_render_preview(notetype, note, template_idx: u32, options)` in `commands/render.rs` (registered in `commands/mod.rs`, returns `not_implemented("CCR-20")` until the P09.02 helper exists).
- Docs: `docs/contracts/core-api.md`, `ipc.md`, `public-api.txt` regenerated. Master regenerates bindings.
- Tests (card_tests.rs): unsaved template edit and CSS edit shown, stored notetype unchanged; out-of-range idx and field-count mismatch error; cloze notetype ord 2. All 3 pass.
- Owner answers applied: A-P16.01 and A-Q6 (the "all" entries; no external data read here). No step-specific answers.
- LaTeX links: P12.04 is not merged, so none are produced yet; the shared pipeline will pick them up.

## Anki's real field/template name rules (from memory of rslib/src/notetype; Anki source fetch is blocked by the sandbox, so UNVERIFIED)
- Core currently has no name validation (grep found none), so this is a gap to close.
- Anki `normalize_names`: strip leading chars `#`, `^`, `/` and whitespace; remove forbidden characters `:`, `"`, `{`, `}`; trim; an empty result becomes "Unnamed"; duplicates (case-insensitive, Unicode-folded) get `+` appended until unique. Applies to field names and template names alike.
- Anki does not reject special names like `FrontSide` at the rslib level (the template renderer treats them specially); I do not recall a reserved-name list. ui-authoring should compare its rules to the list above.

## Gates
Merge-level run log: `docs/orchestration/reports/assets/CCR-20/gates.log` (an earlier run failed G1 only from "Disk quota exceeded", rerun after restart). See final status in the handback.
