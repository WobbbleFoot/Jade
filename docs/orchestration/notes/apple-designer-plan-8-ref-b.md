# Plan 8: AW-REF-b (P19.04b): the deck page in the new look, and where the deck extras go

## In plain words (for wobbblefoot)

The deck page is the screen you get when you open one deck. It still looks the old way: grey cards with shadows, a large old-style title, counts in three colours. This step rebuilds it the way the spec (and plan 4) says, matching the new Today page:

- **One hero tile** at the top:
  - a back link that says where you came from ("‹ Today" or "‹ Decks");
  - the deck name and its description;
  - **Study Now · 1 min**, then Custom study, Options and Browse deck as plain links, and a **•••** menu;
  - the three big numbers (New, Learning, To review) with coloured dots.
- **The ••• menu** (your choice): Statistics, Edit Description…, Export…, and Rename. The Decks page's row menu gains Statistics, so the two menus match.
- **"Coming up"**: the next 7 days as bars, with each day's number above its bar; today's bar is green.
- **When nothing is due:** a calm "done" state saying when the next card comes, with a live countdown if learning cards are waiting.
- An empty deck, loading, an error, and a filtered deck each get their own tidy version.

Nothing about scheduling changes. After the master's review I merge it as before, and you look at it afterwards.

## Context

- Plan 4 (approved) orders AW-PRIM → AW-REF-a → **AW-REF-b** → AW-REF-c. AW-REF-a, its fix and SIDEBAR-FOLD are on main (`3d8401c7`, green).
- **The master (03:55–06:47Z):**
  - WIRE-P12.08 is queued for ui-authoring: P12.08's deck extras were built but never mounted (`options/extras/`: `DeckActionsMenu`, `ExportDeckDialog`, `DeckDescription`, `TemplateDeckOverride`);
  - the deck list and the deck page are mine, so this plan must say where they belong.
- **Owner answer (2026-12-03, AskUserQuestion)**, verbatim option: "A ••• More menu (Recommended)". The preview: Study Now · 1 min, Custom study ›, Options ›, Browse deck ›, •••, where ••• holds Statistics, Edit Description…, Export…, a separator, and Rename.

## What I read (this session, `origin/main` `b94d9302`/`3d8401c7`)

