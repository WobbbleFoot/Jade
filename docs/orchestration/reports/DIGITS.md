# Report DIGITS — Western digits shown, local digits accepted
**Agent:** design-system · **Branch:** agent/design-system/DIGITS · **Base:** master/BATCH-316 (29f0a8112)
**Status:** DONE

## Summary
- **Shown.** `formatLocale()` in the new `app/src/i18n/numbers.ts` (the charts' `formatTag`, moved there) is the one default locale: the system's region with Western digits. `wordLocale()` is for "3 days ago": the app's language, so the words stay English.
- **Typed.** `westernDigits()` in the same file maps Arabic-Indic, Persian and Bengali digits to 0-9; core's search parser has the same function for numeric values only.
- **Guard.** `numbers.test.tsx` reads every app source file and fails on an `Intl` number, date or relative-time formatter, a `toLocale*String` call or a Base UI number control without the shared locale.
- English systems (en-US, en-GB) are pinned; the pins passed before the change too.

## Formatting places covered
Charts, insights (`model.ts`, `columns.tsx`, `CardDetail.tsx`), card info (`format.ts`), statistics screen, deck overview (next-day time), import results and its backup date, full-sync dialog, settings (sizes, dates, one decimal), the message formatter (`{n, number}`, `#`, `{d, date}`), Stepper, Slider, Progress bar and ring, session bar (its announced percentage).
Left as they are: `features/browser` (always "en"), `features/deck/strings.ts` (weekday name, no digits), `features/study/StudyEnd.tsx` (not ours; it uses the app's language, English in v1).

## Inputs covered
| Input | Test |
|---|---|
| Learning and relearning steps | `options.test.tsx` "reads steps typed in…" |
| FSRS parameters | `fsrs.test.tsx` "reads parameters typed in…" |
| Ignore reviews before (date) | `fsrs.test.tsx` "an ignore-before date typed as…" (sent to core as Western) |
| Set Due Date | `bulk.test.tsx` "set due date typed as…" (sent as `3-7!`) |
| Every Stepper field, typed and pasted, caret kept | `inputs.test.tsx` "takes … digits", "keeps the caret…" |
| Search numbers: card, flag, added, edited, introduced, resched, rated, did, mid, nid, cid, dupe, every numeric prop: | `search/tests.rs` `numeric_values_accept_local_digits`; text is unchanged: `local_digits_in_text_are_not_changed` |

## Decisions & assumptions
Owner answers applied: A-I18N-DIGITS.
Skills loaded: tdd, vitest-v4.
1. `card:٢` now means card 2, as `card:2` does. Anki reads ASCII digits only and would look for a template named "٢" (the owner's answer ranks higher).
2. On a non-English system, "3 days ago" in the card detail is now in the app's language (it was in the system's). Dates keep the system's month names, as the charts already did.
3. `Progress`'s `locale` prop is now `string` (was `Intl.LocalesArgument`); no caller passed another type.
4. Only digits are mapped, not the Arabic decimal sign: from reading its parser, Base UI takes "٢٫٥" in a Stepper; it is refused in steps, parameters or search.

## Requests to master
- Follow-up, needs a decision: Devanagari (Hindi, Marathi, Nepali) and Burmese digits are shown as Western but not accepted when typed; the answer names Arabic-Indic and Bengali, the brief adds Persian. One range each to add.

## Tests run
- Red before the fix: core `numeric_values_accept_local_digits` (`card:٢` read as a template name); app 26 tests, with the guard naming 32 bare calls or controls in 14 files.
- Green after: core `search` 169/169 and clippy; app 86 touched-area files, 1606 tests (one new assertion was too literal about invisible marks around "%" in Arabic; fixed and its file run again). tsc, eslint, prettier, fmt pass.
- Not run: Playwright, full suites, `tools/gates/run.sh`, the bundle budget (G7), a real webview on an Arabic, Persian or Bengali system. No screenshots: nothing changes on an English system.
