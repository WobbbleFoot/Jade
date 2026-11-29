# Real-webview smoke test

Runs the real `athena-app` binary in its real webview (WebKitGTK on Linux) and drives it through
`WebKitWebDriver`. Everything else in CI runs in Chromium against the mock IPC; this is the only
test that exercises the real IPC, the real protocols and the real window screens (R23, R27).

```
just smoke          # dev + dist flavours
just smoke-dev      # debug binary + Vite on :1420 (like `just dev`)
just smoke-dist     # binary with the built frontend embedded (custom-protocol), no dev server
```

## What it needs
- Linux with WebKitGTK and `WebKitWebDriver` (Arch: `webkit2gtk-4.1`; Debian/Ubuntu:
  `webkit2gtk-driver`). `tauri-driver` is **not** needed: it only sets
  `webkitgtk:browserOptions`, which `webdriver.mjs` does itself. The app honours
  `TAURI_WEBVIEW_AUTOMATION=true` (set by the test).
- A display. It uses `$DISPLAY`; headless: `xvfb-run just smoke`.
- Node 22+ (built-in test runner and `fetch`). No npm dependencies.

## Isolation
`XDG_DATA_HOME`, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` point at a `mkdtemp` directory that is
deleted at the end, so your profile and collection are never touched. Child processes run in their
own process group and are killed by group at the end.

## Caveats
- **Close Athena first.** The app uses the single-instance plugin: with your own Athena running, the
  test binary would forward to it and exit, and the test would time out.
- **Port 1420 must be free** in dev mode (the app's `devUrl` is fixed; Vite runs with
  `--strictPort`). Stop `just dev` first. Dist mode needs no port.
- Port 4455 is used by the driver (`SMOKE_DRIVER_PORT` to change).
- `SMOKE_DEBUG=1` prints setup steps.

## Cases
- (a) Import a tiny deck, open the Reviewer, a card frame reports `data-ready`, the card text is in the
  frame and not in the app DOM.
- (c) R27: the Add window is the real Add screen, not "This window is coming soon." It is red until
  the window screens are mounted (WIRE-WINDOWS); do not skip it.
