# Report: ROW-MENU-BUBBLE

**Agent:** apple-designer (helper "rmb", Opus medium, built it; I chose the fix and read the diff).
**Found by:** ui-authoring in WIRE-P12.08's report ("New finding: ROW-MENU-BUBBLE", branch `record`).
**Branch:** `agent/apple-designer/ROW-MENU-BUBBLE` (base `42b66843` = my notes + main `22afc49a`).

## The bug
On the Decks page, choosing any item from a row's ••• menu also opened that deck. Base UI renders the menu in a portal, and React passes a portal's events up its React parents, so the item's click reached the tree row's `onClick`. Keyboard Enter on a menu item did too: Enter becomes a click on the item, which bubbled the same way.

## The fix (my design call)
A tree row answers only events that happened inside its own DOM. `design/primitives/Sidebar.tsx` gets `fromOutside(event)` (`!currentTarget.contains(target)`), checked first in the row's `onRowPointerDown`, `onRowClick` (before the drag's `suppressClick`, so a menu click can't consume it) and `onKeyDown`. It lives in the shared primitive, so every tree that puts a menu in its rows is covered. No `onClick={stop}` on a plain span (jsx-a11y), and no per-screen workaround. The Study button's and the ••• trigger's own `stop` handlers stay: they are inside the row's DOM.

## Tests (all seen red first)
- `features/home/decks.test.tsx`: "More actions for Japanese" → "Export…" by click, and the same by keyboard: the sheet opens, `onOpenDeck` is not called.
- `design/primitives/sidebar.test.tsx`: a row whose badge portals a button to `document.body`: click and Enter on it don't call `onSelect`; clicking the row still does.
- Red (all 3): `expected "vi.fn()" to not be called at all, but actually been called 2 times`. Green after `11d78886`. Red again with the old `Sidebar.tsx`; restored byte-identical.
- No test covers the pointerdown guard (a press on a portalled item starting a row drag); it follows from the code.

## Survey (other menus inside clickable parents)
- `features/home/DeckTile.tsx`: no menu. `features/deck/DeckMore.tsx`: not inside a clickable parent. The Decks right-click menu wraps the whole tree: not affected.
- Outside my paths (report only): `maintenance/TagManagerPanel.tsx` (row has no onClick; its keydown checks `target === currentTarget`), `notetypes/NotetypesManager.tsx` (menu beside the button, `<li>` has no handler), `browser/Browser.tsx` (no menu in rows; the shared fix would cover it). None affected.

## Commits
`465384a5` (red), `b50ef087` (red), `11d78886` fix; merged `89c8c935`.

## Checks
- Helper: vitest `src/design/primitives src/features/home src/features/deck` 27 files, 414 tests; eslint `--max-warnings 0`; typecheck.
- Mine: check-fast OK (1148); quick gate GATES_SCANS=all PASS. e2e deck-export + smooth/decks + smooth/deck + nav 27/27. Full `--level merge` GATES_SCANS=all PASS G0 G1 G4 G5 G6 G7 G8 (rust 296, vitest 3156, e2e 1417; no picture change; G7 startup 535127 B).
- **Master: APPROVED** (head `21282c1e`).

## Follow-up
- `e2e/deck-export.spec.ts` opens the row's context menu (right-click) because of this bug (WIRE-P12.08). It could now use the ••• menu again; left as is (both paths work), noted for ui-authoring.
