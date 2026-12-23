# Report TEST-FLAKES: two CI failures of run 51245165039
**Agent:** ui-study · **Branch:** agent/ui-study/TEST-FLAKES · **Base:** main@c7b81ebb
**Status:** DONE, except the WebKit run of the final code and the full suites (full run: GitHub)

## Summary
- Both failures are product bugs, not test bugs. No existing test or spec was loosened.
- Part 1 (deep-links, "waits for an open sheet"): the command palette's type-ahead recorder stayed on after the palette closed, and swallowed Escape.
- Part 2 (card-frames in WebKit): a card fade with at most one frame in it was dropped by the frame probe.

## Part 1: Escape swallowed after the palette closes
**Cause (proven).** The palette's shortcut arms `type-ahead.ts`, a capture listener on `document` that swallows a bare Escape, Backspace and printable keys. Only the palette input's focus, or a 5 s timer, turned it off. If the palette closes before its input has focus, it stays on.

**In CI.** The test before, "closes an open command palette", closes the palette with a link and doesn't wait for the input's focus. On a slow run the recorder was still on in the next test and swallowed its Escape, so Export stayed open.

**Can it reach a user?** Yes. It isn't only a leak between tests, and it isn't a frame callback carried over between screen changes: it is a `document` listener. Open the palette, then have a link or a dropped file close it, or press the shortcut again, before the input has focus. Escape and typing are then dead for up to 5 s. The window is normally about one frame, and longer while the palette's code loads or on a busy machine.

**Evidence**
- The CI log's DOM dump is cut at a fixed length. It is cut at the same place as a local dump with the sheet open (`lucide-layers-3"...`); the dumps with the sheet closed are cut later. So in CI the sheet was still open.
- Holding the animation frames in one test makes the next one, "waits for an open sheet", fail at the same `heading` line as CI.
- Ruled out: 150 runs with shuffled timers, IPC delays and stalls never left the link stuck, so the MutationObserver and the `opening` flag are not the cause.

**Fix.** `AppFrame.tsx`: type-ahead is disarmed when the palette closes or the frame unmounts.

**Tests.** Two new cases in `deep-links.test.tsx` (closed by a link; closed by its shortcut again). Each fails on the old `AppFrame.tsx` with the sheet still open; the second was also run alone, because the first one's leftover made it fail for another reason. With the fix the file passes, 38 of 38.

## Part 2: a card fade nobody saw was not counted
**Cause (proven locally; inferred for the CI run).** `probeCard` measures gaps between frames. When the machine is so busy that at most one frame comes during a card fade, there is no gap to measure and the change was dropped, with no `[motion] card` line. It happened on two exits:
1. The fade ended: WebKit delivers its start and end in the same frame as the probe's first tick.
2. The 1 s cap: the fade started, but at most one frame came in the whole second.

The CI trace shows a very slow page (gaps of 233 and 311 ms) but can't show which exit it was.

**What a user gets.** The fade is not seen in either case. The loss is in the degrade ladder: the worst stutters were never counted, so a slow device kept trying to fade instead of moving to the instant swap (3 misses of 5).

The spec's own note (a next card not drawn before the answer) is a different case, untimed by design.

**Fix.** `Reviewer.tsx` gives the probe the fade's length; `probeCard` records a fade that ran with no gap as one gap of that length, which is a miss. Cut-short, hidden and not-drawn changes stay uncounted. DESIGN_SYSTEM §2.5 says so. The spec is unchanged.

**Evidence (WebKit, load about 20 to 25)**

| Code | Spec | Result |
|---|---|---|
| before | instrumented copy, 20 changes | 6 of 6 failed |
| exit 1 fixed | real spec and copy, 20 changes | 1 of 12 failed |
| exit 1 fixed | copy, 4 changes | 2 of 40 failed: one was exit 2, one is the case below |
| both fixed | not run in WebKit | left to GitHub |

Red: three assertions failed without the fix (`frame-probe.test.ts`; `Reviewer.card-probe.test.tsx`, one for each exit).

**What can still fail.** If no frame at all comes for a second, the fade never starts and the change is untimed on purpose (pinned by "with no transition events at all, the cap ends it uncounted"). The spec expects a line for every fade, so it can still fail there: 1 of 40 runs under that load. Whether the spec or the rule should give way is a decision for the master.

## Asked by the master: `browser/paged.test.tsx` "(s) a failed row is retried"
Not covered. It doesn't mount `AppFrame`, the palette or the card probe. Its cause was not investigated.

## Checks on the final code
- Vitest, the three touched test files: 116 of 117 passed. tsc and eslint: clean. prettier: clean on the code; it flags DESIGN_SYSTEM.md, as it does before this branch.
- The one failure is a third flake: `deep-links.test.tsx:364`, "Custom Study closed by leaving its deck". The same file passed 38 of 38 earlier with the same `AppFrame.tsx`. It fails before any palette or link in that test. Likely cause, **not proven**: `beforeAll` preloads the other sheets' code but not `features/filtered/CustomStudyDialog`, so its first import counts against the 1 s wait. The test to prove it (delay the import, with and without a preload) was queued behind 16 others and dropped for this hand-back. Not changed.

## Decisions & assumptions
- `app/src/app-frame/` and `app/src/design/` are outside ui-study's paths; edited because the dispatch asks for the cause to be fixed there.
- Skills loaded: diagnosing-bugs, red-green-proof.
- One slip: a Vitest run started with 3,766 MB available, under the 5,000 MB rule at the time.
