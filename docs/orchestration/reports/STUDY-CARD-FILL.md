# STUDY-CARD-FILL (part A) — report (Apple Designer)

**Status:** PARTIAL — built, gates and slot green; the master's review and the owner's `just dev` check pending.
**Branch:** `agent/apple-designer/STUDY-CARD-FILL` from origin/main `efa929d7`. Plan 17 part A (PLAN-OK). Part B is STUDY-CARD-THEME (templates builds the core half first).
**Owner (verbatim):** "Card fills the frame and ensure good apple like design principles while designing the layout for card and frame."; built-in card colour "Follow the theme (Recommended)" (part B).

## Change (helper F1 `82594acb`; §5.3, comments and G8 rewording mine)
- `CARD_FRAME`: `overflow-hidden rounded-xl border border-separator bg-content contrast-more:border-control-border` — no padding; the radius clips the card frame; `bg-content` shows only under a transparent `.card`. The skeleton keeps its own inset (`px-6 py-8`).
- `frame.html`: `body { margin: 20px }` (the reference reviewer's inset); the note's `.card` background on `body` still paints the whole canvas.
- `runtime.ts` `measure()`: `body.scrollHeight` + the body's top and bottom margins (`documentElement.scrollHeight` never drops below the viewport, so a card couldn't shrink); `answerTop` unchanged; the reveal hold compares the same height.
- `playwright.config.ts`: the webkit `testMatch` also runs `study/card-fill` (one regex line, granted by the master).
- **Deviation from plan 17 (accepted by the master):** stock `.card { margin: 0 auto; padding: 24px 20px }` is also on `body` and overrides the 20 px body margin, so stock text sits 48 px from the top and 40 px from the sides (it moves up/left by 24 px), not 68/60 as I estimated. The 20 px applies to imported decks without a `.card` margin of their own, as in the reference reviewer. The owner judges it in `just dev`; any change goes into STUDY-CARD-THEME's stock CSS, not the frame.

## Tests (red → green → revert-red: 5 red, 565 green, the same 5 red with the 3 source files backed out)
- Reviewer.test: "the card is a subtle frame … (p-6)" → "the card fills a subtle frame edge to edge: no padding, clipped to the tile radius, a hairline, no shadow"; new "the placeholder keeps its own inset inside the unpadded frame".
- runtime.test: new "frame page" block (body margin 20 px on all sides, root 0, transparent backgrounds; `drawn` height 89 + 40 = 129); reveal hold with the margin (held at innerHeight 127, plays at 128).
- e2e `e2e/study/card-fill.spec.ts` (chromium + webkit): a red `.card` (injected into the render payload by a frame init script) reaches 2 px inside the hairline at top-left past the radius and mid-left; the corner itself is clipped (also covers WebKit clipping a rounded iframe parent); the text inset ≥ 20 px; a transparent `.card` shows `--bg-content`.

## Slot (00:07Z on, load 1.7–2.1)
- `e2e/study` (reviewer rules 1–5 incl. rule 1: the question still doesn't move on reveal; reveal.spec; card-fill.spec; both projects) + `card-frame-reveal` + `keyboard.flows`, `--workers=1`: 45/45.
- Walker + a11y on study: 135/135.
- Pictures `=all -g study`: 13 study-reviewer* rewritten (text ~4 px further out — the gallery's notes have no `.card` padding — and the fill to the hairline; Deep Jade dark and light viewed); no-update 54/54.
- In the same slot (the master's request): main's red on `efa929d7` (reviewer rules 2–3 on CI) compared at `903e9494` vs `efa929d7`, ×3 each: all green, keys 506/570/551 vs 529/549/566 ms, next-card first frame within one frame → a CI-load flake (the master's re-run was green); FLAKE-REVIEWER-TIMING queued.

## Checks
- vitest card-frame + study 565/565; typecheck; quick PASS G0 G1 G8 (G8 first flagged the brand word in three comments → "the reference reviewer"); G7 total 2,447,504 B, startup 544,865 B (unchanged).

## Follow-ups
- STUDY-CARD-THEME (part B): built-in cards follow the theme; the stock inset can be tuned there.
- CARD-QA-CLASS (queued): `.card` on both `body` and `#qa` doubles a note's `.card` padding vs the reference reviewer.
