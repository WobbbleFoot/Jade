#!/usr/bin/env bash
# Playwright's system packages for Chromium and WebKit on a GitHub-hosted Ubuntu runner (linux-setup action).
# `playwright install-deps` is one apt run without a limit: on a slow mirror a shard hung in it for 31 minutes
# (run 51396595443, 2026-12-23; normally under a minute). So: three attempts of at most 3 min, the later ones on
# archive.ubuntu.com, as in apt-install.sh. It runs as root, so that the time limit can end apt too.
# Self-test: tools/gates/tests/playwright_deps.sh. Test hooks: PW_DEPS_CMD, PW_DEPS_LIMIT.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1
# shellcheck source=tools/ci/apt-mirror.sh
source tools/ci/apt-mirror.sh
read -ra cmd <<<"${PW_DEPS_CMD:-node app/node_modules/@playwright/test/cli.js install-deps chromium webkit}"
for attempt in 1 2 3; do
  [ "$attempt" -eq 1 ] || { switch_apt_mirror; sudo dpkg --configure -a || true; }
  if sudo env "PATH=$PATH" timeout -k 10 "${PW_DEPS_LIMIT:-180}" "${cmd[@]}"; then exit 0; fi
  echo "Playwright system packages: attempt $attempt failed or took too long"
done
exit 1
