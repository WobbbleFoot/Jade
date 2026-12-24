# TYPE-FOCUS

Branch `agent/ui-study/TYPE-FOCUS` from BATCH-301. **Needs CCR-USER-GESTURE (below) to take effect.**

## Cause, proven in WebKitGTK 2.54.5 in the real app
- `Element::focus` (WebCore) refuses a field in a frame of another origin unless the user has acted in that frame, or the call runs inside a
  user's own act. Every card has a new frame, so its type-in box stayed unfocused ("focus() on typeans -> body" in the card's log).
- Without focus there is no input method: the first key went to the page, which then moved the focus into the box (K1), so "k", "a" arrived raw.
- With a mouse click on a rating the act reaches the frame, and か arrived. With key grades it did not under IBus; without IBus it did, except
  on the first card, which draws long after the click that opened Study.

## Fix
- The frame says when it was refused (`focusRefused`). The host then asks the native side, once per request, for a turn that counts as the user's
  act, and asks for the focus again in it (`user-gesture.ts`). WebKitGTK runs native scripts that way (`ForceUserGesture::Yes`).
- The box has real focus about 5 ms after the card is on stage. Where the browser gives the focus at once (Chromium, so Windows) nothing
  happens: no message, no call. macOS has the same rule in WebCore and takes the same way; not measured.
- Not chosen: a hidden field in the app that composes and relays. It would have to copy undo, selection, paste, font and screen reader support.

## CCR-USER-GESTURE
`windows_user_gesture() -> ()`, main window only (`cmds-study`): fires the DOM event `jade-user-gesture` on the calling window's page. No argument,
a constant script, nothing from the caller in it. Ready and tested as `.claude/tmp/TYPE-FOCUS-native.patch` in my worktree: command, registry, permission,
lock test, bindings (generated), mock, `ipc.md`, and the one line in `Reviewer.tsx` that uses it.

## Keys lost between two cards (BATCH-301 and 302, `card-frames.spec.ts:413`)
- A real loss, in both engines. After a click in a card its frame has the keyboard, and a key pressed there reaches the app a moment later. Space
  pressed before the app had taken the 3 came from a card that had left, and was dropped.
- `late-keys.ts`: such keys count for the cards that follow, in order. The owner's rule stays (A-P11.04: a grade from a frame counts only after
  250 ms), so a late grade waits for it instead of being dropped, and is dropped only when the user has graded or left meanwhile.
- If the card on screen has a type-in box they are dropped: they were meant for the box, and must not act as shortcuts.
- Under load (6 workers), the reported test: before 1 of 30 red in Chromium and 2 of 30 in WebKit; after 0 of 30 and 0 of 30. A new test presses five
  keys without waiting for the app; its loop is in the hand-back.

## Real app (WebKitGTK 2.54.5, private desktop, with the patch)
| | before | after |
|---|---|---|
| Walk scenario 10, Study's box | the known bug | green, 5 of 5 |
| か on each of 4 cards, graded with keys and mouse | only after a mouse click | all 4 |
| Dead acute, dead tilde, compose + comma + c, compose + slash + o (GTK's own method) | the first card's é came as e | é, ñ, ç, ø |
| "neko" typed at once on 4 cards, 2 of them 250 ms after the grade | in order | in order |
| Select all, copy, paste, undo in the box; Ctrl+1 flags | works | the same |

- wry turns the preedit off on Linux, so what is being composed shows in the input method's own window, as in Add.
- Dead keys under IBus: not proven. The walk's tiny IBus engine has none, in Add either.
- The walk's plain US keymap has no dead keys: I bound a changed `symbols/us` into its private desktop, in my own copy only.

## Security
- A card's script can send `focusRefused` too: it counts only after the app asked for the focus, once, and only while that frame has the app's focus.
- New: on a card with a box, the card's own `focusin` handler runs once inside a user's act without a key press, so it could write to the
  clipboard. It can do that already at the user's first key in the box. Popups, top navigation and links stay shut (sandbox, private port).
- No key goes anywhere new. Keys typed in the box go to the box, as before.

## For others
- When this and WINDOW-LINUX are both in, the `knownBug` mark "WALK-IME" in `tools/smoke/flows.test.mjs` has to go: the check is green, and a green
  known bug fails the walk.
- Tests: `runtime`, `protocol`, `CardFrame`, `user-gesture`, `late-keys`, `Reviewer`, `card-frames.spec.ts`. No old test was changed.
