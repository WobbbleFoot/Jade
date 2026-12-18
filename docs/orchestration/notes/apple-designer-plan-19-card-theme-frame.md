# Plan 19: STUDY-CARD-THEME frame half

**Source:** plan 17 part B; core merged on main `799541f3` (`crates/core/src/notetype/stock.rs:26-53`: `.card` / `.nightMode` set `--card-fg/bg/muted/hairline/accent: var(--jade-card-X, <literal>)`). Owner: "Follow the theme (Recommended)" (low priority).
**Waits on:** nothing. Runs alongside AW-READ-a and touches none of its files.
**Path grant asked:** `app/src/card-frame/` (outside D10) for this one step. CARD-QA-CLASS (BATCH-153) edits `runtime.ts:287-288` too, so I branch after it merges.

## What
The host sends five resolved colours with each render, and the frame sets them on its **documentElement** as `--jade-card-fg|bg|muted|hairline|accent`. Inheritance reaches whichever element has `.card`. Edited CSS and imported decks don't use the vars, so they keep their colours.

| Frame var | App token (read with getComputedStyle on the app root) |
|---|---|
| `--jade-card-fg` | `--label` |
| `--jade-card-bg` | `--bg-content` (equals the study card tile, so no seam) |
| `--jade-card-muted` | `--label-2` |
| `--jade-card-hairline` | `--separator` |
| `--jade-card-accent` | `--accent-text` |

## How (one helper, one worktree)
1. `protocol.ts`: `RenderPayload` gains an optional `colors?: { fg, bg, muted, hairline, accent }`. The validator accepts only strings ≤ 64 chars of `[a-z0-9(),.%/ #+-]` (no `;`, `{`, `}`, `:` or quotes, so nothing can reach another property). A bad value drops `colors`, never the render.
2. `runtime.ts`: on render, `documentElement.style.setProperty` for each var, or `removeProperty` when `colors` is absent (the core literals then apply).
3. `CardFrame.tsx`: read the five tokens when building the payload. To follow live changes, add a colour signature to the render inputs (`:192`): light/dark, the accent picker, user themes, Increase Contrast. Theme switches go through `documentElement` class/attribute changes, so the helper finds the store or observer that already signals them and uses it; no new MutationObserver if one exists.
4. Tests, red first: the protocol rejects `red;background:url(x)` and accepts `rgb(29, 29, 31)`; the runtime sets and clears the vars; CardFrame re-renders when the theme changes (dark → light sends new colours).
5. Contrast: the pairs are the app's own label-on-content pairs, which the token contrast tests already cover.

## Checks
- vitest card-frame + study; eslint, prettier, typecheck; quick gate; G7 (frame code is lazy, so startup should not move: stop at > 1 KB).
- Slot: `card-fill.spec`, `card-frame-reveal`, `e2e/study/*`; pictures `study-reviewer*` and `io-*` light/dark (the stock colours move from the core literals to the app's tokens: dark bg `#1c1c1e` → `--bg-content` dark `#1d1d1f`, accent `#007aff` → `--accent-text`), each one viewed and listed.
- The owner's look in jade-latest: study a built-in deck in light and dark and switch the theme during a card.

## Size and G7
About 60 non-test lines. Headroom now: total 536,436, startup 39,629.

## Risks
- Image occlusion and type-answer use `--card-*` too, and their pictures move (listed in the report).
- A user theme with a translucent `--bg-content` would show the iframe's own background through it. I'll check the built-in themes in the slot.
