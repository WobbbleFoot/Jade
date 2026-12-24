# Report SOUND-UBUNTU: card sounds on Linux with an older WebKitGTK
**Agent:** platform · **Branch:** agent/platform/SOUND-UBUNTU · **Base:** master/BATCH-288 (562ed329a)

## Cause (proven)
WebKitGTK before **2.54.5** can't play media from an app's own protocol, and all our media comes from one (`jade-media:`). Two places refuse it:
1. An allow-list of address schemes in front of the media player (`GStreamerCommon.cpp`, `isProtocolAllowed`; 2.52.6 and 2.54.0 have it, 2.50.0 does not). Its log on Ubuntu: `Requested protocol: jade-media (allowed: no)`, then `FormatError`, which the page sees as `error.code` 4 with an empty message.
2. WebKit's own source element for GStreamer (`WebKitWebSourceGStreamer.cpp`), which takes `http`, `https` and `blob` only. `WEBKIT_GST_ALLOWED_URI_PROTOCOLS=jade-media` opens the first gate, and then this one says `No URI handler implemented for "jade-media"`.

2.54.5 adds an app's own schemes to both, which is why Arch passed. 2.54.1 to 2.54.4 do not have it.

So it is not a missing package, the codecs, the audio output, PulseAudio, ranges, CORS or a header of ours. **No package a user could install fixes it.**

### How it was split (Ubuntu 26.04 in a container, WebKitGTK 2.52.6, only the packages our .deb asks for)
| Route | wav, mp3, ogg, opus |
|---|---|
| our protocol, a tiny WebKitGTK program without our app | error 4 |
| the same with a plain 200, an open range, a CORS header, none of our headers, a stated `type` | error 4 |
| `data:`, `blob:`, `http:` in the same page | played to the end |

### Who has it (versions read, not run)
Ubuntu 22.04 (2.50.4), 24.04, 26.04, 26.10 and 27.04 (2.52.6), 25.10 (2.52.3); Fedora 43 (2.54.2) and 44 (2.54.3). Fedora 45 and rolling distributions have 2.54.5. An AppImage carries the WebKitGTK of the machine that built it.

## Fix
- On Linux, when the card frame can't play a `[sound:]` file, it asks the app page to play it, as `{{tts}}` items already do. The page gets the bytes from the shell (new command `render_card_sound`) and plays them as a `blob:`. After the first one that works, the frame asks at once.
- With 2.54.5 and later, and on Windows and macOS, nothing changes: the frame plays its own sounds.
- **The rule that a card never reads audio (owner, 2026-12-22) holds.** The card learns only "played" or "failed". No CSP, CORS header or other security rule changed. A blob made inside the frame would have been simpler, but card scripts could read it; a blob made by the page can't be played in the frame (tried).
- The command takes a file name, reads one regular file directly inside the media folder, up to 16 MiB, and is in `cmds-render` (main, Add, Browse, Note Types: the windows that show cards). The page reads one file at a time, and only the last one asked for counts, so a card can't pile them up.

## Evidence
The app's own real-webview tests, one binary, run on both engines:

| Test | Ubuntu 26.04, 2.52.6, old frame | Ubuntu 26.04, 2.52.6, fixed | here, 2.54.5, fixed |
|---|---|---|---|
| `a_card_finds_its_media_by_relative_name` | sound "error", as in CI | played | played |
| `a_card_plays_wav_mp3_and_ogg_sounds` (new) | "error" | played | played |
| control: a CSP that finds no media | not run | error, as it must | error, as it must |
| large sounds, ten seeks, the flood's jumps | not run (fail in CI) | NOT MEASURED, see below | pass, as before |
| memory limits, occlusion masks | not run | pass | pass |

