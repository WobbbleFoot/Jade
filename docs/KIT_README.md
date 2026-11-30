# Project Hercules — build kit for Claude Code

A research study of how Anki works internally, plus a modular, step-by-step build plan that Claude Code can execute to produce **Jade** (internal name Athena): a Tauri 2 desktop spaced-repetition app with Anki-identical scheduling, `.apkg` compatibility, its own sync server and an Apple-grade UI.

## What's inside

| File | What it is |
|---|---|
| `docs/ANKI_ANALYSIS.md` | **The study.** Anki's internals verified against its source (v26.09.4): storage schema, card state machine, SM-2 and FSRS-6 formulas, fuzz, queue building, templates, cloze, search, import/export formats, legal constraints, and the 30 most common clone mistakes. |
| `docs/ARCHITECTURE.md` | Stack, repo layout, 10 architecture decisions, IPC contract, card sandbox security, performance budgets, parity-testing strategy. |
| `docs/DESIGN_SYSTEM.md` | The UI/UX spec: tokens (colour, type, spacing, materials, motion), components, every screen, platform adaptation, accessibility, voice, and a definition-of-done checklist. |
| `docs/SYNC_PROTOCOL.md` | Our own sync protocol and self-hostable server. |
| `CLAUDE.md` | Rules and workflow every agent follows. Goes in the repo root. |
| `.claude/agents/master.md` | **The master agent**: senior engineer, dispatcher, logger, safety officer, reviewer, integrator. |
| `.claude/agents/*.md` (10) | **The sub-agents**: `core-storage`, `templates`, `scheduler`, `queues-search`, `interop-parity`, `platform`, `design-system`, `ui-study`, `ui-authoring`, `sync`. Each runs in the background in its own git worktree. |
| `.claude/settings.json` | Permission allowlist so background agents don't stall on routine commands (cargo, pnpm, git commits). Pushing, tagging and releases are denied. |
| `docs/orchestration/ORCHESTRATION.md` | How the team works: roles, ownership map, step lifecycle, dispatch template, contracts, safety gates G0–G8, review checklist, log format, checkpoints, red flags, escalation. |
| `docs/orchestration/SUBAGENT_PROTOCOL.md` | What every sub-agent does on each dispatch, and the report template. |
| `docs/orchestration/ASSIGNMENTS.md` | All 134 steps with owner, dependencies, depth and the critical path. |
| `docs/orchestration/{LOG,BOARD,RISKS}.md`, `notes/`, `reports/`, `checkpoints/` | The master's log, kanban board, risk register, agents' hand-off notes, step reports and health checkpoints. |
| `prompts/00_KICKOFF.md` | How to start the team. |
| `prompts/phase-*.md` | 18 phases (some files hold two), 134 small steps. Each one lists what to read, what to do, the tests, a "Done when" gate and the commit message. |

## How to use it

1. Copy the kit into an empty folder that will become the repo, keeping the structure.
2. Run `claude --agent master` there (or open Claude Code and paste Option B from `prompts/00_KICKOFF.md`).
3. **Wave 0 (master alone):** the master builds the foundations, the core API contracts, the mock backend for UI work and the safety gate suite (P00.01–P00.08, P01.01).
4. **Operating loop:** the master dispatches every step whose dependencies are merged to its owning sub-agent, up to 10 at once. Each agent works in its own worktree and reports back. The master logs the report, runs the gates, reviews the diff, merges into `main` and dispatches what's newly unblocked. A health checkpoint runs every 8 merges.
5. You manage the master: ask for `status`, cap concurrency (`max 4 agents`), and answer its escalations (naming, legal, irreversible actions, big contract changes).

## Decisions already made (change them before P00.01 if you disagree)

- **App name "Jade" (renamed from "Athena" on 2026-11-30; Athena stays the internal name), project name "Project Hercules".** The app name lives in one constant (`APP_NAME`), so it can still be changed with one edit. "Athena" is a widely used name, so run a trademark and domain check before the public launch (step P16.01 makes the master escalate this to you).
- **License AGPL-3.0-or-later**, matching Anki. This also lets Claude Code consult Anki's source when the spec is ambiguous. For a different license, change ADR-0009 and the CLAUDE.md rule so the build stays strictly clean-room.
- **FSRS-6 via the `fsrs` crate pinned to 6.6.2**, the same version Anki 26.09.4 uses, so memory states match.
- **New collections default to FSRS on.** Presets imported from Anki keep their own settings.
- **Own sync server.** Using AnkiWeb from third-party apps is prohibited by its terms.
- **No SF Pro or SF Symbols.** Apple licenses them for Apple-platform apps only. The app uses the system font on macOS and bundled Inter elsewhere, with Lucide icons.

## Phase map

| Phase | Steps | Result |
|---|---|---|
| 00 Foundations | 8 | Monorepo, tooling, CI, typed IPC, contracts, mock IPC, safety gates |
| 01 Core storage | 11 | Schema-18-mirror DB, models, undo, CLI |
| 02 Notes & templates | 9 | Templates, cloze, card generation, rendering |
| 03 Scheduler (SM-2) | 8 | Timing, states, steps, fuzz, answering |
| 04 FSRS | 5 | FSRS-6, optimizer, retrievability, easy days |
| 05 Queues | 7 | v3 queue builder, session engine, parity harness |
| 06 Search, browser, stats | 5 | Search→SQL, browser backend, stats |
| 07–08 Media, import/export | 9 | Media rules, `.apkg`/`.colpkg`/CSV, backups |
| 09–10 Shell & design system | 15 | Secure shell, windows, full component library |
| 11 Screens | 19 | Every everyday screen |
| 12 Advanced | 11 | Filtered decks, image occlusion, LaTeX, TTS, tools |
| 13 Sync | 8 | Server, client, deployment |
| 14–15 Extensibility & hardening | 10 | Plugins, themes, performance, security, a11y, i18n |
| 16–17 Release & mobile | 9 | Signing, auto-update, website, launch, mobile |
