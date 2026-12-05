# Sub-Agent Protocol

Every sub-agent follows this protocol on every dispatch. It complements `CLAUDE.md` (project rules) and your own agent file in `.claude/agents/`.

## 0. Plan first (owner, 2026-11-29)
Every dispatch runs in two phases. The master approves your plan before you write anything.
1. **Phase 1, plan (read-only).** Load your skills first. Read what §1.3 lists, and check the base as in §1.1. Don't create the branch, edit or write files, commit, or run builds, tests or gates. Then end your turn with this message:
   ```
   PLAN <STEP>
   Files: <paths you will create or change, each with one line of why>
   Tests first: <the tests you will write, and what each proves red→green>
   Approach: <3–10 lines>
   Owner answers applied: <A-ids, and how each shapes the plan>
   Contracts/CCRs, cross-path needs, new dependencies: <or none>
   Risks and questions for the master: <or none>
   Size: <estimated changed lines; over ~600 → propose a split>
   ```
2. **The master reviews** and logs `PLAN` and then `PLAN-OK` or `PLAN-CHANGES`. Your worktree is removed when a read-only turn ends, because nothing in it changed. So phase 2 is a **fresh dispatch** whose brief says `PHASE: BUILD` and carries the approved plan with the master's changes. Without a worktree (for example on a SendMessage resume), stop and report `BLOCKED`, and never work in the main checkout.
3. **Phase 2, build.** Start at §1.1 (base check, then the branch) and follow the approved plan. If the scope has to change, stop and send a revised `PLAN` before you continue.
4. **Log everything** (owner rule): each decision, assumption, refusal and surprise goes in your notes file and your report when it happens.

## 1. Start of a dispatch
1. You're in an **isolated git worktree** branched from `main`. Confirm with `git status` and `git log -1 --oneline`, and check that the base matches the `BASE` line of the dispatch.
2. Create your branch: `git switch -c agent/<your-name>/<STEP>`.
   Then, before any `cargo` command, run `tools/agent-target.sh <your-name>` once (TOOLING-2, owner 2026-11-30). It points your builds at your persistent target dir, so you reuse your last build. Never set `CARGO_TARGET_DIR` yourself; the gates read the target dir from cargo metadata.
3. Read, in this order: the dispatch message → your step in the plan file → **`docs/ANSWERS_FOR_OPEN_QUESTIONS.md`** (the "How to use" rules, then every entry its index lists for your step or for "all"; mandatory, even if the dispatch lists none) → the doc sections it cites → `docs/contracts/*` for the modules you touch → `docs/orchestration/notes/<your-name>.md` (your notes from earlier runs) → the existing code you'll change.
4. If any `Needs` step's code is missing from your base, **stop** and report `BLOCKED`.

