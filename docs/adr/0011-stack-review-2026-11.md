# ADR-0011: Stack review (2026-11-18)

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Versions were checked against crates.io, npm and Anki 26.09.4's lockfiles before Wave 0.

## Decision

(1) `rand =0.9.4`, not 0.10, matching Anki's dependency (fuzz parity). (2) `fsrs =6.6.2` (confirmed in Anki's `Cargo.lock`) even though 7.0.0 exists; upgrade only when Anki does. (3) `tauri-specta =2.0.0-rc.29` / `specta =2.0.0-rc.28` exact pins. (4) Vite 8 + React Compiler 1.0. (5) Base UI replaces Radix. (6) MathJax stays on 3. (7) Toolchains are pinned (`rust-toolchain.toml`, `.nvmrc`, `packageManager`). (8) Linux risk: WebKitGTK is slower than WebView2/WKWebView, so performance budgets are measured on Linux too. Animate only transform/opacity, and document `WEBKIT_DISABLE_DMABUF_RENDERER=1` for NVIDIA.

## Consequences

Exact pins need deliberate upgrades with a bindings-drift check. Wave 0 additions: TypeScript stays on 6.0 because typescript-eslint supports `<6.1`; ESLint 10 is used with an allowed peer override for `eslint-plugin-jsx-a11y` (verified working).
