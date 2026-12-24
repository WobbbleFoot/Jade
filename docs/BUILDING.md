# Building Jade from source

Anyone can fork this repository and build the desktop app, the CLI and the sync server. **No secrets, accounts or private services are needed.** Self-built binaries are unsigned, and auto-update is turned off unless you supply your own updater key.

Quick path on Linux and macOS:

```sh
git clone <your fork> jade && cd jade
tools/doctor.sh                     # checks everything below and prints the exact fix commands
pnpm -C app install --frozen-lockfile
tools/build-release.sh              # unsigned installers → target/release/bundle/
```

On Windows, run `tools\doctor.ps1` in PowerShell and do the build in Git Bash (see below).

## 1. Toolchains (pinned in the repo)

| Tool | Version | Pinned by | Install |
|---|---|---|---|
| Rust | 1.100.0 + rustfmt, clippy | `rust-toolchain.toml` (rustup installs it automatically on first `cargo` call) | <https://rustup.rs> |
| Node.js | 24.x | `.nvmrc` | `nvm install` (or fnm/volta) |
| pnpm | 12.21.0 | `app/package.json` → `packageManager` | `corepack enable` (Corepack ships with Node) |

## 2. Platform prerequisites

### Linux

Tauri needs WebKitGTK **4.1** and a few libraries.

Debian / Ubuntu (22.04+):
```sh
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf \
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good
```

Fedora:
```sh
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel \
  librsvg2-devel libxdo-devel patchelf rpm-build \
  gstreamer1-plugins-base gstreamer1-plugins-good
sudo dnf group install c-development
```

Arch:
```sh
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module \
  libappindicator-gtk3 librsvg xdotool patchelf gst-plugins-base gst-plugins-good
```

**Card sounds** need GStreamer's base and good plugins, the last two packages in each list. Without them a card with a sound can blank the window. The `.deb` and `.rpm` depend on them; the AppImage carries a copy of the build machine's, so they must be installed when you build one.

`patchelf` is only needed for AppImage bundles, and `rpm-build` (or `rpm-tools` on Arch) only for `.rpm` bundles. If the window is blank on NVIDIA drivers, run with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

### macOS

The app needs macOS 14 or newer.

```sh
xcode-select --install       # Xcode Command Line Tools (full Xcode is not needed)
```

