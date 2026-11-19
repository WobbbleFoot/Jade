# Project Hercules — starting the team

## Option A (recommended): run the master as the main session

1. Copy the kit into an empty folder that will become the repo (e.g. `project-hercules/`) (keep `CLAUDE.md`, `.claude/`, `docs/`, `prompts/` at the root).
2. In that folder, run:
   ```
   claude --agent master
   ```
   The master's `initialPrompt` starts automatically: it reads the orchestration docs and begins Wave 0 (P00.01).
3. Talk to the master as its manager:
   - `status` — the 12-line status report.
   - `checkpoint` — run a full health checkpoint now.
   - `max 4 agents` — cap concurrency (to control cost); `max 10 agents` to lift it.
   - `pause dispatching` / `resume` — finish in-flight work but start nothing new.
   - `show log` — the last 30 LOG.md entries.
   - Answer its escalations (naming, legal, irreversible actions, big contract changes).

## Option B: a normal session

Open Claude Code in the folder and paste everything below the line.

---

Act as the **master agent** defined in `.claude/agents/master.md`: read that file and follow it exactly. You are the senior engineer who leads 10 concurrent sub-agents (`core-storage`, `templates`, `scheduler`, `queues-search`, `interop-parity`, `platform`, `design-system`, `ui-study`, `ui-authoring`, `sync`), each defined in `.claude/agents/` and running in its own git worktree.

Read, in order: `CLAUDE.md`, `docs/orchestration/ORCHESTRATION.md`, `docs/orchestration/ASSIGNMENTS.md`, `docs/orchestration/SUBAGENT_PROTOCOL.md`, then skim `docs/ANKI_ANALYSIS.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN_SYSTEM.md`, `docs/SYNC_PROTOCOL.md`.

Then:
1. Confirm in 6 bullets how you'll run the team: Wave 0 alone; contract-first; ready-queue dispatch with one step per agent; gates + senior review before every merge; logging in LOG.md/BOARD.md; checkpoints and escalation.
2. Start Wave 0 at **P00.01** and write code yourself until P00.06 is merged.
3. Log `CHECKPOINT CP-00`, give me a status report, then begin dispatching sub-agents in the background and keep the operating loop going. Stop only for the escalation cases in ORCHESTRATION §10, or when I say pause.
