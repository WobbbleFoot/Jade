# Master handoff: wave 3 in progress (refreshed 2026-11-28T22:03Z, real clock)

You are the master (or its successor after a compaction). Address the owner as **wobbblefoot** (LOVE-1).

**Clock:** LOG entries before 2026-11-28T20:06Z carry timestamps about 3.5 days ahead of the real clock (see the `clock` RISK). Everything after it uses `date -u`. Always read the clock; never estimate a time.

**Compaction limit (owner):** one compaction allowed; before a second, hand off to a fresh master (ORCHESTRATION §12). This session has not been compacted yet as of this refresh.

Read, in order: this file → the LOG from the `resume` NOTE of 2026-11-28T20:06Z on → ORCHESTRATION §12 → `notes/wave3-dispatch.md` → `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (new: A-NEXTPOS-IMPORT, A-ANKI-REF).

## State (2026-11-29T02:08Z)
- **Progress:** 139/155. main = BATCH-6 merge ad9a4d7 + docs (pushed; origin/main current). CI on main after the merge: check the latest run (`gh run list --branch main --limit 1`).
- **No agent is running.** All ten are idle.
- **BATCH-7** = `.claude/integ` on branch `master/BATCH-7` @ 4cd2579 (based on the old BATCH-6 head 3da6a49): P18.07, DBCHECK-PARITY-2, P18.05c, INSIGHTS-POLISH-1, P15.05c. tsc, eslint and 310 unit tests pass there. **Still to add:** AXE-HEAVY (approved, branch agent/design-system/AXE-HEAVY d9b66f7, base cd963f9) and main (BATCH-6 merge incl. PALETTE-OPENER r1 + the vite dev CORS fix). Its total bundle is +10.3 % → over the limit until PREACT-MERGE.
- **Owner is running manual checks.** First result: in `just dev` the card frame was blank (R23). Fixed on main (vite dev server now answers the frame's null origin); **owner has not yet confirmed** the card renders. A-DBCHECK and "checkpoint alongside" answered.
- **Risks open:** R15 checkpoint part 2 owed · R19 total bundle · R16/R17/R21 focus fixes merged, watching (close after 5 green runs each) · R22 sidebar-narrow macOS (test race fixed, cause unproven) · R23 dev card frame (await owner).

## Next actions (in order)
1. **PREACT-MERGE** (A-PREACT-PROOF; R19). Branch `agent/research/SIZE-2-preact`. In `.claude/integ` (save BATCH-7 first: it is the local branch `master/BATCH-7`): new branch from main, merge the Preact branch, resolve; keep `observeResize`; check under preact/compat: `lazy-popup.ts` now uses react-dom `flushSync`, `opener-memory.tsx` uses Base UI `finalFocus`, the i18n `ns/` registration. Run G0, G5, G7 and the focus e2e specs (palette-opener ×3, focus-cold-start, keyboard.flows, image-occlusion-review, e2e/insights) plus full local G6; PR; on green merge and **re-lock G7** in metrics.json at the new numbers (+10 %).
2. **BATCH-7 PR:** merge main (with Preact) and AXE-HEAVY into `master/BATCH-7`; local G0/G5/G7, G6 with baseline review (KPI tiles, insights-map, insights-deck, insights-card, settings-appearance; the 50k sample data changed), G2/G3; PR; on green merge and tick **P18.05, P18.07, P15.05**.
3. **CP-05 part 2:** gate audit first (which specs and checks each gate level runs locally vs in hosted CI; `e2e/i18n` was not in the local G6 grep), then checkpoint-level gates in a quiet gap; security-audit, ponytail-debt and architecture passes in a fresh master session.
4. **Dispatch queue** (fresh agents, medium; bases only from a commit whose tsc passed and that contains the answers the step names; OWNER ANSWERS always include A-ANKI-REF; bundle-affecting steps run `--only G7`):
   - ui-study + platform: **FRAME-DEV-REAL** (drop the page.route CORS workaround from image-occlusion-review and insights-flow specs; guard test for the dev server's null-origin header; a real-webview smoke test of the reviewer incl. the packaged athena-card path). Insights/Stats RTL review.
   - ui-authoring: **P18.11** (Insights on/off, default off, A-P18), WIRE-P15.01b.
   - design-system: **RTL-DS** (sidebar toggle icon, charts logical properties, `<bdi>` in Sidebar/CommandPalette/SearchField), overlay focus audit, then **P18.08**.
   - platform: action titles from `platform/actions.json` into the catalogue; FRAME-STRINGS with ui-study.
   - master: P18.09 acceptance after P18.08 and P18.11.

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
