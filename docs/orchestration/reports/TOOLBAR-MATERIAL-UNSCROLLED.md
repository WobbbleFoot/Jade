# TOOLBAR-MATERIAL-UNSCROLLED (+ TEST-WAITS-1 item 1) — report (apple-designer, 2026-12-04)

QUEUE.md:236 (replaces THEME-JADE-MATERIAL-BAND; from THEMES-JADE-AMBER review finding 3). Plan approved by the master (overnight approver). Branch `agent/apple-designer/TOOLBAR-MATERIAL-UNSCROLLED`.

## Cause
`Toolbar.tsx` put `material-bar` (`backdrop-filter: var(--material-bar-blur)`, the shared `saturate(180%) blur(20px)`) on the bar itself. At rest the bar's backdrop layer (colour + hairline) was faded to opacity 0, but the filter on the bar still saturated the tinted page behind it: a band.

## Fix (`ec0c42ee`)
- `material-bar` moves from `TOOLBAR` to `TOOLBAR_BACKDROP`, the layer that fades on opacity (`dur.micro`, `ease.fade`; crossfade under Reduce Motion). The material, filter included, comes and goes with the backdrop.
- **One step past the plan (a finding):** with the filter on the faded layer, Chromium still composited the area differently. At opacity 0, pixels shifted by ±1 level, even below the bar (y = 60, 70); with the filter off they were identical to no bar at all. So once the fade-out has ended (`transitionend` on opacity), the layer is also `invisible`, and it turns visible at once when content scrolls beneath. `motion-rules.test.ts` rejects a transition on `visibility` (owner rule: transform and opacity only), so React handles the switch and the animation stays opacity-only. If a `transitionend` were ever lost, the layer stays drawn at opacity 0: the old ±1 state, harmless.
- **§2.4 order (master's approval note):** the layer turns visible *before* the fade-in starts. In the same render that sets `opacity-100`, `invisible` is gone, so the opacity transition runs on a drawn layer. Covered by "drawn while it fades out, then hidden once the fade has ended" (scrolled again → `opacity-100` and not `invisible` in one step).
- The Reviewer answer bar keeps `material-bar` (always over content, no unscrolled state). `tokens.test.ts` "material-bar only in Toolbar.tsx and Reviewer.tsx" still holds.
- DESIGN_SYSTEM §2.4 (in-app bars row) and §2.5 (Scroll): the material and its filter come only with the backdrop; at rest the bar filters nothing (`e1ea15fd`).

## Tests (red `3d81f490` → green → red on revert)
**structure.test.tsx** (master note 1: old and new assertions quoted).
Old (`:156`):
```ts
const toolbar = screen.getByRole("toolbar", { name: "Browse" });
expect(toolbar).toHaveClass("material-bar");
```
New:
```ts
expect(toolbar).not.toHaveClass("material-bar");
expect(toolbar.querySelector("[data-toolbar-backdrop]")).toHaveClass("material-bar");
```
Two new tests:
- "filters nothing behind the bar at rest": the root has neither `material-bar` nor `material`; at `scrolled={false}` the backdrop has `material-bar invisible opacity-0 transition-opacity`.
- "drawn while it fades out, then hidden once the fade has ended": one mounted bar whose `scrolled` changes in place (a harness, because `renderThemed`'s rerender remounts). Scrolled: `opacity-100`, not `invisible`. Unscrolled: `opacity-0`, still drawn. After `transitionend` (opacity): `invisible`. Scrolled again: shown at once.

**e2e `smooth/toolbar-band.spec.ts`**: gallery `frame` section at rest, Jade (`default`) and Deep Jade × light and dark. At x = 600…1000 step 100, the max per-channel difference between y = 20 (in the bar) and y = 60 (below). Tolerance **≤ 1 level, unchanged throughout** (master note 2). The screenshot is decoded in the page (canvas), so no new dependency.
| Look | Main (before) | Fix (×3 runs, stable) |
|---|---|---|
| Jade light | 3,1,1,4,6 **red** | 1,0,0,0,0 |
| Jade dark | 1,0,1,2,3 **red** | 0,1,1,1,1 |
| Deep Jade light | 1,1,1,1,1 (its 110 %) | 0,0,0,0,0 |
| Deep Jade dark | 1,1,0,0,1 | 0,0,0,0,0 |
| Control (material forced onto the bar, Jade light) | 3,1,1,4,6 | 3,1,1,4,6 (the probe sees a band) |

The intermediate state (filter on the backdrop, still drawn at opacity 0) failed Deep Jade light at 1,0,1,1,2 ×5. Diagnosing it led to the `invisible` step above: the same pixels with the bar hidden, with the filter off, and as-is (scratch, deleted).

Revert of `Toolbar.tsx` alone: 3 structure tests and 2 band tests red again; restored.

## Deep Jade 110 % (master note 3: kept; a question for the owner)
- Its reason was the band at rest. With this fix the layer isn't drawn at rest, so 110 % and 180 % give the same pixels at rest (band 0 either way).
- Scrolled over Today, 110 % and 180 % look the same by eye in light and dark (hero card under the bar). They would differ only over strongly coloured content, e.g. the heatmap scrolled under the bar.
- Pictures (scratch, not committed): `/tmp/claude-1000/s/221402047507/scratchpad/dj2/{light,dark}-{110,180}-{rest,scrolled}.png`.
- **Question for MORNING.md:** "Deep Jade's toolbar uses a weaker colour boost (110 %) than the other themes (180 %), added to hide a green strip under the toolbar. That strip is now fixed for every theme, so the 110 % has no visible job left. Keep it, or let Deep Jade match the others?" Not changed tonight.

## TEST-WAITS-1 item 1 (`4f41c2c5`)
`app-frame/v1-hide.test.tsx`: the negative launch check followed a 300 ms wall-clock settle. No `setInterval` exists in sync, plugins or app-frame, so there is no periodic interval to run past. Now a positive barrier:
- `config_get_json` was invoked;
- `bus.handles("switchProfile")`;
- `bus.handles("checkDatabase")` (maintenance, a lazy chunk now also preloaded in `beforeAll`);
- then a microtask flush (no timer).

Proof, 8 parallel vitest × 3 rounds, without burners (STREAK-BUDGET's Rust bench was due): with the `DEFAULT_MOUNTS` gate reverted, red 24/24 (`['sync_whoami', 'plugins_list']` caught every time); with it, green 24/24.

## Checks
- `frame-*` ×4 rewritten (`--update-snapshots=all`, `79d30163`) and viewed (light, dark): the page tint runs through the bar, and nothing else moved.
- Full `gallery.visual` with no update: 474/474. `e2e/smooth` + `e2e/nav`: 57/57 (Chromium).
- check-fast OK. Quick gate: `PASS G0 G1 G8` on the rerun. The first run printed FAIL G1/G8 with empty logs during a queues-search full nextest build; rerun unchanged, clean.
- Full merge gate: see the line in the message.

## Files
- `app/src/design/primitives/Toolbar.tsx`, `structure.test.tsx`
- `app/e2e/smooth/toolbar-band.spec.ts` (new)
- `app/src/app-frame/v1-hide.test.tsx`
- `frame-{light,dark,light-hc,reduced-motion}.png`
- `docs/DESIGN_SYSTEM.md` §2.4, §2.5

## Owner look (morning)
`just dev`, Jade light: at the top of Today there should be no band under the toolbar. Scroll a little and the bar's frosted material fades in, then fades out again at the top.
