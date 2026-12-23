# STUDY-WIRE-B: links on cards and in About open in the browser

Status: done. Branch `agent/ui-study/STUDY-WIRE-B-FIX` (on top of `agent/ui-study/STUDY-WIRE-B`, 684a7b33).

## What changed
- **Study and Insights:** clicking an http or https link on a card opens it in the system browser
  (`card-frame/open-link.ts`). If the browser can't be opened, a message says so.
- **Frame to app:** `link:open` now travels only on the private key port (`runtime.ts`,
  `CardFrame.tsx`). One posted on the window, which card scripts can do, is ignored.
- **Enter on a link** opens it once and is not also a reveal or a grade.
- **About (#76):** only the permission was missing; the opener plugin already handles `_blank` links.
- **Capabilities:** `opener:allow-open-url`, scoped to `http://*` and `https://*`, in `default.json`
  (main) and `commands-about.json` (About). No other window has it.
- A link whose click the card's own handler cancelled no longer opens. `#` links stay in the card.

## The attack that trusted clicks alone would miss
Enter on a focused link is a *trusted* click, and a deck script can focus its own link and wait for it.
So after a key press only a link the user tabbed to or clicked may open; else it is an ordinary Enter.

## Fix round (independent review of 684a7b33: all four findings were right)
1. **Stolen Tab:** the link is now taken from the focus the browser itself moves, not from what has
   it at the keyup. A focus() inside a handler of the Tab's keydown, blur, focusout or focus is a
   script's (the event is still being dispatched). A cancelled Tab counts for nothing.
2. **Lasting permission:** it holds for one link at one address, and ends with a render, any later
   focus move or the window losing the focus.
3. **Patched getters:** `target`, `defaultPrevented`, `eventPhase`, `activeElement`, `closest`,
   `getAttribute`, `href`, `key` and `preventDefault` are taken when the module loads.
4. **2,048 characters:** `MAX_LINK` in `protocol.ts`, checked again in `open-link.ts` before and
   after normalising.

## Evidence
- **First round:** red 8 unit and 2 Rust, then green; Rust 24 of 24, clippy and fmt clean (no Rust since).
- **Fix round, red:** with the reviewed sources, 20 of 180 unit tests fail, and 8 of 16 e2e runs of
  `card-links.security` fail, 4 per browser (WebKit's log shows the evil URL on the port).
- **Fix round, green:** 936 unit tests in 50 files (card-frame, study, insights). e2e: 33 passed, 1
  skipped (forced colours in WebKit): `card-links.security` (shipped card-frame CSP, real input),
  `card-media.security`, `study/type-answer`. tsc, eslint, prettier clean.

## Existing tests changed
- Fix round: `tabTo` in `runtime.test.ts` also sends the frame's own `focus`, as browsers do; the
  attack card in `card-links.security.spec.ts` patches five more getters and is clicked on plain text.
- `runtime.test.ts` "forwards safe link clicks": expects the private port, and nothing on the window.
- `runtime.test.ts` "# links": trusted clicks, both channels; `setup()` drops the last runtime's listeners.
- `CardFrame.test.tsx` "surfaces type-in…": a window `link:open` must now be ignored.
- `CardFrame.test.tsx` "accepts only validated key messages": the port also takes a valid http(s) link.
- `windows.rs`: the two scope tests read object entries; a new test allows exactly one such entry.
- `playwright.config.ts`: the new spec also runs in WebKit.

## Not run
- A real app window (the scope test covers refusals only), macOS, Windows, the full suites, the gate.

## Known limits
- Coming back from another window ends the permission: Enter on that link is then an ordinary Enter
  until the next Tab or click.
- If a Tab moves nothing in the card, a script focus() before the next timer task could still count.
  That gains no more than making the link the next Tab stop, which no rule here can tell apart.
- A real click anywhere on a card can be steered to the deck's link (a link over the whole card).
- A screen reader that opens a link by its own command right after a key press may find it refused.
- `mailto:` does nothing until SEC-LINK-CONFIRM.
- With the grant, the opener plugin also opens other `_blank` or Ctrl-clicked web links in the main window.

## Follow-ups
- Not in this step: `onKey` forwards the patchable `event.key`, so a card could turn a user's key into "3".
- ADR-0006 and ARCHITECTURE list `link:open` without saying it is private-port only.
- `capability_lock.rs` still skips object entries in its destroy and zoom tests (covered by the new test).
