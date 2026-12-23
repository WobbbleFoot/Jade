#!/usr/bin/env bash
# Checks every prerequisite for building Jade from source and prints the exact fix for
# anything missing (P16.08, docs/BUILDING.md). Windows: tools/doctor.ps1.
#
#   tools/doctor.sh            build prerequisites (required) + dev-check tools (optional)
#   tools/doctor.sh --strict   also fail when a dev-check tool is missing
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
strict=0
[ "${1:-}" = "--strict" ] && strict=1

# Pinned versions (keep in sync with docs/BUILDING.md).
RUST_VERSION="$(sed -n 's/^channel *= *"\(.*\)"/\1/p' "$root/rust-toolchain.toml")"
NODE_MAJOR="$(tr -d ' v\n' < "$root/.nvmrc")"
PNPM_VERSION="$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$root/app/package.json")"
JUST_VERSION="1.59.0"
NEXTEST_VERSION="0.9.152"
DENY_VERSION="0.21.0"

fails=0
warns=0
ok() { printf '  \033[32mok\033[0m    %s\n' "$1"; }
bad() {
  printf '  \033[31mMISSING\033[0m %s\n          fix: %s\n' "$1" "$2"
  fails=$((fails + 1))
}
opt() {
  if [ "$strict" = 1 ]; then bad "$1" "$2"; else
    printf '  \033[33moptional\033[0m %s\n          fix: %s\n' "$1" "$2"
    warns=$((warns + 1))
  fi
}
have() { command -v "$1" >/dev/null 2>&1; }

os="$(uname -s)"
distro=""
if [ "$os" = Linux ] && [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  distro="$(. /etc/os-release; echo "${ID:-} ${ID_LIKE:-}")"
fi

linux_fix() {
  case " $distro " in
    *" arch "*|*" manjaro "*|*" endeavouros "*)
      echo "sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool patchelf gst-plugins-base gst-plugins-good" ;;
    *" fedora "*|*" rhel "*)
      echo "sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel patchelf rpm-build gstreamer1-plugins-base gstreamer1-plugins-good && sudo dnf group install c-development" ;;
    *" debian "*|*" ubuntu "*)
      echo "sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf gstreamer1.0-plugins-base gstreamer1.0-plugins-good" ;;
    *) echo "install WebKitGTK 4.1, librsvg, libappindicator/ayatana, libxdo, OpenSSL dev packages (see docs/BUILDING.md)" ;;
  esac
}

echo "Jade build doctor ($os${distro:+, $distro})"
echo
echo "Toolchains"
if have rustup; then
  if rustup toolchain list | grep -q "^$RUST_VERSION"; then ok "Rust $RUST_VERSION (rust-toolchain.toml)"
  else bad "Rust $RUST_VERSION toolchain" "rustup toolchain install $RUST_VERSION --profile minimal -c rustfmt -c clippy"; fi
else
  bad "rustup" "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
fi
if have node; then
  major="$(node --version | sed 's/^v\([0-9]*\).*/\1/')"
  if [ "$major" = "$NODE_MAJOR" ]; then ok "Node $(node --version) (.nvmrc: $NODE_MAJOR)"
  else bad "Node $NODE_MAJOR (found $(node --version))" "nvm install $NODE_MAJOR  # or fnm/volta/your package manager"; fi
else
  bad "Node $NODE_MAJOR" "install Node $NODE_MAJOR (https://nodejs.org or nvm install $NODE_MAJOR)"
fi
if have pnpm && [ "$(pnpm --version 2>/dev/null)" = "$PNPM_VERSION" ]; then ok "pnpm $PNPM_VERSION"
elif have corepack; then bad "pnpm $PNPM_VERSION" "corepack enable && corepack prepare pnpm@$PNPM_VERSION --activate"
else bad "pnpm $PNPM_VERSION" "npm install -g corepack && corepack enable"; fi

echo
echo "Disk space"
min_gb="${JADE_MIN_FREE_GB:-15}"
free_kb="$(df -Pk "$root" 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -z "$free_kb" ]; then
  opt "free disk space (could not read df)" "make sure at least ${min_gb} GB are free"
elif [ "$free_kb" -lt $((min_gb * 1024 * 1024)) ]; then
  bad "at least ${min_gb} GB free next to the checkout (have $((free_kb / 1024 / 1024)) GB)" \
    "free space, or point CARGO_TARGET_DIR at a bigger disk; a build uses ~10 GB of target/"
else
  ok "$((free_kb / 1024 / 1024)) GB free (need ${min_gb} GB)"
fi

echo
echo "Platform libraries"
case "$os" in
  Linux)
    if ! have pkg-config; then
      bad "pkg-config" "$(linux_fix)"
    else
      for mod in webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0 librsvg-2.0 openssl; do
        if pkg-config --exists "$mod"; then ok "$mod"; else bad "$mod" "$(linux_fix)"; fi
      done
      if pkg-config --exists ayatana-appindicator3-0.1 || pkg-config --exists appindicator3-0.1; then
        ok "appindicator (tray)"
      else bad "libayatana-appindicator3 / libappindicator3" "$(linux_fix)"; fi
    fi
    if have cc; then ok "C compiler"; else bad "C compiler" "$(linux_fix)"; fi
    if have patchelf; then ok "patchelf (AppImage)"; else opt "patchelf (only for AppImage bundles)" "$(linux_fix)"; fi
    if have rpmbuild; then ok "rpmbuild (.rpm)"; else opt "rpmbuild (only for .rpm bundles)" "sudo dnf install rpm-build | sudo apt-get install rpm | sudo pacman -S rpm-tools"; fi
    ;;
  Darwin)
    if xcode-select -p >/dev/null 2>&1; then ok "Xcode Command Line Tools"
    else bad "Xcode Command Line Tools" "xcode-select --install"; fi
    ;;
  *)
    bad "supported OS" "on Windows run tools/doctor.ps1 in PowerShell"
    ;;
esac

echo
echo "Dev and check tools (needed for 'just check', not for building)"
ver() { "$@" 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1; }
if have just; then ok "just $(ver just --version)"; else opt "just $JUST_VERSION" "cargo install just --locked --version $JUST_VERSION"; fi
if cargo nextest --version >/dev/null 2>&1; then ok "cargo-nextest $(ver cargo nextest --version)"
else opt "cargo-nextest $NEXTEST_VERSION" "cargo install cargo-nextest --locked --version $NEXTEST_VERSION"; fi
if cargo deny --version >/dev/null 2>&1; then ok "cargo-deny $(ver cargo deny --version)"
else opt "cargo-deny $DENY_VERSION" "cargo install cargo-deny --locked --version $DENY_VERSION"; fi
if have docker || have podman; then ok "container engine (sync server image)"
else opt "docker or podman (only for the sync-server container)" "see https://docs.docker.com/engine/install/ or install podman"; fi

echo
if [ "$fails" -gt 0 ]; then
  echo "doctor: $fails required prerequisite(s) missing. Run the fixes above, then re-run tools/doctor.sh."
  exit 1
fi
echo "doctor: ready to build ($warns optional tool(s) missing)."
