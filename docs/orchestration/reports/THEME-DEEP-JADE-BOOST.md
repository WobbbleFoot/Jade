# THEME-DEEP-JADE-BOOST — report

Branch `agent/apple-designer/THEME-DEEP-JADE-BOOST`, from main `ab7dd18d`. The owner answered MORNING Q3
"Match the others": Deep Jade's bars use the shared `saturate(180%) blur(20px)`.

## Change
- `tokens.css`: the `[data-theme="deep-jade"] { --material-bar-blur: saturate(110%) blur(20px) }` block
  and its comment are gone; the `--material-bar-blur` comment now says every theme shares it.
  The token stays: Reduce Transparency sets it to `none`.
- `theme.css`: the `material-bar` comment no longer names Deep Jade.
- `tokens.test.ts`: the two Deep Jade bar tests (110–120 % range, band-step maths) are replaced by one
  test: every built-in theme, light and dark, has the shared blur on bars and popovers, and
  Reduce Transparency turns both off. Red before the deletion
  (`deep-jade theme-light bar: expected 'saturate(110%) blur(20px)' to be 'saturate(180%) blur(20px)'`),
  green after.
- `DESIGN_SYSTEM.md` §2.4 bars row: the Deep Jade exception is replaced by one sentence.

## Measured
- Answer bar (Reviewer footer, always drawn), Deep Jade, `study-reviewer` and `study-reviewer-answer`:
  light identical (248,250,245) at both; dark (7,29,20) at 110 % vs (6,30,20) at 180 %, 1 level.
- Toolbar over scrolled content, Deep Jade Today scrolled to the end, whole window: 256 px differ in
  light and 60 px in dark (exact, ImageMagick AE). Same by eye:
  `THEME-DEEP-JADE-BOOST/toolbar-light-110-vs-180.png`, `toolbar-dark-110-vs-180.png` (top 110 %, bottom 180 %).

## Checks
- `vitest src/design`: 913 passed.
- `e2e/smooth/toolbar-band.spec.ts`: 5 passed (Deep Jade at rest still ≤ 1 level).
- gallery.visual `deep-jade|frame|study-reviewer`: 24 passed, no baseline updated.
- eslint, prettier (changed app files), tsc clean. Quick gate: PASS G0 G1 G8.
