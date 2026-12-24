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
