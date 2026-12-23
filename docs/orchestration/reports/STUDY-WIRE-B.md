# STUDY-WIRE-B: links on cards and in About open in the browser

Status: done. Branch `agent/ui-study/STUDY-WIRE-B`, base `lane/base-study` (cbb2dfa1).
## What changed
- **Study and Insights:** clicking an http or https link on a card opens it in the system browser
  (`card-frame/open-link.ts`). If the browser can't be opened, a message says so.
- **Frame to app:** `link:open` now travels only on the private key port (`runtime.ts`,
  `CardFrame.tsx`). One posted on the window, which card scripts can do, is ignored.
- **Enter on a link** opens it and is not also a reveal or a grade. A held Enter opens it once.
- **About (#76):** only the permission was missing. The opener plugin's own click handler already
  calls `open_url` for `target="_blank"` links.
- **Capabilities:** `opener:allow-open-url`, scoped to `http://*` and `https://*`, in `default.json`
  (main) and `commands-about.json` (About). No other window has it.
- A link whose click the card's own handler cancelled no longer opens, as in a browser.
- `#` links still stay in the card.

## The attack that trusted clicks alone would miss
Enter on a focused link makes the browser fire a *trusted* click. A deck script can focus its own link
and wait for the user's Enter (reveal). So after a key press, only a link the user reached with Tab or
clicked may open; Enter on a script-focused link is an ordinary Enter. The listeners sit on the window,
before any card script, and read `key` through the browser's original getter.

## Evidence
- **Red, unit:** 8 failed / 203 passed in `src/card-frame`, before the runtime and host changes.
- **Green, unit:** 985 passed in 59 files (card-frame, study, insights, i18n, AboutWindow).
- **Red, Rust:** 2 of 24 failed without the capability entries. **Green:** 24 of 24, including "no frame
  origin may call any command" with the new grant in place. Clippy (jade-app) and fmt clean.
- **e2e:** `card-links.security.spec.ts` + `card-media.security.spec.ts`: 12 passed, Chromium and WebKit.
  Two link tests use the shipped card-frame CSP and real input; the third runs Study to the opener call.
- **Attack test with the rule removed:** red in Chromium and WebKit: both Enters opened the
  deck's link (6 port messages, not 4). Source restored after.
- `study/type-answer.spec.ts` (same key handler): 11 passed.
- tsc, eslint, prettier: clean.

## Existing tests changed
- `runtime.test.ts` "forwards safe link clicks": expects the private port, and nothing on the window.
- `runtime.test.ts` "# links": trusted clicks, and checks both channels.
- `runtime.test.ts` `setup()`: removes the previous runtime's listeners (they share one document).
- `CardFrame.test.tsx` "surfaces type-in…": a window `link:open` must now be ignored.
- `CardFrame.test.tsx` "accepts only validated key messages": the port now also takes a valid link;
  `javascript:` and `file:` are still refused.
- `windows.rs`: the two scope tests read object entries. A new test allows exactly one object entry
  anywhere, so nothing can hide in one.
- `playwright.config.ts`: the new spec also runs in WebKit.

## Not run
- A real app window: no test starts a browser. The scope test covers refusals only.
- macOS, Windows, the full suites, the gate.

## Known limits
- A real click anywhere on a card can be steered to the deck's link (a link over the whole card).
  "No link without a real click or a Tab" is the guarantee, not "the link you meant".
- A screen reader that activates a link by its own command right after a key press in the card, without
  Tab, may find it refused.
- `mailto:` does nothing until SEC-LINK-CONFIRM.
- With the grant, the opener plugin also opens other `_blank` or Ctrl-clicked web links in the main window.

## Follow-ups
- ADR-0006 and ARCHITECTURE §ADR-0006 list `link:open` without saying it is private-port only.
- `capability_lock.rs` still skips object entries in its destroy and zoom tests (covered by the new test).
