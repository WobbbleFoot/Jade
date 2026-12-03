# Report AW-REF-b: the deck page in the new look, and the deck extras (P19.04b)
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-REF-b · **Code head:** `627c56a2` · **Base:** origin/main `ccd773c8` (merged in as `56eaf977`)
**Status:** DONE, for the master's review. Merge by ORCHESTRATION §12 (code-only `--no-ff`) after main is merged in once more. The owner looks afterwards (A-OWNER-0205).
**Plan:** plan 8 (`notes/apple-designer-plan-8-ref-b.md`), approved by the owner 2026-12-03 via ExitPlanMode. Owner answer, verbatim option: **"A ••• More menu (Recommended)"**. A-RETIRED-TESTS: the retired extras stay in the repo.

![before](assets/AW-REF-b/overview-before.png) ![after](assets/AW-REF-b/overview-after.png)

## Summary
| Part | What |
|---|---|
| Hero tile (§5.2) | One `Tile` (32 px) holding everything else: <br>• **Back** named after where it goes ("‹ Today" / "‹ Decks"; "‹ Decks" with nothing to go back to). The frame passes `ScreenContext.from` from its history. <br>• The name as `screen-title`, isolated in a `<bdi>`; a long word breaks inside itself. <br>• "In Parent › Child" for subdecks. <br>• The description in the prose width, at most about nine lines until **Show more**. <br>• The three counts in `display`, label colour, each with its data-colour dot, zero dimmed. They sit at the end side, or below the text when they don't fit beside 22 rem of it. <br>• The action row spans the tile. |
| Actions | **Study Now · 1 min** (↩; "Study Now" when core has no estimate) as the one pill. **Custom Study…** (asks, so "…"), **Options ›** and **Browse deck ›** (go somewhere, so a chevron), then **•••**. A filtered deck shows Rebuild, Empty, Edit filtered deck… and Browse deck ›. ••• wraps together with the last link. |
| ••• (owner's choice) | **Statistics** (Statistics pinned to the deck, through the frame's existing `onOpenStats`), **Edit Description…** (a sheet hosting P12.08's `DeckDescription`; not for filtered decks; the page reloads when it closes), **Export…** (makes the deck current, then the app's one export path, `ExportSheet`), a separator, then **Rename…** (a small sheet; renames the deck's own name, keeping its parent, through the same `renamedFullName` as the Decks page; failure shown in the sheet). Present in the normal, done, filtered and empty states. |
| Decks page | The row menu (and right-click / menu key) gains **Statistics**, so the two menus match. |
| Coming up | A tile: `tile-title` "Coming up"; 7 bars scaled to the largest day, each day's number above (`fine`, tabular) and its day under ("Today", then the locale's short weekday). Today's bar is `success`, the others a quiet `fill-1`: the numbers carry the values, so colour only marks today. One spoken sentence. |
| States | Done (check, `tile-title`, the next card or a live countdown, limit/buried/filtered notes, Unbury as the pill when cards are buried), empty (Add cards, Import…, •••), loading (the hero's shape, the Back link real from the first frame), error (Try again busy while retrying, Back to Decks), all inside the hero tile. |
| Strings | `deck.done.filtered` no longer says to open Options: a filtered deck has none. `deck.comingUp.today` is now used. `deck.estimate` is removed (the estimate lives in the pill). New: Back labels, short times, the menu and the sheets. |

### Where P12.08's extras went (for WIRE-P12.08)
| Extra | Where |
|---|---|
| Statistics for a deck | Deck page ••• and the Decks row menu, using the stats route's `deck:"Name"` parameter |
| Description editor | Deck page ••• → sheet with `DeckDescription` (imported from its own file, not the extras index, so the retired dialogs and the gallery stay out of the deck chunk) |
| Export | One path: `ExportSheet` (Decks row menu already, and now Deck page •••). `ExportDeckDialog` is retired but stays (A-RETIRED-TESTS) |
| Template deck override | Already in Note types › Cards (`CardsTab.tsx`). `TemplateDeckOverride` is retired but stays |

## Smoothness (Chromium, mock app)
| Row | Old page (swapped in temporarily) | New page (3 runs) |
|---|---|---|
| 3: data delayed 300 ms, shift < 0.05 | held | held |
| 7: no finite animation left | held | held |
| 17: 600 ↔ 1600 sweep, one entry per step | held | held |
| 21: the hero mirrors in RTL (title vs counts) | **red**: the old page stacks the counts under the title ("they overlap") | green, plus the LTR control |

The first red run failed for the wrong reason: the tile locator "Japanese" also matched "Study Japanese". I made it exact (`exact: true`) and ran again.

## Gates and checks (code head `627c56a2` unless said)
- `just check-fast`: exit 0 (767 tests) before every commit.
- Quick gate (`GATES_SCANS=all`, 50 paths): G0 PASS, G8 PASS, **G1 FAIL: new `.skip` 3 > baseline 2**. The new line is `e2e/smooth/deck.spec.ts:35`, `test.skip(browserName !== "chromium", CHROMIUM_ONLY)`, the same Chromium-only guard as `today.spec.ts:36` and `decks.spec.ts:30`, which the master approved in AW-REF-a: layout-shift entries are Chromium-only, and WebKit comes with row 23 in AW-MOTION. **I need the master's approved reason for this one line** (baseline 2 → 3).
- G7: PASS (total 2,366,990 B; startup 515,620 B).
- Playwright, locally, in the master's slot (on `3163c7f8`; the break-ui fixes after it change no picture's layout, and G6 re-runs at merge):
  - walker on `deck*` (5 looks) + the deck smooth spec: 114 passed;
  - `e2e/smooth` 27/27 ×3;
  - `keyboard.flows` + `rtl` + `lazy-modules`: 69 passed;
  - no-update pass over deck|today|frame: 98 passed.
