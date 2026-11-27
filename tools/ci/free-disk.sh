#!/usr/bin/env bash
# Never on a self-hosted machine: this deletes system SDKs (owner, 2026-11-29).
if [ "${RUNNER_ENVIRONMENT:-}" != "github-hosted" ]; then echo "free-disk: not a GitHub-hosted runner, skipping"; exit 0; fi
# Free runner disk on GitHub-hosted Ubuntu before a Rust build (a full build needs ~10 GB of target/,
# and tools/doctor.sh wants 15 GB free). Removes preinstalled toolchains this repo never uses.
set -euo pipefail
[ "$(uname -s)" = Linux ] || exit 0
echo "free before: $(df -h --output=avail . | tail -1)"
sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL \
  /usr/local/share/boost /usr/share/swift 2>/dev/null || true
sudo docker image prune --all --force >/dev/null 2>&1 || true
echo "free after:  $(df -h --output=avail . | tail -1)"
