# Project Hercules task runner. `just --list` shows everything.

set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

# One-time setup: install app deps and git hooks.
setup:
    pnpm -C app install
    pnpm -C app exec lefthook install

# Check build prerequisites and print the fix for anything missing (docs/BUILDING.md).
[unix]
doctor *args:
    tools/doctor.sh {{args}}

[windows]
doctor *args:
    powershell -NoProfile -ExecutionPolicy Bypass -File tools/doctor.ps1 {{args}}

# Unsigned release build; signing/updater only when their env vars are set (docs/BUILDING.md).
release *args:
    tools/build-release.sh {{args}}

# Run the desktop app in development mode.
dev:
    pnpm -C app tauri dev

# Full lint + typecheck + test (must pass before every commit).
check: check-rust check-app

check-rust:
    cargo fmt --all --check
    cargo clippy --workspace --all-targets -- -D warnings
    just test-core

check-app:
    pnpm -C app lint
    pnpm -C app typecheck
    pnpm -C app format:check
    just test-app
    just test-e2e

# Format all Rust and app sources.
fmt:
    cargo fmt --all
    pnpm -C app format

# Rust tests (all crates).
test-core:
    cargo nextest run --workspace --no-tests=pass --no-fail-fast

# App unit/component tests.
test-app:
    pnpm -C app test

# UI tests in a browser against the mock IPC backend (Playwright).
test-e2e:
    pnpm -C app test:e2e

# Run the UI in a browser against the mock backend (no Rust needed).
dev-mock:
    pnpm -C app dev:mock

# Safety gates (ORCHESTRATION §6): just gates merge [paths]
gates level="quick" paths="":
    tools/gates/run.sh --level {{level}} --paths "{{paths}}"

# Licence, advisory and source checks for Rust dependencies.
deny:
    cargo deny check

# Regenerate TypeScript IPC bindings (master only; CI fails on drift).
bindings:
    cargo run -q -p athena-app --features dev-tools --bin export_bindings

# Replay parity fixtures against the core (wired in P05.06b).
parity:
    cargo nextest run -p athena-testkit --test parity --no-fail-fast