- **Red first:**
  - the walker on the old page failed `deck-overview` and `deck-worst` (resting shadows) and `deck-filtered` (missing);
  - 5 Vitest tests in b1 and 8 in b2 failed for the right reasons before the code.
- **Pictures:** `deck-*` re-shot. 24 changed; 6 are new (`deck-filtered` ×3, `deck-coming-up` ×3). I viewed every one in light, dark and light-hc. Two layout fixes came from them: the counts squeezing a long title, and loud blue bars. `decks*` unchanged.

## Real window (WebKitGTK debug build, the parity fixture imported; light and dark)
All PASS:
- a Today tile opens its deck page, and Back says "Today";
- ••• → Statistics opens it, and Back returns to the deck;
- Export… opens the export sheet (Escape closes it);
- Rename… opens its sheet, and the title follows;
- Edit Description… opens its sheet, saves, and the page shows the new text.

The deck had no core estimate, so the pill read "Study Now", as specified.

![menu](assets/AW-REF-b/real-menu-light.png) ![description](assets/AW-REF-b/real-description-dark.png)

**Finding (not from this step): GLOBAL-UNDO.** Edit › Undo does nothing on Today, Decks or the deck page. Only Study and Browse register an `undo` handler, so a rename or a description edit there can't be undone from the menu. I suggest a frame-level handler (`collectionUndo` + a refresh event for the mounted screen).

## break-ui (scratch Playwright script through the page's own Rename… and Edit Description…; 1280 and 700 px)
| Case | Result |
|---|---|
| CJK name (32 characters) | Wraps cleanly |
| Arabic name | Correct order; now isolated in `<bdi>` |
| Unbreakable 80-character name | **Ran out of the tile.** Fixed: `overflow-wrap: anywhere` (the start-aligned column sized to its content, so `break-word` never applied) |
| 2,000-word description | **Pushed Study Now below the fold.** Fixed: about nine lines (`max-h-[9lh]`), then **Show more** / **Show less** (`aria-expanded`, `aria-controls`); Study Now checked in view |
| Path four levels deep via rename ("A::B::C::Name") | The deck vanished in the **mock**: its `decksRename` doesn't create missing parents, while real core does. Not the page. Suggested **MOCK-RENAME-PARENTS** for the `ipc/mock` owner; the Decks page's inline rename hits it in the mock too |
| Counts 99,999 / 12,345 / 188,204; "15 h 12 min" | `deck-worst`: fine after the wrap fix |

![break](assets/AW-REF-b/break-description-700.png) ![break](assets/AW-REF-b/break-unbreakable-700.png)

## Critique (impeccable / design-review, on the pictures and the real window)
- **Hierarchy:** one pill, one title, three numbers. The links are visibly quieter, and the ••• is the quietest. Holds in light, dark and light-hc.
- **Fixed during the step:**
  - the counts squeezing a long title;
  - the links wrapping around the pill;
  - ••• alone on a line;
  - blue bars against a green-accented palette (accent only for actions, §1);
  - the Coming up title too large for a tile;
  - an overflowing long word;
  - a description hiding Study Now.
- **Left as is, with reasons:**
  - At the default window width (951 px with the sidebar), the counts sit below the title. The text needs 22 rem beside numbers that need about 16 rem, and the calm stacked layout beats a squeezed title.
  - The done state's notes are `ui` text: they are explanations, not headlines.
