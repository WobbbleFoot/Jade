# Report MEDIA-URL-WIRE — editor shows field media through the media protocol
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/MEDIA-URL-WIRE · **Head:** see branch (code commit 122505e5) · **Base:** main@de3a45b6
**Status:** DONE

## Summary
- Bug: `FieldEditor` used the engine's identity `mediaUrl` (engine/schema.ts:204) whenever no prop was passed, and AddWindow, EditNoteSheet and the gallery pass none. A stored `<img src="x.png">` therefore loaded `x.png` relative to the app document.
- New `app/src/features/editor/media.ts` exports `editorMediaUrl(filename)`. It returns `mediaUrl(filename, new URL(mediaBase(), document.baseURI).href)`, the same base the card frame uses, and is defined at module level so its reference stays stable. `FieldEditor` now uses it as the default for `mediaUrl`, and `OcclusionNoteEditor`'s default `imageUrl` reuses it. The engine keeps its identity default, and stored HTML is unchanged.
- "Done when":
  - ✔ The rich field shows the media URL. Covered by `editor-ui.test.tsx` › "FieldEditor media pictures" (dev base `http://localhost:3000/media/x.png`, WebKit form `jade-media://localhost/x.png`, the name `a b#1.png` encoded as `a%20b%231.png`, and the Windows form `http://jade-media.frame.localhost/x.png`).
  - ✔ The stored HTML keeps the bare name after an edit. Covered by "stores the bare filename after an edit" (`<img src="x.png">cat`).
  - ✔ The EditNoteSheet path shows the media URL. Covered by `edit-note.test.tsx` › "shows a stored picture through the media protocol, not the app document (MEDIA-URL-WIRE)".
  - ✔ In a real engine: e2e `editor-field-display.security.spec.ts` › "a field's media picture loads from the media protocol, not the app document @security" passes (5/5 in the file).
- Red on base (the same tests with the old default):
  - (a) `AssertionError: expected 'x.png' to be 'http://localhost:3000/media/x.png'`, plus the same `Received: "x.png"` for the jade-media and Windows cases.
  - (c) `Expected the element to have attribute: src="jade-media://localhost/x.png" Received: src="x.png"`.
  - e2e (FieldEditor default set back to identity for this run): `Expected pattern: /^(jade-media:…|http://jade-media.frame.localhost/|https?://[^/]+/media/)x\.png$/ Received string: "x.png"`.
  - The stored-HTML test (b) passes on base as well. It is a guard against the fix leaking into stored HTML, not a red test.
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (94s)` (G0 app rename, G1 vitest 260, G8 brand clean). Also clean: tsc, eslint and prettier on the touched files. Vitest across `src/features/editor` and `src/features/add`: 12 files, 415 tests pass.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| editor-ui › shows a media file from the dev media base outside the webview | Outside Tauri, the editor shows `<origin>/media/x.png`, not `<origin>/x.png` | ADR-0006, platform/protocols.ts |
| editor-ui › … through jade-media:// in the WebKit webview, encoding the name | macOS/Linux form; the filename is one encoded segment | card-frame/media-url.ts |
| editor-ui › … through http://jade-media.frame.localhost on Windows | WebView2/Android form | protocols/csp.rs |
| editor-ui › stores the bare filename after an edit | Only the shown `src` changes; stored HTML round-trips | P11.06a round-trip |
| edit-note › shows a stored picture through the media protocol (MEDIA-URL-WIRE) | The in-context edit sheet gets the default | P11.08 |
| e2e editor-field-display › a field's media picture loads from the media protocol @security | The real engine shows a media URL and not the app origin; the HTML view still says `src="x.png"` | SEC-S03 |

## Decisions & assumptions
Owner answers applied: none change this step (checked: the "all" row, A-FIXTURE-SCAN, A-APPLE-WEB*).
Skills loaded: tdd, vitest-v4. I did not load the Always set (impeccable, frontend-design, accessibility-compliance, break-ui, apple-design), webapp-testing or react-best-practices. The step has no visual or interaction change, but this departs from the dispatch's SKILLS line.
1. **Deviation from the plan (e2e expectation).** The plan said the e2e `src` would end in `/media/x.png`. The gallery installs the mock IPC, and Tauri's `mockIPC` defines `window.__TAURI_INTERNALS__` (node_modules/@tauri-apps/api/mocks.js:6). So `currentEnv().tauri` is true and Chromium on Linux gets `jade-media://localhost/x.png`. The e2e therefore accepts any of the three media base forms and explicitly rejects `new URL("x.png", page.url())`. For the same reason the edit-note test (which installs the mock IPC) expects `jade-media://localhost/x.png`. `CardFrame` behaves the same way.
2. **No existing UI-layer test pinned the identity URL.** "dropping an image stores it through media_add_file and inserts it" asserts stored HTML (`<img src="stored-cat.png">`), which is unchanged, and it still passes. The engine tests keep their identity default because the engine was not touched. No test was changed or weakened; the only test edits are the additions above.
3. **Windows/Android CSP (master addition 1).** The app window's `img-src` on Windows covers `http://jade-media.frame.localhost`:
   - `app/src-tauri/tauri.windows.conf.json:5` (`csp`) and `:6` (`devCsp`) have `img-src 'self' data: blob: http://jade-media.frame.localhost`, and `tauri.android.conf.json:5` matches.
   - These are produced and tested by `app/src-tauri/src/protocols/csp.rs:172-181` (`app_csp_for`, where `sources_for(HttpLocalhost, "jade-media")` gives `http://jade-media.frame.localhost`, pinned at csp.rs:407-411) and by the `conf_for` merge test (csp.rs:221-238).
   - The base `tauri.conf.json:24-25` lists `jade-media:` for WebKit.
   - The dev `/media/` base is same-origin (`'self'`). No CCR is needed.

## Requests to master
- Dependencies: none. CCRs: none. Cross-path edits: none.
- Follow-up (optional, platform): in the browser dev mode and the gallery, `currentEnv().tauri` reads true because of `mockIPC`, so media resolves to `jade-media://`, which a plain browser cannot load (images appear broken in the gallery and with `VITE_IPC=mock`). This was true for CardFrame and OcclusionNoteEditor before this step. A fix belongs in `platform/protocols.ts` (for example, detecting the mock), not here.

## Risks noticed
- Hosts that passed no `mediaUrl` now load real media URLs. In Tauri, that is the CSP-allowed media protocol. Nothing else changes.

## Screenshots (UI steps)
None: there is no visual change. The fix is a URL attribute, checked by e2e.
