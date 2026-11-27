# Handoff to master: team skills guide

> From: the owner's session, 2026-11-26. Paste this into the master session (`claude --agent master`), or have it read this file.

## Prompt

You are the master. The owner has installed extra skills for this project, and your agent file now has a **Skills** section. Do the following, then return to the operating loop.

1. **Write `docs/orchestration/SKILLS.md`**, the team skills guide. For each of the 10 sub-agents, list:
   - **Always:** skills to load on every dispatch.
   - **When:** skills to load only for certain kinds of step (name the step ids or kinds).
   - **Never:** skills that look relevant but conflict with project rules.

   Start from the seed map below. Adjust it with what you know about each agent's step queue (`ASSIGNMENTS.md`). Before listing a skill, check that it exists with `ls ~/.claude/skills/<name>/SKILL.md`, and skim its SKILL.md. Also add a short "Conflicts" section: skill advice that contradicts `CLAUDE.md`, owner answers or RULE sections (for example, `.unwrap()` examples in the Tauri skills, or Apple-emulation advice against Q17). The project's rules always win.
2. **Give sub-agents the Skill tool.** Every sub-agent file in `.claude/agents/` has `tools: Read, Write, Edit, Bash, Grep, Glob`, so they can't load skills today. Add `Skill` to each `tools:` line, and add one line under "Every dispatch": "Load the skills `docs/orchestration/SKILLS.md` lists for you (Always), plus any named in the dispatch's `SKILLS` line, before writing code."
3. **Add a `SKILLS:` line to the dispatch template** (ORCHESTRATION §3), filled from SKILLS.md for each step.
4. **Log it:** a `DECISION` entry ("team skills guide adopted", link SKILLS.md) and a `NOTE` with the list of newly installed skills. Commit the docs and agent-file changes to `main` as `docs(orchestration): team skills guide`. Don't push.
5. **Resume agents already in flight** (P12.01, P09.01, P12.07b) with a short SendMessage pointing at their SKILLS.md section. Agents started from an old agent file won't have the Skill tool until they're re-dispatched. Note that in the log instead of re-dispatching just for this.

## Newly installed skills (2026-11-26, MIT-licensed, reviewed: docs and examples only, no scripts or hooks)
- **Tauri v2** (dchuk/claude-code-tauri-skills): `tauri-architecture`, `tauri-process-model`, `tauri-ipc`, `tauri-calling-rust`, `tauri-calling-frontend`, `tauri-frontend-events`, `tauri-capabilities`, `tauri-permissions`, `tauri-plugin-permissions`, `tauri-scope`, `tauri-runtime-authority`, `tauri-csp`, `tauri-http-headers`, `tauri-ecosystem-security`, `tauri-lifecycle-security`, `tauri-configuration`, `tauri-plugins`, `tauri-window-customization`, `tauri-testing`, `tauri-debugging`, `tauri-binary-size`, `tauri-updating-dependencies`, `tauri-code-signing`, `tauri-macos-distribution`, `tauri-windows-distribution`, `tauri-linux-packaging`, `tauri-pipeline-github`.
- **Tauri / TS toolchain** (nodnarbnitram/claude-code-extensions): `tauri-v2`, `typescript-v6`, `vitest-v4`, `vite-v8`.
- **Rust** (zhanghandong/rust-skills): `coding-guidelines`, `m05-type-driven`, `m06-error-handling`, `m07-concurrency`, `m10-performance`, `m13-domain-error`, `m15-anti-pattern`, `unsafe-checker`.

### Second batch (2026-11-26, owner request)
- **`impeccable`** (pbakaus/impeccable, Apache-2.0): frontend design, critique, audit and polish. Its launcher runs a platform binary (`scripts/impeccable`). If the binary is missing, it downloads one and verifies it against `engine-checksums.txt`.
- **Ponytail** (DietrichGebert/ponytail, MIT): `ponytail` (write minimal code, prefer the stdlib, platform features and existing deps over new ones), `ponytail-review`, `ponytail-audit`, `ponytail-debt`.
- **`security-audit`** (cloudflare/security-audit-skill, MIT): full codebase vulnerability audit. It writes reports to `~/security-audit-skill/<repo>/run-N` and ships Node validators.
- **Matt Pocock** (mattpocock/skills, MIT): `tdd`, `diagnosing-bugs`, `codebase-design`, `domain-modeling`, `improve-codebase-architecture`, `grill-with-docs`, `triage`, `implement`, `writing-for-agents`, plus `mp-code-review`. That last one is his `code-review`, renamed so it doesn't shadow Claude Code's built-in `/code-review`.

