# Team skills guide

Owned by the master. Skills are installed globally (`~/.claude/skills/`); every one named here was checked to exist on 2026-11-29. Load the **Always** set on every dispatch, the **When** set when the step matches, plus anything in the dispatch's `SKILLS:` line. **Project rules always win** over skill advice (see Conflicts).

## Every sub-agent
- **Always:** `ponytail` (least code that fully solves the step: no new dependency or abstraction unless the step needs it), `verification-before-completion`.
- **Rust/TS logic:** `tdd` (red-green-refactor); backups `test-driven-development`, `tdd-guide`.
- **Any Rust:** `coding-guidelines`, `m06-error-handling`.
- **Red gate or flaky test:** `diagnosing-bugs`, then `systematic-debugging`.
- **Before reporting:** `ponytail-review` on your own diff.

## Per agent
| Agent | Always | When |
|---|---|---|
| core-storage | `m05-type-driven`, `m13-domain-error`, `codebase-design`, `domain-modeling` | `sql-queries`, `m10-performance` (schema, collation, migrations, undo); `unsafe-checker` if FFI appears |
| templates | `m05-type-driven`, `codebase-design`, `domain-modeling` | `m10-performance` (renderer, cloze); `tauri-csp` for rendering/card-iframe steps (ADR-0006) |
| scheduler | `m05-type-driven`, `codebase-design`, `domain-modeling` | `m10-performance` (FSRS optimizer/simulator); `red-green-proof` for parity bugs |
| queues-search | `m10-performance`, `codebase-design`, `domain-modeling` | `sql-queries` (SQL writer, browser table, stats, Insights P18.01–02); `m05-type-driven` (search parser) |
| interop-parity | `m13-domain-error`, `codebase-design`, `domain-modeling` | `test-scenarios` (parity harness); `m10-performance` (package reader, large imports) |
| platform | `tauri-v2`, `tauri-ipc`, `tauri-calling-rust` | security / custom protocols / CSP / capabilities: `tauri-capabilities`, `tauri-permissions`, `tauri-scope`, `tauri-runtime-authority`, `tauri-csp`, `tauri-http-headers`, plus `security-audit` scoped to the step's paths; menus/windows: `tauri-window-customization` (see Q17); background jobs: `tauri-frontend-events`, `m07-concurrency`; tests: `tauri-testing`, `tauri-debugging`; P16: `tauri-code-signing`, `tauri-macos-distribution`, `tauri-windows-distribution`, `tauri-linux-packaging`, `tauri-pipeline-github`, `tauri-binary-size`, `tauri-updating-dependencies` |
| design-system | `impeccable`, `design-system`, `accessibility-compliance`, `accessible-animation` | `emil-design-eng`, `taste-skill`, `visual-design-foundations`, `design-system-patterns`, `web-component-design`; tooling: `typescript-v6`, `vitest-v4`, `vite-v8`; `react-best-practices`, `composition-patterns` |
| ui-study | `impeccable`, `frontend-design`, `accessibility-compliance`, `accessible-animation`, `break-ui` | `interaction-design`, `micro-interaction`, `animate`, `react-view-transitions` (review flow); `react-best-practices`, `vitest-v4`, `webapp-testing`; WIRE- steps: `tauri-frontend-events` |
| ui-authoring | `impeccable`, `frontend-design`, `accessibility-compliance`, `break-ui` | `responsive-design`, `web-component-design`, `interaction-design`; `react-best-practices`, `composition-patterns`, `vitest-v4`, `webapp-testing`; WIRE- steps: `tauri-frontend-events` |
| sync | `m07-concurrency`, `m13-domain-error`, `codebase-design`, `domain-modeling` | `senior-backend`, `sql-queries` (account DB; P13.02b only after 1.0); auth, rate limits, proxy trust, TLS: `security-audit` (scoped), `senior-security`, `security-pen-testing`, `threat-detection` |

UI agents also run `/impeccable audit` and `polish` on every UI step before reporting, paired with `frontend-design` and `taste-skill`.

**Master only:** `mp-code-review`, `ponytail-debt`, `ponytail-audit`, `improve-codebase-architecture`, `grill-with-docs`, `triage`, `writing-for-agents`.

## Conflicts (project rules win)
- **Tauri skill examples** use `.unwrap()` and `webview.eval(...)`. Hard rules: no `unwrap()`/`expect()` in non-test code; card HTML/JS runs only in the sandboxed iframe (ADR-0006).
- **Apple design skills** (`apple-hig`, `liquid-glass`) are reference only. A-Q17: no strict Apple emulation, no macOS private API, no SF Pro / SF Symbols.
- **`impeccable`** reads/writes its own `PRODUCT.md`/`DESIGN.md` and can install a hook. Our design source is `docs/DESIGN_SYSTEM.md` (tokens only). Never create a second DESIGN.md, run `/impeccable hooks on` or `doctor` repairs, or edit `.claude/settings*`; the owner decides on hooks.
- **`security-audit`** and `impeccable` live-browser commands are authorised only on this repo. Audit reports stay outside the repo; copy findings into reports and RISKS.md without secrets.
- **`improve-codebase-architecture`, `grill-with-docs`, `triage`, `implement`** assume a human answering or GitHub issues. Here the master answers from the docs, findings become steps or CCRs, and there are no GitHub issues or pushes.
- **`ponytail` vs parity:** "minimal code" never means dropping an Anki RULE behaviour, a test, i18n or accessibility.
- **`codebase-design` / `domain-modeling`:** keep names from `docs/contracts` and ANALYSIS; never rename a contract type to suit a skill.
- **Global new-project protocol** (`office-hours`, `design-consultation`, `autoplan`) does not apply: the plan and design docs exist.
- **`rand` version:** fuzz uses `rand =0.9.4` (CLAUDE.md, workspace `Cargo.toml`); `rand 0.10.4` in `Cargo.lock` is only transitive. `scheduler.md` said 0.10 and was corrected (2026-11-29).

## Installed skill batches (2026-11-26)
- **Tauri v2** (dchuk/claude-code-tauri-skills, MIT): the 27 `tauri-*` skills.
- **Tauri/TS toolchain** (nodnarbnitram/claude-code-extensions, MIT): `tauri-v2`, `typescript-v6`, `vitest-v4`, `vite-v8`.
- **Rust** (zhanghandong/rust-skills, MIT): `coding-guidelines`, `m05-type-driven`, `m06-error-handling`, `m07-concurrency`, `m10-performance`, `m13-domain-error`, `m15-anti-pattern`, `unsafe-checker`.
- **Second batch:** `impeccable` (Apache-2.0); `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt` (MIT); `security-audit` (MIT); `tdd`, `diagnosing-bugs`, `codebase-design`, `domain-modeling`, `improve-codebase-architecture`, `grill-with-docs`, `triage`, `implement`, `writing-for-agents`, `mp-code-review` (MIT).
