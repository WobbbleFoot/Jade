# Pre-approved decisions while the owner is away

**Owner, to the master, 2026-11-30T18:47Z, verbatim:** "Owner will be gone for about 5-8 hours let everyone know. Whatever changes that need my approval do come I pre approve of it and log what i preapproved of so when i come back i can see"

So the window is from 2026-11-30T18:47Z for about 5 to 8 hours, until wobbblefoot is back.

## How the master uses it
- A decision that would normally wait for the owner is taken on the recommended option, and written below **in the same turn**: what was decided, by whom it was asked, the options that existed, why this one, and how to undo it.
- Each entry is also a `DECISION` line in `LOG.md` marked `pre-approved`.
- The master still prefers the choice that is easiest to reverse, and holds anything that can wait at no cost until the owner is back.
- **Not covered, and not done by anyone while the owner is away:** publishing a release or tag, deploying a public server, touching signing keys or secrets, force-pushing or rewriting history, deleting branches or worktrees wholesale, renaming the product, spending money, anything legal, and changing any session's permission settings. None of these is planned. If one comes up, it waits.
- The pre-approval was given to the master. For apple-designer and the security researcher it is a relay: each decides in its own session what it accepts, and anything they take under it is listed here too when they tell the master.

## Entries
### 1. The new master took over the main checkout and pushed BATCH-22 (2026-11-30T19:16Z)
- **What:** master `project-hercules-a7` pushed the merge `5a1247a8` (BATCH-22: JOBID-EXPORT, LEARN-FETCH-LIMIT, APKG-MTIME-PARITY) and the CI retry commit `4b045487` to `main`, updated `metrics.json` and wrote the log. The previous master had made both commits and had asked the new one to stay out of the main checkout until its own push.
- **Who asked:** nobody. The previous master (listed as `fix-latex-sandbox-bypass`, now a background session) is stuck. Its last command, of 19:05:58Z, includes `rm -rf` clean-ups, and your auto-mode rule holds `rm -rf` outside session-created paths for your confirmation. It never ran, so nothing was pushed or logged.
- **Options:** (A) wait for you, with the merge unpushed and the log frozen for the whole absence; (B) push, update metrics and log, and leave the deletions alone. Chosen: B.
- **Why:** the merge was already made and fully checked (PR #26 CI green on `c6492eff`, picture check 417 passed, noreply author, clean tree). Waiting would have stopped all work. B deletes nothing.
- **Undo:** `git revert -m 1 5a1247a8` and `git revert 4b045487` on `main`.
- **For you when you are back:** that session still shows its prompt. Deny it or close the session. If you approve it, it deletes the BATCH-22 temp folder and three `target/` folders (harmless), then appends four stale log entries, commits and pushes.

### 2. Session plan of master project-hercules-a7 (2026-11-30T19:16Z)
- **What:** the session plan (LOG `PLAN` entry of 19:16Z) goes ahead without your approval.
- **Who asked:** the plan-first rule, which wants your approval once per master session.
- **Options:** (A) wait for you; (B) proceed, keeping to plans you or the previous master already approved and to reversible steps. Chosen: B.
- **Why:** the handoff written at your request says to log the plan and proceed. The plan restarts interrupted work and continues the order of `plans/QUEUE.md`.
- **Undo:** tell the master to stop. Each merge is one `git revert -m 1`. Agents' work stays on their branches.

### 3. A security decision (2026-11-30T19:32Z; private until fixed)
- **What, who asked, options, why, undo:** written in `.claude/tmp/SECURITY/PREAPPROVED-private.md` on this machine. In short: the security researcher reported a finding at 19:27Z and asked for holds on some dispatches and merges; the master applied them at once and started a fix plan. Holding costs nothing and is undone by lifting it. The text stays out of this public repository until the fix has landed.

### 4. One existing test changes under A-STREAK-ORPHANS (2026-11-30T19:32Z)
- **What:** in step STREAK-JOIN the test `orphan_revlog_rows_count_but_deleted_deck_cards_take_their_days` becomes `orphan_rows_never_count`: its assertion that orphan review rows count toward the streak flips from 2 to 0.
- **Who asked:** the queues-search plan for STREAK-JOIN.
- **Options:** (A) wait for you; (B) approve it under your answer A-STREAK-ORPHANS ("does not count review rows whose cards no longer exist"), listed before and after in the report. Chosen: B.
- **Why:** the test pins exactly the behaviour your answer overruled. No other assertion changes. The previous master handled the four right-to-left chart tests the same way under A-RTL-CHARTS.
- **Undo:** revert the step.

## Held for you (not decided, not done)
- **Clean-up deletions after BATCH-22:** `target/` in the worktrees of the three merged agents (`agent-a9f29cd07e4cc7d8b`, `agent-ac4b820f61d5c2596`, `agent-a1b8c5069116e09ec`) and `Cache/tmp/BATCH-22-g6*` on the stick. Your `rm -rf` rule asks for confirmation, and disk is not short (/home 71 %, stick 66 %).
- **One security question for you** in `.claude/tmp/SECURITY/PREAPPROVED-private.md`. It decides when the security fix may be pushed, so please read it first.
- **The previous master's background session** (`fix-latex-sandbox-bypass`): deny its pending prompt or close it (entry 1).
