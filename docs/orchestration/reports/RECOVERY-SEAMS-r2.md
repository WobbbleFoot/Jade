# Report RECOVERY-SEAMS-r2: nothing goes on after the refusal
**Agent:** platform · **Branch:** agent/platform/RECOVERY-SEAMS-r2 · **Base:** master/BATCH-322 · **Status:** DONE

| Point | Now | Red before |
|---|---|---|
| **1** `profile_switched` waited behind the health, which waits for the collection | One helper, `announce`, for `profiles_open` and `import_colpkg`: the switch first, then the health, then the FSRS resume (last, it can hold the collection for long) | `a_switch_is_told_while_another_command_holds_the_collection` |
| **2, 3** The designer's words | Toast title without a full stop, "… in the meantime."; the profiles list says "“Work” still can't be opened.", the recovery screen keeps its sentence | the tests that quote them |
| **4** Study graded the card again, in the new collection | `resend` stops for the refusal, and compares the epoch before it sends; no restart either | 3 in `session.test.ts` |
| **5** Deck Options rescheduled the new collection after a refused Save | Skipped after a refused write (options or script), and `closed()` is asked again right before the command | 2 in `refresh.test.tsx` |
| **6** A drop of many files went on in the other profile | `AppState::pinned()`, used by `add_dropped`, `run_sync`, `sync_full_sync_summary` | `a_switch_between_two_files_ends_the_drop` |
| **7** Settings wrote the old profile's whole UI settings into the new one | Nothing is written after a failed read, whatever the reason; once a read or save was refused, the changes waiting behind it are dropped | 4 in `another-collection.test.tsx` |
| **8** Turning on smart scheduling could update the new profile's cards | After the refusal the stored value isn't asked for (two lines, for ANSWERS-UI) | `updates no cards when the switch was refused for another collection` |

## More of the same, found by the search
- **Study, a second way:** answers wait for each other in the page. One that waited behind another was sent after the switch, without any refusal. It is dropped once the window has heard of the other collection.
- **Several pictures picked or pasted into a field** (`FieldEditor`): the loop went on after a refused file. It stops now, also between two files.
- **Edit sheet:** the refusal no longer says that the note type's fields changed.
- **First-run sample deck:** a refused last step still marked the introduction as done, in the other profile.
- **Shell, settings with a second step** (`config_set_preferences`, `config_set_bool`, the FSRS resume): pinned too.

## What I checked
Every page file that sends a writing command, for a step that follows a failed one, and every shell command that reaches the collection more than once.
- **Stop at the first error already:** Add, bulk actions and Undo in Browse, saving before an operation (`save-first`, autosave), Note Types (add, clone, rename, save), Deck Options (add, remove, subdecks), deck description, deck list and deck page, the reviewer's actions, the image occlusion editor, filtered decks and Custom Study, tags, media, empty cards, duplicates, imports (own epoch check), sync, plug-ins.
- **One command only:** the other Settings switches, Insights, Add's pins.
- **Shell:** LaTeX, imports and Back Up Now hold one pinned state already.

**The recovery screen** doesn't depend on the old order: nothing listens for `profile_switched` while it is up, and it leaves by the health, once (test added; it passed before too). Its way out still waits for the health, so a long search in another window can keep it up a little longer.

## Left
- Between the switch and the moment a window hears of it there is still a gap, now without the wait for the collection. I haven't measured it.
- A grade lost this way isn't told: Study gives way to Today, and the card is due again in its own profile.

## Tests
**Red:** shell 2 of 9, UI 21 of 266, seven of them only for the new words. One of the two reschedule tests was red for the wrong reason (it counted another job); corrected and repeated: 2 of 29 red with the old file, 29 green.
**Green:** 502 shell tests (profile, commands, windows, protocols) and clippy; UI 2894 of 2895 in 164 files (profiles, frame, options, study, settings, editor, first run, Add, the inspector, i18n, ipc), the one being that test before its correction; `tsc`, ESLint, Prettier.
**Not run:** full suites, browser specs, the app itself, macOS, Windows. The sync part has no test of its own: it needs a keychain and a real window.

## Requests to master
- None. No signature and no binding changed.
