# The real app, driven for real

Two tests run the real `jade-app` binary in its real webview (WebKitGTK on Linux), through
`WebKitWebDriver`, on a private headless desktop. Everything else in CI runs in Chromium against
the mock IPC.

| Test | What it does |
|---|---|
| **walk** (`walk.test.mjs`, `undo.test.mjs`, `flows.test.mjs`, `keys.test.mjs`) | Uses the packaged build as a person does: file dialogs, real keys, study, quit and restart, and compares the result with the collection file |
| **move** (`move.test.mjs`, part of the walk) | The first start with the app's new id: an install of the previous version is moved once and stays as it was; an old version that still runs, a read-only disk and a full disk each stop the start with a dialog; two starts at once; the moved data on a disk that is away never brings the old copy back |
| **smoke** (`smoke.test.mjs`) | Two quick checks (R23, R27), also against the Vite dev server |

## Run the walk

```
just walk
```

It builds the packaged app, tests the isolation, then walks. `WALK_BIN=<path>` in front skips the
build and walks that binary (it must have `tauri/custom-protocol`; a release build works too). One
scenario: add `--test-name-pattern="4 deck options"`.

The end of the output is a table. Each check is `green`, `KNOWN` or `FAILED`:

- **KNOWN**: red because of a bug that has a row in the audit (`knownBug: "audit row 8"`). When the
  bug is fixed the check turns green, and then it **fails** until its `knownBug` mark is removed.
- **FAILED** leaves a picture, the page's text and errors, the app's output and the collection in
  `.claude/tmp/real-app-walk/<run>/<scenario>/<check>/` (KNOWN does too).

A run is refused within ten minutes of 4:00, when the study day changes.

## Smoke

```
just smoke          # dev + dist flavours
just smoke-dev      # debug binary + Vite on :1420 (like `just dev`); port 1420 must be free
just smoke-dist     # binary with the built frontend embedded (custom-protocol), no dev server
```

`SMOKE_DEBUG=1` prints setup steps.

- (a) Import a tiny deck, open the Reviewer, a card frame reports `data-ready`, the card text is in the
  frame and not in the app DOM.
- (c) R27: the Add window is the real Add screen, not "This window is coming soon."

## What it needs
Linux with WebKitGTK and `WebKitWebDriver`, `mutter`, `bubblewrap`, `dbus-daemon`, `ss` (iproute2),
Python 3 with PyGObject, `ibus`, GStreamer's "bad" plugins (the silent sound sink) and `gst-inspect-1.0`, and Node 24+. No npm
dependencies, no `tauri-driver`, no display.

## Isolation
`session.mjs` keeps your own Jade out of reach, so it can stay open during a run:

1. **Environment.** Built from nothing, from a list of names. Home, the XDG folders, the temporary
   folder, the D-Bus address and the display are all inside one new folder. The run stops before
   starting anything when one is not.
2. **Sandbox.** `bubblewrap` puts empty folders over the real home, `/run`, `/tmp` and the sound
   devices for every process of the run.
3. **Reading it back.** After the app starts and again at the end, `/proc` and `ss` must show, for every
   process, the private environment, no open file in those folders, no socket to a process outside
   the run, and `collection.db` open inside the new folder. Otherwise all of them are killed.
4. **Your files.** Names, sizes and times (never contents) of the files in your own Jade folders are
   compared before and after. Folders with the app's previous id are not listed, only their own time
   is compared: nothing writes in them any more.

Links the app opens go to a fake `xdg-open` that only writes them down. Only processes of the run are
killed. `guard.test.mjs` and `session.test.mjs` test all this without the app; they come first
when the whole folder runs.

## Files
- `session.mjs` the private desktop and its guard; `keys.py` real keys and a real pointer, through mutter.
- `ime.py` a tiny input method (scenario 10); `dragsource.py` a window to drag a file from (13).
- `webdriver.mjs` the WebDriver client; `page.mjs` finds and clicks things by name; `scenario.mjs`
  runs one scenario and prints the table.
- `walk.apkg` made by `gen_walk.py` with real Anki 26.09.4: a picture, a sound, a formula, a cloze and a
  typed answer. `typed-font.apkg`, from the same script: a typed answer whose field has a font of its own.

## Not covered
macOS and Windows (no driver for WKWebView; WebView2 has other URLs and CSP forms), the system
clipboard, and how things sound.

## Optical size check (R31)
`node tools/smoke/opsz.mjs` measures, in the real webview, whether Inter is drawn at the optical
size its type size calls for: a probe headline at 22, 26, 44 and 72 px (auto vs `"opsz"` set to
the size clamped to 14..32 vs `"opsz" 14`), and every visible h1/h2 on the first screen as drawn
vs with its own optical size set. `--expect-applied` exits 1 unless every heading above 14 px is
drawn at its optical size (0.5 px tolerance). It needs the debug binary and a free port 1420, like
`just smoke-dev`, and runs on the same private desktop. WebKitGTK 2.54 does not apply optical sizing on its own (R31), so
the check is red until the type tokens set `opsz` (AW-PRIM).
