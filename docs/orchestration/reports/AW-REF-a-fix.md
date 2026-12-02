# Report AW-REF-a-fix: the review's points on Today and Decks (P19.04a-fix)
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-REF-a-fix · **Code head:** `7644ebf7` · **Base:** origin/main `38c72670` (merged in as `7f3b048b`; code identical to main at that point)
**Status:** DONE, for the master's review. Merge by ORCHESTRATION §12 (code-only `--no-ff`). The owner looks afterwards (A-OWNER-0205).
**Plan:** plan 6 (`notes/apple-designer-plan-6-ref-a-fix.md`), approved by the owner 2026-12-02. Owner answer: the ring shows **"25 studied"**, verbatim option "\"25 studied\" (Recommended)".

## Summary (the review's points, AW-REF-a APPROVE 17:08–17:19Z)
| # | Point | Fix |
|---|---|---|
| 1 | "0 of 1" with nothing due and nothing studied | The ring shows today's answers as "N studied", never "of N". `dailyProgress` returns `{done, max}`; `max` (answers + cards still due, at least 1) only sets the fill |
| 2 | The ring counts answers, the lead counts cards | The owner's answer: "25 studied". The spoken value is "25 answers today" |
| — | "Everything due is studied." with nothing ever due | A fourth lead, **"Nothing is due today."** (`Lead.kind = "none"`), no pill |
| 3 | "All N decks" counted top-level decks; the Decks lead counted every deck | `deckCount(root)` for both: every deck, subdecks included |
| 4 | No Decks empty state, no `decks-empty` | The §5.1 welcome inside the tile: primary Import…, Try a Sample Deck as a link; New Deck stays in the header; the lead line keeps its height. New `onTrySample` prop |
| 5a | The lead split the number from its words | One ICU message per sentence, with `{count}` inside; `STRINGS.lead.sentence` splits around a private-use mark so the count is set in bold where the language puts it. A translation without `{count}` comes back whole |
| 5b | The subdeck " · " join | `Intl.ListFormat(locale, {type: "unit", style: "short"})`: "Kanji, Vocab N5" |
| — | Retry moved the h1 twice | Try again keeps the error view and shows `Button loading` until the answer (Today and Decks) |

**Found and fixed during the step's checks:**
- **break-ui:** with 12,345 answers the number overflowed the 80 px ring. Past 5 characters it now uses the `ui` size, semibold. See `assets/AW-REF-a-fix/ring-12345-before.png` and `-after.png`.
- **Critique:** "About 3 / minutes." wrapped between the number and its unit; the message now has a no-break space.
- **Fixture:** the worst-case tree used deck id 20 twice (subdecks 14–24), and the old Decks lead counted map keys (213 instead of 214). Subdecks now start at 40.

**Spec:** §5.1 and §5.1a are updated (ring, the four leads, one deck count, one-message words, the empty-state title the code ships, retry, gallery states). Commit `73020bac`.

## Gates and checks (code head `7644ebf7` unless said)
- `just check-fast`: exit 0 (242 tests).
- Quick gate: **PASS G0 G1 G8** (vitest 275, at `73020bac`). **G7 PASS**: startup **513,755 B** (+3 B), total 2,334,308 B.
- **Local G6** (`PW_VISUAL=1`, `--grep "@visual|@a11y"`, 2 workers) at `a42de8e9`: **997 passed, 0 failed** (14.7 min).
  - After it, `7644ebf7` changed only Today: `today*`/`decks*`/`frame` no-update pass **44 passed**, walker `today|decks` **74 passed**.
- **Pictures:** re-shot with `--update-snapshots=all --grep-invert "gate itself"`, every changed one viewed on contact sheets.
  - 6 new: `today-none` ×3, `decks-empty` ×3.
  - Changed: today ×3, today-done ×3, today-worst ×3, frame ×4, today Deep Jade ×2, decks-worst ×3.
- **Specs:** `rtl.spec` + `keyboard.flows` + `lazy-modules`: **69 passed**. `e2e/smooth` ×3: **57 passed**.
- **Real window** (WebKitGTK debug binary, real IPC, fresh profile, imported apkg; a scratch WebDriver walk, not a test), all passing in light; the link/lead check also in dark:
  - the Today link "All 4 decks" leads to Decks, whose lead says "4 decks, 7 cards due today.";
  - New Deck opens on Decks and on Today, and creates decks;
  - Return renames inline;
  - a drag moves a deck into another (toast "Moved “Walk C”" with Undo; `assets/AW-REF-a-fix/real-drag-into.png`);
  - Delete asks, deletes, and Undo restores.
  - **Limit, said plainly:** Ctrl+Shift+N is a native GTK menu accelerator. WebDriver keys reach the page, not the menu, and there is no key tool on this Wayland session. So the walk sends what the menu sends (`menu_action` `newDeck`) after the synthetic key. The key itself was not pressed for real.