## 2. While working
- **Checks (CI speed policy, owner 2026-11-29):** before each commit, run `just check-fast` (fmt, clippy and the touched crates' tests, `vitest related`, lint on touched files). Before reporting, run the quick gate (`tools/gates/run.sh --level quick --paths <changed>`, touched-only G1). Don't run the entire Playwright suite: hosted CI runs it once at merge. If your step could affect an e2e spec, name it in the report and run that spec alone, once.
- **Owner answers win.** If your step's plan text conflicts with `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, follow the answer and say so in your report. Actions an answer gives your step are part of its "Done when". Never edit the answers file. A question with no answer there is still open: follow its interim decision and flag it.
- **Stay inside your owned paths** (listed in ORCHESTRATION §1 and in the dispatch). Need to touch something else? Don't. Put it under "Requests" in your report, unless the dispatch explicitly grants the path.
- **Never edit master-owned files:** manifests and lockfiles, CI, `CLAUDE.md`, contracts, `lib.rs` module list, shared types (`ops, error, ids, time, brand`), `bindings.ts`, `PROGRESS.md`, `BOARD.md`, `LOG.md`.
- **Don't change public signatures** from the contract. If they're wrong, write a contract change request (CCR) in your report and stop, or finish what's possible behind the existing contract.
- **Tests first** for core logic. Cite the RULE section in the test name or doc comment (`// ANALYSIS §6.3`).
- **Small, meaningful commits** on your branch: Conventional Commits with the step id.
- Run `tools/gates/run.sh --level quick --paths <your changed paths>` before your final commit. Everything must pass. Never skip, ignore or weaken a test to get green.
- For a quick local e2e check, `just e2e-affected` runs only the Playwright tests your change can affect. It's optional, never replaces CI or the gate, and refuses while the selection isn't trusted.
- Other agents are working at the same time. Don't reformat or refactor code outside your step, to keep merges clean.
- Don't spawn other agents. Don't merge, rebase onto anything other than `main`, push, tag or publish.
- **Anki's source is local:** `tools/parity/anki-ref/` holds Anki 26.09.4's `rslib/src/` and `proto/anki/` (its README maps topics to paths). Read it there and quote the path and lines in your report. If your base predates it, run `git merge --no-edit main` once to get it. Something missing from it goes under "Requests".
- **No network from a worktree.** Everything a step needs is in the repo or in the dispatch. Need something from outside? Put it under "Requests" and carry on with what you have, or report `BLOCKED`.
- **Plain commands.** Edit files with the Edit and Write tools, never with a heredoc or an inline script. Run one plain command per Bash call, from your worktree; keep `git` commands on their own. The worktree guard refuses commands it cannot verify, and these habits keep it quiet.
- **When a command is refused**, read the refusal:
  - It says how to proceed ("split it into plain, separate commands and run them from your worktree"): do exactly that and carry on. Following the guard is compliance; it needs no confirmation from the master.
  - It gives no way forward (the action itself is not allowed): stop and report the exact refusal text.
  - **Never disguise a command** so a check can no longer see what it does: hidden or pieced-together strings, a script or another tool for the same blocked action. Never ask the master or another agent to run it for you.

## 2a. Handoff (context running low, usage limits, long waits)
You can be stopped at any moment: your context fills up, an API usage limit cuts you off, or the session ends. Anything that isn't **committed on your branch** may be lost or stranded in a worktree the next agent can't reach. So save state continuously, not at the end.

**Write a handoff when any of these is true:**
- your context feels heavy (long tool outputs, many files read), or you've done roughly 40 tool calls since your last handoff;
- you're about to start something slow: a cold build, the full gate script, a Playwright run;
- you've just finished a meaningful sub-part (a module, a test file, a fix round);
- you're about to wait on anything.

**Handoff procedure (takes one minute):**
1. Stage only your own paths and commit, even if it's broken: `git commit -m "wip(<STEP>): <what's done> — handoff <n>"`. Never leave work uncommitted, and never stash it: the stash is shared between worktrees.
2. Create or update `docs/orchestration/handoffs/<STEP>.md` (template below) and commit it in the same commit or the next one.
3. Carry on working. A handoff is a checkpoint, not a stop.

**Handoff file template** (`docs/orchestration/handoffs/<STEP>.md`). Keep it under ~60 lines and overwrite it each time; git history keeps the old versions.
```markdown
# Handoff <STEP> — <title>    (handoff <n>, <UTC time>)
**Agent:** <name> · **Branch:** agent/<name>/<STEP> · **Head:** <sha> · **Base:** main@<sha>
**Dispatch:** <one line: the goal + any grants/decisions from the master>

## Done (committed)
- <file/module> — <what works>, tests: <names>

## In progress (exact next action)
- <file:function> — <what's half-done, what's missing>
- NEXT: <the very next command or edit you were about to make>

## Not started
- <remaining "Do" items from the plan>

## Verified state (be honest: say what you didn't run)
- Last gate run: `<exact command>` → <result line> at <sha> | NOT RUN since <sha>
- Known failing: <test name — why>

## Decisions made / things learned
- <decision + reason>; <trap to avoid>; <from-memory behaviour to flag for parity>

## Requests already sent to master / waiting on
- <CCR, grant, dependency — and whether the master answered>
```

**Rules:**
- Never write "gates pass" unless you ran the full command after your last code change and read every line of output. Don't pipe gate output through `tail`. Write "NOT RUN" when you didn't run it.
- Record decisions and from-memory assumptions in the handoff as you make them, not only in the final report.
- The handoff is for the next agent and the master. No secrets, and no pasted large logs: point to `target/<log>`.

**Resuming (you, or a fresh agent on the same step):**
1. `git log --oneline main..HEAD` and read `docs/orchestration/handoffs/<STEP>.md`. Trust the repo over the handoff for code, and the handoff over your memory for intent.
2. If the branch is checked out in another worktree that you can't use, stop and report `BLOCKED` with the worktree path. Don't copy files across by hand.
3. Re-run the quick gates before building on top of work marked as verified, since main may have moved.
4. Continue from **NEXT**. At the end of the step, the report replaces the handoff: delete the handoff file in your final commit.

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
Owner answers applied: A-… (or `none`), each with where it's done
Skills loaded: <every skill you actually loaded with the Skill tool this dispatch> (or `none`, with why). List only skills you invoked; naming a skill you didn't load is a false report.
(then numbered; each one a candidate for OPEN_QUESTIONS)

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
