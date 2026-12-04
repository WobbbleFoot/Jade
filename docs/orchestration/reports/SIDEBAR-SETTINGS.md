# Report: SIDEBAR-SETTINGS

**Agent:** apple-designer. No helpers.
**Owner request** (via the master, 2026-12-04, verbatim): "Feature addition: Add settings underneath the statistics tabs on the left hand side vertical panel so users can access settings easier".
**Owner answers** (A-SIDEBAR-SETTINGS, in my session): **pinned to the bottom of the sidebar**; done **before FLAKE-UNDER-LOAD**. Plan approved 05:33Z.
**Spec:** DESIGN_SYSTEM §3 (Sidebar list), §4, §5.9.
**Branch:** `agent/apple-designer/SIDEBAR-SETTINGS`.

## What changed
- **`SidebarButton`** (new primitive, `design/primitives/Sidebar.tsx`): one action shaped like a chrome tree row.
  - Same 32 px height and the same inset as a top-level row, with the chevron's room, so the icon and name line up with the rows above. The icon is quiet, and the name sits in `<bdi>`.
  - A native `<button>`, not a tree item, so the tree keeps its own arrow keys and positions.
  - `aria-current="page"` and the selected fill (`bg-fill-2`) while its page shows.
  - `data-screen-intent` for preload on hover.
  - Its holder, `SIDEBAR_FOOTER`, has the tree's padding and never shrinks.
- **AppFrame:** the row is pinned under the tree whenever the Settings screen exists. It runs the existing `openSettings` action through `run()`, as ⌘, does, so there is no second path. In a narrow window it closes the peek. It doesn't depend on the Insights setting. The palette is unchanged (one Settings entry).
- **Gallery:** new section `sidebar-button` (at rest, current, right to left), plus its id in `section-ids.ts`.
- **DESIGN_SYSTEM:**
  - §4: the diagram shows the real list with Settings at the bottom (the old one showed Filtered and Tags), and a paragraph covers the pinned row.
  - The windows line no longer lists Settings, which opens in the main window.
  - §3 Sidebar list.
  - §5.9 title.

## Files
- `app/src/design/primitives/Sidebar.tsx`, `sidebar.test.tsx`
- `app/src/app-frame/AppFrame.tsx`, new `sidebar-settings.test.tsx`
- `app/src/features/dev-gallery/sections-structure.tsx`, `section-ids.ts` (+1 line)
- new `app/e2e/nav/sidebar-settings.spec.ts`
- G6: `frame-*` ×4 changed; `sidebar-button-*` new
- `docs/DESIGN_SYSTEM.md`

## Tests (seen red first)
- Red `e33faae9`: 13 fail, because neither the primitive nor the row exists. Three tests pass on purpose as guards: f (collapsed: no row, Ctrl+, still opens Settings), h (one Settings entry in the palette), i (no Settings screen, no row).
- Fix `a6b33725`: 31/31. With the fix reverted, 13 fail again.
- Two test-mechanics changes, in the fix commit:
  - re-query the button after the remount (`renderThemed`'s rerender remounts the tree);
  - `startsWith` (lint).
- AppFrame tests:
  - a: a button after the tree, not a tree item;
  - b: `bus.dispatch("openSettings", "program")`, then the h1 is Settings;
  - c, c2: `aria-current` and nothing selected in the tree;
  - d: Insights on and off;
  - e: the Tab stop after the tree, Enter, focus stays;
  - f: collapsed;
  - g: the narrow peek closes;
  - h: the palette;
  - i: no screen.
- vitest app-frame + design: 1183/1183. dev-gallery: 14/14. `just check-fast` OK.
- e2e guard `e2e/nav/sidebar-settings.spec.ts`: red with the AppFrame fix taken out (line 18, no row visible), green with it.

## Checks
- Playwright (my slot, Chromium, load 7–17): `e2e/nav` + `e2e/smooth`, workers=2: **51/51**, including the new guard and the jitter guards.
- **G6 pictures:**
  - `sidebar-button-{light,dark,light-hc}.png` are new.
  - `frame-{light,dark,light-hc,reduced-motion}.png` are rewritten with `--update-snapshots=all`.
  - **Finding:** a plain `--update-snapshots` left the frame pictures alone, because the old ones still passed. G6's tolerance (`maxDiffPixelRatio: 0.002`, about 2,000 px of a 1280×800 shot) absorbs a whole new 32 px sidebar row. A missing or extra sidebar row in the frame would not fail G6. The new `sidebar-button-*` section shows the row at a size G6 can see.
  - Before: `/tmp/claude-1000/s/351639273894/scratchpad/ss-pics/before/`. After: in the branch.
- **Look** (scratch spec, not committed; shots in `/tmp/claude-1000/s/351639273894/scratchpad/ss-look/`):
  - narrow 640 px peek: the row is pinned at the bottom, and choosing it closes the peek and opens Settings;
  - focus ring inside the row;
  - current: the selected fill, and nothing selected in the tree;
  - Insights on: the row stays at the bottom.
  - Every picture viewed by me in light, dark, high contrast and right to left. The row matches the tree rows' inset, icon column, height and selected fill.
- Quick gate on the changed paths (head `ac4be294`): `PASS G0 G1 G8` (vitest 1211). Merge gate: after review.

## Review rounds
- **r1 (master, 06:08Z: CHANGES_REQUESTED, small; the code is correct and the spec is met).** All fixed in one commit, which I wrote myself:
  - §4: Settings still opens in a window of its own from another window (Browse, Add), or from the macOS menu with no window open (`windows.ts:37`, `menu.rs:358-364`). That case is back in the line.
  - §5.9 "Tabbed window" → "Tabbed screen". The `SettingsWindow.tsx` header comment says the same now.
  - `SidebarButton` gets the `press` hover and pressed wash (§3). Test: the class is present; red with it taken out.
  - Nits: a shared `treeIndent(depth)` for tree rows and the button; the unused `className` prop is gone; `SIDEBAR_FOOTER` is local; `shownScreen` in AppFrame.
  - The rest pictures shouldn't change, because the wash is invisible at rest. G6 in the merge gate checks this.
  - vitest for sidebar, sidebar-settings, insights-nav and AppFrame: 73/73. `just check-fast` OK.
  - origin/main `f139e181` merged in.
- G6 sensitivity is queued by the master as G6-FRAME-SENSITIVITY.

## Notes
- The merge of origin/main `7a11cd9b` has no Co-Authored-By trailer. Redoing it was refused (a hard reset), so it was left as it is. The master was told.

## Visible change for the owner
A Settings row (gear icon) sits at the bottom of the left sidebar. It is highlighted while Settings is open, and it disappears with the sidebar when the sidebar is collapsed.