### Windows

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Microsoft.EdgeWebView2Runtime -e   # preinstalled on Windows 10 1803+ / 11
winget install --id Rustlang.Rustup -e
winget install --id OpenJS.NodeJS.LTS -e               # then: corepack enable
winget install --id Git.Git -e                         # Git Bash runs tools/*.sh
```

## 3. Dev and check tools (only for contributing)

These are needed for `just check` and the gates, not for building:

| Tool | Version | Install |
|---|---|---|
| just | 1.59.0 | `cargo install just --locked --version 1.59.0` |
| cargo-nextest | 0.9.152 | `cargo install cargo-nextest --locked --version 0.9.152` |
| cargo-deny | 0.21.0 | `cargo install cargo-deny --locked --version 0.21.0` |
| Docker or Podman | any | only for the sync-server image |

`just doctor` (or `tools/doctor.sh --strict`) also fails when these are missing.

## 4. Run in development

```sh
pnpm -C app install --frozen-lockfile
pnpm -C app tauri dev        # or: just dev
pnpm -C app dev:mock         # UI only, in a browser, against the mock backend (no Rust needed)
```

## 5. Release build (unsigned)

```sh
tools/build-release.sh                       # or: just release
tools/build-release.sh --bundles deb,appimage  # extra args go to `tauri build`
```

Plain `pnpm -C app tauri build` also works and is unsigned too.

**Time and disk.** A cold release build takes about **15–40 minutes**, depending on the machine; incremental rebuilds are much faster. Plan for about **10 GB of `target/`** per checkout (debug and release together), plus `node_modules`. `tools/doctor.sh` fails if less than 15 GB is free (override with `JADE_MIN_FREE_GB`). Set `CARGO_TARGET_DIR` to build on another disk. The bundlers stage packages in the temp directory; if `/tmp` is a small tmpfs and bundling fails with "Disk quota exceeded" or "No space left", run with `TMPDIR=$PWD/target/tmp` (create it first).

**Network.** `pnpm install` and the first `cargo` build download dependencies from the npm registry and crates.io. On Linux, **AppImage** bundling also downloads `linuxdeploy`, its AppImage and GStreamer plugins and `AppRun` from their public GitHub releases at build time. Tauri does not let you pin those tool versions, and it reuses the copies cached under `~/.cache/tauri/` on later builds. For an offline or reproducible build, skip the AppImage:

```sh
tools/build-release.sh --bundles deb,rpm
```

Once the dependencies are fetched (`pnpm -C app install --frozen-lockfile` and `cargo fetch --locked`), `.deb` and `.rpm` builds need no network. The wrapper adds the optional features below when their variables are set.

Installers land in `target/release/bundle/`:

| OS | Files |
|---|---|
| Linux | `deb/*.deb`, `rpm/*.rpm`, `appimage/*.AppImage` |
| macOS | `dmg/*.dmg`, `macos/Jade.app` |
| Windows | `msi/*.msi`, `nsis/*-setup.exe` |

Unsigned builds work but trigger OS warnings. On macOS, Gatekeeper requires right-click → Open the first time, or `xattr -dr com.apple.quarantine Jade.app`. On Windows, SmartScreen shows "More info → Run anyway".

**Double-clicking a deck on Linux.** The `.deb` and `.rpm` teach the system what `.apkg` and `.colpkg` files are, so a double click opens Jade. An AppImage or a plain `target/release/jade-app` installs nothing. To get the same for your user only, define the types and add a menu entry (use the full path of your build in `Exec`):

```sh
mkdir -p ~/.local/share/applications
xdg-mime install packaging/linux/jade-flashcards.xml
cat > ~/.local/share/applications/jade.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Jade
Exec="/path/to/Jade.AppImage" %f
MimeType=application/x-apkg;application/x-colpkg;
EOF
update-desktop-database ~/.local/share/applications
```

`xdg-mime uninstall packaging/linux/jade-flashcards.xml` and deleting the entry undo it.

### Optional: signing, notarisation and updates

`tools/release-config.mjs` checks each feature. A feature is enabled only when **all** of its variables are set; otherwise it is skipped with a `[release] … skipped` log line and **never fails the build**. Partially configured features are ignored for that build.

| Feature | Variables (all required) |
|---|---|
| macOS signing | `APPLE_SIGNING_IDENTITY` (CI: also `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`) |
| macOS notarisation | signing, plus `APPLE_ID` + `APPLE_PASSWORD` + `APPLE_TEAM_ID`, or `APPLE_API_KEY` + `APPLE_API_ISSUER` + `APPLE_API_KEY_PATH` |
| Windows signing | `JADE_WINDOWS_SIGN_COMMAND` (e.g. a signtool or Trusted Signing command with `%1` for the file) |
| Auto-update | `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD` if set), `JADE_UPDATER_PUBKEY`, `JADE_UPDATER_ENDPOINT` |

To publish updates for your fork, generate **your own** key pair with `pnpm -C app tauri signer generate`, keep the private key secret, and point `JADE_UPDATER_ENDPOINT` at your own `latest.json`. Without these, your builds never contact any update server.

The `JADE_*` names replaced the old-prefix ones in JADE-RENAME. A release host or CI secret store that still exports the old names now gets an unsigned build with no updater, so rename them there before the next release.

## 6. CLI

```sh
cargo run -p jade-cli -- --help
cargo build --release -p jade-cli     # → target/release/jade-cli
```

## 7. Sync server

Binary:
```sh
cargo build --release -p jade-sync-server
BIND_ADDR=127.0.0.1:8080 DATA_DIR=./data target/release/jade-sync-server
```

Container (from the repository root):
```sh
docker build -f packaging/sync-server/Dockerfile -t jade-sync-server .
docker run -p 8080:8080 -v jade-sync:/data jade-sync-server
```

All configuration comes from environment variables (`BIND_ADDR`, `DATA_DIR`, `DATABASE_URL`, `ALLOW_REGISTRATION`, `QUOTA_BYTES`, …; see `docs/SYNC_PROTOCOL.md` §1). Put a TLS proxy in front of it.

## 8. Rebranding a fork

Forks may change the name, identifier and icon. The licence and its notices must stay.

1. **Name and id.** Change `APP_NAME` and `APP_ID` in `crates/core/src/brand.rs` and the mirrored `app/src/config/brand.ts`, then run `just bindings`. Change `productName`, `identifier` and the window `title` in `app/src-tauri/tauri.conf.json`, `tauri.macos.conf.json` and `tauri.windows.conf.json`. Tests (`tauri_conf_matches_brand`, `brand.test.ts`, the window-title test) fail until every copy agrees. Use a reverse-DNS id you control, e.g. `io.github.<you>.<app>`. The first start copies the data of the id in `PREVIOUS_APP_ID` (`app/src-tauri/src/profile/migrate.rs`) and leaves the original as it is: put the id there that your users come from.
2. **Icon.** Replace `packaging/icon/jade-icon.svg` and `packaging/icon/jade-icon-small.svg` (a simpler drawing for 16 to 32 px) and run `packaging/icon/render.sh` (needs `rsvg-convert`, `python3` and `pnpm install`). It cuts the Windows icon to the tile, so keep the tile's place, or change the two `viewBox` values in the script.
3. **Source offer.** Point `SOURCE_URL` in `app/src-tauri/src/shell/legal.rs` at **your fork's public source**. The AGPL requires that users of your build can get your modified source. Update `COPYRIGHT` and the `bundle.publisher`/`copyright` fields to add your name, but don't remove existing copyright lines.
4. **Do not touch** `LICENSE`, the licence header and notices, `packaging/legal/THIRD_PARTY_NOTICES.md` (regenerate it with `packaging/legal/generate_notices.py` after dependency changes; never hand-edit it) or the credits in `legal.rs`.
5. Don't use "Anki" in your product name, ids or icons. Factual compatibility text such as "imports Anki .apkg files" is fine.

## 9. Verify your toolchain like CI does

The `fork-build` job in `.github/workflows/ci.yml` runs on Ubuntu 22.04, macOS and Windows. It uses **no secrets**: doctor → frozen installs → `tools/build-release.sh` → uploads the unsigned installers as artifacts. It also builds the sync-server binary and image. It runs on pull requests, including ones from forks.
