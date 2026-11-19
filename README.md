# Athena

Athena is a desktop spaced-repetition app with Anki-identical scheduling (SM-2 and FSRS-6), `.apkg` import/export, a self-hostable sync server and a carefully designed UI. It is built with Tauri 2, a Rust core (`crates/core`) holding all domain logic, and React/TypeScript. Licensed AGPL-3.0-or-later. Internal codename: Project Hercules.

## Development

Requirements: Rust (pinned by `rust-toolchain.toml`), Node 24 (`.nvmrc`), pnpm (pinned by `app/package.json`'s `packageManager`, via Corepack), and the [Tauri Linux dependencies](https://tauri.app/start/prerequisites/) (WebKitGTK 4.1) on Linux.

```sh
pnpm -C app install          # install frontend dependencies
pnpm -C app tauri dev        # run the desktop app
cargo build --workspace      # build all Rust crates
cargo test --workspace       # run Rust tests
pnpm -C app build            # production frontend build
```

On Linux with NVIDIA drivers, if the window is blank, run with `WEBKIT_DISABLE_DMABUF_RENDERER=1`.

## Repository

- `crates/core` — `athena-core`: storage, scheduling, templates, search, import/export
- `crates/cli` — `athena-cli` developer tool
- `crates/sync-types`, `crates/sync-server` — sync protocol and server
- `crates/testkit` — test builders and parity harness
- `app/` — Tauri shell (`app/src-tauri`) and React UI (`app/src`)
- `docs/` — specs, ADRs and orchestration; `prompts/` — the step-by-step build plan (see `docs/KIT_README.md`)

## Continuous integration

`.github/workflows/ci.yml` runs `just check` on Ubuntu 22.04, macOS and Windows, plus `cargo deny` and a bindings-drift check. To reproduce locally: `just check && just deny` (or run the workflow with [`act`](https://github.com/nektos/act)).
