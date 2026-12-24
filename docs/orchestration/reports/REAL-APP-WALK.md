# Report REAL-APP-WALK slice a — the real app, walked on a private desktop
**Agent:** platform · **Branch:** agent/platform/REAL-APP-WALK-a · **Base:** origin/main@ba2f941a (the binary walked was built from it; no app code changed)
**Status:** DONE (a1, a2). Slices b and c not started.

## Summary
- `tools/smoke/walk.sh` builds the packaged app, tests the isolation, then does scenarios 0 to 6 with real clicks, real keys and real file dialogs, and compares with the collection file. 3 min 48 s without the build.
- Last full run on ba2f941a, on the final code: 45 checks, **17 green, 28 KNOWN, 0 failed**. Two full runs before it had one failure each: new finding 2 on the main window (not marked yet), and new finding 1 not showing (see there).
- The bugs of 2026-12-22 are all red: picture, sound, formula, typed answer, CSV mapping, missing backups.
- **S1 is confirmed on Linux**, S3 too, and there are 3 new findings.
- The old smoke test runs on the private desktop: 2/2 (dist flavour). The dev flavour was not run.
- Quick gate: `GATES quick: PASS G0 G8 · SKIP G1` (no Rust or app paths changed).

## S1: the menu takes the page's keys
Real key presses; "page" is a keydown listener on the window, "menu" the `menu_action` event.

| Key | Where | Page got it | Menu got | What happens |
|---|---|---|---|---|
| Ctrl+B | Add's editor | no | openBrowse | no bold; the main window goes to Browse |
| Ctrl+F | Browse | no | find | the palette opens, not Browse's search |
| Ctrl+1 to 7 | Browse, a row selected | no | flagRed … flagPurple | nothing |
| Ctrl+Backspace | Browse, a row selected | no | deleteNote | nothing |
| Ctrl+J (control: no menu has it) | Browse, the same row | yes | - | the card is suspended |

macOS is not measured.

## Scenarios
| # | Check | Result |
|---|---|---|
| 0 | bare key; menu shortcut + GTK file dialog; Ctrl+J | green |
| 0 | Ctrl+F, Ctrl+1-7, Ctrl+Backspace, Ctrl+B (10 checks) | KNOWN S1 (Ctrl+F also row 18) |
| 1 | import through the Import button, counts, 5 notes and cards | green |
| 1 | backup made / Today updates by itself | KNOWN row 5 / row 10 |
| 2 | picture (`src` resolves to `jade-card://localhost/walk-picture.png`: the frame refuses its base) / sound | KNOWN CARD-MEDIA-BASE |
| 2 | formula / typed answer | KNOWN row 3 / row 2 |
| 2 | grade saved, Ctrl+Z restores the exact row; cloze; end of session, 5 reviews; no page errors | green |
| 3 | CSV read and mapped, two notes | green |
| 3 | right columns (each field gets the column before the chosen one) / backup / `#notetype column` / separator keeps the tags | KNOWN rows 4 / 5 / 25 / 26 |
| 4 | Options opens for the deck; a saved limit is in the collection; filtered deck built | green |
| 4 | today only / other deck / close asks / filtered deck's Options | KNOWN rows 27 / 9 / 8 / 22 |
| 4 | Options from Study shows the card's deck | KNOWN S3: card in Learn the app, window says World capitals |
| 4b | a window opened again: size / menu and shortcuts | KNOWN new findings 2 / 1 (finding 1 shows in most runs) |
| 5 | first start, two sample decks, one card studied; no page or CSP error | green |
| 6 | Ctrl+Q closes the collection, `integrity_check` ok; after a restart notes, cards and revlog are identical | green |
| 6 | main window has the size it had | KNOWN new finding 2 |

