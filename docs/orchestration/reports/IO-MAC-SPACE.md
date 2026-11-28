# IO-MAC-SPACE report

## Summary
- Root cause: after "Study Now" is chosen in the command palette, the reviewer is already on screen (the "Show Answer" button, the card and its masks) while the palette is still fading out. The popup stays mounted for the exit transition, and **focus stays in its search input** because the opener was `<body>` (`opener.focus()` on body does nothing). The reviewer's window `keydown` handler returns early for a text-entry target (`isEditableTarget`), so a real Space is typed into the fading input and the answer is never revealed.
- Recorded facts (rAF timeline after Enter, normal speed, Linux): t=68 ms combobox mounted, focus INPUT, no Show Answer; t=410 ms Show Answer present, combobox still mounted, focus INPUT; t=580 ms combobox gone, focus BODY. So the reviewer is ready and visible for about 170 ms (more on a starved machine, whose frames and transitions stretch) while Space goes nowhere. In a normal passing run the host log shows Space with target BODY.
- A real user can hit it: Enter on "Study Now" and Space within the fade-out (about 170 ms, longer on a slow machine) is lost. Rare but real.
- Not the cause: the card-frame key port (FRAME-NO-REVEAL) and the 250 ms grade guard. The frame never held focus; nothing in `runtime.ts`, `CardFrame.tsx` or `Reviewer.tsx` changed.
- Fix (product, at the cause): `PaletteBody.run` now blurs the focused element if it is inside the palette popup, right after closing and before running the item, so focus is on `<body>` and the screen gets keys at once. File: `app/src/app-frame/CommandPalette.tsx`.
- Test (red then green): `app/e2e/image-occlusion-review.spec.ts` "Space reveals while the palette is still fading out". It stretches the palette's exit transition to 4 s (`[data-command-palette]` style), waits for the card to render, asserts the palette is still mounted, then presses a real Space with no click. The original test is untouched.

## Proof
- Throttled loop (CDP `Emulation.setCPUThrottlingRate` 10x and 30x on the page after load, 6 runs each, plus 6x): all green. CPU throttling alone did not reproduce, because the polling steps before Space outlast the 170 ms fade. (A first attempt that throttled from page load failed in the earlier "Today" wait at the 5 s default and was discarded as a different failure.) Honest limit: I did not reproduce the CI failure by slowing the CPU.
- The loop that does go red is the stretched fade: before the fix 3/3 failed with the CI symptom (`#toggle` not visible in 5 s, combobox still mounted); after the fix 30/30 passed (`--repeat-each=30 --workers=3`), then 3/3 again earlier.
- `e2e/image-occlusion-review.spec.ts` + `e2e/a11y/keyboard.flows.spec.ts`: 33 passed (`--workers=2`). `vitest run src/app-frame`: 7 files, 68 tests passed.

## Requests
- Platform review not needed: the host key handling (`Reviewer.tsx`, `keys.ts`, `CardFrame.tsx`, `runtime.ts`) is unchanged and the FRAME-NO-REVEAL and A-P11.04 properties are intact.
- Follow-up idea (not done): other modals that run an action and leave focus in a closing input have the same shape; the palette was the only one in this flow.

## Gates
See the final message.

## CCR
None.
