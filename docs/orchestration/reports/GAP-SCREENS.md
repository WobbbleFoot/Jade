# Report GAP-SCREENS — nine confirmed screen gaps (G2, G4, G11, G13, G14, G18, G20, G25, G30)
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/GAP-SCREENS · **Base:** master/BATCH-295 (7adc71abe)
**Status:** DONE (G4 without a backup event, see Decisions 1)

## What changed
- **G20** `ipc/queries.ts`: `networkMode: "always"` for queries and mutations, so nothing waits for a network.
- **G25** `import/logic.ts` `textLog(log, setting)`, called once in `ImportSheet`: first-field matches count as Updated, Added or Duplicates by the setting for existing notes, in the numbers, the lists and Browse Imported. The hint under Skipped said "older than yours", which never lands there (core logs older copies as duplicates); it now names what does.
- **G2** `settings/api.ts` `useFollowStored`: Settings reads again after any config change (an undo, another window) once no save is on its way. `setUi` writes on top of the value stored now, one write after the other. The Insights settings and "Ignore accents in search" had the same stale copy and use the same hook.
- **G18** `options/api.ts`: deleting a preset drops only its selection from the deck's draft; the deck's own limits stay, marked unsaved.
- **G4** `profiles/BackupsPanel.tsx`: the open list is read again quietly every 15 seconds, and a failed restore whose backup is no longer listed says so.
- **G11** `notetypes/OptionsTab.tsx`: the scalable images switch is gone; the stored value is saved back unchanged. Header and Footer stay.
- **G13** `notetypes/NotetypesManager.tsx`: in a window without Undo the question names the main window.
- **G30** `add/AddWindow.tsx`: with several card types, core's `empty` answer decides which cards are counted and shown; if every front is empty, the first card, as core makes it.
- **G14** `platform/actions.json`: Go > Decks is Mod+Shift+J (⇧⌘J, Ctrl+Shift+J). `docs/OPEN_QUESTIONS.md` Q18 updated.

## Decisions & assumptions
Owner answers applied: A-V1-GAPS and A-V1-HIDE-SCOPE (hide what v1 can't do), A-Q18 (no window-local shortcut reuses the new key), A-P08.02, A-P08.04, A-ANKI-REF (`ts/routes/import-page/lib.ts:13-36`), A-NAME-JADE.
Skills loaded: tdd, accessibility-compliance.
1. **G4 has no event.** The gap entry suggests an event from the shell and a `backupGone` reason from `import_colpkg`. Both need Rust, `bindings.ts` and the IPC contract, which are outside my paths, so the panel reads the list instead. Up to 15 seconds late.
2. **G14 key.** Not used: Mod+Shift+D (Browse's Set Due Date), +E and +U (IBus on Linux), +G (Find Previous), +L (a macOS Services default), +Q, +W, +T, +R, +B. The system keys come from general knowledge, not from the repo: one check on a real Mac and on Ubuntu is still needed. A-Q18 confirmed the old key, so the owner should hear of the change.
3. **G2:** a save of these settings now reads before it writes, so it leaves the window one local call later than before.
4. **G30:** cloze notes keep their count from the text, as the entry covers only the other types.

## New and changed words (for the designer)
| Where | Text |
|---|---|
| Backups, a restore of a backup that is gone (new) | This backup no longer exists, so nothing was restored. Choose another one. |
| Note Types in its own window, delete question (new) | This deletes # notes and all their cards. You can undo this in the main window, from the Edit menu. |
| Import summary, Skipped (changed) | Not imported because your note has another note type, the note type or deck is missing, or the first field is empty. |
| Note Types > Options (removed) | Create scalable images (dvisvgm) |

## Tests
Red on the unchanged code: 19 new tests failed (9 files, 328 others passed). The import sheet's three tests first failed for a wrong reason (they clicked too early), so they and the network test were fixed and proved again with the fix taken out: `textLog` call removed, two sheet tests red; `networkMode` removed from mutations only, the network test red; the one-after-the-other UI saves removed, "two quick changes" red.
Not red before the fix, kept as guards: the sheet under "Keep current", "two quick changes are both saved", and the main window's delete sentence.

Green: `tsc` 0, `eslint` 0 on the touched files, `prettier` on the touched files, vitest 79 files and 1,243 tests passed (ipc, import, settings, options, profiles, notetypes, add, platform, i18n, and two app-frame files).

| File | What it proves |
|---|---|
| `ipc/queries.test.tsx` | offline: a read, a refresh and a change all run (G20) |
| `import/logic.test.ts`, `import/import.test.tsx` | the three settings against `parity/csv_guid.json`, real Anki's logs that core's own test matches; the sheet's group, hint and Browse Imported (G25) |
| `settings/undo.test.tsx` (new) | undo followed; an undone value isn't written back; an undo during a save; Insights and Editing (G2) |
| `options/refresh.test.tsx` | the deck's limits stay and stay unsaved (G18) |
| `profiles/profiles.test.tsx` | the gone sentence; the quiet refresh keeps the row's element (G4) |
| `notetypes/notetypes.test.tsx` | no switch, stored value saved back (G11); the sentence per window (G13) |
| `add/add.test.tsx` | 1 card, then 2 once Back is filled (G30) |
| `platform/shortcuts.test.ts` | no action uses a key on a list of system keys (G14) |

Existing tests changed: only `i18n/computed.test.ts`, which gained the new sentence; nothing was removed or loosened.
Not run: the quick gate script, Playwright, full suites, any Rust test (the shell reads `actions.json`; its uniqueness test `shortcuts_are_valid_and_unique_per_platform` should run in CI), and the real app.

## Requests to master
- A real "backup finished" event would make G4 immediate (Rust, bindings, contract).
- Any committed picture of Note Types > Options changes (one row fewer), and pictures or help that show the Decks shortcut.
