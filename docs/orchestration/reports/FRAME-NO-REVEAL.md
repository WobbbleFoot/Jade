# Report FRAME-NO-REVEAL — P15.03 F4 + SECURITY.md
**Agent:** platform · **Branch:** agent/platform/FRAME-NO-REVEAL · **Base:** main@a045750
**Status:** DONE (quick-gate result in "Gates")

## Summary
- F4 closed: card JS can no longer reveal (or grade) by forging `key` messages. Real key presses still work.
- Design: the frame bootstrap (`card-frame/main.ts`, runs before any card script) creates a `MessageChannel`, keeps `port1` in module scope and transfers `port2` to the host in the first `ready`. The runtime forwards a key only if `event.isTrusted`, and only on that private port. The host (`CardFrame.tsx`) accepts keys only from the first port it received; a `key` posted on `window` is ignored; a second `ready` cannot replace the port.
- `SECURITY.md` added at the repo root: GitHub private security advisories, no email, 7/14-day response goals, supported versions, scope.
- A-P11.04 grading guard (250 ms, one grade per card) untouched and still tested.

## Residual risk (and how it was closed)
- Card JS shares a realm with the bootstrap. It cannot read `port1` (module scope, never on `window`). It cannot synthesize trusted events (`isTrusted` is an unforgeable own property). Prototype patching after startup does not help: `postMessage` is bound at load, before any card HTML runs.
- Card JS can still post a forged `ready` with its own port: ignored once the first port is held. Forged `ready` BEFORE the real one is impossible (bootstrap posts it at load, before the first render).
- If card JS reloads its own frame, the new bootstrap's port is not accepted (host keeps the old one): keyboard from inside the card stops until the card changes. Fails closed, no reveal.
- A real keypress that lands in the frame is real user input; a hostile card can still try to trick a user into pressing a key (social, same as any web page). The 250 ms / one-grade guard still applies.
- "Reveal API for card buttons": none exists (no `pycmd`-style bridge; `typeAnswer`, `link:open` and audio messages cannot reveal). So the user-activation check has nothing to guard. If one is added later it must be a port message gated by `navigator.userActivation.isActive` inside the bootstrap, same design.
- Not verified in a real webview (no display): MessageChannel transfer from an opaque-origin sandboxed iframe is standard (`allow-scripts`), but should be checked once in `just dev` (Space/1-4 after clicking into a card).

## Tests added (only grew)
| Test | What it proves |
|---|---|
| `runtime.test.ts` scripted key events are dropped | untrusted `dispatchEvent` keys never leave the frame |
| `runtime.test.ts` trusted keys use the key channel, not `post` | real keys go to the private port only |
| `CardFrame.test.tsx` window `key` message ignored | forged message → no `onKey` |
| `CardFrame.test.tsx` keys from the port reach `onKey`; only valid `key` messages accepted; first port kept | real path works, forged ready can't swap the port |
| `Reviewer.test.tsx` forged window keys cannot reveal or grade | end to end: still on question, no answers |
| `Reviewer.test.tsx` forwarded keys drive the reviewer (port) | real key reveals, 250 ms guard, one grade per card |
| `ReviewerActions.test.tsx` (2 existing) moved to the port helper | undo/redo/delete still denied; actions still run |

Test helper: `app/src/card-frame/test-key-port.ts`.

## Decisions & assumptions
Owner answers applied: A-P11.04, A-P13.02 (n/a), all; LOG DECISIONS 2026-12-01T10:30Z/10:31Z. Skills loaded: security-audit, tauri-csp, tdd, ponytail.
1. Chose a private MessagePort over a host-side "is it a reveal" check: the host cannot tell a forged message from a real one on `window`, so the trust has to be in the channel.
2. No change to `StudySession` needed.

## Requests to master
- Docs: ARCHITECTURE ADR-0006 and ANSWERS A-P11.04 should note "frame keys travel on a private port; scripted/window key messages are ignored" (not my paths).
- Dependencies: none. CCRs: none. Cross-path edits: `SECURITY.md` (granted); `features/study/Reviewer*.test.tsx` updated to the new key path (tests only).
- Follow-up: PER-COMMAND-CAPS (F5). Add a repo-level link to SECURITY.md in README if wanted.

## Gates
G0 app (prettier, eslint, tsc): PASS (after prettier fix). G8: PASS. G1 vitest: 1435/1436; the one failure is the load-sensitive `Reviewer.test.tsx` "measures under the 50 ms budget" (52.7 ms), the same flaky test as in P15.03, not touched by this change (needs idle-machine rerun). Rust gates not run (no Rust changed).
