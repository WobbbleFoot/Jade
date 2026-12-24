# MAC-PROXY: network settings of the web view on macOS

## Summary
- **Status:** ready for its second macOS CI run. Not for merging yet.
- **WebRTC:** a script that runs before any page script, in every frame, takes the WebRTC interfaces away (`webrtc::NO_CONSTRUCTORS`, added by the shell's own plugin on macOS only). It uses Tauri's `js_init_script_on_all_frames`, no unsafe code, and no function that needs macOS 14.
- **Proxy:** each window gets `proxy_url` = `http://127.0.0.1:9`, the constant Linux already uses. `windows::chrome` sets it on the windows we build, `app_context` on those Tauri builds from the config (main). Dev builds get none, because their page comes over http; that is also why it is not in `tauri.macos.conf.json`.
- **macOS 14:** only the proxy needs it (wry's calls exist from there). `bundle.macOS.minimumSystemVersion` has its own commit and waits for the owner.
- **Cargo:** feature `macos-proxy` in the macOS-only section. No new crate, `Cargo.lock` unchanged.

## Proof: `examples/webrtc_probe.rs`
Each judged run starts a control without the setting first. A result the control doesn't back counts as not measured (exit 1), a failed check is exit 4.
- `--no-constructors`: no document has a constructor or sends anything: the page, the card, a srcdoc child, a srcdoc child of that, one added later by a script, and a card frame that navigated itself. A child without a source is closed to the card, and a `javascript:` child doesn't run, from the markup or from a script. For those two the top page's own children are the control.
- `--dead-proxy`: preconnect links connect to nothing. DNS questions are printed.
- `--far <address>`: the card preconnects to an outside address over http and https while the proxy is a listener that prints its requests. CI runs `tcpdump` beside it with 192.0.2.1 (for documentation, exists nowhere).
- In every judged run the page, the card, its image and its sound must load.

On WebKitGTK 2.54.5 (headless), `--no-constructors` and `--dead-proxy` pass every check, and `--far` logs `CONNECT 192.0.2.1:443`.

The CI step is report-only until it has passed once. It adds `/etc/resolver/webview-probe.test` for one run and removes it. The run with a WebKit user default is gone: the key does nothing.

## Checks
- clippy (all targets) clean, all `jade-app` lib tests pass, gates G0 and G8, `ci_fanout.sh` and `touched_packages.sh` pass.
- The card frame's sandbox was already pinned: `CardFrame.test.tsx` (the attribute) and `csp.rs` (the header, exactly `sandbox allow-scripts`).

## Left out
- `card_media_proof` itself on macOS: Tauri opens a window off the main thread only on Windows and Linux.
- The probe opens its own window with the shell's constants. That the shell uses them is checked by unit tests and in the source.

## Text for ADR-0006 (lead, once the macOS run has shown it)
> On macOS a script that runs first in every frame takes the WebRTC interfaces away; it relies on the card frame's sandbox having no `allow-same-origin`. Every window also sends its web traffic to a proxy that nothing answers (`http://127.0.0.1:9`), as on Linux and Windows, through Tauri's `proxy_url` and Cargo feature `macos-proxy`. The proxy needs macOS 14 and is off in dev builds, whose page comes from the dev server. The pages, cards and media use custom protocols and don't need the network.

## Requests
- `docs/BUILDING.md`: say that the macOS app needs macOS 14 or later, if the proxy stays.
