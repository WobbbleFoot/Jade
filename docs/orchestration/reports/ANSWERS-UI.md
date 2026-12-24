# Report ANSWERS-UI — A-HOOK-FSRS and A-MAILTO-ASK
**Agent:** ui-study · **Branch:** agent/ui-study/ANSWERS-UI · **Base:** master/BATCH-316 (29f0a8112)
**Status:** DONE (Playwright, the real window and the full suites are not run)

## Summary
- **A-HOOK-FSRS:** turning smart scheduling on shows how far the update is, with Cancel, beside the switch in Settings › Advanced and in Deck Options. One hook, `features/options/useFsrsRecompute.ts`, listens to the shell's fixed job id while this window's save is on its way. The bar is the existing `JobBar`, moved to its own file. After a cancel the GAP-SCHED sentence shows ("Cancelled. Smart scheduling is on, but …").
- In Deck Options the switch now shows its new state from the press and can't be pressed again until the update ends. The second update, of this preset only, is gone: the first covers every card (`config/mod.rs` marks all), and it would have started again right after a Cancel.
- **A-MAILTO-ASK:** a click on a `mailto:` link in a card asks "Open your email app?" with the whole link. Cancel has the focus. Allow Once opens it; Always Allow opens it and doesn't ask again.

## For the researcher: what guards the mail link
| Guard | Where |
|---|---|
| Real click only, on the private port, from the card on stage (Study), as for web links; nothing changed there | `runtime.ts`, `Reviewer.tsx` |
| One question at a time; links that come meanwhile are dropped, not queued | `card-frame/mail-link.ts` |
| Only the address and `to`, `cc`, `bcc`, `subject`, `body`. Any other header goes (`attach`, however it is written) | `cleanMailLink` |
| Quotes, spaces, shell and non-ASCII characters are written as `%XX`; a line break outside the body refuses the link | `cleanMailLink` |
| What is shown is exactly what is opened | `MailLinkDialog.tsx` |
| "Always Allow" is kept on this computer, never in the collection, so someone else's backup can't answer for the user | `localStorage`, `jade.mailLinks.allowed` |
| Opener scope of the main window: `mailto:*` added, nothing else; About stays web only | `capabilities/default.json`, two tests in `shell/windows.rs` |

After Always Allow, one real click opens one letter with no question, as a web link opens a page.

## Tests
- **Red:** 19 app tests failed on the old code (stubs without behaviour in place of the new files), and `security_only_main_and_about_open_links_web_pages_and_mail_from_main`.
- **Green, app:** 66 files, 1,186 of 1,187 (card-frame, options, settings, insights, platform, i18n, three frame files). The one failure was the job-id guard below; it passes since its change and was run alone. The other files were not run again after it.
- **Green, Rust:** 56 of 56 (`shell::windows`, the capability lock, `frame_ipc`). Prettier, eslint, `tsc`, `cargo fmt` and gate G8 pass.

**Existing tests changed**
- **`maintenance/job-ids.guard.test.ts`, please check this one:** the guard refuses any job id written in the UI. The shell's fixed id is one, on purpose, so the guard now expects exactly that entry (file, name and value) and nothing else. `settings/fsrs-update.test.tsx` compares the value with `commands/config.rs`. Cleaner, if you prefer: export the constant through `bindings.ts`, which is yours; the exception then goes.
- `open-link.test.ts`: `mailto:` left the "never opens" list (the owner's answer); `mailtos:` took its place.
- `shell/windows.rs`: the scope test (renamed) expects `mailto:*` for main only. The plugin test skips `mailto:` in main, where it would open a mail program, and gained `mailtos:` and `x-mailto:`.
- `options/fsrs.test.tsx`: four tests made the update fail or stop through the second command, which is no longer sent. They now do it through the command that really runs it. The first now checks that the second is not sent.

## New words (for the designer)
| Where | Text |
|---|---|
| Dialog title | Open your email app? |
| Dialog text, above the link | This link on the card starts an email: |
| Buttons | Cancel · Always Allow · Allow Once |
| When it can't open | Couldn’t open your email app. |
| Settings › Study, only after Always Allow was given | Open email links on cards without asking |

## Decisions & assumptions
Owner answers applied: A-HOOK-FSRS, A-MAILTO-ASK, A-BUTTON-TITLE-CASE. Skills loaded: none new (tdd and accessibility-compliance, same session).
1. **Always Allow is more than the dispatch asked for.** It named the address, Cancel and opening. The question the owner answered "keep" to says "Allow once / Always allow / Cancel, as Anki does", and the owner's answer ranks higher. The reference lets the user take it back in Preferences, hence the one row in Settings. To drop it: one button, one row, one key.
2. The bar appears with the job's first report, not at the press, so a save that updates no card shows nothing.
3. Another window's update shows nothing here: only the window that saves has the bar.
4. Turning smart scheduling off also updates every card (it clears their estimates), so the bar shows there too, without a sentence after a Cancel.
5. Not based on TYPE-FOCUS: none of its files are touched.

## Risks noticed
- Saving Deck Options (or a deck) also runs a waiting update inside the save, without a bar. Not in this step.
- `schedulerFsrsRecompute` has no caller in the app now.
- Outside my paths: `features/options/*`, `features/settings/*`, `app-frame/HeadlessMounts.tsx` (mounts the dialog), the capability (granted) and `shell/windows.rs` (its tests).

## Not run
Playwright, a real mail program on any system, the full suites, gates G0, G1 and the bundle budget. No screenshots.

## Revision 1 (ANSWERS-UI-r1, from master/BATCH-342)
1. **Dialog, second click:** Always Allow and Allow Once count only when the press began at least 500 ms after the dialog appeared: pointer, keyboard (a held key counts from its first press) and a screen reader's press. Cancel never waits.
2. **Address:** a link is refused when its address holds & = / ? or a quote, raw or coded. `to`, `cc` and `bcc` follow the same full rule, which is more than the quotes asked for: they are addresses too, and it is one rule. A comma in `subject` and `body` is written as `%2C`. Addresses with a real `/`, `=` or `'` in them (rare, but valid) don't open.
3. **Overlapping saves:** a Cancel belongs to one update. It is over once a save answers, or once the count starts anew, so the next update can be cancelled and no false "Cancelled…" follows. In Settings, every control that saves a preference is off while the update runs.
4. **Settings:** the bar is under the tab band, on every tab. Only the "Cancelled…" sentence stays beside the switch.
5. **Deck Options:** all six writes of a preset or a deck (Save, Clone, Delete) go through `during`; the bar is in the smart scheduling section. This closes the first point under "Risks noticed".

**Left as it is, on request:** Cancel pressed at "N of N", while the last step is being saved, changes nothing but still ends with "Cancelled. Smart scheduling is on, but some cards may not have memory estimates yet." The time for it is short.
**Also open:** an update that started when the app opened shows no bar until this window saves something.

| Run | Result |
|---|---|
| Red, 4 files, old code | 38 failed, 72 passed |
| Green, 24 files (options, settings, the two link files, the job-id guard) | 440 of 441 |
| The one failure | My new Settings test never left the number field, so nothing was saved. Fixed; its file then passed, 5 of 5, and on the old Settings files 1 failed, as it should. The other 23 files were not run again. |

**Existing tests changed:** in `mail-link.test.tsx` three tests wait half a second (a moved clock) before they allow; the example with quotes and a slash in the address is now a refusal, with its other characters kept; the "too long" example uses another character, because quotes are refused earlier.
