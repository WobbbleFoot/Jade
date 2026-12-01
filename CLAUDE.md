# CLAUDE.md — Project Hercules (the Jade app)

You are working on **Project Hercules**: building **Jade** (the product name since 2026-11-30, kept in the `APP_NAME` constant; from 2026-11-30 also the internal name: the code, crates, docs and new work all say Jade, per `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` A-NAME-JADE and its amendments. Until step JADE-RENAME lands, existing crate, path and identifier names still read `athena-*`; use them as they are, and never rename them by hand. The older name "Athena" survives only in history records and the legacy names the migrations read), a desktop spaced-repetition app with Anki-level scheduling and `.apkg` compatibility, and the most polished UI/UX in its class. Stack: **Tauri 2 + Rust core + React/TypeScript**.

## Source of truth (read before coding; cite sections in commits/PRs)
- **`docs/ANSWERS_FOR_OPEN_QUESTIONS.md` — the owner's answers to `docs/OPEN_QUESTIONS.md`. Mandatory on every step: read the entries indexed for your step plus those marked "all". They override the plan text in `prompts/` and the "Decision taken" column; only the Hard rules below rank higher.**
- `docs/ANKI_ANALYSIS.md` — how Anki behaves. Sections marked **RULE** are mandatory parity requirements. Anki's own source (26.09.4) is in `tools/parity/anki-ref/` for checking a behaviour directly.
- `docs/ARCHITECTURE.md` — stack, repo layout, ADRs, IPC, security, performance budgets, testing.
- `docs/DESIGN_SYSTEM.md` — tokens, components, screens, motion, accessibility, platform rules.
- `docs/SYNC_PROTOCOL.md` — our sync protocol & server.
- `prompts/phase-*.md` — the build plan, one small step at a time.
- `docs/PROGRESS.md` — checklist of steps; `docs/OPEN_QUESTIONS.md` — decisions you made that the owner should review.
- `docs/orchestration/` — how the team works: `ORCHESTRATION.md` (master), `SUBAGENT_PROTOCOL.md` (sub-agents), `ASSIGNMENTS.md` (owners + dependencies), `LOG.md`, `BOARD.md`.

## Team mode (1 master + 10 sub-agents)
This project is built by a **master agent** (`.claude/agents/master.md`, run as the main session with `claude --agent master`) and **10 sub-agents** (`.claude/agents/*.md`) working concurrently in isolated git worktrees.
- **If you are the master:** follow `docs/orchestration/ORCHESTRATION.md`. You alone edit shared files, merge to `main`, log, and run the gates.
- **If you are a sub-agent:** follow `docs/orchestration/SUBAGENT_PROTOCOL.md`. Work only on your dispatched step, only in your owned paths, on branch `agent/<you>/<STEP>`; report back. In the workflow below, steps 6–8 are replaced by the protocol's report and finish procedure (you never edit `PROGRESS.md` or merge).

## Workflow for every step (single-agent mode; the master uses it in Wave 0)
1. Read the step and its entries in `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, then **only** the doc sections it references (plus code it touches).
2. Write a 3–6 line plan in your reply. If the step is bigger than ~500 changed lines, split it into sub-steps (`P03.05a`, `P03.05b`) and note that in `PROGRESS.md`.
3. **Core logic: tests first** (unit, golden/snapshot, property). UI: component + interaction tests, plus a gallery entry for new components.
4. Implement the minimum that satisfies "Done when".
5. Run the checks before each commit: `just check-fast` (fmt, clippy and the tests for the crates and app files you touched, plus lint and `tsc`). In team mode, also run the quick gate before reporting (`tools/gates/run.sh --level quick --paths <changed>`, touched-only). All must pass. Playwright, the full suites and the Windows/macOS/Linux checks run once, in CI on `main` after merge (A-SHIP-FAST, owner 2026-12-01); `just check` still runs everything when you need it (CI speed policy, owner 2026-11-29).
6. Tick the step in `docs/PROGRESS.md` with a one-line note; record any assumption in `docs/OPEN_QUESTIONS.md` (never in the answers file: only the owner answers).
7. Commit with Conventional Commits: `feat(scheduler): learning steps (P03.03)`. One step ≈ one commit.
8. Stop and report: what changed, test results, follow-ups. Don't start the next step unless told to continue.

## Hard rules
- **Never** use "Anki" in the product name, window titles, bundle ids, icons or marketing. The product name users see is **Jade**: never write it (or the old name "Athena") as a literal in user-visible text; use `APP_NAME` or the i18n app-name variable. Factual compatibility text ("Imports Anki .apkg files") is fine.
- **All business logic lives in `crates/core`.** Tauri commands are thin adapters; React never computes scheduling, search or rendering.
- **Time is injected** through the `Clock` trait. No `SystemTime::now()`/`Utc::now()` in core outside `SystemClock`.
- **Fuzz is deterministic** (seed = card id + reps, `rand` =0.9.4 `StdRng`, same as Anki 26.09.4), switchable off for tests.
- Every mutation goes through `col.transact(Op::…, |col| …)` → one SQLite transaction, an undo entry and `OpChanges`.
- No `unwrap()`/`expect()` in non-test Rust code (except for proven invariants with a comment). Errors use `AppError` kinds.
- Card HTML/JS **only** runs inside the sandboxed card iframe (ADR-0006). Never inject card HTML into the app DOM.
- UI uses **design tokens only** (no raw hex/px outside `tokens.css`), Base UI primitives for a11y, CSS springs (`design/motion.ts` tokens) on transform/opacity only — no animation library (owner, 2026-12-01) — and honours Reduce Motion/Transparency.
- Every new user-facing string goes through i18n.
- Don't weaken, skip or delete a failing test to make a step pass. Fix the code or record why in `OPEN_QUESTIONS.md`.
- No new dependency without a one-line justification in the commit; must be AGPL-compatible (`cargo deny`, license check).
- No SF Pro / SF Symbols assets.
- If the docs are ambiguous, check Anki's source for the behaviour, then **update the doc** with what you learned in the same commit. The source is in the repo: `tools/parity/anki-ref/` (Anki 26.09.4, AGPL, read-only reference). Read it there and quote the path and lines; don't fetch it from the network.
- When a tool, guard or permission check refuses a command: if the refusal says how to proceed (for example "split it into plain, separate commands"), do exactly that. Otherwise stop and report what was refused. **Never disguise a command** so a check can no longer see what it does (hidden or split-up strings, a script or another tool for the same blocked action), and never ask someone else to run it for you.

## Handy commands
- `just dev` → `pnpm -C app tauri dev`
- `just check` → full lint + typecheck + test
- `just bindings` → regenerate TypeScript IPC bindings
- `just parity` → run Rust tests against committed parity fixtures
- `cargo run -p athena-cli -- --help` → inspect/import/export collections from the terminal
