# APP-WORDS: app texts that were wrong or led nowhere

## Old and new, for the designer

| Where | Old | New | Checked against |
|---|---|---|---|
| Settings › Backups, note | To restore a backup, use Switch Profile › Restore from Backup. | To restore a backup, choose Switch Profile… › Backups › Restore… | `actions.json` `switchProfile`; `profiles.json` tab "Backups", button "Restore…" |
| Settings › General, "On launch, show" | Decks | Today | `AppFrame.tsx`: `home` keeps the first screen, Today (`next-launch.test.tsx`) |
| Export, "Support older versions" hint | Slower and larger, but opens in apps from before 2021. | Slower and larger, but also opens in older versions of Anki, before 2.1.50. | see "Version rule" |
| Import, backup notice | …so you can restore it from Profiles → Backups if needed. | …so you can restore it from Switch Profile… › Backups if needed. | as the first row |
| Import, text file not in UTF-8 | The file couldn’t be imported. It may be damaged or from an unsupported version. | This text file isn’t saved as UTF-8, so it can’t be read. Save it as UTF-8 in the app you made it with, then try again. | core already sends `details.reason = "notUtf8"` (`import_export/text/mod.rs`) |
| Edit Note, conflict (after "This note changed elsewhere.") | Another window or a sync updated it while you were editing. | The fields of its note type changed while you were editing. | see "Conflict" |
| Custom Study button, the two limit choices | OK | Change Limit | the amount may be negative, so not "Increase" |
| Custom Study button, the four other choices | OK | Build and Study | `DeckOverview.tsx`: builds the deck, then dispatches `studyNow` |
| Browse, Set Due Date help | 0 = today, 1! = tomorrow and reset the interval, 3-7 = … | 0 = today, 1 = tomorrow, 1! = tomorrow and reset the interval, 3-7 = … | `parse_due_date_str` |

`docs/FUTURE_FEATURES.md`, row EDITOR-COLOR-ALIGN: only alignment is missing (`FieldEditor.tsx` has Text Colour).

## Decisions
- **Version rule.** `anki-ref` has the format rule (`package/meta.rs`: Latest = `collection.anki21b`, schema 18, zstd; Legacy = schema 11) but names no version for it. 2.1.50 comes from the brief and our own P08 notes, not from that source.
- **Conflict.** The brief suggested dropping only "or a sync". Core's `update_note_checked` refuses a save only when the note type's fields changed; for the note itself the last save wins. "Another window updated it" would still be wrong, so the text gives the real cause.
- **Custom Study** has two labels because the button does two different things. "Applying…" is unchanged.

## Existing tests changed (new text; none weaker)
- `settings.test.tsx`: "describes the Plugins tab with its introduction and Recent backups with its note"
- `next-launch.test.tsx`: "On launch, show: Decks (the default)" is now "…Today (the default)" (title only)
- `filtered.test.tsx`: "increases today's new limit…", "builds a tag-filtered study request…", "keeps the dialog usable when core refuses"
- `deck.test.tsx`, Custom Study: "when it built a deck…", "when it did not build a deck…"
- `edit-note.test.tsx`: "keeps the edits and offers Reload…" (also checks the body)
- `import.test.tsx`: "starts empty and detects the picked file's type", "exports selected notes from the Browser as .apkg…" (also check the new texts)

New: the launch choice says Today; the due date help; the UTF-8 message with Try Again.

## Follow-ups (not done)
- `editor.edit.conflictTitle` "This note changed elsewhere" has the same flaw as its body: the note type changed.
- Set Due Date: for a card with FSRS memory, core works out the interval itself, so "1!" does not reset it (`manual.rs`, `set_due_date`). The help says it does.
- `docs/FUTURE_FEATURES.md` was already not prettier-clean on the base; not reformatted.

## Checks
Red first: 12 failed, 220 passed (232) with the old texts; the conflict text was reworded after that run. Then tsc 0, eslint 0, prettier 0 (app files), vitest 20 files, 364 passed.
Not run: Playwright, Rust (no Rust changed), the running app.
