# MAC-PROXY: web traffic of every window goes to the dead proxy on macOS, too

## Summary
- **Status:** ready for the macOS CI run. Nothing here has run on macOS yet.
- **Do not merge before the owner allows macOS 14 as the oldest version.** The two belong together: wry's proxy calls are in the system only from macOS 14. On an older one the app would probably not start at all (from reading wry's `wkwebview/proxy.rs`, not tried).
- **What it does:** each window gets `proxy_url` = `http://127.0.0.1:9`, the constant Linux already uses. `windows::chrome` sets it on the windows we build; `app_context` sets it on those Tauri builds from the config (main). Dev builds get none, because their page comes over http.
- **Not in `tauri.macos.conf.json`:** dev builds read that file as well.
- **Cargo:** feature `macos-proxy` in the macOS-only section. No new crate, `Cargo.lock` unchanged, no unsafe code of ours. Without the feature the URL is ignored in silence, so a test pins it.

## Proof
`cargo run -p jade-app --example webrtc_probe -- --dead-proxy` runs itself without the proxy (the control), then with it. It fails (exit 4) if a preconnect link connects, or if the page, the card, its image or its sound stops loading. A check the control doesn't show counts as not measured (exit 1). WebRTC and DNS questions are printed without a verdict.

| Run (WebKitGTK 2.54.5, headless) | top / card markup / card script / srcdoc connections | page, card, media | exit |
|---|---|---|---|
| control | 1 / 1 / 1 / 1 | load | |
| dead proxy | 0 / 0 / 0 / 0 | load | 0 |
| proxy left out on purpose | all four fail | load | 4 |

The macOS CI step replaces the old probe step and is report-only until it has passed once. It points one made-up zone (`webview-probe.test`) at the probe's own DNS listener through `/etc/resolver`, and removes the file afterwards.

## Checks
- clippy (all targets) clean; `shell::` 188 of 188; the real-webview tests of `webrtc_proof` (4) and `card_media_proof` (7) pass in WebKitGTK; `ci_fanout.sh` and `touched_packages.sh` pass.

## Left out
- `card_media_proof` itself on macOS: Tauri opens a window off the main thread only on Windows and Linux. The probe checks one image and one sound through the media protocol instead.
- The probe opens its window itself, with the shell's own `proxy_for`. That `chrome` and main's config use it is checked in the source and by a unit test, not in a macOS window.

## Text for ADR-0006 (lead)
> On macOS every window sends its web traffic to a proxy that nothing answers (`http://127.0.0.1:9`), as on Linux and Windows. It goes through Tauri's `proxy_url` and Cargo feature `macos-proxy`, needs macOS 14, and is off in dev builds, whose page comes from the dev server. The pages, cards and media use custom protocols and don't need the network. The WebRTC constructor stays on in WKWebView; `webrtc_probe --dead-proxy` records in CI what its traffic does.

## Requests
- `docs/BUILDING.md`: say that the macOS app needs macOS 14 or later.
