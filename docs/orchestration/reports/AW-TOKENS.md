# Report AW-TOKENS (P19.02) — New type, size, width and curve tokens beside the old ones
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-TOKENS · **Head:** see `git log` · **Base:** main@d8579a2
**Status:** DONE

## Summary
- `tokens.css` gains the apple.com type scale (`display`, `screen-title`, `section-title`, `tile-title`, `lead`, `reading`, `ui`, `fine`), control and row heights, the two layout widths and the fade curve. Nothing existing was changed or removed.
- `theme.css` exposes them: `text-display` … `text-fine`, `max-w-page`, `max-w-measure`, `ease-fade`. `motion.ts` gains `ease.fade`.
- A gallery section `type` ("Type scale") shows every token with a sample and a paragraph at the content size.
- No component uses the new tokens yet, so no screen changes.

## "Done when"
- **No existing image changes: ✔.** `PW_VISUAL=1 PW_PORT=1467 pnpm -C app exec playwright test e2e/gallery.visual.spec.ts e2e/gallery.a11y.spec.ts --workers=2` → `805 passed (45.5m)`, with no baseline updated in that run. `git status` shows only the three new `type-*` images under `__screenshots__`. The run includes the gallery axe scan, so the Type page has 0 violations in all three looks.
- The Type page was looked at in light and dark.
- Quick gates (`tools/gates/run.sh --level quick --paths "app/src/design app/src/features/dev-gallery app/e2e"`): `G0 PASS — app` · `G1 PASS — vitest 1720` · `G8 PASS` → `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`. This ran before the last tracking change (next line but one).
- G7 (`--level merge --only G7 --paths app`): `G7 PASS — bundle total 2111786B (baseline 1904972) bundle startup 499920B (baseline 475509) benches SKIP(load 19.87 > 16; rerun at checkpoint)`. That is total +10.86 % of the +12 % limit and startup +5.13 % of +10 %: about 3.8 KB more than `main` in each, from the new token declarations and the Type page's classes.
- **Re-run after the final tracking edit** (resumed session, same day, head `4ea62fa`, same command): `G0 PASS — app (167s)` · `G1 PASS — vitest 1720 (200s)` · `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (3s)` → `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (370s)`. The screenshot run and G7 above also ran after that edit; neither was repeated in the resumed session.
- `main` moved 17 commits since the base (`d8579a2` → `b0503eb`) with no change under `app/src` or `app/e2e`.

## Tests added
| Test / suite | What it proves | Doc § |
|---|---|---|
| `tokens.test.ts` › "type token %s matches the spec" (8) | Size, line height, weight and Inter tracking of each new token; macOS tracking is 0 | DESIGN_SYSTEM §2.2 |
| `tokens.test.ts` › "type token %s is never under 12 px at text scale 1" (8) | The 12 px floor for the new scale (handoff §9 check 1; the old tokens join at AW-CLEAN) | §2.2, §7 |
| `tokens.test.ts` › "type token %s has a text-* utility in theme.css" (8) | Each token is usable as one class | §2.2 |
| `tokens.test.ts` › "control, row and layout sizes match the spec" | 28/32/44 controls, 32/44 rows, 980/680 widths and their utilities | §2.3 |
| `motion.test.ts` › "ease.fade is the fade curve, the same in CSS and as data" | CSS token, Tailwind easing and `motion.ts` agree | §2.5 |

All 26 were run red before the tokens existed (26 failed), then green.

## Decisions & assumptions
Owner answers applied: A-APPLE-WEB (new tokens beside the old ones, no name reused; the 12 px floor; contrast and other tests untouched). A-P16.01 and A-ANKI-REF read; nothing to apply.
Skills loaded: `apple-design`, `impeccable` (with its `typeset` and `craft-floor` references read), `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`. `impeccable`'s context launcher and detector were not run (project rule: `DESIGN_SYSTEM.md` is the brief; no hooks).
1. **Tracking, tuned by eye on the Type page** (Inter): `display` −0.01em, `screen-title` −0.01em, `section-title` −0.005em (the plan started these at 0; at 0 the large titles read loose beside the body sizes). `tile-title` and `lead` −0.014em, `reading` −0.011em, `ui` −0.006em, `fine` 0 are the plan's values. All within the ±0.01em the plan allowed.
2. **macOS tracking is 0 for every new token and has not been seen on a Mac.** The baselines are Linux only.
3. **The Type page sits in the gallery group "Structure"**: adding a group would have touched the gallery's shared type for one entry.
4. **Mistake, corrected:** I changed one tracking value with `sed` instead of the Edit tool (the protocol says Edit only). The result was partly wrong; I redid all three values with Edit and the tests pin them.
5. The fluid sizes use container units, so a screen that uses `text-display` or `text-screen-title` must sit in a container (`@container`); without one they fall back to the small viewport, which is still within the clamp.

## Requests to master
- Dependencies: none. CCRs: none. Cross-path edits: none.
- New baselines to expect at merge: `type-light.png`, `type-dark.png`, `type-light-hc.png` (committed on this branch). No other image should differ.

## Risks noticed
- The new utilities add CSS only when used. Bundle numbers are below.

## Screenshots (UI steps)
`app/e2e/__screenshots__/gallery.visual.spec.ts/type-light.png`, `type-dark.png`, `type-light-hc.png`.
