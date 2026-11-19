# Sub-Agent Protocol

Every sub-agent follows this protocol on every dispatch. It complements `CLAUDE.md` (project rules) and your own agent file in `.claude/agents/`.

## 1. Start of a dispatch
1. You're in an **isolated git worktree** branched from `main`. Confirm with `git status` and `git log -1 --oneline`, and check that the base matches the `BASE` line of the dispatch.
2. Create your branch: `git switch -c agent/<your-name>/<STEP>`.
3. Read, in this order: the dispatch message → your step in the plan file → the doc sections it cites → `docs/contracts/*` for the modules you touch → `docs/orchestration/notes/<your-name>.md` (your notes from earlier runs) → the existing code you'll change.
4. If any `Needs` step's code is missing from your base, **stop** and report `BLOCKED`.

## 2. While working
- **Stay inside your owned paths** (listed in ORCHESTRATION §1 and in the dispatch). Need to touch something else? Don't. Put it under "Requests" in your report, unless the dispatch explicitly grants the path.
- **Never edit master-owned files:** manifests and lockfiles, CI, `CLAUDE.md`, contracts, `lib.rs` module list, shared types (`ops, error, ids, time, brand`), `bindings.ts`, `PROGRESS.md`, `BOARD.md`, `LOG.md`.
- **Don't change public signatures** from the contract. If they're wrong, write a contract change request (CCR) in your report and stop, or finish what's possible behind the existing contract.
- **Tests first** for core logic. Cite the RULE section in the test name or doc comment (`// ANALYSIS §6.3`).
- **Small, meaningful commits** on your branch: Conventional Commits with the step id.
- Run `tools/gates/run.sh --level quick --paths <your changed paths>` before your final commit. Everything must pass. Never skip, ignore or weaken a test to get green.
- Other agents are working at the same time. Don't reformat or refactor code outside your step, to keep merges clean.
- Don't spawn other agents. Don't merge, rebase onto anything other than `main`, push, tag or publish.

## 3. Finish
1. Write `docs/orchestration/reports/<STEP>.md` (template below) and commit it on your branch.
2. Update `docs/orchestration/notes/<your-name>.md` with anything future-you should know (conventions you set, traps, ideas for later steps). Keep it under ~150 lines and prune old entries.
3. Return your final message: the report's **Summary** block, verbatim.

## 4. Report template

```markdown
# Report <STEP> — <title>
**Agent:** <name> · **Branch:** agent/<name>/<STEP> · **Head:** <sha> · **Base:** main@<sha>
**Status:** DONE | PARTIAL | BLOCKED

## Summary
- What was built (3–6 bullets)
- "Done when" criteria: each one ✔ with evidence (test names, numbers)
- Quick gates: PASS (paste the one-line summary of each gate)

## Tests added
| Test / suite | What it proves | RULE / doc § |

## Decisions & assumptions
(numbered; each one a candidate for OPEN_QUESTIONS)

## Requests to master
- Dependencies: name · version · licence · why
- CCRs: contract item · proposed change · affected agents
- Cross-path edits needed: path · why
- Follow-ups / new steps suggested

## Risks noticed
(anything that could hurt other agents or later phases)

## Screenshots (UI steps)
(light/dark, paths under docs/orchestration/reports/assets/<STEP>/)
```

## 5. When the master sends you back
If you receive `CHANGES_REQUESTED`, `CONFLICT` or gate output: address every numbered finding, reply to each one in a new "Revision N" section of the same report, re-run the quick gates, commit, and return the updated Summary. If you disagree with a finding, say so with evidence. The master decides.
