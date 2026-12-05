# Plan 17: STUDY-CARD-FILL (after AW-MOTION-b, before AW-NAV-RACES)

## Owner
- Verbatim (via the master): "Card fills the frame and ensure good apple like design principles while designing the layout for card and frame."
- My session, 2026-12-05 ~22:25Z, the built-in note types' card colour: **"Follow the theme (Recommended)"** (white / near-black in Jade, green-tinted in Deep Jade, cream in Amber). Imported decks keep their own colours.

## What's there now
- The tile (`Reviewer.tsx` CARD_FRAME: `bg-content`, hairline, `p-6`) pads the iframe by 24 px, so the note's `.card` background shows as a box inside the themed tile (FINAL-UX-PASS SHOULD 1).
- `frame.html`: `html, body { margin: 0; background: transparent }`. The runtime puts the note's classes (`card cardN …`) on `body` AND `#qa`. `body.card`'s background propagates to the canvas, so the note colour already fills the whole iframe.
- Stock CSS (`crates/core/src/notetype/stock.rs:27-53`): `.card { --card-bg: #ffffff; … padding: 24px 20px; max-width: 42em; margin: 0 auto }`, `.nightMode { --card-bg: #1c1c1e … }`: literal colours.
- Anki (`tools/parity/anki-ref/ts/reviewer/reviewer.scss:15-17`): `body { margin: 20px }`; `.card` is on `body` only.

## Design
**A. Fill (app; me + one helper).**
- CARD_FRAME: no padding; `overflow-hidden` so the radius clips the iframe; keep the 1 px `--separator` hairline (`--control-border` under contrast-more) and keep `bg-content` *under* the iframe only as the fallback for a note with a transparent `.card` (then the themed tile shows, as today). Radius `--r-xl`; the iframe is clipped to the inner radius.
- Inset comes from inside the card: the frame's `body` gets Anki's `margin: 20px` (parity) instead of 0, so an imported deck with no padding of its own reads exactly as in Anki, and the canvas still paints the `.card` colour edge to edge. Stock cards keep their own padding, so the text's position barely moves (today 24 tile + 24 body + 24 `#qa` = 72 px top / 64 sides; after: 20 + 24 + 24 = 68 / 60).
- `measure()` reads the document's height including the body margin (`documentElement.scrollHeight` or body height + margins), so the reveal hold and `answerTop` stay right.
- The skeleton placeholder keeps its own padding.
- Widths unchanged (560 / 720 / 960 is the card's outer width now).
**B. Built-in cards follow the theme (core + app; lane for the master to decide: stock.rs is templates').**
- Stock CSS literals become `var(--jade-card-bg, #ffffff)`, `var(--jade-card-fg, #1d1d1f)`, muted, hairline, accent (and the `.nightMode` set likewise), so outside Jade (an exported deck in Anki) the literal fallback applies unchanged.
- The frame sets `--jade-card-*` on `:root` from the host theme's tokens (`--bg-content`, `--label`, `--label-2`, `--separator`, `--accent-text`), passed in the render payload (no token file in the frame).
- Existing collections: a core migration rewrites a note type's CSS only when it is byte-equal to an earlier STOCK_CSS (untouched stock), so user edits are never changed. Without it, the owner's current Sample deck note types keep literal colours.
- High contrast: the host passes the contrast-more token values, so text keeps ≥ 4.5:1 (tested per theme).

## Across themes (what the user sees)
| Theme | Built-in card (B) | Imported deck | Hairline |
|---|---|---|---|
| Jade light / dark | white / #1d1d1f-ish (as today) | its `.card` colour edge to edge | `--separator` on the page |
| Deep Jade light / dark | the theme's content colour (green-tinted) | its own colour | same |
| Amber | cream content colour | its own colour | same |
| High contrast | contrast tokens | its own colour | `--control-border` |

## Tests (red first)
- Reviewer.test: CARD_FRAME has no padding class, has `overflow-hidden`, `bg-content`, hairline (before → after for the R1 test).
- runtime/frame test: body margin 20 px; the reported height includes it; reveal hold still green.
- e2e (chromium + webkit, in `reveal.spec` style): with a note whose `.card` is red, the pixel at the tile's inner edge (1 px inside the hairline) is the card colour, not the tile colour; a transparent-`.card` note shows `--bg-content`.
- B: STOCK_CSS fallback test (no `--jade-card-*` → old literals); frame sets the variables per theme; migration test (byte-equal old stock → new; edited CSS untouched); contrast per theme.
- Pictures: study-* =all, viewed (Deep Jade/Amber change colour; Jade light ~4 px).

## Order
A first (its own merge), then B (core lane + app) as STUDY-CARD-THEME, unless the master prefers one step.

## G7
A: ~0 B. B: a few hundred bytes in the frame bundle (not startup).

## Risks
- WebKitGTK clipping an iframe with a rounded `overflow: hidden` parent: check in the owner's `just dev`.
- `.card` on both `body` and `#qa` doubles any `.card` padding compared with Anki (pre-existing parity gap): named as a follow-up (CARD-QA-CLASS), not changed here.