## New findings (nothing fixed)
1. **A window opened again can have no menu bar and no shortcuts (Linux).** Deck Options, opened and closed again and again: at the 3rd, 3rd, 4th, 4th, 7th, 8th and 9th window it had neither, and Ctrl+W and Ctrl+K did nothing. One session of eight reached 12 windows without it. In two shorter tries it was the 2nd and the 3rd. Likely cause, from reading only: muda 0.20.0 `src/platform_impl/gtk/mod.rs:125-139` remembers windows by address and never forgets a closed one, so a new window at the same address gets `AlreadyInitialized`. Tauri has a call that removes a window's menu (`tauri-2.12.7/src/window/mod.rs:1439`); using it when a window closes may be the fix (not tried).
2. **Windows grow each time they open (seen on mutter/Wayland).** Deck Options: 760x680, then 812x769, then 864x858. The main window went from 1200x800 to 1400x963, the full width of the 1400x1000 screen, after one restart. Likely `tauri-plugin-window-state` 2.5.0 saving a size that includes the frame and menu and setting it as the inner size (`src/lib.rs:230,323`); not proven. Other compositors, X11, macOS and Windows not checked.
3. **A sound that fails is counted twice.** The card posts start, error, end, error, end: `card-frame/main.ts` reports both `onerror` and the rejected `play()`, and `audio-queue.ts` moves on for each. By reading, a missing first sound on a card with three would start the second and third together. Not tested with several sounds.

Smaller: in the filtered deck sheet, Build moves 36 px just after typing in Search; a click at that moment was lost once.

