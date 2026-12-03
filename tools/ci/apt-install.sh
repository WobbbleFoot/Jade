#!/usr/bin/env bash
# Installs the Tauri system libraries on a GitHub-hosted Ubuntu runner (linux-setup action).
# Self-test: tools/gates/tests/apt_install.sh. Test hooks: APT_SOURCES, APT_MIRRORS_FILE.
#
# A mirror that answers "apt-get update" only in part leaves the package lists incomplete, and the
# install then fails with "Unable to locate package" (seen twice on main, 2026-11-30). A mirror can
# also answer slowly: one lane spent 29 min fetching 84 MB at 49 kB/s (run 47006599963; normally
# ~6 s). So: three attempts, each with a fresh update and capped at 5 min, and attempts 2 and 3
# use archive.ubuntu.com instead of the runner's Azure mirror (CI-APT-MIRROR).
#
# CI-APT-RESILIENCE: GitHub's Ubuntu images list their mirrors in /etc/apt/apt-mirrors.txt and the
# sources only say mirror+file:, so the switch has to edit that list; the sed over the sources
# alone changed nothing (runs 47159985007, 47168545721: every attempt stayed on Azure). With
# APT_DEB_DIR set, apt downloads the .debs there, so actions/cache can keep them between runs; on a
# cache hit the install fetches only packages that changed since.
set -uo pipefail
mirrors=${APT_MIRRORS_FILE:-/etc/apt/apt-mirrors.txt}
# shellcheck disable=SC2206 # a space-separated list of globs, expanded on purpose
sources=(${APT_SOURCES:-/etc/apt/sources.list.d/*.sources /etc/apt/sources.list})
apt_opts=(-o Acquire::Retries=3 -o Acquire::http::Timeout=30)
install_opts=()
if [ -n "${APT_DEB_DIR:-}" ]; then
  sudo mkdir -p "$APT_DEB_DIR/partial"
  install_opts=(-o "Dir::Cache::Archives=$APT_DEB_DIR/")
  echo "apt download dir: $APT_DEB_DIR ($(find "$APT_DEB_DIR" -maxdepth 1 -name '*.deb' | wc -l) .debs restored)"
fi
for attempt in 1 2 3; do
  if [ "$attempt" -gt 1 ]; then
    echo "switching the Ubuntu mirror to archive.ubuntu.com"
    if [ -f "$mirrors" ]; then
      sudo sed -i -E 's#https?://[a-z0-9.-]+\.archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' "$mirrors" || true
      echo "apt mirror list now ($mirrors):"; cat "$mirrors"
    fi
    sudo sed -i -E 's#https?://[a-z0-9.-]*archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' \
      "${sources[@]}" 2>/dev/null || true
  fi
  if sudo timeout 300 apt-get "${apt_opts[@]}" update \
    && sudo timeout 300 apt-get "${apt_opts[@]}" "${install_opts[@]}" install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf build-essential libssl-dev libxdo-dev; then
    if [ -n "${APT_DEB_DIR:-}" ]; then
      # actions/cache runs as the runner user: drop apt's root-only lock and partial/, own the rest.
      sudo rm -rf "$APT_DEB_DIR/partial" "$APT_DEB_DIR/lock"
      sudo chown -R "$(id -u):$(id -g)" "$APT_DEB_DIR"
      echo "apt download dir after install: $(du -sh "$APT_DEB_DIR" | cut -f1), $(find "$APT_DEB_DIR" -maxdepth 1 -name '*.deb' | wc -l) .debs"
    fi
    exit 0
  fi
  echo "apt attempt $attempt failed or took over 5 min; retrying in 20 s"
  sleep 20
done
exit 1
