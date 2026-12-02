#!/usr/bin/env bash
# Never on a self-hosted machine: this deletes system SDKs (owner, 2026-11-29).
if [ "${RUNNER_ENVIRONMENT:-}" != "github-hosted" ]; then echo "free-disk: not a GitHub-hosted runner, skipping"; exit 0; fi
# Free runner disk on GitHub-hosted Ubuntu before a Rust build (a full build needs ~10 GB of target/,
# and tools/doctor.sh wants 15 GB free). Removes preinstalled toolchains this repo never uses.
set -euo pipefail
[ "$(uname -s)" = Linux ] || exit 0
echo "free before: $(df -h --output=avail . | tail -1)"
# TEST-OPT A1: the deletion takes ~80 s. Today's runners start with ~87 GB free (CI run
# 46921167540), so it runs only when a runner has less than FREE_DISK_MIN_GB (default 40).
avail_gb=$(( $(df --output=avail -k . | tail -1) / 1024 / 1024 ))
if [ "$avail_gb" -ge "${FREE_DISK_MIN_GB:-40}" ]; then
  echo "free-disk: ${avail_gb} GB free already (>= ${FREE_DISK_MIN_GB:-40}); nothing deleted"
  exit 0
fi
sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL \
  /usr/local/share/boost /usr/share/swift 2>/dev/null || true
sudo docker image prune --all --force >/dev/null 2>&1 || true
echo "free after:  $(df -h --output=avail . | tail -1)"