## How isolation was checked
- Order: the guard's self-tests, then the private desktop without the app, then WebKit's own test browser, then the app.
- Environment from a list; `bubblewrap` puts empty folders over the real home, `/run`, `/tmp` and `/dev/snd`. bubblewrap was not in the plan; it is an extra layer and was already installed.
- `/proc` after the start and at the end of every scenario. From the first start of the app: `jade-app` (pid 1742949) had `HOME=<root>/home`, no `DISPLAY`, `WAYLAND_DISPLAY=jade-walk`, 52 open files, and its open collection was `<root>/data/io.github.wobbblefoot.athena/profiles/User 1/collection.db`. No process of a session had a file in the real home, `/run` or `/dev/snd`, or a Unix socket to a process outside the session.
- The live check does refuse: it stopped on the test browser until its two harmless differences were understood and listed (`GTK_OVERLAY_SCROLLING`, GTK's icon reader).
- Owner's folders, names, sizes and times only: 4409 files, 0 changed, in every completed run. The owner's Jade was not running.
- **Two slips, both fixed.** (a) On the first runs the GTK file dialog started gvfs, whose `wsdd` helper looks for other computers on the local network; it touched no owner data. Gvfs is off now. (b) When my own time limit stopped the first run, that `wsdd` stayed behind until I killed it (pid 1744041, its environment named my root). Interrupts now clean up; a stuck test process still needs `kill -9`, after which its processes ended with it.

## Tests added
| Suite | What it proves |
|---|---|
| `guard.test.mjs` (33) | the guard refuses leaked or missing variables, outside files and sockets; `knownBug` fails when green and on a broken walk |
| `session.test.mjs` (2) | the private desktop starts, sees nothing of the owner's, leaves nothing |
| `keys.test.mjs`, `walk.test.mjs` (45 checks) | scenarios 0 to 6 |

## Decisions & assumptions
Owner answers applied: A-ANKI-REF (reference read in the repo, nothing fetched), A-NAME-JADE.
Skills loaded: tdd, tauri-debugging, verification-before-completion.
1. `walk.apkg` is from Anki **26.09.4**, unpacked earlier in the main checkout's `.claude/tmp/anki-26.09.4`. Nothing was installed or downloaded; `pnpm install --offline` linked the frontend packages from the local store.
2. Scenario 1 uses the Import button until DEEPLINK-WIRE merges.
3. `sometimes` (above) was not in the plan. It is used once.
4. A known check counts as KNOWN only for a failed assertion, and setup checks stop the later ones, so a broken walk is not taken for the bug.
5. The app's own exit code is not visible through the driver. "Clean" means: no message of its own, WAL gone, `integrity_check` ok.
6. The build took 31 min under load (17 min of CPU), after about 55 min waiting for a slot.
7. a1 was committed (52fabf6a) but not reported on its own: the only channel to the master ends the run.

## Requests to master
- `just walk` → `tools/smoke/walk.sh`.
- Plan steps for new findings 1 to 3, and give 1 and 2 a row to name in `knownBug`.
- KEYS-GUARD should cover S1: every page shortcut that is also a menu accelerator.
- `tools/smoke/opsz.mjs` still opens the app on the owner's display and session bus. Move it to `session.mjs` before anyone runs it again.
- Slice c (CI): bubblewrap needs unprivileged user namespaces, which Ubuntu runners may restrict.

## Risks noticed
- Steps that fix a KNOWN row must remove its `knownBug` mark, or the walk fails.
- Finding 1 does not show in every run, so its check is marked `sometimes`: a run without it says "unseen" and passes. Nobody is told by the walk when it is fixed; take the mark off by hand.

## Revision 1 (master, after acceptance)
- Merged main c7b81ebb. The picture and sound checks have no `knownBug` mark any more (CARD-MEDIA-BASE). Finding 3 had no check in the walk, so there was no mark to remove; `audio-player.test.ts` covers it.
- DEEPLINK-WIRE: scenario 1 now starts the app with `walk.apkg` as its argument (audit row 1). UNDO-RIGHT: nothing in the walk depends on it.
- `just walk`; `opsz.mjs` runs on the private desktop. The marks for findings 1 and 2 now name WINDOW-LINUX.
- **None of this has run against a build of c7b81ebb.** Quick gate: PASS G0 G8, SKIP G1.
- Finding 1's cause is proven on the ba2f941a build, with a scratch library that logs GTK calls (nothing of it is in the repo). Two runs that logged each window's address, 23 Deck Options openings: the 4 at the address of a closed window got no menu bar and no shortcuts, the 19 at a new address got both.
- Finding 2's cause is proven the same way: the saved size is the whole GDK window with shadow and title bar (812x769 for a 760x680 window) and is restored as the size without them, so it grows 52x89 each time; near the screen's size mutter maximizes the window.
- In a third such run one new window never got the keyboard, so its shortcut failed for another reason. The walk's check now waits for the keyboard first; some of the 7 of 8 sessions above may have been this. Not seen again, cause unknown.

## Revision 2 (the merge of BATCH-279 at 5e76dd7b, and scenarios 7 to 13)
- Real-window tests: 5 of 5 green. Full walk of the old scenarios: every mark that was left (rows 2, 3, 8, 9, 22, 27, S1, S3) turned green, so the marks are gone. Two S1 checks needed a correction of the check, not of the app: Ctrl+B's `<b>` has an attribute now, and before Ctrl+1 the driver's click could overtake the real Escape.
- New, in `flows.test.mjs`: 7 Add follows the deck, 8 closing Browse and Quit right after typing, 9 links, a second launch and two starts at once, 10 an input method, 11 a typed answer with the font of its field, 12 image occlusion from Anki, 13 a picture dropped on a field. The formula card is in scenario 2.
- **Finding WALK-IME: the type-in box has no input method until it is clicked with the mouse.** Keys k, a, Return, 300 ms apart, with a tiny IBus engine that turns "ka" into か: without a click the box gets "ka" and Return shows the answer, on the first card and on the next one, 7 of 7 times, also after a wait of 3 s. After a mouse click in the box: か, and Return only commits. The next card needs a click again. Add takes the same keys correctly. So on Linux nobody can type a Japanese, Chinese or Korean answer without the mouse. The cause is not proven; `card-frame/runtime.ts` says that WebKit gives the focus to no box in a frame the user has not acted in.
- By design of wry (0.57.3, `webkitgtk/mod.rs:429`, `set_enable_preedit(false)`): on Linux the page never shows what is being composed; the input method shows it in its own window. The page gets no composition events.
- Small: Add's button stays disabled until 0.3 s after the last key when the typing had no pause (`features/add/api.ts`, `runCheck`), so a fast click on it is lost. Ctrl+Return right after typing works (5 of 5).
- Once in about 40 starts the app's session ended while it started ("invalid session id"); its output was not kept. 12 more starts in a row were fine. Cause unknown.
- My own mistakes on the way, none of them the app's: the frame hides `activeElement` from scripts, so the box did have the keyboard; the reference shows the comparison in a `<code>`, so monospace is right.
- **Whole walk on the final checks (scenarios 0 to 13, the 5e76dd7b build): 62 green, 1 KNOWN (WALK-IME), 0 failed**, 3 min 16 s; owner's folders 4409 files, 0 changed, in all 13 scenarios.
- **Ctrl+W in Add right after the first letter, on helper/EDITOR-JOIN-NEXT (7dbde2dc): asks 12 of 12 times**, 50 to 200 ms waited, one Add window per start of the app. With several windows in one start every second one did nothing: that head lacks WINDOW-LINUX, so the window had no menu (Ctrl+W reached the page as a key). The 5e76dd7b build, with several windows in one start, asked 12 of 12 times as well.
