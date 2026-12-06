# STUDY-CARD-THEME (frame half): report

**Status:** PARTIAL. Gated and slotted; waiting for the owner's look in jade-latest (hold §12 until he has seen it, master condition 4).
**Branch:** `agent/apple-designer/STUDY-CARD-THEME` (from origin/main, notes carried), with helper T1 merged (`609333bf`, `29806af7`, `ea92d886`).
**Plan:** 19, PLAN-OK by the master with 4 conditions; one-step grant for `app/src/card-frame/`.

## What changed
- `protocol.ts`: an optional `colors` (fg, bg, muted, hairline, accent) and an optional `lookOnly` in `RenderPayload`. `sanitizeCardColors` is shared by host and frame (condition 2). Each value must be at most 64 chars matching `[a-z0-9(),.%/ #+-]`, with no `url`, `image`, `var` or `expr` (condition 1). A bad value drops `colors`, never the render. `lookOnly` is kept only when it is a real boolean.
- `runtime.ts`: sets `--jade-card-*` on documentElement on each render, or removes them when `colors` is absent or bad. `.card` on body (CARD-QA-CLASS) inherits them. A `lookOnly` render keeps the audio queue and doesn't autoplay again.
- `CardFrame.tsx`: `appCardColors()` reads `--label`, `--bg-content`, `--label-2`, `--separator` and `--accent-text` from the app root in the send effect, after ThemeProvider's layout effect. The look (theme, scheme, accent, contrast) and the active user theme are render inputs, so the card follows them live. On a look-only change (same card, side and settings) it sends `autoplay: false` and `lookOnly: true`, and doesn't stop speech.
- `e2e/card-frame.security.spec.ts`: a new `@security` test. A card's own CSS that sets `--jade-card-fg` wins over the host value, and a `url(//x)` colour leaves the vars unset while the card still renders.

## Condition 3: no new fetch, CSP unchanged
The frame fetches nothing new; colours arrive in the existing postMessage render. The CSP is not touched: `app/src-tauri/src/protocols/csp.rs` `card_frame_csp_for` (l.116-135), with `default-src 'none'`, `connect-src 'none'`, `frame-src 'none'`, `sandbox allow-scripts` and `format!("style-src 'unsafe-inline' {media}")`.

## Tests (red → green → revert-red, in the commit bodies)
- Round 1: 20 red on the old code, then green (card-frame 136/136); revert-red 14 (validator loosened, runtime fed undefined, theme inputs removed).
- Look-only, CardFrame: (a) dark → light on the same card sends autoplay false and doesn't call stop. Red was `expected true to be false`; two revert-reds.
- Audio continuity test (runtime.test.ts): **"keeps a playing queue and the TTS handshake, and does not autoplay again"**. Look-only, runtime: keeps a playing queue and the TTS handshake. Red: `expected [ 'a.mp3', 'a.mp3' ] to deeply equal [ 'a.mp3' ]`. "A normal render still stops the queue" is proven red when the runtime never stops it.
- card-frame + study: 572 → 603, all passing.

## Gates (step head 4ac6c542)
- quick: PASS G0 G1 (vitest 602) G8.
- G7: total 2,452,972, startup 546,025 (unchanged). Headroom: total 535,182, startup 39,629.

## Slot (master's, 2026-12-06 ~01:57–02:12Z)
- e2e `study/*` (card-fill, reveal, reviewer rules 1–5), `card-frame-reveal`, `card-frame.security` (both @security tests) and `keyboard.flows`: **42/42**.
- Pictures: the full visual suite with no update gave 494/497. The 3 reds are `insights-card-*`, whose card text moves 20/24 px in because of CARD-QA-CLASS's `.card` on body (already on main; viewed). They don't come from this branch, so they stay unchanged here and are rewritten in AW-READ-a.
- `--update-snapshots=all` on every `study-*` and `occlusion-*` section left them byte-identical. Reason: the mock IPC's cards carry their own literal CSS (`src/ipc/mock/fixtures.ts:116`), not the core's themed STOCK_CSS, so no gallery picture can show this change. The e2e above checks the mechanism, and the owner's look in jade-latest is the real check.

## Review notes
- Two issues found in review, both fixed by T1: a look-only re-render would cut speech and replay autoplay, and the frame's queue was still stopped on that render.
- Named: a card's own `<audio>`/`<video>` elements in its HTML restart on any re-render, as they do today.
