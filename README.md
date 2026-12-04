# Jade

_Product name Jade (since 2026-11-30)._

Jade is a desktop spaced-repetition app with Anki-identical scheduling (SM-2 and FSRS-6), `.apkg` import/export and a carefully designed UI. Sync and plugins are built but switched off in v1 (see [docs/FUTURE_FEATURES.md](docs/FUTURE_FEATURES.md)). It is built with Tauri 2, a Rust core (`crates/core`) holding all domain logic, and React/TypeScript. Licensed AGPL-3.0-or-later.

## Building from source

See **[docs/BUILDING.md](docs/BUILDING.md)**: prerequisites per OS, `tools/doctor.sh` / `just doctor`, unsigned release builds (no secrets needed), the CLI, the sync server (binary and container; not part of v1) and how to rebrand a fork.

## Development

Requirements: Rust (pinned by `rust-toolchain.toml`), Node 24 (`.nvmrc`), pnpm (pinned by `app/package.json`'s `packageManager`; run `corepack enable` once), and the [Tauri Linux dependencies](https://tauri.app/start/prerequisites/) (WebKitGTK 4.1) on Linux.

```sh
pnpm -C app install          # install frontend dependencies
pnpm -C app tauri dev        # run the desktop app
cargo build --workspace      # build all Rust crates
cargo test --workspace       # run Rust tests
pnpm -C app build            # production frontend build
```

On Linux with NVIDIA drivers, if the window is blank, run with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

## Repository

- `crates/core` — `jade-core`: storage, scheduling, templates, search, import/export
- `crates/cli` — `jade-cli` developer tool
- `crates/sync-types`, `crates/sync-server` — sync protocol and server (not in v1, see `docs/FUTURE_FEATURES.md`)
- `crates/testkit` — test builders and parity harness
- `app/` — Tauri shell (`app/src-tauri`) and React UI (`app/src`)
- `docs/` — specs, ADRs and orchestration; `prompts/` — the step-by-step build plan (see `docs/KIT_README.md`)

## Continuous integration

`.github/workflows/ci.yml` runs `just check` on Ubuntu 22.04, macOS and Windows, plus `cargo deny` and a bindings-drift check. To reproduce locally: `just check && just deny` (or run the workflow with [`act`](https://github.com/nektos/act)).

## Safety gates

`tools/gates/run.sh --level quick|merge|checkpoint [--paths "<changed>"] [--ccr CCR-n]` runs gates G0–G8 (ORCHESTRATION §6); gates that depend on a later step print `SKIP (not yet available — Pxx.yy)` until that step is ticked in `docs/PROGRESS.md`. Extra tools: `cargo-nextest`, `cargo-deny`, `gitleaks` (8.30+). Baselines live in `docs/orchestration/metrics.json` (master updates them at merge with `tools/gates/metrics.py update`).