Add them to SKILLS.md like this:
- **All sub-agents, Always:** `ponytail`. Speed comes from less code: no new dependency or abstraction unless the step needs it. This matches the Hard rule on dependencies. **Rust and TS logic:** `tdd`, as the red-green-refactor loop, with `test-driven-development`/`tdd-guide` as backups. **Red gate or flaky test:** `diagnosing-bugs` before `systematic-debugging`. **Before reporting:** `ponytail-review` on your own diff.
- **core-storage, templates, scheduler, queues-search, interop-parity, sync:** `codebase-design` (deep modules behind the contracts) and `domain-modeling` (Anki terms: note, card, deck, preset, revlog). Keep names from `docs/contracts` and ANALYSIS, and never rename a contract type to suit the skill.
- **design-system, ui-study, ui-authoring:** `impeccable` Always, and run `/impeccable audit` plus `polish` on every UI step before reporting. Pair it with `frontend-design` and `taste-skill`.
- **sync, platform:** `security-audit` when a step touches auth, rate limits, custom protocols, the card iframe, CSP or capabilities. Scope the audit to the step's paths.
- **Master only:** `mp-code-review`, `ponytail-debt`, `ponytail-audit`, `improve-codebase-architecture`, `grill-with-docs`, `triage`, `writing-for-agents` (see the Skills section in `master.md`).

## Seed map (starting point; refine it)
| Agent | Always | When |
|---|---|---|
| all sub-agents | `test-driven-development`, `verification-before-completion` | `systematic-debugging` on a red gate; `coding-guidelines` + `m06-error-handling` for any Rust |
| core-storage | `m05-type-driven`, `m13-domain-error` | `sql-queries`, `m10-performance` (schema, collation, migrations, undo); `unsafe-checker` if FFI appears |
| templates | `m05-type-driven` | `m10-performance` (renderer, cloze); `tauri-csp` for rendering-API steps (card iframe, ADR-0006) |
| scheduler | `m05-type-driven` | `m10-performance` (FSRS optimizer and simulator); `red-green-proof` for parity bugs |
| queues-search | `m10-performance` | `sql-queries` (SQL writer, browser table, stats); `m05-type-driven` (search parser) |
| interop-parity | `m13-domain-error` | `test-scenarios` (parity harness); `m10-performance` (package reader and large imports) |
| platform | `tauri-v2`, `tauri-ipc`, `tauri-calling-rust` | `tauri-capabilities` / `tauri-permissions` / `tauri-scope` / `tauri-runtime-authority` / `tauri-csp` / `tauri-http-headers` (security, custom protocols); `tauri-window-customization` (menus, windows, vibrancy; see Q17); `tauri-frontend-events` + `m07-concurrency` (background jobs); `tauri-testing`, `tauri-debugging`; P16: signing, distribution, packaging, `tauri-binary-size`, `tauri-updating-dependencies` |
| design-system | `design-system`, `accessibility-compliance`, `accessible-animation` | `emil-design-eng`, `taste-skill`, `visual-design-foundations`, `design-system-patterns`, `web-component-design`; `typescript-v6`, `vitest-v4`, `vite-v8` for tooling; `react-best-practices`, `composition-patterns` |
| ui-study | `frontend-design`, `accessibility-compliance`, `accessible-animation`, `break-ui` | `interaction-design`, `micro-interaction`, `animate`, `react-view-transitions` (review flow and transitions); `react-best-practices`, `vitest-v4`, `webapp-testing`; `tauri-frontend-events` for WIRE- steps |
| ui-authoring | `frontend-design`, `accessibility-compliance`, `break-ui` | `responsive-design`, `web-component-design`, `interaction-design`; `react-best-practices`, `composition-patterns`, `vitest-v4`, `webapp-testing`; `tauri-frontend-events` for WIRE- steps |
| sync | `m07-concurrency`, `m13-domain-error` | `senior-backend`, `sql-queries` (account DB, P13.02b Postgres); `senior-security`, `security-pen-testing`, `threat-detection` (auth, rate limits, P13.08 proxy trust) |

## Known conflicts to record in SKILLS.md
- Tauri skill examples use `.unwrap()` and `webview.eval(...)`. Hard rules forbid `unwrap()` in non-test code, and card HTML/JS runs only in the sandboxed iframe (ADR-0006).
- Apple-design skills (`apple-hig`, `liquid-glass`) are reference only. Q17: no strict Apple emulation, no macOS private APIs, no SF Pro / SF Symbols.
- The fuzz `rand` version disagrees: `CLAUDE.md` says `=0.9.4`, `.claude/agents/scheduler.md` says `0.10`. Check `Cargo.lock`, fix the wrong file, and log a `DECISION`.
- `impeccable` reads and writes its own `PRODUCT.md`, `DESIGN.md` and project config, and can install a design-detector hook. Our design source is `docs/DESIGN_SYSTEM.md` (tokens only, no raw hex/px). Point it there. Agents must not create a second DESIGN.md, run `/impeccable hooks on` or `doctor` repairs, or edit `.claude/settings*`. The owner decides on hooks.
- `security-audit` and `impeccable` live-browser commands are authorised only on this repo. Audit reports stay outside the repo (the default), and findings are copied into reports and RISKS without secrets.
- `improve-codebase-architecture`, `grill-with-docs`, `triage` and `implement` assume a human answering questions or GitHub issues. In this project, the master answers from the docs, findings become steps or CCRs, and there are no GitHub issues and no pushes.
- `ponytail` versus parity: "minimal code" never means dropping an Anki RULE behaviour, a test, i18n or accessibility.
- The global new-project protocol (`office-hours`, `design-consultation`, `autoplan`) doesn't apply. The project already has its plan and design docs.
