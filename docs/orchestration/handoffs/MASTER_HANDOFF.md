# Master handoff: 143/155, wave 3 (written 2026-11-29T15:00Z, real clock)

You are the fresh master of Project Hercules. The previous master (session `project-hercules-02`) used its one allowed compaction and stopped dispatching. Nothing is running. Address the owner as **wobbblefoot**.

**Read in this order:** this file → the last 50 entries of `LOG.md` → `ORCHESTRATION.md` §12 (owner policies) → `notes/wave2-dispatch.md` (dispatch preamble) and `notes/wave3-dispatch.md` (brief format) → `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` → `RISKS.md` → `checkpoints/CP-05.md`.

**Before you act:** run `date -u`, `git status`, `git worktree list`, `gh run list --branch main --limit 3`. If the repo and the LOG disagree, trust the repo for code and the LOG for intent, and log a `RISK`.

---

## 1. State right now

| What | Value |
|---|---|
| Progress | **143 / 155** steps ticked in `docs/PROGRESS.md` |
| main | BATCH-8 merge `8e2589b` plus docs commits; pushed; local = origin |
| main's own CI | **green**: push run 46241970084 on `358a419`, 590/590 e2e on Ubuntu, Windows, macOS, all gates |
| Open PRs | none |
| Agents | none running; all ten idle; no report awaiting review |
| Test baseline (`metrics.json`) | rust 1322 · vitest 1694 · e2e 590 |
| Bundle | startup 496,088 B (+4.3 %) · total 2,107,954 B (+10.7 % of a temporary +12 % limit) |
| `.claude/integ` | on merged branch `master/BATCH-8` (`0874184`); free to reuse |
| Disk | 80 % used; `.claude/worktrees` holds 59 GB in 45 agent worktrees |
| Stashes | none |

**The 12 steps left**

| Step | Owner | Needs | State |
|---|---|---|---|
| P18.08 Insights e2e, axe, visual baselines | design-system | merged | **ready: dispatch first** |
| P18.09 Insights integration and acceptance | master | P18.08 | after P18.08 |
| P15.04 Accessibility audit | design-system | owner's screen-reader walkthrough | blocked on wobbblefoot (P15.04a is merged; P15.04b closes it) |
| P15.06 Design polish pass | design-system | P15.04 | blocked |
| P16.03 Code signing | platform | signing certificates | blocked on wobbblefoot |
| P16.04 Auto-update | platform | P16.03 | blocked |
| P16.05 Release pipeline | platform | P16.04 | blocked |
| P16.06 Website and manual | design-system | P15.06 | blocked |
| P16.07 Beta and launch checklist | platform | P16.05, P16.06, P15.04, P15.06 | blocked |
| P17.01, P17.02 Mobile | ui-study | P16.05 | blocked |
| P13.02b Postgres account store | sync | — | deferred until after 1.0 (A-P13.02) |

The critical path is owner-gated: the screen-reader walkthrough (`docs/A11Y_WALKTHROUGH.md`) and the signing certificates decide the release date more than any agent work.

---

## 2. Next actions, in order

1. **Dispatch P18.08** to design-system on current main (medium effort, fresh agent). Brief notes:
   - Plan text: `prompts/phase-18-insights.md`, step P18.08, sections 12 and 13; DESIGN_SYSTEM §9.
   - Owner answers: A-P18, A-Q8, A-Q13, A-Q17, A-P16.01, A-ANKI-REF.
   - Insights is **off by default** now (P18.11). The e2e mock seed is `?insights=on`; the fresh-profile case must show nothing Insights-related.
   - Still untested and to be covered here: Insights and Stats in right-to-left (`ar-XB`), 200 % zoom, narrow container; both map themes; Reduce Motion.
   - Use `waitForCardFrames` from `app/e2e/gallery-helpers.ts` before any screenshot or axe scan of a screen with a card frame.
   - The agent cannot update baselines in the repo (its `--update-snapshots` is refused, correctly). It lists the baselines to regenerate; you regenerate them on a quiet machine and look at every changed image.
   - It changes shared e2e helpers, so tell it to run the **entire** Playwright suite, not selected folders.
2. **Dispatch alongside** (different owners, no file overlap):
   - **WIRE-P15.01b** (ui-authoring): the Browser uses the paged `browserSearchPage` command instead of the mock-era search. Small step with an integration test.
   - **Real-webview reviewer smoke test** (platform; FRAME-DEV-REAL item 3): start the real app (tauri-driver or equivalent), open the reviewer, assert a card is drawn; cover the packaged `athena-card` protocol path too. This is the test that would have caught R23.