- **Plan 4:** §3 (the AW-REF-b row), §5 (deck page; tests that change), §6 (motion is AW-MOTION's).
- **Spec:** DESIGN_SYSTEM §5.1a, §5.2.
- **Deck page code** (via a read-only survey, which I checked against the files it names):
  - `features/deck/` `DeckOverview.tsx` (565 lines; `Counts`, `Completion`, `ComingUp`), `model.ts`, `api.ts`, `strings.ts`, `markdown.tsx`, `gallery.tsx` (8 sections), `deck.test.tsx` (20 tests), `model.test.ts`, `markdown.test.tsx`;
  - `locales/en/deck.json` (41 keys); `screens.tsx` (`deck/<id>`, `SCREENS_WITH_OWN_H1`); `AppFrame.tsx` (back = history, `go("deck")` from Today and Decks);
  - the walker's `MIGRATED` (no `deck-*`); 24 `deck-*` baselines.
- **The extras** (survey checked): `options/extras/*`, `extras.test.tsx`, `features/home/DeckList.tsx` `DeckMenuItems`, `DecksScreen.tsx` `withCurrent(id, "export")` → `ExportSheet`, `notetypes/CardsTab.tsx` (its own deck override), the `stats` route's `deck:"Name"` parameter (`stats/pinned-deck.ts`), `QUEUE.md:147` on `record`, `prompts/phase-12-advanced.md:49-51`.

### Where the sources no longer match the code

| Source | Code on main | Effect |
|---|---|---|
| §5.2: one hero tile, `screen-title`, `display` numerals in the label colour with dots | `text-large-title`; three `CARD`s with `shadow-raised`; numerals in `count-*` colours | Rebuilt as specified |
| §5.2: "Study Now · 1 min" | "Study Now", with the estimate as a separate line | The estimate moves into the pill |
| §5.2: Coming up has numbers above the bars, today `--success` | no numbers; today `bg-accent` | As specified |
| §5.2 sketch "‹ Decks" | the label always says "Decks", but goes back in history (to Today, if that's where you came from) | The label names where Back goes (below) |
| §5.2: no Statistics, Description edit, Export or Rename | not on the page | The ••• menu (owner's answer); §5.2 and §5.1a gain it |
| `deck.done.filtered`: "open Options to rebuild it" | a filtered deck has no Options; Rebuild is its own link | Words corrected: "Rebuild it to study it again." |
| `deck.comingUp.today` | defined, never used | Used as today's bar label |
| Filtered actions on the page | no test covers Rebuild, Empty or Edit | Characterisation tests first (step b0) |

### Where the four extras belong (my answer to the master; WIRE-P12.08 shrinks)

| Extra | Where | Built by |
|---|---|---|
| Statistics for a deck | Deck page ••• and the Decks row menu → `stats` with `deck:"Full::Name"` (the route already supports it) | me, in this step |
| Description editor | Deck page ••• → "Edit Description…" opens a sheet hosting `DeckDescription` as is (its own look is AW-WORK's) | me, in this step (mount only) |
| Export from the context menu | Already works on the Decks row menu via `ExportSheet` (scope: this deck, native save dialog). The Deck page ••• uses the same path. **One export path:** `ExportSheet`; `ExportDeckDialog` is retired | me (mount); retiring is WIRE-P12.08's |
| Template deck override | Already in Note types › Cards (`CardsTab.tsx`); `TemplateDeckOverride` duplicates it | retiring is WIRE-P12.08's |

What WIRE-P12.08 keeps:
- remove `DeckActionsMenu`, `DeckActionItems`, `ExportDeckDialog` and `TemplateDeckOverride`, with their tests and strings;
- keep `DeckDescription`;
- the deck-export e2e flow;
- `EXTRAS_SECTIONS` reduced to the description editor and registered in the gallery (its baselines are mine to approve).

The master coordinates this with ui-authoring.

## Design

**Hero tile** (`Tile padding="lg"`, as on Today; `@container` layout):
- **Start side:**
  - the back link: plain `sm` with a leading chevron that mirrors in RTL;
  - the name as `screen-title`; a long name wraps, and only an unbreakable word breaks inside itself;
  - "In Parent › Child" as `fine`/`label-2`, for subdecks;
  - the description as `reading` in `max-w-measure` (`markdown.tsx` unchanged);
  - the action row: `Button primary lg` "Study Now · 1 min" (↩), then plain links "Custom study ›", "Options ›", "Browse deck ›", then an `IconButton` ••• "More actions for {deck}" opening a `Menu` with Statistics, Edit Description…, Export…, a separator, and Rename….
- **Filtered deck:** the links are "Rebuild ›", "Empty ›", "Edit ›", "Browse deck ›". The ••• menu keeps Statistics, Export… and Rename… (a filtered deck's description is not editable in Anki's UI either; Edit Description is hidden).
- **End side (`@2xl`):** the three numerals in `display`, label colour, tabular, each with a `ui` label and its data-colour dot (`count-new`, `count-learn`, `count-review` as dots only). They go below the actions when narrow and may wrap. Zero values are dimmed (`label-3`, A-Q19).
- **Back link label:** the previous history entry. Today → "Today"; Decks → "Decks"; anything else, or no history (start-up "last deck") → "Decks", going to Decks.

**Coming up** (`Tile`):
- a `section-title` "Coming up";
- 7 bars scaled to the largest day, each with its number (`fine`, tabular) above it and the day's short weekday under it ("Today" first). Today's bar is `--success`, the rest `chart-1`; bars on `transform: scaleY` with no transition (the AW-MOTION sweep comes later);
- the spoken summary is kept; "Nothing is due in the next week." when the total is 0.

**Done** (inside the hero tile, in place of the numerals):
- the check mark (`success`, `animate-fade-in`), `title-2` "Done for today";
- the next-card sentence, or the live countdown (`role="timer"`, tabular);
- the limit, buried and filtered notes; "Unbury cards" stays the primary when cards are buried; otherwise Custom study as a plain link.
- Coming up stays visible.

**Empty** (not filtered, no cards): the hero tile holds `EmptyState size="inline"` with **Add cards** (primary `lg`) and **Import…** (plain). No Coming up.

**Loading:** skeletons shaped like the hero tile and the Coming up tile, behind `useDelayedFlag` (unchanged). **Error:** as on Today: `EmptyState` with **Try again** (`Button loading` while retrying, so the h1 doesn't jump) and "Back to Decks".

**Rename sheet:**
- a `Dialog` with one `TextField` (the full name, selected);
- Save calls the same rename command and validation `DeckList` uses (shared, not copied); errors show inline;
- after a rename the title updates, and a name with "::" moves the deck as on the Decks page.

**Edit Description sheet:** a `Dialog` (title "Edit Description") containing `<DeckDescription deckId>`; closing it reloads the page so the new text shows.

**Tokens:** none new. `screen-title`, `reading`, `display`, `section-title`, `ui`, `fine`, `label`, `label-2`, `label-3`, `success`, `chart-1`, `count-*` (dots), `Tile`, `max-w-measure`. No `shadow-raised` (the walker's rule).

**Motion:** none added. The menu and sheets use their primitives' own motion; screen transitions and the bar sweep are AW-MOTION's.

## Steps (one branch `agent/apple-designer/AW-REF-b`, two parts; about 800 changed lines, so the report splits them)

| # | What | Who | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|---|
| b0 | Log, plan copy (`notes/apple-designer-plan-8-ref-b.md`), `handoffs/AW-REF-b.md`, note to the master (start; the WIRE-P12.08 split above) | me | notes | — | branch from `origin/main` |
| b0h | **Characterisation tests** of the filtered deck's actions on today's page (Rebuild toast + reload, Empty + Undo, Edit opens the sheet) and of Custom study's two outcomes | **one helper** (Opus, medium; own worktree; Vitest only; no baselines) | `features/deck/deck.test.tsx` | green on today's code (they pin behaviour the rebuild must keep) | I read the diff and merge it |
| b1 | **The page:** hero tile, numerals, actions row, back label, Coming up, done, empty, loading, error, filtered; strings (`deck.json`: "Study Now · {time}", back labels, the filtered note fixed, `comingUp.today` used); `deck-*` into `MIGRATED`; new gallery section `deck-filtered`; `screens.tsx` passes the back target | me | `features/deck/*`, `locales/en/deck.json`, `app-frame/screens.tsx`, `e2e/gallery-walker.spec.ts`, `dev-gallery/section-ids.ts` | `deck.test` changes (table below) + walker on `deck*` (red: `shadow-raised`, old type) | `check-fast` green; walker green |
| b2 | **The ••• menu and the extras:** Statistics (Deck page + Decks row menu), Edit Description… sheet, Export… (`withCurrent` → `export`), Rename… sheet | me | `features/deck/*`, `features/home/DeckList.tsx`, `DecksScreen.tsx`, `screens.tsx`/`AppFrame.tsx` (stats navigation only if the screen context lacks it) | new tests (below), red first | `check-fast` green |
| b3 | **Smoothness** `e2e/smooth/deck.spec.ts`: rows 3 (no shift after load, 300 ms latency), 7 (no finite animation left), 17 (the sweep), 21 (RTL mirrors) | me | `e2e/smooth/deck.spec.ts` | red where the old page fails | 3 runs green |
| b4 | **Spec:** §5.2 (the ••• menu, the back label, filtered links, done/empty details), §5.1a (row menu gains Statistics) | me | `docs/DESIGN_SYSTEM.md` | — | doc matches code |
| b5 | **Checks and report** (Verification); master review; merge by ORCHESTRATION §12 | me | report, assets, baselines | — | §9 checks |

## Tests that change (before → after; the master is second approver; nothing skipped or weakened)

| Test | Before | After |
|---|---|---|
| `deck.test` "shows the counts from the backend and studies with Study Now" | button "Study Now"; numerals in count colours | button named `/^Study Now · about 1 minute/` (visible "Study Now · 1 min"); the same numbers, label colour, each with its dot |
| `deck.test` "draws the 7-day forecast with a spoken summary" | the spoken summary | the same summary, plus each day's number visible above its bar; today's bar marked |
| `deck.test` "explains limits reached and filtered decks" | "open Options to rebuild it" | "Rebuild it to study it again." |
| `deck.test` "makes the deck current, then dispatches Options and Browse" | buttons "Options", "Browse deck" | the same, as plain links (same names) |
| new | — | the back link names Today or Decks from history, and falls back to Decks |
| new (b2) | — | ••• has Statistics → stats route with `deck:"Japanese::N4"`; Edit Description… opens the sheet with the editor; Export… makes the deck current, then dispatches `export`; Rename… renames through the shared command, the title updates, and an invalid name shows the error inline; a filtered deck's ••• has no Edit Description |
| new (b2) `decks.test` | — | the row menu has Statistics and it opens stats pinned to that deck |
| `deck-options-wire.test.tsx:68`, `App.test.tsx:88` | — | unchanged, must stay green |

## Risks (beyond handoff §11)

1. **The extras overlap with WIRE-P12.08.** I mount; ui-authoring retires. If ui-authoring starts first, the master holds it until AW-REF-b merges, or it takes only the retirements.
2. **`DeckDescription` keeps its old look** inside the new sheet until AW-WORK. Accepted; the walker's `MIGRATED` doesn't include it.
3. **Rename with "::"** moves the deck, as on the Decks page. The validation is shared with `DeckList`, not re-written. If it's private there, I export it (same file is mine).
4. **The back label reads history.** Every route into the page (Today, Decks, start-up, the filtered-deck sheet, a sample deck) gets a test or a gallery case.
5. **Accessible name change** ("Study Now · about 1 minute"): no e2e spec selects it on this page; `keyboard.flows` does not touch it (checked).
6. **Pictures:** 24 re-shot + 3 new (`deck-filtered`), plus Deep Jade if the gallery adds a deck case (it doesn't today). This needs a quiet slot.

## Where I disagree

None. (Plan 4's sketch "‹ Today/Decks" becomes "the label names where Back goes". That is a reading, not a change.)

## Verification (ends the step)

- `just check-fast` before each commit, exit code read; the quick gate (with `GATES_SCANS=all`) and G7 before the report.
- Walker on `deck*` (light, dark, light-hc, `xlarge`).
- Pictures (`PW_VISUAL=1 --update-snapshots=all --grep-invert "gate itself"`, `-g "deck-"`): every changed picture viewed; a no-update pass; local G6 before merge.
- Local: `e2e/smooth` (all, ×3), `a11y/keyboard.flows`, `i18n/rtl`, `lazy-modules`.
- **break-ui** on deck\*:
  - a very long name, CJK and RTL names;
  - a 2,000-word description;
  - counts of 1, 0 and 99,999;
  - a learning countdown under a minute;
  - a filtered deck; a subdeck four levels down.
- **impeccable critique** and **design-review** on the sections.
- **Real window** (WebKitGTK debug build): Today → a deck → Study Now and back; ••• → Statistics (pinned), Export… (the sheet, cancel), Rename (and Undo through the bus), Edit Description… (save, see it on the page); light and dark.
- Report `reports/AW-REF-b.md`:
  - before/after pictures;
  - the Smoothness table;
  - the extras placement for WIRE-P12.08.

## Open questions

None left. The menu placement was answered above.