- **Critique** (impeccable: Assessment A and B as two isolated read-only sub-agents):
  - detector `[]` on TodayScreen, DecksScreen, DeckTile, DeckList;
  - heuristics 27/40;
  - findings below.

## Tests added
| Test | What it proves |
|---|---|
| `model.test.ts` (+7 cases, 2 updated) | ring `{done, max}`; `deckCount`; lead `none`; `lead.sentence`'s plural forms, a translation moving or dropping `{count}`, `ar-XB`; `progress.studied`/`value`; `decks.subdecks` |
| `home.test.tsx` (+2) | "N studied" with `aria-valuetext`; the **zero-answer case under "Nothing is due today."** (the master's condition) |
| `decks.test.tsx` (+3) | the lead counts every deck (= Today's link); the empty state and its two actions, New Deck in the header; `onTrySample` |
| `dev-gallery` section ids | `today-none`, `decks-empty` (seen red before the sections existed) |

All were seen red first except the two `model.test` minute strings changed to the no-break space; those went with their message in one edit.

## Tests that changed (the master is second approver; nothing skipped or weakened)
| Test | Before | After | State |
|---|---|---|---|
| `home.test` "says everything is studied…" | nothing due; whatever the mock's answers were | answers fixed at 6 | approved (condition met) |
| `home.test` "links to the Decks page…" | "All 4 decks" | `All ${store.decks.length} decks`; `decks.test` pins the same number on Decks | approved |
| `home.test` / `decks.test` "shows an error with retry" | Retry, then loaded | + while retrying, the h1 is the same node and Try again is `aria-busy` | approved |
| `model.test` "shows only top-level decks…" | `total: 4` | `total: 6` (every deck) | follows point 3 |
| `model.test` lead wording | `STRINGS.lead.cards` (words only) | `STRINGS.lead.sentence` (the same four plural cases, with the count) | follows point 5a |
| **`e2e/i18n/rtl.spec` "the Today summary keeps each count next to its label"** | the count leftmost in its island | **direction-aware:** leftmost in an LTR island, rightmost in an RTL one, pseudo brackets and marks ignored | **asking approval** |

On the rtl test: the count is now inside its sentence's message, so `ar-XB` embeds count and words in one RTL run ("[.cards are waiting 14]"), and the count is read first from the right. The old check assumed an LTR island. Its control was seen red: with the count rendered after the words, the test fails. Commit `a42de8e9`.

## Follow-ups (not in this step; each from the critique or the walk)
1. **For the owner:** under the tiles, "2 decks have nothing due today. All 6 decks" reads like a sum that doesn't add up. The line counts top-level decks; the link counts every deck, as point 3 asked. Options: say "top-level", or make the link "Manage all 6 decks".
2. **DeckList numbers** use `formatCount` (`Badge.tsx:70`): no grouping and a 9999+ cap ("9999+"), while tiles say "18,204". DECKLIST-NARROW or its own step.
3. **DeckList names** are truncated with no tooltip (`Table.tsx` `truncate`; tiles have one).
4. **Today's loading skeleton** is shorter than the loaded hero, and the deck skeletons sit higher (no "Decks" row). HOME-LOAD-HOOK.
5. **Gallery frames** cut off below the tiles (the rest line and the worst tiles' Study pills are off-picture). Taller frames would put them under the visual test.
6. **After a drop into a collapsed deck**, the moved deck leaves view (the parent stays collapsed). Consider expanding the target on drop.
7. Critique questions for later steps:
   - the hero's largest number is the streak, not the cards due;
   - a nothing-due day could get a rest-day moment;
   - should Today pick the 8 most urgent decks rather than the first 8 by name?

## Head and spec
- Code commits:
  - `33e04449` home code + tests;
  - `bc0152b9` gallery;
  - `73020bac` spec;
  - `9654ffab` pictures + fixture;
  - `a42de8e9` rtl test;
  - `7644ebf7` ring size + no-break space.
- 37 files, +414 −86 under `app/` and the spec.
- Spec built against: DESIGN_SYSTEM §5.1, §5.1a as amended in `73020bac`.
- Answers: A-APPLE-WEB-3, A-SHIP-FAST, A-OWNER-0205, and the owner's ring answer above.
- **Skills:** tdd, apple-design, impeccable (critique), break-ui (by hand on the gallery's worst cases), verification-before-completion.
- **Not done:** the gstack `/design-review` browser run. Its ground (rendered screens, hierarchy, states) was covered by the impeccable critique's two assessments within the slot. Said plainly.
