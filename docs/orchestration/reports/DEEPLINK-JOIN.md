# Report DEEPLINK-JOIN: opened files and dropped media on one branch
**Agent:** platform · **Branch:** agent/platform/DEEPLINK-JOIN · **Base:** master/BATCH-263 (19b6f8e8a) + agent/platform/DEEPLINK-RUST-FIX1 (f98dd3d38)

## What changed
1. **Blocker.** `dropped.rs` offers a page every file that does not open Import: `opens_import(path)` = `is_importable(path) && path.is_file()`, shared with `open.rs`. DROP-MEDIA's Rust tests and `add-media.test.tsx` are unchanged and pass.
2. **Main.** The shell never makes a link for a file Import can't open. The page checks the drop point against every field on screen (`useUntakenDrop`, `features/editor/dropped.ts`). If no field took the drop, `DeepLinkMount` hands the first name to the Import sheet, which already has the message. It waits behind an open dialog like any file.
3. **Toast.** A waiting study link is named only with the collection's own spelling of a deck it has; otherwise "Close Export to open the linked deck." (new text `frame.toast.linkedDeck`). The old text for an undecodable name ("Close Export to open Couldn't open this deck.") is gone too.
4. **A thousand links.** Only the newest waiting study link stays, in `PendingLinks` and in `deeplinks.ts`. Files keep their order.
- `lib.rs`: both hooks side by side, Import's first, so a deck dropped with a photo opens before the photo's message (a test pins the order).
- The merge broke one test without a conflict: `get_csv_metadata` had gained an argument.

## Evidence
- Rust, red on the bare merge (with that argument added so it compiles): 18 run, 3 failed, all DROP-MEDIA/DROP-LIMIT tests. Green: 18 of 18 in `shell::open` and `shell::dropped`; clippy `-D warnings`, all targets, clean.
- Vitest, red with the three product files of the bare merge: 48 run, the 5 new behaviours failed. "Photo on a field in main" passed there too: the page alone never opened a sheet, the shell's extra link did. Green: 71 of 71 (`deep-links`, `add-media`, `deeplinks`). eslint and prettier clean.
- `tsc` fails on the base, in two files this branch doesn't touch: `features/browser/BulkActions.tsx(150,23)` (no name `mode`) and `features/filtered/filtered.test.tsx(376,72)` (no property `apply`).

## Contracts (no signature or binding changed)
- `files_dropped`: sent to the window a drop landed on, for every dropped path that does not open Import (was: "files other than packages"; `.csv`, `.tsv` and `.txt` now open Import). Main's page also uses it to say a file can't be imported.
- `deep_link` / `app_take_deep_links`: import links name importable files only; the queue holds every file and at most one study link, the newest; it waits again after main closes.

## Behaviour to know
- A folder, or a picture dragged from a web page, dropped beside the fields in main now gets "isn't a file type that can be imported"; it was silent. The page gets names only and can't tell them apart, and a DROP-MEDIA test requires folders to be offered.
- macOS "Open With" on a file Import can't open is now silent, as on Linux and Windows.
- **There is no guard on network paths in arguments** on this branch, on the base or in the history of `open.rs`. `links_from_args` is untouched here; START-LINKS adds the refusal.
- Every study link that reaches the front of the page's queue while a dialog is open reads the deck list once.

## Tests replaced (from the unmerged DEEPLINK-RUST)
`a_drop_reports_one_unsupported_file` and `only_main_reports_an_unsupported_drop` pinned what finding 2 reverses; `a_photo_goes_to_its_page_and_a_deck_to_import` runs both hooks in Add, Browse, Card Info and main.

## Left over from DROP-LIMIT
- The picker's text still says "Files over 100 MB can't be added this way. Drop the file on the field instead." Dropping now refuses them too.
- The page's limit is still a copy: sharing it needs a constant in `bindings.ts`, which only the master regenerates.
- A dropped file over the limit shows the general "couldn't be added" text: `null` doesn't say why.

Not run: the real app, Playwright, the gate (full run: GitHub).
