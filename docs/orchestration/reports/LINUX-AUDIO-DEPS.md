# Report LINUX-AUDIO-DEPS: card sounds on Linux need GStreamer's base and good plugins
**Agent:** platform · **Branch:** agent/platform/SCRIPT-SANDBOX-CSP (own commit 271649b6)

## What is needed, measured
The built card frame in WebKitGTK 2.54.5 (Arch), GStreamer limited to a chosen set of plugins:

| Plugins present | wav | mp3 | ogg vorbis | ogg opus |
|---|---|---|---|---|
| base only | page dies | page dies | page dies | page dies |
| base + good | played | played | played | played |

- **Page dies:** the card page never reports, and WebKitWebProcess was recorded as aborting (SIGABRT) during those runs. Adding only `autodetect` (the automatic audio output, in "good") to base ends that.
- **wav with base + `autodetect`:** `"sound":"error"`, the symptom seen on the Ubuntu runner. Adding `wavparse` (also in "good") makes it play.
- So on a system without the good set, a card with a sound may take the window's page down, not just stay silent. Seen on 2.54.5 only.

**Not proven:** that the runner lacks the good set. The symptom matches, but Ubuntu's WebKitGTK is another version. The CI step now installs both sets and lists the installed versions in its summary.

## Changes
- `tauri.conf.json`: the `.deb` depends on `gstreamer1.0-plugins-base` and `gstreamer1.0-plugins-good`, and recommends `gstreamer1.0-pulseaudio | gstreamer1.0-alsa` (the real output; without one, sound plays into nothing). The `.rpm` depends on `gstreamer1-plugins-base` and `gstreamer1-plugins-good`.
- `packaging/smoke/repo_checks.py` checks the config (red with 4 failures, then green). `packaging/smoke/linux.sh` checks the built packages; tried on a made-up `.deb` with and without the plugins.

## Not checked
- No real package was built. The fork-build job does that and runs both checks.
- Package names are from memory: no Debian or Fedora system here. The `.rpm` names are Fedora's; openSUSE's differ.

## Requests to master
- **README:** it has no Linux section for users, only a "Development" line. The text belongs in `docs/BUILDING.md`, "Platform prerequisites", Linux (not in my grant): "Card sounds need GStreamer's base and good plugins: `gstreamer1.0-plugins-base gstreamer1.0-plugins-good` (Debian, Ubuntu), `gstreamer1-plugins-base gstreamer1-plugins-good` (Fedora), `gst-plugins-base gst-plugins-good` (Arch). Without them a card with a sound can blank the window."
- **AppImage:** it declares no dependencies. `bundle.linux.appimage.bundleMediaFramework: true` ships the plugins, for about 15 to 35 MB more by Tauri's own description. Your decision.