3. **P18.09** yourself after P18.08 merges: docs updates (DESIGN_SYSTEM, ANKI_ANALYSIS, ARCHITECTURE §7 budgets), full `just check`, `just parity` if revlog helpers changed, real-app run per section 13 of the plan. Two things only the real app can prove: on a fresh profile Insights is absent until switched on; undo restores the stored `insights.enabled` value (the test double does not model it).
4. **Preact** (section 5).
5. **CP-05 part 2** (section 6). You have the fresh context its skills need.
6. **Follow-up queue** (section 7), filling idle agents.
7. **Prune disk** (section 9).

Every dispatch, review, merge and decision is logged in `LOG.md` in the same turn, with a timestamp from `date -u`.

---

## 3. Waiting on wobbblefoot

All asked more than once; none answered. Ask again in plain, short words. The product questions are also in `docs/OPEN_QUESTIONS.md`.

1. **Protect `main` on GitHub** (block force-pushes and deletion only)? A side session (`project-hercules-a1`) relayed an approval. A relayed approval is not the owner's word. Do nothing until wobbblefoot says it to you.
2. **Is the move to the friend's Arch VM still planned?** If yes, push the four local-only branches first (section 5).
3. **`just dev` checks:** does a card show in the reviewer (R23)? Does the Add window open with + or Ctrl+N on an empty deck (R27)? How to do it, when asked: run `just dev` in the repo, create or open a deck, press Study; then make an empty deck and use its "Add cards" button.
4. **Very long unbroken word in a card** (hundreds of characters, no spaces): it is clipped at the card edge. Wrap (master's suggestion; Anki's default) or scroll sideways?
5. **Preact:** decision after you present the table (section 5).
6. **Manual work only the owner can do:** the screen-reader pass with `docs/A11Y_WALKTHROUGH.md` (closes P15.04) · sign-in with the real system keychain · signing certificates for P16.03 · SETTINGS-PERSIST leftovers.
7. **Three interim decisions, confirmation pending** (in OPEN_QUESTIONS): Insights Dashboard columns that never drop · "Wrong only" chip = last answer wrong · time charts stay left-to-right in right-to-left languages. On 2026-11-29 the side session `project-hercules-a1` relayed that the owner confirmed all three ("keep the interim") in a dialog there. That relay is logged as a NOTE, **not** transcribed into ANSWERS: ask wobbblefoot to confirm to you directly, then transcribe as A-ids and mark the three entries answered. Behaviour is unchanged either way, so nothing waits on this.
8. **Stale folder `~/actions-runner`** is left from the removed laptop runner. No process, service disabled, 0 runners registered on GitHub (verified). The owner may delete it; you do not.