- **Pre-existing, not changed:** in the loading and error states the page has no `h1` (the frame's sr-only h1 is skipped for screens that own theirs; the old page had the same gap). Suggested follow-up: DECK-H1-STATES (a visually hidden h1 "Deck" while loading or failed).

## Tests added
- **Characterisation**, by the helper (b0h, `48acbee6`), each shown red by a scratch break, all green on the new page:
  - the filtered deck's links;
  - Rebuild (id, count toast, reload);
  - Empty (+ Undo, reload);
  - Edit filtered deck… opens the sheet;
  - Custom Study, built vs not built.
- **deck.test:**
  - Back names Today / falls back to Decks;
  - ••• Statistics → `onOpenStats(id)`;
  - Edit Description… sheet, save, the page shows it;
  - Export… makes the deck current and dispatches `export`;
  - Rename… renames and the title follows;
  - a failed rename keeps the sheet with the error;
  - a filtered deck's ••• has no Edit Description;
  - the ••• is on an empty deck.
- **decks.test:** the row menu's Statistics opens stats for that deck.
- **AppFrame.test:** the frame tells a screen which screen Back returns to; nothing when the screen opened first.
- **e2e/smooth/deck.spec.ts:** rows 3, 7, 17 and 21, plus the LTR control.
- **Walker:** the 9 deck sections join the screen list (one filled pill, flat at rest).

## Tests that changed (the master is second approver; nothing skipped or weakened)
| Test | Before | After |
|---|---|---|
| `deck.test` "shows the counts … Study Now" | button "Study Now" inside the counts region | button "Study Now · 1 min" (75 s of work given to the deck; the estimate is in the pill); the counts region keeps its three labels |
| `deck.test` "draws the 7-day forecast…" | the spoken summary | the same, plus seven visible day numbers and "Today" |
| `deck.test` "explains limits reached and filtered decks" | "This is a filtered deck" | the same, plus "Rebuild it" and no "Options" |

## Departures from plan 8
- **Rename edits the deck's own name (the leaf), not the full name**, so it behaves exactly like the Decks page's inline rename; "::" still nests.
- **The pill's accessible name is its visible text** ("Study Now · 1 min"), not "about 1 minute": WCAG 2.5.3, label in name.
- **Coming up's other bars are `fill-1`, not `chart-1`** (seen in the pictures: a saturated blue against the Jade palette); the numbers carry the values.
- **Added:** the `deck-coming-up` gallery section (the page's frame cuts the chart off) and the description's Show more (from break-ui).

## Follow-ups
- **GLOBAL-UNDO** (above; not mine).
- **MOCK-RENAME-PARENTS** (above; not mine).
- **DECK-H1-STATES** (mine; small).
- Custom Study's built deck dispatches `studyNow` without `decksSetCurrent`/scope, as before (pinned by the characterisation test; the dialog leaves the new deck current).
- The filtered sheet's save reload and the failure toasts are not pinned (helper's note).

## Review round 1 (master: CHANGES_REQUESTED, mp-code-review + code-review medium; 07:45Z)
| Item | Done |
|---|---|
| MUST 1: Rename kept old text (the dialog stays mounted; `open` set directly never calls `onOpenChange(true)`) | Resets whenever `open` turns true (adjust-during-render, as AppFrame's narrow state). Test: open → type → Cancel → reopen shows the name |
| MUST 2: Done / Escape / backdrop dropped an unsaved description | `DeckDescription` gains optional `onDirtyChange` (granted by the master; additive; test in `extras.test.tsx`). The sheet asks **"Discard your changes?"** (Keep Editing / Discard) on all three. Test covers Done → Keep Editing (the draft stays) and Escape → Discard |
| SHOULD 1: Back used `goDecks` for other origins | `deckBack(from)` in `screens.tsx`: any history means go back; the label is Today, Decks or "Back"; with none, Decks |
| SHOULD 2: Back-label tests | `deck-back.test.ts` (today, decks, browse, stats, deck, none) + deck.test for "Decks" and "Back" |
| SHOULD 3: Rename spins forever on a rejected call | A rejection counts as a failure: spinner ends, error shown. Test |
| SHOULD 4: weekday labels counted from midnight | `schedulerDay(now, rolloverHour)` (rollover from `statsGraphs`), tested at 02:00 and 04:00 with rollover 4 |
| SHOULD 5: parent path RTL | Each parent in `<bdi>`, joined by "›" (Bidi_Mirrored); the "In …" frame from the message split around a mark |
| SHOULD 6: §5.2 said chart-1 | §5.2 says fill-1, the third Back label and the sheets' behaviour |
| SHOULD 7: the done state's ••• | Test |
| Nits taken | Loading announced once; one `home/model` import; `Deck` rendered once in `screens.tsx` |
| Nits not taken | Two headings in the description sheet (`DeckDescription`'s own; editing it beyond the granted prop is ui-authoring's); `shortTime` vs `lead.about` (different outputs: "1 h 47 min" vs "About 1 h 47 min."); `max-h-[9lh]` (follows the description's own line height); rename's error kind (one clear message suffices for a name) |
| Approvals given | `.skip` baseline 2 → 3; the three changed deck.test cases |
| Confirmed by the owner | Rename edits the deck's own name (leaf), as the Decks page does. Owner, verbatim option: "Just its own name (Recommended)" |

Code head after the round: `2a61be17` (check-fast exit 0, 871 tests; red first: 10 of the new tests).

## Head and spec
- Code commits:
  - `da0d0cc8` (page);
  - `48acbee6` (characterisation);
  - `674c1fb8` (•••);
  - `86399982` (smooth spec + spec);
  - `3163c7f8` (layout fixes + pictures);
  - `627c56a2` (break-ui fixes).
- Spec: DESIGN_SYSTEM §5.2 (sketch, Back, links, •••, numbers, Coming up, states, gallery ids), §5.1a (row menu).
- Answers: A-RETIRED-TESTS, A-Q19 (zero dimmed), A-OWNER-0205, A-SHIP-FAST.
