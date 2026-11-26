# Report FIX-CARDFRAME-PROTO — card frame on the secure protocols
**Agent:** ui-study · **Branch:** agent/ui-study/FIX-CARDFRAME-PROTO (from agent/platform/P09.04 @ cae15a1) · **Head:** branch tip
**Status:** DONE

## Summary
- `CardFrame.tsx` gets its URLs from P09.04's `app/src/platform/protocols.ts`:
  - The iframe `src` is now `cardFrameUrl()`, computed once per mounted frame. In production Tauri builds that is `athena-card://localhost/frame.html` on WebKit and `http://athena-card.localhost/frame.html` on WebView2/Android; in dev and tests it is the Vite path.
  - The default `mediaBase` is now `mediaBase()` (`athena-media://localhost/` or `http://athena-media.localhost/` in Tauri; `/media/` in dev).
  - The old constants `CARD_FRAME_URL` and `DEFAULT_MEDIA_BASE` are removed. `cardFrameUrl` and `defaultMediaBase` are re-exported from `CardFrame.tsx`.
- **Media filenames are encoded.**
  - The frame's audio player now builds URLs with `mediaUrl(filename, base)` (new `card-frame/media-url.ts`), which applies `encodeURIComponent` as a single path segment.
  - So `a#b.mp3`, `50%.png` and `x?.ogg` keep their full names, and `../secret.txt` can't escape the media root.
- **"Done when":**
  - ✔ Both URL forms: `media-url.test.ts` › "uses the scheme form on WebKit and the http://<scheme>.localhost form on WebView2" and "falls back to the dev server paths outside production Tauri".
  - ✔ Encoding: "encodes media filenames as one segment in both URL forms" (space, `#`, `%`, `?`, `../`, non-ASCII).
  - ✔ `CardFrame.test` checks that the iframe `src` is `cardFrameUrl()`.
- Quick gates (log `target/fixproto-gates.log`): `G0 PASS — app (200s)` · `G1 PASS — vitest 406 (127s)` · `G8 PASS — brand clean` · `GATES quick: PASS G0 G1 G8 · FAIL —`.

## Decisions & assumptions
1. Images and other media referenced in card HTML (`<img src=…>`) still resolve against `<base href=mediaBase>`. Escaping those attribute values is the renderer's job in core (the reference stores filenames already URL-safe in field HTML). Only the audio queue builds URLs from raw filenames, and that path is now encoded.

## Requests to master
- Merge after P09.04. Other users of the removed constants: none in `src/` or `e2e/` (grep clean).
