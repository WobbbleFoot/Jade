# Report DS-3 — TagInput primitive
**Agent:** design-system · **Branch:** agent/design-system/DS-3 · **Base:** main@c5f60b0
**Status:** DONE

## Lane check
No phase-14 step is left for design-system. The plan has no P14.04+ for this lane, and P14.03 is in review. My next plan step, P15.04, is blocked: P11.18, P11.16, P11.13, P12.09 and P13.07 are not ticked in PROGRESS.md (only P12.07b is). This step therefore delivers the TagInput that ui-authoring asked for in P11.06b.

## Summary
- **`TagInput`** (`app/src/design/primitives/TagInput.tsx`, exported from the primitives index) follows DESIGN_SYSTEM §5.3 ("Tags: token field with autocomplete"). It is a Base UI Autocomplete with tag chips and **no magnifier**, an `input type="text"` (not search) and `enterKeyHint="done"`.
  - Space, Enter, comma or blur commit the typed text. Pasted text is split the same way (`splitTags`: whitespace, ideographic space, commas), and the unfinished tail stays in the field.
  - Duplicates are ignored case-insensitively.
  - Backspace at the start removes the last tag. Each chip has a remove button whose name comes from `removeLabel(tag)`.
  - Nothing commits during an IME composition.
  - Suggestions are strings the caller provides (from the core); picking one adds it.
  - Chips sit in a `<ul>` named by the field's `aria-label`. The field also takes its name from a surrounding `FormField`/`FormRow`.
- **Props (new contract):** `tags`, `onTagsChange`, `removeLabel`, `inputValue?`/`onInputValueChange?`, `suggestions?`, `suggestionsLabel?`, `placeholder?`, `size?`, `disabled?`, `inputRef?`, `aria-label?`/`aria-labelledby?`, `className?`. The chip styling reuses SearchField's token classes, so chips look the same in both fields.
- **Gallery:** a new `tag-input` section (Inputs group, added to `section-ids.ts`). It shows a live field with suggestions, an empty field with a placeholder, many wrapping tags with a long one truncated, a disabled field, and a field inside a FormField.

## Migrating P11.06b's tags field (ui-authoring)
Replace the `SearchField` and the wrapper's Enter handler with:
```tsx
<TagInput aria-labelledby="note-editor-tags" placeholder={STRINGS.tags.placeholder}
  tags={tags} onTagsChange={onTagsChange} removeLabel={STRINGS.tags.remove}
  inputValue={tagText} onInputValueChange={setTagText}
  suggestions={matching} suggestionsLabel={STRINGS.tags.suggestions} />
```
`addTags`/the Space regex and `clearLabel` are no longer needed, and suggestions become plain strings.

## Tests
| Test | Proves |
|---|---|
| `TagInput.test.tsx` › splitTags | whitespace, ideographic space and comma splitting; empty pieces dropped |
| › no search icon, type text | the request itself |
| › commits on Space/Enter/comma/blur | each separator commits, and the unfinished tail is kept until blur |
| › duplicates + paste | case-insensitive dedupe; a paste commits in one `onTagsChange` |
| › removal | the chip button and Backspace at the start |
| › IME | no commit while composing; Enter after compositionend commits |
| › suggestion pick | a picked suggestion is added and the field cleared |
| › FormField label | the field is named by the surrounding FormField |

## Gates
- Quick: `G0 PASS`, `G1 PASS — vitest 409`, `G8 PASS` → `GATES quick: PASS G0 G1 G8` (`assets/DS-3/gates.log`).
- Playwright, `PW_VISUAL=1` with 1 worker, `tag-input`: axe in light/dark/light-hc plus visual in light/dark/light-hc gave **6 passed** (`assets/DS-3/pw-tag-input.log`). The new baselines were generated with `--update-snapshots` and checked by eye.
- The tests were written before the implementation, but I didn't record a failing run before implementing.

## Decisions & assumptions
- Owner answers applied: none (no entry for this step; the "all" entries A-P16.01 and A-Q6 don't apply to a UI primitive).
- Commas commit like spaces, because tags can't contain either in practice and comma is the common habit. If ui-authoring wants comma as a literal character, it can be made a prop later.
- When disabled, chips keep the accent colour (the same as SearchField). Disabled styling for chips could be a P15.06 polish item.

## Requests to master
- None. No dependencies and no CCRs (new component only).

## Screenshots
`app/e2e/__screenshots__/gallery.visual.spec.ts/tag-input-{light,dark,light-hc}.png`
