# IO-FRAME-CHECK — Image Occlusion cards in the real sandboxed frame

Branch `agent/ui-study/IO-FRAME-CHECK`, base main @ a045750. Agent: ui-study.

## Summary
Image Occlusion cards work in the sandboxed card frame during review. A Playwright e2e on the mock IPC proves it. It found and fixed three defects, one of them in the IO script itself.

## What was proved (`app/e2e/image-occlusion-review.spec.ts`)
- The image and masks are rendered inside `<iframe sandbox="allow-scripts">`. Nothing (`#image-occlusion-*`) appears in the app DOM, and `#err` stays empty.
- Question of card 1: the rect is masked (tomato), the other shape is masked grey (`oi=1`), the background stays clear.
- Show Answer, both with the host button and with the real Space key: the active mask lifts, a dashed gold outline appears on it, and the inactive mask stays. Good (3) moves to card 2 with the masks swapped.
- The card's Toggle Masks button clears and restores every mask.
- Light and dark theme, with `reducedMotion: reduce`.
- Production frame CSP (csp.rs `card_frame_csp`, with the custom-scheme sources swapped for `'self'`, injected on `frame.html`): `sandbox allow-scripts`, `object-src 'none'`, `connect-src 'none'`. The IO script still draws. Origin is `null`, and `fetch` and parent IPC are blocked.
- axe: 0 violations (WCAG 2.x A/AA plus best-practice) on the Reviewer with an IO card, on question and answer. `region` is disabled, as in the gallery specs.
- Visual baselines: `e2e/__screenshots__/image-occlusion-review.spec.ts/io-{question,answer}-{light,dark}.png`. Only these four are new.

## Mock
`?io=1` on the study scenario adds an "Anatomy" IO deck (1 note, 2 cards, data-URI SVG) and makes it current. The HTML copies the core's stock template and `data-*` output. It is off by default, so no existing baseline or count changes.

## Findings (all fixed)
1. **IO answer side was never detected (script bug).** The stock answer template has no `<hr id=answer>`, and `setupImageOcclusion` used that to tell question from answer. On a real answer the highlight outline was never drawn. Fixed: the Toggle Masks button also marks the answer. Cross-path edit in `app/src/card-frame/image-occlusion.ts` (ui-authoring's P12.03b file), plus a unit test.
2. **`<img>` had no alt (axe image-alt).** The script now sets `FRAME_STRINGS.occlusionImage` when the image has no alt, and keeps an authored alt. Cross-path edit in `image-occlusion.ts` and `frame-strings.ts`, plus a unit test.
3. **Empty `<h2>` in the Reviewer (axe empty-heading).** The `studyNow` route (app-frame `go("study")`) passes no deck name, so `deckName` is `""`. The Reviewer now omits the heading when the name is empty. **Follow-up, owner master/app-frame:** wire the current deck name into the route (WIRE-). The Reviewer then shows no deck name until that lands.

Not a bug, noted: the Vite dev-server HMR websocket fails inside the null-origin frames (`ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`). This is dev-only noise and does not affect the app.

FRAME-NO-REVEAL: nothing here depends on frame-initiated reveal. Space inside the frame is only a forwarded `key`; the host does the reveal.

## Gates
Quick gate on `app/src/card-frame,app/src/features/study,app/src/ipc/mock/scenarios,app/e2e`. The first run failed G0 on 8 lint errors in my new files. They are fixed, and the final result is in the Summary block.
