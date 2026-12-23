#!/usr/bin/env bash
# Sourced by apt-install.sh and playwright-deps.sh. switch_apt_mirror makes apt use archive.ubuntu.com
# instead of the runner's Azure mirror (CI-APT-MIRROR; why both files: see apt-install.sh).
# Test hooks: APT_SOURCES, APT_MIRRORS_FILE.
switch_apt_mirror() {
  local mirrors=${APT_MIRRORS_FILE:-/etc/apt/apt-mirrors.txt}
  # shellcheck disable=SC2206 # a space-separated list of globs, expanded on purpose
  local sources=(${APT_SOURCES:-/etc/apt/sources.list.d/*.sources /etc/apt/sources.list})
  echo "switching the Ubuntu mirror to archive.ubuntu.com"
  if [ -f "$mirrors" ]; then
    sudo sed -i -E 's#https?://[a-z0-9.-]+\.archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' "$mirrors" || true
    echo "apt mirror list now ($mirrors):"; cat "$mirrors"
  fi
  sudo sed -i -E 's#https?://[a-z0-9.-]*archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' \
    "${sources[@]}" 2>/dev/null || true
}
