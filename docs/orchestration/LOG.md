# Orchestration Log (append-only)

Format: `UTC timestamp | EVENT | actor | step | details` — see ORCHESTRATION §8 for event types. Never edit past lines; corrections are new `NOTE` lines.

<!-- entries below -->
2026-11-19T04:04Z | NOTE      | master         | —      | Session start. LOG empty → Wave 0 begins at P00.01 (order: P00.01→P00.05, P01.01, P00.07, P00.08, P00.06). Global new-project protocol skipped: spec, DESIGN_SYSTEM and plan already exist.
2026-11-19T04:04Z | DISPATCH  | master         | P00.01 | base=main@3fa3f71 (Wave 0, master writes code, commits directly to main)
2026-11-19T04:04Z | NOTE      | master         | P00.01 | Toolchain: rustc 1.100.0, node 24.18.1, pnpm 12.21.0; Vite 8.3.8, React 19.3.1, TS 6.0.3 (TS 7 deferred until typescript-eslint support is confirmed in P00.02), Tauri 2.12. Kit README moved to docs/KIT_README.md.
2026-11-19T04:04Z | NOTE      | master         | P00.01 | Doc drift found: ADR-0005 text says rand 0.10, ADR-0011/CLAUDE.md say =0.9.4 → fix in P00.04 ADR files.
2026-11-19T04:04Z | GATE      | master         | P00.01 | manual: cargo build/fmt/clippy -D warnings/test PASS; pnpm build PASS; tauri dev window launched (Wayland)
2026-11-19T04:41Z | MERGE     | master         | P00.01 | main@d257fcf unblocked: P00.02
2026-11-19T04:41Z | DISPATCH  | master         | P00.02 | base=main@d257fcf
2026-11-19T04:41Z | DECISION  | master         | P00.02 | TS stays 6.0 (typescript-eslint <6.1); ESLint 10 + jsx-a11y peer override (verified); lefthook postinstall disabled, hooks via `just setup`; deny unmaintained=workspace (RISK R8)
2026-11-19T04:41Z | RISK      | master         | P00.02 | R7 jsx-a11y/ESLint 10 peer lag; R8 transitive unmaintained crates in Tauri Linux stack
2026-11-19T04:41Z | GATE      | master         | P00.02 | manual: just check PASS (rust 1 test, app 1 test), cargo deny PASS
2026-11-19T04:41Z | MERGE     | master         | P00.02 | main@f86072b unblocked: P00.03
2026-11-19T04:41Z | DISPATCH  | master         | P00.03 | base=main@f86072b
2026-11-19T04:41Z | GATE      | master         | P00.03 | workflow YAML parses (jobs: check, deny, bindings-drift); local just check + deny PASS; GitHub run pending first push (OPEN_QUESTIONS Q1, no push without human go-ahead)
2026-11-19T04:41Z | NOTE      | master         | P00.03 | Correction: previous GATE line was wrong. ci.yml had a YAML error (unquoted ': ' in the bindings-drift echo); fixed and commit amended before any push. YAML now parses.
2026-11-19T04:41Z | MERGE     | master         | P00.03 | main@20c4be5 unblocked: P00.04
2026-11-19T04:41Z | DISPATCH  | master         | P00.04 | base=main@20c4be5
2026-11-19T04:41Z | GATE      | master         | P00.04 | progress.ts: 134/134 steps matched to ASSIGNMENTS; tick preservation and missing-step failure (exit 1) verified
2026-11-19T04:45Z | MERGE     | master         | P00.04 | main@ec6f151 unblocked: P00.05
2026-11-19T04:45Z | DISPATCH  | master         | P00.05 | base=main@ec6f151
2026-11-19T04:45Z | DECISION  | master         | P00.05 | IPC: tauri-specta ErrorHandlingMode::Result (typed {status,data|error}); i64 exported as TS number (ids/mtime < 2^53, Q6); mocks() helper exported for tests/P00.08; bindings via export_bindings bin (deterministic), drift = Rust test + CI job
2026-11-19T04:45Z | GATE      | master         | P00.05 | just check PASS (rust 5, app 4); drift test proven to FAIL on stale bindings; tauri dev window shows AppInfo (screenshot)
