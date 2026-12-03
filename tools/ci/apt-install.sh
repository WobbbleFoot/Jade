#!/usr/bin/env bash
# Installs the Tauri system libraries on a GitHub-hosted Ubuntu runner (linux-setup action).
# Self-test: tools/gates/tests/apt_install.sh. Test hooks: APT_SOURCES, APT_MIRRORS_FILE.
set -uo pipefail
# shellcheck disable=SC2206 # a space-separated list of globs, expanded on purpose
sources=(${APT_SOURCES:-/etc/apt/sources.list.d/*.sources /etc/apt/sources.list})
apt_opts="-o Acquire::Retries=3 -o Acquire::http::Timeout=30"
for attempt in 1 2 3; do
  if [ "$attempt" -gt 1 ]; then
    echo "switching the Ubuntu mirror to archive.ubuntu.com"
    sudo sed -i -E 's#https?://[a-z0-9.-]*archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' \
      "${sources[@]}" 2>/dev/null || true
  fi
  # shellcheck disable=SC2086
  if sudo timeout 300 apt-get $apt_opts update \
    && sudo timeout 300 apt-get $apt_opts install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf build-essential libssl-dev libxdo-dev; then
    exit 0
  fi
  echo "apt attempt $attempt failed or took over 5 min; retrying in 20 s"
  sleep 20
done
exit 1
