# How Jade was built

Jade was written by a team of AI agents, led by a master agent, for its owner. These files hold the rules they work by:

- `ORCHESTRATION.md`: how the master plans, reviews and merges
- `SUBAGENT_PROTOCOL.md`: how a sub-agent does one step and reports it
- `ASSIGNMENTS.md`: who owns which part, and what depends on what
- `SKILLS.md`: which skills each agent loads
- `metrics.json`: the numbers the gates in `tools/gates` compare with

The daily record (log, board, plans, reports, notes, handoffs) is kept in a private repository. Other files in this repository may still name it.
