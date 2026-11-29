# Master handoff: wave 3 in progress (refreshed 2026-11-28T22:03Z, real clock)

You are the master (or its successor after a compaction). Address the owner as **wobbblefoot** (LOVE-1).

**Clock:** LOG entries before 2026-11-28T20:06Z carry timestamps about 3.5 days ahead of the real clock (see the `clock` RISK). Everything after it uses `date -u`. Always read the clock; never estimate a time.

**Compaction limit (owner):** one compaction allowed; before a second, hand off to a fresh master (ORCHESTRATION §12). This session has not been compacted yet as of this refresh.

Read, in order: this file → the LOG from the `resume` NOTE of 2026-11-28T20:06Z on → ORCHESTRATION §12 → `notes/wave3-dispatch.md` → `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (new: A-NEXTPOS-IMPORT, A-ANKI-REF).

## State (2026-11-29T05:06Z)
- **Progress:** 142/155. main = BATCH-7 merge b02a949 + docs (pushed). Remaining plan steps (13): P18.11 (in flight), P18.08, P18.09 · P15.04 (owner's screen-reader walkthrough), P15.06 · P16.03–P16.07 · P17.01, P17.02 · P13.02b (deferred after 1.0).
- **main push CI:** run 46227515329 on d83d700 is being watched (background b3t4f8jcd). The three push runs before it were red on focus e2e tests (R25); BATCH-7 carries the fixes.
- **In flight (agent ids):** ui-study REVIEWER-SHOT-STABLE `afdb9216bc2043261` (effort high, base 90a2001) · ui-authoring P18.11 `aa0cd59c3874da84d` (base b02a949) · design-system RTL-DS `a0be06225def36a79` (base b02a949).
- **Preact:** local branch `master/PREACT` 45e6e10 = old main + Preact trial + PREACT-IO-KEYS. Still to do: merge current main (which already has PREACT-FOCUS r1's commits via BATCH-7), full vitest + e2e + G6 under Preact, then give the owner the key-window table (R26) and the remaining Base UI window for sheets/dialogs; merge only on the owner's word; then re-lock G7 at the new numbers +10 % and remove the temporary 112 in `tools/gates/g07-performance.sh` (A-BUNDLE-TEMP).
- **`.claude/integ`** is on branch `master/BATCH-7` (merged; free to reuse).
- **Owner rules added this session:** A-NEXTPOS-IMPORT, A-ANKI-REF, A-DBCHECK, A-BUNDLE-TEMP (ANSWERS); fix work is dispatched to a fresh agent at **high effort** (ORCHESTRATION §12, memory).

## Next actions (in order)
1. Read the main push run's result; if a focus test fails again, dispatch a fix at high effort with the trace (`gh run download <run> -n playwright-failures-<OS>`).
2. Reviews as reports arrive. REVIEWER-SHOT-STABLE: afterwards regenerate and view the reviewer and insights-card baselines on a quiet machine. P18.11 → then dispatch **P18.08** (design-system: Insights e2e, axe, final baselines) and after it **P18.09** (master: acceptance in the real app, section 13 of the plan).
3. Preact branch as described above.
4. **CP-05 part 2:** gate audit (what each gate level runs locally vs hosted; `GATES_SKIP_VISUAL`; which e2e folders the G6 grep covers), checkpoint-level gates in a quiet gap, then security-audit / ponytail-debt / architecture passes in a fresh master session.
5. Queue: WIRE-P15.01b (ui-authoring), platform action titles into the catalogue, FRAME-STRINGS, Add-window deck parameter (CCR: platform + ui-authoring), Insights settings gallery entry, late-echo tests for the tag input and HtmlSourceEditor, overlay focus audit (design-system, with P15.06), real-webview smoke test of the reviewer incl. the packaged athena-card path (platform).
6. Prune: delete `target/` of finished agents' worktrees (disk 80 %); remove worktrees whose branches are in main only with the owner's OK.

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
  - **Fix work at high effort (owner, 2026-11-29):** bug steps, gate/CI failures, owner-reported defects and CHANGES_REQUESTED rounds are dispatched to a fresh agent with `effort: high`; ordinary steps stay medium. A resumed agent cannot change effort.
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
