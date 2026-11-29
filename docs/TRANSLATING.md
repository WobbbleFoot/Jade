# Translating the app

Short and practical. Code lives in `app/src/i18n/`.

## Where the catalogue lives

- The English source is split by feature: `app/src/i18n/locales/en/<feature>.json` (`browser.json`, `settings.json`, `cardInfo.json`, ...). Each file is one flat JSON object, key to message. No nesting, no comments, so Weblate and other tools read it as is. Every key in a file starts with the file's name (`browser.json` holds `browser.*`).
- A translation mirrors that layout: `app/src/i18n/locales/<code>/<feature>.json` (for example `de/browser.json`, `pt-BR/settings.json`) with the same keys. It may be partial: a missing key, or a missing file, falls back to English.
- Why split: each feature's messages are bundled with that feature's code, so the startup bundle stays small. A feature reads its messages through `app/src/i18n/ns/<feature>.ts`; importing that module registers the file. Do not import `locales/en/*.json` anywhere else.
- A key nobody registered shows on screen as the key itself (for example `browser.title`), so a typo is visible.

## Key naming

`<feature>.<area>.<name>`, lower camel case within a part: `settings.general.language`, `deck.done.nextDay`. The first part is the file name. A key is stable once released: change the English wording freely, rename the key only with a migration of every locale file.

## Message syntax (ICU subset)

Supported: plain `{name}` arguments, `number`, `date`, `plural` (with `#` and `=0`), `select`, nesting, and `'{'` to quote a literal brace. Not supported: `selectordinal`, number skeletons.

| Kind | Example |
|---|---|
| argument | `Hello {name}` |
| number | `{n, number} cards` gives `12,345 cards` |
| date | `Due {d, date, medium}` (`short`, `medium` or `long`) |
| plural | `{n, plural, =0{No decks} one{# deck} other{# decks}}` |
| select | `{when, select, today{Due today.} tomorrow{Due tomorrow.} other{Due later.}}` |

Rules: keep every argument name exactly as in English; always give an `other` case; use the plural categories of your language (`one`, `few`, `many`, `other`); numbers and dates follow the locale automatically.

## Add a locale

1. Create `app/src/i18n/locales/<code>/` and copy the English files you want to translate into it, then translate the values (leave out keys and files you have not translated yet).
2. Nothing else to register: the files are picked up by `app/src/i18n/locales.ts` and the language appears in Settings > General > Language, named in its own language.
3. Run `pnpm -C app test` (the catalogue tests check that every message parses) and start the app with that language chosen.

The choice takes effect the next time the app starts. It is remembered on the device (`athena.locale.v1`) and saved with the other Settings (`ui.language`).

## Test with the pseudo-locale `en-XA`

`en-XA` is generated from the English messages when they are looked up (`app/src/i18n/pseudo.ts`): letters accented, vowels doubled (about 30 % longer), each message wrapped in `[` `]`. ICU syntax is left alone. It exists only in dev builds and tests, never in a release.

- Text with no brackets or accents on screen is not going through the catalogue: report it.
- A message that loses its closing `]` is clipped: report the screen and the string.
- Choose it in Settings > General > Language (dev build), then restart; or run the layout check: `pnpm -C app exec playwright test e2e/i18n --workers=2`.

## Right-to-left languages

- **Direction comes from the locale code, in one place:** `directionOf()` in `app/src/i18n/locales.ts` (a short list of right-to-left languages: Arabic, Hebrew, Persian, Urdu, ...). When the locale is applied at start-up (`applyDocumentLocale()` in `app/src/i18n/index.ts`, before anything renders) the document gets `lang` and `dir` from it. A new right-to-left locale needs no code: add its files and, if its language is not in the list, add the code there.
- **No per-screen switch.** Components use logical properties (`ms-`, `me-`, `ps-`, `pe-`, `start`, `end`, `text-start`, `border-s`), so the layout mirrors by itself. Use an `rtl:` variant only where a logical property cannot say it (a directional icon: `rtl:-scale-x-100`; a progress bar's `origin-left rtl:origin-right`). Icons that mean back, forward or expand are mirrored; check marks, media controls and the app's own marks are not.
- **User content keeps its own direction.** Names the user typed (decks, note types, tags, profiles) are wrapped in `<bdi>` (or `dir="auto"`) so a name in one direction cannot reorder the text around it; card fields and the card frame set their own direction.
- **Do not build a sentence from pieces.** A count next to its label ("9 to review") is one translatable message or one `<bdi>` island, so word order and numbers survive translation.
- **Test with `ar-XB`** (dev builds and tests only, like `en-XA`): English text inside a right-to-left embedding, each message in `[` `]`; numbers and dates format as English. Choose it in Settings > General > Language and restart, or run the layout check: `pnpm -C app exec playwright test e2e/i18n/rtl.spec.ts --workers=2`. It checks, for every main screen and window at its default and minimum size: direction and language set before first render, no sideways scroll or clipped label, the sidebar on the right, toolbars read from the right, directional icons mirrored and neutral ones not.
- English text in `ar-XB` reads left to right inside its embedding, so a trailing full stop can appear at the start of the line; that is the pseudo-locale, not a bug. Judge the layout (order, alignment, mirroring), not the punctuation.

## Weblate

The files are flat JSON string to string, which Weblate reads with the "JSON file" format and ICU-flavoured messages, one component per feature file. Keep the key order of the English file; do not reformat it.