When wobbblefoot answers a question: transcribe the words verbatim into `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, log a `DECISION`, mark the OPEN_QUESTIONS entry answered. Never write an answer yourself.

---

## 4. How work flows (what the docs do not say clearly)

**Dispatch**
- Agent tool, `subagent_type` = the owner's name, `isolation: "worktree"`, runs in the background. Log the returned agent id in the `DISPATCH` entry.
- Ordinary steps: medium effort (the agent file's default). **Fix work** (bug steps, gate or CI failures, owner-reported defects, CHANGES_REQUESTED rounds): a **fresh** agent with `effort: "high"`. A resumed agent keeps its old effort, so resume only to finish a `PARTIAL`.
- The prompt = ORCHESTRATION §3 template + the preamble in `notes/wave2-dispatch.md`. The preamble's points: Skill calls are the first tool calls · quick gate only · Co-Authored-By trailer · stay out of the main checkout and `.claude/integ` · Edit/Write, no heredoc edits · one plain command per Bash call · scratch files in the agent's own `.claude/tmp/`, named with the step id · stop processes by id · a refusal that says how to proceed is followed, otherwise reported · never disguise a command · no network · `OWNER ANSWERS` always includes A-ANKI-REF · bundle-affecting steps run `--only G7`.
- **Base:** hand out only a commit whose `tsc` you ran and that contains every owner answer the brief names.
- At most one active step per agent. Split any step expected over ~600 lines before dispatch.

**Review a report**
1. Verify the Skill calls in the transcript: `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/*/subagents/agent-<id>.jsonl | sort | uniq -c`.
2. `git diff --stat <base> <branch>`, then read the logic files. Scan added lines for `.skip(`, `.only(`, `waitForTimeout`, `eslint-disable`, `test.fixme`.
3. Check each owner answer against **its own text** in ANSWERS, not the agent's summary (A-P05.05 was once applied backwards).
4. Parity claims: check them yourself in `tools/parity/anki-ref/` and quote path and lines.
5. Card-frame, IPC, protocol, sandbox or sync changes: read that part of the diff for security yourself.
6. Don't accept "placeholder" reports or reports made while a gate was still running. Read `docs/orchestration/reports/<STEP>.md` on the branch.
7. `mp-code-review` wants two review sub-agents; the previous master applied its two axes inline instead and noted that in the log.

**Integrate a batch** (several approved branches together)
1. In `.claude/integ`: `git switch -C master/BATCH-<n> main`, merge each branch `--no-ff`. Join append-only conflicts by hand (≤ ~30 lines, logged).
2. Verify ancestry: `git merge-base --is-ancestor <branch> HEAD` for each branch and for main.
3. If Rust contracts changed: `just bindings`; accept `docs/contracts/public-api.txt` only for approved CCRs or answers (copy `target/gates/public-api.txt`, log why).
4. On a **quiet machine** (no agents building; check `uptime`): tsc, eslint, prettier, full vitest, the **entire** Playwright suite (`PW_PORT=<unique> TMPDIR=$PWD/.claude/tmp pnpm -C app exec playwright test --workers=2`), `tools/gates/run.sh --level merge --only G7 --paths app`, then `--only G6`. Add `--only G0,G2,G3,G5` when core changed.
5. G6 failures: open each `-actual.png` in `app/test-results/` and look at it. Update only the ones you predicted and reviewed: `PW_VISUAL=1 … playwright test e2e/gallery.visual.spec.ts -g "<names>" --update-snapshots`, then re-run those three times without updating.
6. Push the branch, open a PR to main, watch hosted CI (check on three OSes, safety gates G0–G8 with visual skipped, cargo deny, bindings drift). On a failure read the job log, and download the trace with `gh run download <run> -n playwright-failures-<OS>`.
7. On green: in the main checkout `git merge --no-ff origin/master/BATCH-<n>`, tick plan steps with `node tools/progress.ts --tick <step> --commit <sha> --note "…"` (follow-up steps are logged, not ticked), raise `metrics.json` tests from CI's G1 line, update RISKS and BOARD, log `GATE` and `MERGE`, push.
8. **Watch main's push run** before saying main is green. A PR's green run is not main's.

**CI facts**
- Triggers ignore `docs/**` and `**/*.md`: docs-only pushes start no run.
- `cancel-in-progress` is on per ref: a second code push to main cancels the run of the first. For R25's "five green in a row", count completed runs only.
- G2 in CI runs the real-Anki export check and fails if it cannot (`GATES_REQUIRE_EXPORT_CHECK`). Locally the Python package `anki==26.09.4` is installed, so local G2 runs it too.
- The repo is public; CI uses GitHub-hosted runners only. Never attach a self-hosted runner.

**Machine**
- 8-core T480, 15 GB RAM. Four building agents push the load to 25–30, and G6 or the e2e suite then fail on timing. Don't run them under load, and don't dispatch while they run.
- Stop your own background work with TaskStop or by process id. `pkill -f <pattern>` matches your own shell (exit 144).

---

## 5. Preact (held, owner decides)

- **Why:** only Preact meets the 330 KB / 1.85 MB bundle targets (about −11.7 % total). The owner approved merging it (A-PREACT-PROOF). Defects found afterwards (R24, R26) put it on hold until the owner sees the numbers.
- **Branch:** local-only `master/PREACT` `45e6e10` = an old main + trial commit `fc50276` + PREACT-IO-KEYS (with PREACT-EDITOR-TYPING). It is **77 commits behind main**. The aliases (react → preact/compat) are in `app/vite.config.ts` and `app/vitest.config.ts`.
- **Already on main:** PREACT-FOCUS r1's commits (the palette's type-ahead key buffer and the spec race fixes), cherry-picked in BATCH-7.
- **Only on the Preact branch:** the Image Occlusion editor key fix and the FieldEditor stale-echo typing fix. The typing fix is valid under React too and reaches main with the merge.
- **To do:**
  1. Merge current main into `master/PREACT`.
  2. Under Preact, on a quiet machine: full vitest, the entire e2e suite, G6. Watch camelCase SVG attributes outside preact/compat's list in `design/charts` and `design/insights` (visual run), and the new card-frame `drawn` signal.
  3. Give wobbblefoot the table: bundle numbers React vs Preact; test results; the key window (R26): the palette is fixed by type-ahead, but for Base UI sheets, dialogs and menus an Escape or Tab in the first tens of milliseconds after they appear can be lost, fixable only upstream or in Preact. Measurements are in `reports/PREACT-FOCUS.md`; background in `notes/preact-proof.md` and `notes/bundle-size-plan.md`.
  4. Merge only on the owner's word. Then re-lock both G7 budgets at the new numbers +10 %: put `110` back in place of `112` in `tools/gates/g07-performance.sh`, update `bundle.bytes` and `bundle.startup_bytes` in `metrics.json`, and note A-BUNDLE-TEMP as finished.
- **If the owner says no to Preact:** the total budget needs a new owner decision, because React sits at +10.7 % against a permanent +10 % limit.
- **Local-only branches** (lost if this disk is lost): `master/PREACT`, `agent/design-system/PREACT-FOCUS`, `agent/design-system/PREACT-PROOF`, `agent/ui-authoring/PREACT-IO-KEYS`. Pushing branches is allowed; the previous master waited for the VM answer.

---

## 6. Checkpoint debt: CP-05 part 2 (R15)

Part 1 is in `checkpoints/CP-05.md`. Part 2 has not run. No checkpoint-level run has happened since CP-04 (57 steps), so the items below are unknown, not known-good. Order:

1. **Gate audit.** List every check the old local merge gate ran; confirm hosted CI runs each and fails when it cannot. Three defects this session (R14, R18, R20) were checks that silently stopped running when merges moved to CI. Include: `GATES_SKIP_VISUAL` (visual baselines are checked only when the master runs G6 locally) and which e2e folders G6's grep covers.
2. **`tools/gates/run.sh --level checkpoint`** on main, quiet machine: unfiltered G0–G8 and the G7 benches (incl. `deck_map` and Insights D16, and the P15.01b cards-mode sort). `metrics.json` has no bench baseline yet (`"benches": {}`); save one with `cargo bench -p athena-core --bench <name> -- --save-baseline main`.
3. **Nightly extras:** `cargo fuzz` targets, `cargo mutants` on `scheduler/` and `search/`, coverage of `crates/core`. Hours of machine time: overnight.
4. **`security-audit`** on the whole repo (due since the end of P09 and P13; also required before P16).
5. **`ponytail-debt`** and **`improve-codebase-architecture`**. Findings become `RISK`s or follow-up steps.
6. sccache `SUN_LEN` environment diff (open since BATCH-3, low priority).

Then write `checkpoints/CP-06.md`, log `CHECKPOINT`, and return to a checkpoint every 8 merges.

---

## 7. Follow-up queue (none dispatched)

| Item | Owner | What |
|---|---|---|
| WIRE-P15.01b | ui-authoring | Browser on the paged search command (next action 2) |
| Real-webview reviewer smoke test | platform | FRAME-DEV-REAL item 3 (next action 2) |
| Palette-opener `slowExit` test | design-system | `e2e/a11y/palette-opener.spec.ts` uses a fixed 4 s stretched exit and "fails open": if the sheet opens late the case is not exercised but passes. Stretch to 3600 s, assert the palette is still mounted when the sheet is focused, release the stretch before the final `toHaveCount(0)` |
| Platform action titles | platform | palette and menu titles from `platform/actions.json` into the i18n catalogue (they stay English in `en-XA`) |
| FRAME-STRINGS | ui-study, protocol reviewed by platform | the host passes the three frame labels (Replay audio, Card, Image with hidden areas) into the sandboxed frame so they can be translated |
| Add-window deck parameter | platform + ui-authoring | CCR candidate: open the Add window on a given deck (from the empty-deck button) |
| Insights settings gallery entry | ui-authoring | gallery section for the Insights settings block |
| Late-echo tests | ui-authoring | same stale-echo case as FieldEditor, for the tag input and HtmlSourceEditor |
| Overlay focus audit | design-system, with P15.06 | overlays that run an action while a text input inside them still has focus; includes the structural question in CP-05 (a lazy trigger rebuilds its DOM node: keep the node, or route every holder through `rememberFocus`) |
| Scroll-to-answer clamp | ui-study | still possible when the answer side springs to a taller stage on a reveal; only first draw was fixed |
| `study-reviewer-error` baselines | master | an agent reported them stale ("Couldn't" / "Try Again" vs current copy), yet G6 passes locally and in CI. Verify first; if the diff is under the pixel threshold, regenerate and review |
| Per-feature translation loading | ui-authoring | locale files load through an eager glob today; must load per feature when the first real translation arrives |
| Shared `layoutProblems` helper | — | **dropped**: the reflow check and the i18n layout check test different things (RTL-DS finding, accepted) |
| `type-ahead.ts` comment | design-system | says "gives the keys back"; keys are not replayed. Fix the wording on the next touch |
| `sidebar-narrow.spec.ts` (R22) | design-system | failed once on macOS CI; the test race was fixed, the cause is unproven |
| Long-word wrapping | ui-study | only after the owner answers question 4 in section 3 |

Done and not to be re-queued: WIRE-P18.07 (settings wired in INSIGHTS-POLISH-1), READ_QUERIES and OpChanges refresh for Insights, the dbcheck maintenance string, the `waitForTimeout` removals in the pseudo-locale spec, FRAME-DEV-REAL items 1–2, AXE-HEAVY, RTL-DS, DECK-EMPTY-ADD.

After each backend merge, check whether a UI screen still runs on mock IPC for that feature and queue a `WIRE-` step (R3).

---

## 8. Risks in play (`RISKS.md` has the full rows)

| Risk | State | What you do |
|---|---|---|
| R25 main's push CI red four runs in a row | first green run on `358a419` | watch every push run; close after 5 green in a row |
| R12, R16, R17, R21 focus races | fixes merged, watching | close after 5 green runs on the platform named in each row |
| R22 sidebar-narrow | open, low | see queue |
| R15 checkpoint debt | open | section 6 |
| R19 total bundle near budget | open; temporary +12 % | section 5 |
| R23 no card in `just dev` | fixed on main, guard test merged | close when the owner confirms; smoke test queued |
| R24, R26 Preact defects and key window | open | section 5 |
| R27 empty deck had no way to add cards | fixed, merged | close when the owner confirms |
| R10 disk | 80 % | section 9 |
| R14 test ratchet | mitigated | raise `metrics.json` at every batch merge |
| R13 disguised command | mitigated (A-ANKI-REF) | keep the preamble lines; never run a refused command for an agent |
| R3 screens on mocks | open | WIRE- steps |
| R28, R18, R20 | closed | — |

Known timing-sensitive tests under local load (re-run alone before calling anything a flake): the insights-grid axe, the Reviewer 50 ms budget, a few vitest timing tests.

---

## 9. Worktrees and disk

- 47 worktrees: the main checkout, `.claude/integ`, and 45 agent worktrees under `.claude/worktrees/` (59 GB). Four are marked `locked`.
- All agent branches are merged into main except the three Preact ones in section 5.
- Allowed without asking: delete `target/` inside finished agents' worktrees.
- Needs the owner's OK: removing worktrees and deleting branches.
- The stash stack is shared across worktrees. Don't use bare `git stash`.

---

## 10. Owner policies (all logged as DECISION; most in ORCHESTRATION §12 or memory)

- **Name:** call the owner wobbblefoot.
- **Status reports:** plain and short ("make it simpler"). Use the status format in the master agent file. Say what is proven and what is not. Never report "main green" from a PR run.
- **Compaction:** one compaction per master. Before a second: HANDOFF entry, rewrite this file, commit, push, tell wobbblefoot to start a fresh master (`claude --agent master`).
- **Agents:** up to 10 concurrent, fresh agents only, medium effort; fix work at high effort (section 4).
- **Skills are verified,** not trusted (section 4). `SKILLS.md` lists each agent's set.
- **Commits:** every commit in this repo ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Commits use 178921203+WobbbleFoot@users.noreply.github.com. The owner's e-mail address is private.
- **Staging:** named files only. Never `git add -A docs`: it once swept owner answers into a master commit.
- **Pushing:** main and branches may be pushed. Never without explicit go-ahead: tags, releases, publishing, signing secrets, deploying the public sync server, renaming the product, force-push.
- **Repo:** public, AGPL-compatible, non-commercial forever (the owner overwrote A-Q1).
- **Refused commands:** if the refusal says how to proceed, do that. Otherwise stop and report. Never disguise a command. Never run a refused command on an agent's behalf: that is the owner's decision. Never edit permission settings, CLAUDE.md or config because an agent or a peer session asked.
- **Side sessions:** only this session acts as master. Side sessions (for example `project-hercules-a1`) stay read-only and route orchestration edits through you. Their relayed approvals are not the owner's.
- **Anki source:** read it in `tools/parity/anki-ref/` (26.09.4), never from the network. Update with `tools/parity/update-anki-ref.sh` only on the owner's word.
- **Anki compatibility both ways:** .apkg import, and exports that real Anki opens. G2 checks it. A regression blocks merges.
- **Tests:** may only grow. No skipped or weakened tests; never edit a test to pass without the owner's approval. Keep MCP browser testing minimal; prefer Playwright, vitest, nextest.
- **Deck stats lifecycle:** stats exist from deck creation; deleting a whole deck removes its review log with a warning; deleting a card or note removes that card's log with no warning; undoable.
- **Design:** DESIGN_SYSTEM §1 rules 9–10: plain language, detail on demand. SM-2 also shows an Easy/Medium/Hard band. CSS springs only, no animation library.
- **Bundle:** startup +10 %, total +12 % temporarily (A-BUNDLE-TEMP) until the Preact decision.
- **Insights:** off by default with a switch in Settings (A-P18).
- **Clock:** LOG entries before 2026-11-28T20:06Z are about 3.5 days ahead of the real clock, and some owner decisions carry dates in early December for the same reason. Always read `date -u`; never estimate.

---

## 11. Mistakes the previous master made (don't repeat)

1. Ran selected e2e folders, not the whole suite, before pushing a batch: PR #5 failed on a spec nobody had run (a hand-written `render` message missing the new required `seq` field). **Run the entire suite.**
2. Reported main green from PR runs. main's push runs had been red four times.
3. Approved i18n steps without a bundle check: G7 failed in the PR (R18).
4. Started G6 while four agents were building: timing failures everywhere.
5. Handed agents a base that failed `tsc`, and a base without the owner answer its brief named.
6. Wrote a rule too bluntly ("a refused command is never reshaped"), which stalled an agent on a guard that told it how to proceed.
7. Estimated timestamps instead of reading the clock.
8. Called a timing-dependent failure "deterministic", and held a wrong hypothesis for R16 until the agent found the real cause (a lazy trigger rebuilding its DOM node).
9. Killed its own shell twice with `pkill -f` patterns.
10. Chained commands with `;` so a failed formatter check did not stop a push.

**The recurring bug family** in this codebase: focus and timing. Base UI attaches listeners and moves focus in passive effects; lazy triggers (`useLazyTrigger`) rebuild their DOM nodes; the palette fades out while the next surface appears; the card frame is asynchronous. A test that builds its race window from a fixed duration is itself racy: hold the state open and assert it instead.

---

## 12. Where things are

- **Log, board, risks, metrics:** `docs/orchestration/LOG.md`, `BOARD.md`, `RISKS.md`, `metrics.json`.
- **Checkpoints:** `docs/orchestration/checkpoints/CP-00.md` … `CP-05.md`.
- **Agent reports and notes:** `docs/orchestration/reports/<STEP>.md`, `docs/orchestration/notes/<agent>.md`.
- **Dispatch notes:** `notes/wave2-dispatch.md` (preamble), `notes/wave3-dispatch.md`, `notes/prereview-2026-11-28.md`.
- **Owner answers:** `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (recent: A-NEXTPOS-IMPORT, A-ANKI-REF, A-DBCHECK, A-BUNDLE-TEMP, A-P18, A-PREACT-PROOF).
- **Memory:** `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/memory/`.
- **Gates:** `tools/gates/run.sh --level quick|merge|checkpoint --only Gx --paths "…"`; logs in `target/gates/`.
- **Card frame:** `app/src/card-frame/` (`protocol.ts`, `CardFrame.tsx`, runtime). Sandboxed iframe, opaque origin, key messages only over a private port (A-P11.04). The dev server answers the frame's null origin through `server.cors` in `app/vite.config.ts`; `e2e/frame-cors.spec.ts` guards it.
- **i18n:** `app/src/i18n/` with one catalogue per feature in `locales/en/<ns>.json`; `startup.test.ts` guards what the startup bundle may reach; pseudo-locales `en-XA` and `ar-XB` are for dev and tests only.
- **Last agents (ids, in case a PARTIAL must be resumed; otherwise dispatch fresh):** ui-study `afdb9216bc2043261` · ui-authoring `aa0cd59c3874da84d` · design-system `a0be06225def36a79`. A resume across master sessions may not work; if it fails, dispatch fresh and say so in the log.
- **Previous master's transcript:** `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/8e5f3bc9-d85b-4a88-b5fc-080b9f7aee45.jsonl`.
