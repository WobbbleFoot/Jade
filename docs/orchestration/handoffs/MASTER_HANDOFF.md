# Master handoff: wave 2 in progress (refreshed 2026-12-02T06:20Z)

You are the new master. The previous master session was compacted twice and handed off at the owner's request ("change masters time"). Address the owner as **wobbblefoot** (LOVE-1).

**Compaction limit (owner, 2026-12-01):** you may be compacted once and keep working. Before a second compaction, hand off to a fresh master (ORCHESTRATION §12).

Read, in order:
1. This file.
2. The last ~80 entries of `docs/orchestration/LOG.md` (from `2026-12-01T02:15Z` on).
3. `ORCHESTRATION.md` §12 (standing policies).
4. `notes/wave2-dispatch.md` (queued briefs).
5. `notes/preact-proof.md`.

Trust the repo for code and the LOG for intent.

## State at handoff (2026-12-02T05:40Z)
- **Progress:** 137/155 plan steps. main `ae…` (see `git log`) is green locally; GitHub CI on main is red until PR #1 merges (pre-existing Windows/macOS issues it fixes).
- **Repo is PUBLIC** (owner, A-Q1 overwritten). CI runs only on GitHub-hosted runners; the laptop runner was removed. Commits use the noreply email (repo git config).
- **No agents running.** All agent work below is reported and approved.
- **PR #1 = branch `master/BATCH-4`** (built in `.claude/integ`, branch `integ/P08.01`, HEAD a3efb1c). Contains FRAME-NO-REVEAL + SECURITY.md, IO-FRAME-CHECK, IO-ROUNDTRIP, SYNC-HARDEN, P18.03 (registered by master; CCR-33 TS name MapCardState), P15.05a-1, P15.04a, DATA-KILL-IMPORT, WINDOWS-MEDIA-PATH, WINDOWS-SYNC-FILES, FLAKE-WELCOME, accepted public-api.txt, eslint fix, intended visual baselines (deck-options, settings-study).
- **CI round 3 (run 46177961887):** ubuntu ✓, windows ✓, safety gates ✓, cargo deny ✓, bindings drift ✓. **macOS ✗ on 1 of 480 e2e tests:** `app/e2e/image-occlusion-review.spec.ts:110` "IO review: real Space reveals; the next card masks the other shape". After `page.keyboard.press("Space")`, `#toggle` never appears in the active frame (5 s timeout). The test is new in this batch (IO-FRAME-CHECK, ui-study, commits 1845f7d/7091702/8f5b37b). It sits next to FRAME-NO-REVEAL (platform), which changed how the frame's key messages may reveal the answer, so a real macOS key-routing bug is possible, not only a flake. **`gh run rerun 46177961887 --failed` was queued at 06:18Z.** Full log of the failed job: `gh api repos/{owner}/{repo}/actions/jobs/141080956805/logs`.
- **BATCH-5 (approved, not integrated; each based on master/BATCH-4 dbb774a or later):** A11Y-FOLLOWUPS (design-system), P15.05a-2 (ui-authoring; 6 baselines to review), PER-COMMAND-CAPS (platform), SCHEMA11-USN (interop-parity), P15.01b (queues-search).
- **PREACT-MERGE** (owner A-PREACT-PROOF: merge now) waits for PR #1 and BATCH-5.

## Next actions (in order)
1. PR #1: check the macOS rerun (`gh run view 46177961887`).
   - **Green:** log the macOS failure as a `RISK` (a one-off flake on a new test, to watch). Then `git merge --no-ff master/BATCH-4` into main (or merge the PR), push, tick P18.03 (`node tools/progress.ts --tick P18.03 …`) and log MERGE.
   - **Red again:** treat it as a real bug. Dispatch a fresh **ui-study** agent (`IO-MAC-SPACE`, medium; skills: systematic-debugging, tdd). It reproduces with the Playwright trace from the CI artifact, or by checking which element has focus when Space is pressed, and fixes the root cause. If the cause is in FRAME-NO-REVEAL's host key handling, cc **platform**. Never skip or weaken the test (owner approval needed).
2a. **NEXTPOS-PARITY (interop-parity, fresh, medium; OWNER ANSWERS: A-NEXTPOS-IMPORT, A-Q6, A-Q22; skills: tdd, test-scenarios).** Dispatch it after PR #1 merges; it changes DATA-KILL-IMPORT code that is in PR #1. Work:
   - remove the post-import `nextPos` raise;
   - the kill-during-import test accepts exactly one Check Database fix (the next-position counter), nothing looser;
   - check the `odid≠0` due-validation skip against Anki's `dbcheck.rs` and `fix_due_*.sql`, and match Anki there too;
   - fix the ANKI_ANALYSIS nextPos note;
   - keep G2 green.
   At merge, mark the DATA-KILL-IMPORT entry in OPEN_QUESTIONS "answered → A-NEXTPOS-IMPORT".
2. Dispatch (fresh, medium): **P18.05 Insights screens (ui-study) — critical path**; P15.05a-3 (ui-authoring: 30 computed messages, helper/toast literals) + FLAKE-HTML-LANG; WIRE-P15.01b (ui-authoring, Browser uses browser_search_page, after BATCH-5).
3. BATCH-5: reset `.claude/integ` to main, merge the 5 branches (both A11Y-FOLLOWUPS and P15.05a-2 emptied SIDEWAYS_AT_200 — trivial), register `browser_search_page` in `commands/mod.rs` **and** add it to a `cmds-*` set in `app/src-tauri/permissions/command-groups.toml` (PER-COMMAND-CAPS lock test), `just bindings`, accept public-api for approved items, run G6 visual locally (review P15.05a-2's 6 baselines), push `master/BATCH-5`, open PR, merge on green.
4. PREACT-MERGE the same way (merge main into `agent/research/SIZE-2-preact`, keep observeResize, re-lock G7 +10%).
5. After merges: delete `.claude/integ/target` and finished agents' `target/` (disk filled once; 89 GB free after cleanup).

## Open owner items
- Already answered (no action left): Preact (A-PREACT-PROOF: merge now), schema-11 (Unify: fail), G8 (Allow), FSRS job (Keep).
- ~~Possible veto on nextPos~~ **Answered 06:35Z: match Anki (A-NEXTPOS-IMPORT).** See next action 2a.
- `just dev` checks for wobbblefoot:
  - press Space and 1–4 on a card (private key port);
  - open each window and look for "not allowed" errors (PER-COMMAND-CAPS).
- The A11Y_WALKTHROUGH.md screen-reader pass (P15.04b, which closes P15.04).
- SETTINGS-PERSIST leftovers: sync on close, Developer tools, Language.
- A real-keychain sign-in check on a desktop session (SYNC-KEYCHAIN was tested only with a mock).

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
