# Report LIST-CLICKS: clicks that do nothing (findings 59, 62, 63, 64)
**Agent:** design-system · **Branch:** agent/design-system/LIST-CLICKS · **Base:** lane/base-core@759db5ec5
**Status:** DONE

## Summary
| Finding | Verdict | Fix |
|---|---|---|
| 59 Browse sidebar row clicked last | proven | `Browser.tsx`: a row shows as selected only while the search it made is the text in the field, so once the search changes a click on it works again. The highlight stays (the audit's `selectedId={null}` would have removed it). |
| 62 Previous query typed or pasted again | proven | `SearchField.tsx`: text that comes from the owner resets the last query sent. It also cancels a query still waiting for its 150 ms, which otherwise undid a quick sidebar click (found by the browser spec). |
| 63 Long pickers after a search with no match | proven | `Combobox.tsx`: the windowed list keeps its scroll element while nothing matches. |
| 64 First click after a drag | proven, decks and columns | `Sidebar.tsx`, `Table.tsx`: a new press clears the flag; on a header Enter and Space do too (those keys make a click, and it was swallowed as well). |

Nothing dropped.

## Red and green
Same tests on the unfixed and the fixed files, swapped by one script.
| Check | Unfixed | Fixed |
|---|---|---|
| Vitest, new tests of 62, 63, 64 and 59 | 8 fail (59: 1, 62: 2, 63: 1, 64: 1 deck + 3 column) | pass |
| Vitest: `design/primitives`, `features/browser`, `home`, `add`, `rtl-isolation` | | 788 pass |
| Playwright `e2e/list-clicks.spec.ts`, Chromium and WebKit | 8 of 8 fail, each at the dead click or paste | 16 of 16 pass (4 tests, 2 browsers, run twice) |
| tsc, eslint, prettier (touched files) | | clean |

The WebKit run used a scratch config; in the repo the spec runs on Chromium. Finding 63 is proven in jsdom only (the mock has no list of over 100 decks).

## Tests
- New: 9 unit tests (one, "doesn't repeat the search in force when typing returns to it", passes before and after: it guards the check that 62 changed) and `e2e/list-clicks.spec.ts` (4).
- Existing tests changed: none.

## Decisions
- Owner answers applied: none is indexed for this step.
- Skills loaded: red-green-proof.
- An owner of `SearchField` that rewrites the typed text in `onValueChange` now has to run its own search. Browse, the only one that uses `onSearch`, doesn't rewrite it.

## Speed
By reading, not measured: one ref write per keystroke and one string comparison per text change in the search field, one ref write per press in lists, one empty `div` in a picker with no match. Nothing runs on scroll, on the next card or at start-up.

## Not run
Rust (none touched), the visual screenshots, the full suites, the quick gate (the dispatch leaves them to the master).

## Seen, not fixed
- Browse: type a search that has no suggestions, then click a sidebar row: the suggestion list opens over the table with the row's query (`SearchField` keeps `wantOpen` while its list is empty).
