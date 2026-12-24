# Jade task runner. `just --list` shows everything.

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

# Per-commit check: fmt, clippy and the tests for what you touched only (owner CI speed policy).
check-fast:
    tools/check-fast.sh

# Full lint + typecheck + test, Playwright included (CI runs the suites at merge; per commit use check-fast).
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

# Optional: only the Playwright tests a change can affect. Refuses unless impact shadow-status is READY;
# never replaces CI or the gate (CI runs everything).
e2e-affected *args:
    tools/impact/e2e-affected.sh {{args}}

# Real-webview smoke test: the real app in WebKitGTK via WebKitWebDriver (tools/smoke/README.md).
smoke: smoke-dev smoke-dist

# Smoke, dev flavour: debug binary + Vite dev server on :1420, like `just dev`.
smoke-dev:
    cargo build -p jade-app
    SMOKE_MODE=dev node --test --test-timeout=240000 tools/smoke/smoke.test.mjs

# Smoke, packaged flavour: frontend dist embedded (custom-protocol), no dev server.
smoke-dist:
    pnpm -C app build
    cargo build -p jade-app --features tauri/custom-protocol --target-dir target/smoke-dist
    SMOKE_MODE=dist SMOKE_BIN=target/smoke-dist/debug/jade-app node --test --test-timeout=240000 tools/smoke/smoke.test.mjs

# WALK_BIN=<jade-app> skips the build (tools/smoke/README.md).
# Walk through the packaged app on a private desktop: real keys, files and collection.
walk *args:
    tools/smoke/walk.sh {{args}}

# Speed budgets on the finished app (tools/perf/README.md): build once, then measure on a quiet machine.
perf-build:
    tools/perf/pass.sh build
perf-pass *args:
    tools/perf/pass.sh {{args}}

# Run the UI in a browser against the mock backend (no Rust needed).
dev-mock:
    pnpm -C app dev:mock

# Safety gates (ORCHESTRATION §6): just gates merge [paths]
gates level="quick" paths="":
    tools/gates/run.sh --level {{level}} --paths "{{paths}}"

# Licence, advisory and source checks for Rust dependencies.
deny:
    cargo deny check

# Regenerate TypeScript IPC bindings (master only; CI fails on drift). The drift test writes them.
bindings:
    JADE_WRITE_BINDINGS=1 cargo nextest run -p jade-app --lib -E 'test(=tests::bindings_are_up_to_date)'

# Replay parity fixtures against the core (wired in P05.06b).
parity:
    cargo nextest run -p jade-testkit --test parity --no-fail-fast
