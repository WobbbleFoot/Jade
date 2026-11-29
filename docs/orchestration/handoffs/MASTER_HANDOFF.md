# Master handoff: wave 3, 143/155 (refreshed 2026-11-29, real clock; see the last HANDOFF entry in LOG.md)

You are the fresh master. Address the owner as **wobbblefoot** (LOVE-1).

**Clock:** LOG entries before 2026-11-28T20:06Z carry timestamps about 3.5 days ahead of the real clock (see the `clock` RISK). Everything after it uses `date -u`. Always read the clock; never estimate a time.

**Compaction limit (owner):** one compaction allowed; before a second, hand off to a fresh master (ORCHESTRATION §12). The previous master (session `project-hercules-02`) used its one compaction and handed over here. You start uncompacted.

Read, in order: this file → the last 50 LOG entries → ORCHESTRATION §12 → `notes/wave3-dispatch.md` (dispatch preamble) → `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (recent: A-NEXTPOS-IMPORT, A-ANKI-REF, A-DBCHECK, A-BUNDLE-TEMP).

## State
- **Progress:** 143/155. main = BATCH-8 merge 8e2589b + docs (pushed). Remaining plan steps (12): P18.08, P18.09 · P15.04 (owner's screen-reader walkthrough), P15.06 · P16.03–P16.07 · P17.01, P17.02 · P13.02b (deferred after 1.0).
- **No agent is running.** All ten are idle. Nothing is waiting for review.
- **main push CI (R25):** four push runs in a row were red before BATCH-8 (focus tests, then `image-occlusion-review.spec.ts:128` on Windows). BATCH-8 carries the fix. The push run after the BATCH-8 merge is 46241970084; its result is the last GATE entry in LOG.md. If the LOG has no result for it, read it first: `gh run view 46241970084`.
- **Preact:** local-only branch `master/PREACT` 45e6e10 = old main + Preact trial + PREACT-IO-KEYS. Still to do: merge current main, run full vitest + the entire e2e suite + G6 under Preact, then give the owner the key-window table (R26: palette fixed by type-ahead; Base UI sheets/dialogs window remains). Merge only on the owner's word; then re-lock G7 at the new numbers +10 % and remove the temporary 112 in `tools/gates/g07-performance.sh` (A-BUNDLE-TEMP).
- **`.claude/integ`** is on branch `master/BATCH-8` (merged; free to reuse).
- **Local-only branches** (not on GitHub): master/PREACT, agent/design-system/PREACT-FOCUS, PREACT-PROOF, agent/ui-authoring/PREACT-IO-KEYS. Push them only if the owner confirms the move to the Arch VM.

## Next actions (in order)
1. Confirm main's push run is green (above). If red: fresh agent at **high effort** with the trace (`gh run download <run> -n playwright-failures-<OS>`).
2. Dispatch **P18.08** (design-system: Insights e2e, axe, final baselines) on current main. Then **P18.09** (master: acceptance in the real app, section 13 of the plan; check that Insights is absent on a fresh profile until switched on, and that undo restores the stored config value).
3. Dispatch alongside (other owners, no conflict): **WIRE-P15.01b** (ui-authoring) · palette-opener `slowExit` fix (design-system, after P18.08: stretch the exit to 3600 s, assert the palette is still mounted when the sheet is focused, release before the final count; today it "fails open") · real-webview smoke test of the reviewer incl. the packaged athena-card path (platform).
4. Preact branch as described above.
5. **CP-05 part 2** (`checkpoints/CP-05.md`): gate audit first (what each level runs locally vs hosted; `GATES_SKIP_VISUAL`; which e2e folders G6 covers), `--level checkpoint` on a quiet machine, then `security-audit`, `ponytail-debt`, `improve-codebase-architecture`. You have the fresh context these need.
6. Queue: platform action titles into the catalogue · FRAME-STRINGS · Add-window deck parameter (CCR: platform + ui-authoring) · Insights settings gallery entry · late-echo tests for the tag input and HtmlSourceEditor · overlay focus audit (design-system, with P15.06) · stale `study-reviewer-error` baselines check (copy says "Couldn’t" / "Try again"; G6 passes in CI, so verify before touching) · scroll-to-answer clamp when the answer side springs to a taller stage · fix the comment wording in `type-ahead.ts`.
7. Prune: delete `target/` of finished agents' worktrees (disk 80 %); remove worktrees whose branches are in main only with the owner's OK.

## Open owner items (all asked; none answered yet)
1. Protect `main` on GitHub (block force-pushes and deletion only)? A side session relayed an approval; that is not the owner's word. Ask wobbblefoot directly.
2. Is the move to the friend's Arch VM still planned? (Then push the local-only branches.)
3. In `just dev`: does the card show (R23), and does the Add window open with + / Ctrl+N on an empty deck (R27)?
4. A very long unbroken word in a card is clipped at the frame edge: wrap (master suggests; Anki's default) or scroll sideways? Record in OPEN_QUESTIONS when answered.
5. Preact decision, once its table is complete.
6. Manual: screen-reader pass with `docs/A11Y_WALKTHROUGH.md` (closes P15.04, which gates P15.06 → P16.06 → P16.07) · real-keychain sign-in · code-signing certificates for P16.03.
- **OPEN_QUESTIONS, owner may veto (interim decisions):** Insights Dashboard never-drop columns · "Wrong only" chip = last answer wrong · time charts stay left-to-right in RTL.

## Risks to keep in view (RISKS.md)
R12/R16/R17/R21 focus fixes merged (watching; close after 5 green Windows runs) · R14 test baseline (raise at every batch from CI's G1 line) · R15 checkpoint part 2 owed · R19 total bundle at +10.7 % of a temporary +12 % limit · R22 sidebar-narrow (test race fixed, cause unproven) · R23 dev card frame (fixed; owner to confirm) · R25 main push CI · R26 Preact key window · R27 empty deck (fixed; owner to confirm) · R28 closed.

## Lessons from this session
- Never run local G6 while agents build (load 29, 2 GB free). Hosted CI covers the rest.
- A base handed to agents must include every integration fix (tsc on it first).
- Review each owner answer against the code, not the agent's summary of it (A-P05.05 was applied backwards).
- Agents' scratch files live in their own worktree; refused commands: follow the refusal's instruction, never disguise.
- CI uploads Playwright traces on failure (`gh run download <run> -n playwright-failures-<OS>`).
- **Run the entire Playwright suite locally before pushing a batch** (`playwright test`, no path filter), in addition to G6. PR #5 failed on a spec nobody had run (a hand-written `render` message missing the new `seq` field). A dispatch that changes a shared protocol or helper tells the agent to run the entire suite too.
- A PR's green run is not main's green run: after every merge, watch main's push run before saying main is green.
- Bundle-affecting steps run `--only G7` before they report.
- Stop processes by id; a `pkill -f` pattern can match your own shell.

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
- **Bundle:** G7 checks startup at +10 % and, temporarily, total at +12 % of the SIZE-2 baseline (A-BUNDLE-TEMP). The 330 KB / 1.85 MB targets are met only by Preact. The owner approved merging it (A-PREACT-PROOF), but defects appeared afterwards (R24, R26), so the master holds it until the owner has seen the key-window table (next action 4).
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
   Run G6 and the entire e2e suite only on a quiet machine (no agents building).
6. Push the integ branch, open a PR, wait for hosted CI (check ×3 OS, gates G0–G8, deny, bindings). On green: merge `--no-ff` into main, tick with `node tools/progress.ts --tick <step> --commit <sha> --note "…"` (plan steps only; follow-up steps are logged only), log GATE/REVIEW/MERGE, raise `metrics.json` tests from CI's G1 line, push, watch main's push run, and delete finished agents' `target/`.
7. Never edit tests to pass without owner approval.
