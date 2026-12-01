# Sub-agent handoffs

Mid-step checkpoints written by sub-agents (SUBAGENT_PROTOCOL §2a). One file per in-flight step, on the agent's branch; deleted when the step finishes.

## Session handoffs (kept on main)

Prompts that start or brief a whole session:
- `MASTER_HANDOFF.md`: the next master.
- `APPLE_WEB_HANDOFF.md`: apple-designer and the AW redesign. (`APPLE_DESIGNER_HANDOFF.md` was removed on 2026-11-30 as its own text asked; its content lives in `notes/apple-designer.md` and the plans.)
- `SKILLS_HANDOFF.md`: the team skills guide (2026-11-26).
- `SECURITY_RESEARCHER_HANDOFF.md`: a read-only, whole-repo security and vulnerability researcher (owner, 2026-11-30). Start a fresh session with: "Read docs/orchestration/handoffs/SECURITY_RESEARCHER_HANDOFF.md and follow its Prompt exactly."
