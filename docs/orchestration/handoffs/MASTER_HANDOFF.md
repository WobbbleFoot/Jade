# Master handoff: wave 3 in progress (refreshed 2026-11-28T22:03Z, real clock)

You are the master (or its successor after a compaction). Address the owner as **wobbblefoot** (LOVE-1).

**Clock:** LOG entries before 2026-11-28T20:06Z carry timestamps about 3.5 days ahead of the real clock (see the `clock` RISK). Everything after it uses `date -u`. Always read the clock; never estimate a time.

**Compaction limit (owner):** one compaction allowed; before a second, hand off to a fresh master (ORCHESTRATION §12). This session has not been compacted yet as of this refresh.

Read, in order: this file → the LOG from the `resume` NOTE of 2026-11-28T20:06Z on → ORCHESTRATION §12 → `notes/wave3-dispatch.md` → `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (new: A-NEXTPOS-IMPORT, A-ANKI-REF).

## State (2026-11-28T22:03Z)
- **Progress:** 138/155. main = BATCH-4 merge e90e46b + docs/tooling commits (local main is ~20 commits ahead of origin/main; they are all inside PR #2 and go up with its merge).
- **PR #2 = `master/BATCH-5` @ 0a8e74a** (built in `.claude/integ`): SCHEMA11-USN, P15.01b (+ `browser_search_page` registered, public API accepted, mock base default), PER-COMMAND-CAPS, A11Y-FOLLOWUPS, P15.05a-2, P15.05a-3, P18.05a, IO-MAC-SPACE, NEXTPOS-PARITY, Anki reference source + A-ANKI-REF rules. Local G0 + G5 PASS. Hosted CI run 46192039040: ubuntu ✓ deny ✓ bindings ✓; **windows ✗** 1/492 e2e (`keyboard.flows.spec.ts:53`, light: focus lost from the "Menu" button at cold start); macOS + safety gates were still running. **Local G6 has NOT run** (stopped: machine overloaded).
- **main CI** (run 46189974799, BATCH-4 merge): all green except windows ✗ 1/480 e2e (`keyboard.flows.spec.ts:143` sync sheet: focus on `<body>` after close, R16). Rerun of the failed job queued.
- **Approved, waiting for the next batch (BATCH-6):** P18.06 (design-system, b0a62bd on f2537ee; tick at merge), DBCHECK-PARITY (core-storage, 50476bb).
- **In flight (agent ids for SendMessage):**
  - ui-study **P18.05b1** r1 `a2cc606bc02a18313` (branch agent/ui-study/P18.05b1, base 852f650; told to merge 0a8e74a once; fixing A-P05.05 estimate on the Workload tile, re-running quick gate + axe).
  - ui-authoring **P15.05b** `a3c10447a2d247a00` (base 852f650; told to merge 0a8e74a once).
  - design-system **PALETTE-OPENER** `a46b8afa7e9b39282` (base 0a8e74a; R16) with add-on **FOCUS-COLD-START** (the PR #2 Windows failure).
- **Idle, no ready step:** templates, scheduler, queues-search, platform, sync, interop-parity, core-storage.

## Next actions (in order)
1. **PR #2:** when run 46192039040 finishes, `gh run rerun 46192039040 --failed`. The Windows failure is a cold-start focus race (not caused by a BATCH-5 change as far as known); if the rerun is green, merge may proceed with R17 logged; if it fails again on the same test, wait for FOCUS-COLD-START.
2. **Local G6 for BATCH-5** on a quiet machine (load < ~12, no agent building): in `.claude/integ`, `PW_PORT=5391 TMPDIR=$PWD/.claude/tmp tools/gates/run.sh --level merge --only G6 --paths "app"` WITHOUT `PW_VISUAL` first; view every new/changed screenshot (expected: insights-dashboard gallery baselines, P15.05a-2's 6, wording changes); then `PW_VISUAL=1` only for intended ones, commit baselines on integ, push.
3. **Merge PR #2** `--no-ff` into main, push, raise `metrics.json` test baseline from the PR's CI counts, mark OPEN_QUESTIONS DATA-KILL-IMPORT "answered → A-NEXTPOS-IMPORT", R12 → watching (close after 5 green macOS runs), delete `.claude/integ/target` and merged agents' `target/`.
4. **CP-05 checkpoint** right after (overdue since 57/134, R15): checkpoint-level gates on a quiet machine, `metrics.json`, `checkpoints/CP-05.md`, ponytail-debt + improve-codebase-architecture, security-audit (whole repo). The owner was asked whether agents pause for it; no answer yet → default: no NEW dispatches while it runs, running agents finish.
5. **BATCH-6:** P18.06, DBCHECK-PARITY, then P18.05b1, P15.05b, PALETTE-OPENER (+FOCUS-COLD-START) as approved. Cut agent bases only from a commit whose G0 passed.
6. **PREACT-MERGE** (A-PREACT-PROOF) after BATCH-6: merge main into `agent/research/SIZE-2-preact`, keep observeResize, re-lock G7 +10 %.
7. **Queue:** P18.05b2 (Card Map), P18.05c (Card Detail + flows + wire onOpenBrowser/onOpenCharts in the frame), P18.07, P18.11 (default-off toggle; must land before P18.09 and any release), P18.08, P18.09 · P15.05c (RTL pass), WIRE-P15.01b, FRAME-STRINGS (host passes 3 labels into the card frame) · overlay focus audit (design-system, with P15.06).

## Open owner items
- **Asked, unanswered:** run CP-05 before any further dispatch after BATCH-5, or alongside the Insights steps?
- **OPEN_QUESTIONS, owner may veto:** DBCHECK-PARITY's four remaining differences from Anki's Check Database (master recommends: match Anki on the empty `nextPos` case and on never deleting cloze cards by ordinal; keep Athena's safer original-deck repair). Insights Dashboard never-drop columns (interim decision).
- **Manual checks for wobbblefoot:** `just dev` — Space and 1–4 on a card; open each window, no "not allowed" in the console. Screen-reader pass with `docs/A11Y_WALKTHROUGH.md` (P15.04b closes P15.04, which gates P15.06 → P16.06 → P16.07). Real-keychain sign-in. SETTINGS-PERSIST leftovers.
- **Coming:** code-signing certificates for P16.03.

## Risks to keep in view (RISKS.md)
R12 lost Space after palette (fix in PR #2, watching) · R13 guard evasion (mitigated, A-ANKI-REF) · R14 test ratchet baseline (fixed; update at every batch) · R15 checkpoint debt · R16 focus → `<body>` after a palette-opened sheet closes · R17 (log it) focus lost from the Menu button at cold start on Windows.

## Lessons from this session
- Never run local G6 while agents build (load 29, 2 GB free). Hosted CI covers the rest.
- A base handed to agents must include every integration fix (tsc on it first).
- Review each owner answer against the code, not the agent's summary of it (A-P05.05 was applied backwards).
- Agents' scratch files live in their own worktree; refused commands: follow the refusal's instruction, never disguise.
- CI uploads Playwright traces on failure (`gh run download <run> -n playwright-failures-<OS>`).

## CI (owner decisions)
- **Repo is PUBLIC (owner, 2026-12-02).** CI runs only on GitHub-hosted runners (free). The laptop runner was removed; never attach a self-hosted runner again.
- Merge gates run in CI on a PR from the integration branch; the master runs G6 visual locally only.
- Commits use 178921203+WobbbleFoot@users.noreply.github.com.

## Owner policies you must apply (all in LOG as DECISION; most are in ORCHESTRATION §12 or memory)
- **LOVE-1 (owner, 2026-12-02):** address the owner as **wobbblefoot**.
- **Agents:**
  - Run all 10 sub-agents concurrently, fresh agents only.
  - Effort: **medium** for all ten sub-agents (owner, 2026-12-01).
- **Load:** this is an 8-core T480 with 15 GB of RAM. Wave 2 hit load 35–50 and out-of-memory, which made G6 fail at the dev-server warm-up. Don't dispatch while a G6 merge gate runs, and merge before you build (owner merge-priority rule).
- **Skills, verified:**
  - Every dispatch starts with "Your first tool calls are Skill(...)", with 2–3 skills.
  - Grep the transcript before accepting a report: `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/<session>/subagents/agent-<id>.jsonl`.
- **Commits:** every commit ends with `Co-Authored-By: Claude <noreply@anthropic.com>`. This repo only.
- **Pushing:** main may be pushed. Never push tags or releases. The repo is public (the owner overwrote A-Q1: GPL or better, non-commercial forever). Stage named files only, never `git add -A docs`: that once swept owner answers into a master commit.
- **Testing:** keep MCP-based testing minimal.
- **Anki compatibility, always both ways:** .apkg import, and Athena decks export to .apkg that real Anki imports. G2 checks this automatically. Any regression is a merge blocker.
- **Deck stats lifecycle:**
  - Stats exist from deck creation.
  - Whole-deck delete removes the revlog, with a warning.
  - Card/note delete removes that card's revlog with no warning.
  - Undoable.
- **Design:** DESIGN_SYSTEM §1 rules 9–10. Plain language, with detail on demand. SM-2 also shows an Easy/Medium/Hard band (owner, 2026-12-01).
- **Motion:** CSS springs, no animation library (owner, 2026-12-01; CLAUDE.md hard rule updated).
- **Bundle:** G7 is locked at the SIZE-2 numbers with +10%. The 330 KB / 1.85 MB targets are met only by Preact; the owner said merge it now (A-PREACT-PROOF, next action 4).
- **Agent reports:**
  - Agents often hand back while their gate is still running, or say "placeholder". Don't accept those.
  - Ask for a real report, or read `reports/<STEP>.md` on the branch.
  - Use **TaskStop** (not pkill) to stop leftover agent work.

## Merge procedure (learned the hard way)
1. Integrate in `.claude/integ`: `git reset --hard main`, then merge the branches. Stacks of related branches are gated together (owner). Join append-only conflicts in `docs/OPEN_QUESTIONS.md` and `notes/*`.
2. **Verify ancestry before gating:** `git merge-base --is-ancestor <branch> HEAD && git merge-base --is-ancestor main HEAD`.
3. Run `just bindings` if Rust contracts changed. Accept `docs/contracts/public-api.txt` only for approved CCRs/answers: copy `target/gates/public-api.txt` and log why.
4. Run `PW_PORT=<unique> TMPDIR=.claude/tmp tools/gates/run.sh --level merge --paths "<changed dirs>"` (`--only G0,G5` to re-run single gates). Visual baseline updates need `PW_VISUAL=1`.
5. Re-run a failing test alone before calling it a flake. The known load flakes are:
   - the insights-grid axe;
   - the Reviewer 50 ms budget;
   - a few vitest timing tests.
6. Merge `--no-ff` into main, tick with `node tools/progress.ts --tick <step> --commit <sha> --note "…"` (plan steps only; follow-up steps are logged only), log GATE/REVIEW/MERGE, push, and delete finished agents' `target/`.
7. Never edit tests to pass without owner approval.
