# Phase 00 — Foundations

**Outcome:** a building, linted, tested, CI-checked monorepo with a Tauri window that calls one typed Rust command.

---

### P00.01 — Initialise the monorepo
**Read:** ARCHITECTURE §2, §3.
**Do:**
- `git init` (repository name: `project-hercules`); root `Cargo.toml` workspace with members `crates/core` (`athena-core`), `crates/testkit`, `crates/sync-types`, `crates/sync-server`, `crates/cli` (`athena-cli`), `app/src-tauri`.
- `rust-toolchain.toml` (stable, components rustfmt + clippy). Workspace lints: `unsafe_code = "forbid"`, `clippy::unwrap_used = "warn"`.
- Scaffold `app/` with `pnpm create tauri-app` (React + TypeScript + Vite, pnpm), then move it into the layout above.
- Add `LICENSE` (AGPL-3.0-or-later), `README.md` (one paragraph + dev commands), `.editorconfig`, `.gitignore` (target, node_modules, `tests/corpus/*.apkg`).
- Keep the kit's `CLAUDE.md`, `.claude/` (agents + settings), `docs/` and `prompts/` in place and **commit them in the first commit** — sub-agent worktrees branch from `main`, so anything uncommitted is invisible to them.
**Done when:** `cargo build --workspace` and `pnpm -C app build` succeed; `pnpm -C app tauri dev` opens a window.
**Commit:** `chore: initialise monorepo (P00.01)`

### P00.02 — Tooling & task runner
**Do:**
- `justfile` with `dev`, `check`, `fmt`, `bindings`, `parity`, `test-core`, `test-app`.
- Rust: `rustfmt.toml`, `clippy.toml`, `cargo-nextest`, `cargo-deny` (`deny.toml` allowing only AGPL-compatible licenses; deny unknown registries).
- App: ESLint flat config (typescript-eslint strict-type-checked, react-hooks, jsx-a11y), Prettier, Vitest + Testing Library + jsdom, `tsconfig` strict with `noUncheckedIndexedAccess`.
- Git hooks via `lefthook` (fmt + lint on staged files).
**Done when:** `just check` runs everything and passes on the empty project.
**Commit:** `chore: tooling and task runner (P00.02)`

### P00.03 — Continuous integration
**Do:** `.github/workflows/ci.yml`: matrix `ubuntu-22.04`, `macos-latest`, `windows-latest`; install the Linux Tauri deps (webkit2gtk-4.1, etc.); cache cargo + pnpm; run `just check`; `cargo deny check`; a placeholder job "bindings-drift" (filled in P00.05).
**Done when:** CI is green on all three OSes (or, if no remote exists yet, `act`/local run documented in README).
**Commit:** `ci: lint and test matrix (P00.03)`

### P00.04 — Docs, ADRs and progress tracking
**Read:** ARCHITECTURE §4.
**Do:**
- Create `docs/adr/0001…0010-*.md` from ARCHITECTURE §4 (context, decision, consequences).
- Generate `docs/PROGRESS.md`: a checklist of every step id + title from all `prompts/phase-*.md` files, with the owner agent and needs from `docs/orchestration/ASSIGNMENTS.md` and a merge-commit column (write a tiny script `tools/progress.ts` so it can be regenerated without losing ticks; it must fail if a step is missing from ASSIGNMENTS).
- Create `docs/OPEN_QUESTIONS.md` with a table (id, question, decision taken, step).
**Done when:** `PROGRESS.md` lists every step, with P00.01–P00.04 ticked.
**Commit:** `docs: ADRs and progress tracking (P00.04)`

### P00.05 — Brand constant, window config and typed IPC
**Read:** ARCHITECTURE §5, DESIGN_SYSTEM §6.
**Do:**
- `crates/core/src/brand.rs` (`APP_NAME = "Athena"`, `APP_ID`, `PROJECT_NAME = "Project Hercules"` for internal use only — never shown in the shipped UI) and `app/src/config/brand.ts`; a test asserting the two match (read the Rust constant via a generated JSON at build time).
- `tauri.conf.json`: product name from brand, min size 900×600, default 1200×800; macOS `titleBarStyle: "Overlay"` + `hiddenTitle`; plugins: single-instance, window-state, dialog, fs (scoped), opener.
- Wire `tauri-specta`: command `app_info() -> AppInfo { name, version, core_version, platform }`; generate `app/src/ipc/bindings.ts` with `just bindings`; CI job "bindings-drift" fails if regeneration changes the file.
- React page shows the AppInfo.
**Done when:** the window shows the app info; bindings drift check works; tests pass.
**Commit:** `feat(app): brand, window config, typed IPC (P00.05)`

---

## Multi-agent setup steps (run by the **master** agent before any sub-agent is dispatched)

> Order in Wave 0: P00.01 → P00.05, then P01.01 (primitives), then P00.07 → P00.08 → P00.06. After P00.06 is merged, Wave 1 starts (see `docs/orchestration/ASSIGNMENTS.md`).

### P00.06 — Safety gate suite
**Read:** `docs/orchestration/ORCHESTRATION.md` §6.
**Do:** `tools/gates/run.sh --level quick|merge|checkpoint [--paths <changed paths>]` implementing gates G0–G8 (each gate a separate script under `tools/gates/gNN-*.sh` that exits non-zero on failure and prints a one-line summary). Gates not yet applicable (e.g. parity before P05.06b, UI screenshots before P10.07) report `SKIP (not yet available)` instead of passing silently. `docs/orchestration/metrics.json` baseline (test counts per crate/package, bench baselines, bundle size) updated only by the master at merge. `tools/gates/brand-allowlist.txt` lists the only allowed "Anki" phrases. Add `gitleaks` config.
**Done when:** `tools/gates/run.sh --level merge` runs on `main` and every gate prints PASS or SKIP.
**Commit:** `chore(gates): safety gate suite (P00.06)`

### P00.07 — Core contracts and skeleton
**Read:** ARCHITECTURE §3–§5; ORCHESTRATION §4.
**Do:** Create every module listed in ARCHITECTURE §3 inside `crates/core` with its **public types and function signatures** (domain structs/enums from ANALYSIS §3, `Collection`, `Op`, `OpChanges`, `OpOutput`, `AppError`), bodies returning `Err(AppError::not_implemented("P0x.yy"))` naming the step that will implement them. Contract docs `docs/contracts/core-api.md` (module → owner agent → public items) and `docs/contracts/ipc.md` (every planned Tauri command and event with request/response types and owning agent). Create `app/src-tauri/src/commands/<feature>.rs` stubs, one per feature, registered in the builder, so feature owners only fill bodies. Regenerate bindings.
**Done when:** workspace builds; `cargo doc` shows the full API surface; ipc.md lists ~every command needed by Phase 11.
**Commit:** `feat(contracts): core API skeleton and IPC contract (P00.07)`

### P00.08 — Mock IPC and UI harness
**Do:** `app/src/ipc/mock/`: an in-memory fake backend implementing every command in `bindings.ts` with realistic fixture data (decks tree, notes, cards with rendered HTML, scheduling states, stats), switchable with `VITE_IPC=mock`; Playwright config that runs the app in a browser against the mock; a fixture generator so UI agents can add scenarios without touching other agents' files (`app/src/ipc/mock/scenarios/<feature>.ts`, owned per feature).
**Done when:** the app runs in a plain browser with `VITE_IPC=mock pnpm -C app dev` and the AppInfo page renders.
**Commit:** `feat(app): mock IPC and UI harness (P00.08)`
