# TYPE-FOCUS

Branch `agent/ui-study/TYPE-FOCUS` from BATCH-301, with BATCH-312 merged in. CCR-USER-GESTURE is approved and in.

## Cause, proven in WebKitGTK 2.54.5 in the real app
- `Element::focus` (WebCore) refuses a field in a frame of another origin unless the user has acted in that frame, or the call runs inside a
  user's own act. Every card has a new frame, so its type-in box stayed unfocused ("focus() on typeans -> body" in the card's log).
- Without focus there is no input method: the first key went to the page, which then moved the focus into the box (K1), so "k", "a" arrived raw.
- With a mouse click on a rating the act reaches the frame, and か arrived. With key grades it did not under IBus; without IBus it did, except
  on the first card, which draws long after the click that opened Study.

## Fix
- The frame says when it was refused (`focusRefused`). The host then asks the native side for a turn that counts as the user's act, and asks for
  the focus again in it (`user-gesture.ts`). WebKitGTK runs native scripts that way (`ForceUserGesture::Yes`).
- It asks only for a card whose render has a type-in box, once per card, while the card is on stage and the window has the focus.
- The box has real focus about 5 ms after the card is on stage. Where the browser gives the focus at once (Chromium, so Windows) nothing
  happens: no message, no call. macOS has the same rule in WebCore and takes the same way; not measured.
- Not chosen: a hidden field in the app that composes and relays. It would have to copy undo, selection, paste, font and screen reader support.

## CCR-USER-GESTURE
`windows_user_gesture() -> ()`, main window only (`cmds-study`): fires the DOM event `jade-user-gesture` on the calling window's page. No argument,
a constant script, nothing from the caller in it. In: command, registry, permission, lock test, bindings (generated), mock, `ipc.md`.
`public-api.txt` is left to the master.

## Keys lost between two cards (BATCH-301 and 302, `card-frames.spec.ts:413`)
- A real loss, in both engines. After a click in a card its frame has the keyboard, and a key pressed there reaches the app a moment later. Space
  pressed before the app had taken the 3 came from a card that had left, and was dropped.
- `late-keys.ts` (rewritten in r1, see below): such a key counts for the card on screen when it arrives.
- If the card on screen has a type-in box they are dropped: they were meant for the box, and must not act as shortcuts.
- Real app, a card keeps the page busy for 3 s, 3 and four Spaces pressed meanwhile: before, two or three cards graded; now only the one on screen,
  with the keyboard in the app and in the card (2 runs each). Playwright cannot show this: it hands keys over once the page answers.
- WebKitGTK takes a key's time from the desktop. An age over 10 minutes is taken for another clock's, and the key counts from its arrival.
  Measured in the real app: 11 ms for an ordinary key, 2.7 s for one pressed while the page was busy.
- **Not solved:** a card's page closes 150 ms after the card has left. A key that takes longer to get there is lost. My first test pressed five
  keys with no pause at all, on a loaded machine: red in 78 of 80 runs before the fix and still in 14 to 32 of 40 after, so I took it
  out. It was never on main.
- `card-frames.spec.ts:413` under load. Before the fix: Chromium 1 of 30 and 3 of 40 lost a key, WebKit 2 of 30 and 2 of 40 runs red. Before r1:
  Chromium 30 of 30 green; WebKit 27 of 30, and the 3 red ones timed out while opening Study, before any key. Steps between: Chromium 0 of 190
  red; WebKit red runs only under heavy load, and those I read had not got as far as the keys.

## r1, after the review
- The queue for the app's own keys and the 250 ms hold are out: those keys act at once, as before this step.
- One grade from a card that has left waits for the 250 ms gate. Whatever the user does next (a key, a grade button, Bury, undo, auto-advance) gives
  that grade first, if its card is still on screen, and then acts. If another card has come, the grade is dropped.
- **For the owner's rule A-P11.04:** such a grade can therefore count before 250 ms have passed, also when what comes next is a key from the same
  left card. Only real key presses get here (the private port, trusted events), so a script cannot use it.
- Age is checked once, on arrival. A key too old takes the waiting grade with it, and every key pressed before that moment does nothing either:
  otherwise the second Space of Space, 1, Space would be Good. The app's own keys keep the check for a page that was frozen.
- Waits run on `performance.now()`, the frame gate in `session.ts` too, and it is never longer than 250 ms.
- A box refused while the window had no focus is asked for once the user is back, if its question is still on stage. Focus that lands in the frame
  sends the page no event, so it looks every 250 ms while it waits.

- r1b, one commit on top: `card-frames.spec.ts:413` lost its last key again without the hold (28 of 30 green in Chromium, 74 of 80 in a logged
  copy). Space was still on its way from the card when the app got the 3, which finds a question and does nothing. Such a grade is now remembered,
  for that card only, and counts right after the Space. No key waits for it. With it 60 of 60 are green.

Known gaps, left as they are:
- A key pressed in a card while the next one is still being read is lost, and so is an app key then.
- Old keys for the card on stage still count: after a freeze, Space and 3 in the app can show and grade it together.
- Letters typed in a card that is leaving do not go into the next card's box.
- A leaving card's page closes after 150 ms; a key that takes longer is lost.

## Real app (WebKitGTK 2.54.5, private desktop)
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
- That act lasts about a second and holds for the whole card, not only for the box.
- The box takes the focus through the browser's own `focus`, which a card's script cannot replace (researcher's finding 2).
- Only the card on stage may have the app read and play a sound (`audio:host`); the prefetched card could too.
- No key goes anywhere new. Keys typed in the box go to the box, as before.

## For others
- When this and WINDOW-LINUX are both in, the `knownBug` mark "WALK-IME" in `tools/smoke/flows.test.mjs` has to go: the check is green, and a green
  known bug fails the walk.
- Tests: `runtime`, `protocol`, `CardFrame`, `user-gesture`, `late-keys`, `Reviewer`, `card-frames.spec.ts`. Older tests changed, none weaker: in
  `runtime.test.ts` "the browser refuses the focus" is now set in `native.ts`, since the old way (replacing `focus()`) is what a card may no longer
  do; one exact message also has the time; timers end with their test (they threw after it).