- **Heard, not only reported:** a recording of the sound output in the container holds the mp3's and the ogg's 440 Hz tones (the test's wav is silent on purpose; the small program played an audible one).
- The container had the .deb's two required packages and `gstreamer1.0-pulseaudio`, which the .deb recommends. It had none of -bad, -extra or -libav.
- Rust 118 of 118 (protocols, capability lock, frame access, features, bindings), clippy clean. Page 428 of 428 (`card-frame`, `ipc`), tsc and eslint clean. All with the regenerated `bindings.ts`.

## For the master
1. **Run `just bindings`.** The new command changes `bindings.ts`, which I left out of the commit (master only). Until then tsc and the bindings test fail on this branch.
2. Contract row: `render_card_sound` | `filename: String` | `CardSound { mime: String, data: Vec<u8> }` | main, Add, Browse, Note Types. NotFound for anything that isn't a file directly in the media folder, InvalidInput over 16 MiB. Frame messages: `audio:host {id, filename}`, `audio:hostStop`, `audio:hostDone {id, played}`.
3. `ci.yml` needs no change: its step already runs `card_media_proof`, and the summary gets `SUMMARY card sounds wav, mp3, ogg in webview 2.52.6: "played"`. The silent PulseAudio output there can go: the test passes with no sound output at all.

## What stays open
- **A sound or video player written into a card's own HTML (`<audio>`, `<video>`, `new Audio()`) still doesn't play on WebKitGTK before 2.54.5.** Only `[sound:]` does. The page can't lend such a player its blob, and bytes inside the frame would let card scripts read them. That is an owner decision, or it waits for the distributions.
- Three tests (large sounds, ten seeks, the flood's jumps) use such players, so on an older WebKitGTK they now print `NOT MEASURED` and pass. From 2.54.5 on, and on Windows, they check what they did before.
- A `[sound:]` file over 16 MiB doesn't play there either; the card goes on to the next one.
- The first sound of each card frame costs one failed try before the page plays it.
- Not run: 24.04, Fedora, Debian, a real installed .deb, the AppImage, Windows, macOS, Playwright. Full run: GitHub.

Skills loaded: diagnosing-bugs.

# Revision 1 (SOUND-UBUNTU-r1, on BATCH-300)
Where this differs from the text above, this part counts.

## Answers to the review
1. **A hostile card and `audio:host`: fixed, in three places.**
   - *Who is obeyed.* The page ignores `audio:host` unless the app runs on Linux (`detectPlatform()`, not the `platform` prop). `render_card_sound` itself reads nothing unless this is Linux with a WebKitGTK before 2.54.5 (`page_plays_sounds`). The engine's version decides: a card's own "it failed" can be faked, and a missing file gives the same error as a refused scheme. A distribution that patches the fix into an older version keeps the fallback, which then is asked only when the frame fails.
   - *How the bytes travel.* Raw (`SoundBytes`, an `ArrayBuffer` in the page), no longer a JSON list of numbers. The MIME type is gone: WebKitGTK tells wav, mp3 and ogg from the bytes.
   - *How often.* One read at a time, then 300 ms of rest; of the requests that come meanwhile only the last one counts.
2. **Who played: fixed.** The real-webview tests record `playedBy` (card, page or nobody) and require "card" on engines that can play. The payload has the real platform. Since the command refuses there, the page can't cover for a broken frame.
3. **Long names: fixed.** One limit (4096) for both sides, and a test that holds them together.
4. **Note Types: fixed.** The page tells the frame that it may ask (`hostPlays` in the render), by the system the app runs on. `platform` no longer decides, so the fixed "linux" in `CardsTab.tsx` has no effect here; I left it.
5. **Flood tests:** both print `NOT MEASURED` for their sound half on an engine that loads no sound in a card.
6. **BATCH-300's red test** (`card-media.security.spec.ts`, "finds no media when the CSP refuses the base"): green again with its old expectation, because that page doesn't offer to play. A new case offers and never answers: the card still gets nothing (`requested` empty) and goes on.
   - The page now says at once that it has a request (`audio:hostHeard`). Without that for 5 s, the frame counts the sound as failed. A page that has heard may take as long as the sound does.

`keepAudio` is as before, now with a test for a sound the page plays: the same card drawn again leaves it playing, another card stops it.

## Measured
Longest time in which the page could do nothing else, in ms (`a_card_asking_for_sounds_does_not_hold_up_the_app_page`; debug build, on this machine):

| | 2.54.5 here (two runs) | 2.52.6, Ubuntu 26.04 |
|---|---|---|
| nothing going on | 1, 2 | 7 |
| one 5 MB mp3, as JSON (before) | 337, 374 | 281 |
| one 5 MB mp3, raw (now) | 9, 10 | 25 |
| 10 s of asking for a 16 MiB file | 41, 44 (24, 22 reads) | 62 (24 reads) |

The app's memory peaked at 276 MiB or less in that test. It copies the pace of `host-sound.ts` (it reads the number from the file); that the real module keeps it is shown by a test with a fake clock: 350 requests in 3.5 s led to 71 reads before, 11 now, never two at once.

## Red, then green
- Page: 10 of the new or changed tests failed on BATCH-300's code, 4 more before the "never answers" change. One of the 10 was partly my test's own mistake (it took a card with the same text for another card), so it is no evidence of a fault: `keepAudio` worked before. Green: 646 of 646 (`card-frame`, `ipc`, Note Types, Reviewer).
- Finding 1 of the review: with a frame built to ask for a wrong file name, both sound tests are red on 2.54.5 (`playedBy: nobody`); with the real one green (`card`).
- Real webviews: 2.54.5 all 9 `card_media_proof` tests and 2 script-sandbox tests pass. 2.52.6: 8 run, 8 pass, both sound tests `played` by the `page`.
- Rust 120 of 120 (protocols, capability lock, frame access, features, bindings), clippy clean; tsc and eslint clean with the regenerated bindings.
- Playwright, Chromium and WebKit: `card-media.security` and `card-frame.security` 18 of 18. With the 5 s limit switched off the new case is red in both browsers (stuck after `audio:host`), as BATCH-300 was.

## For the master
1. **Run `just bindings`** (left out of the commit): `renderCardSound` now gives `ArrayBuffer`, `CardSound` is gone. Until then tsc and the bindings test fail.
2. Contract row: `render_card_sound` | `filename: String` | raw bytes (`SoundBytes`, `ArrayBuffer` in the page) | InvalidInput on every engine that plays sounds in the card, and over 16 MiB; NotFound otherwise. The line in `public-api.txt` changes to `Result<SoundBytes, AppError>`. Frame messages: new `audio:hostHeard {id}` (page to frame), new optional `hostPlays` in the render.
3. Any new page that shows the card frame and sets `hostPlays` must answer `audio:hostHeard`.

## Still open
- A `[sound:]` file over 16 MiB (95 s of CD-quality WAV) stays silent on the older engines, with no message to the user. Raw bytes would allow a higher limit; I didn't change it.
- The other open points above stay.
- Not run: Windows, macOS, a real installed .deb, the whole suite. Full run: GitHub.
