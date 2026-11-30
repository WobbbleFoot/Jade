# Master handoff: 146/166, owner away, three fix builds and BATCH-22 in flight (written 2026-11-30T18:51Z)

You are the fresh master of Project Hercules. The product is **Jade** (inside the code too; existing `athena-*` names stay until step JADE-RENAME lands). The previous master is session `project-hercules-25` (id `9dfb31e2`, now listed as `fix-latex-sandbox-bypass`, ref `af6d8a`). It handed over at 68 % context with no compaction used, because the owner asked for a new master. Address the owner as **wobbblefoot**.

**The owner is away** from 2026-11-30T18:47Z for about 5 to 8 hours (back between about 2026-12-01T00:00Z and 03:00Z). You keep working and deciding. Read §0 first.

**Read in this order:**
1. This file.
2. `docs/orchestration/PREAPPROVED.md` (how to decide while the owner is away).
3. The last 80 entries of `LOG.md` and the latest `HANDOFF` entry.
4. `.claude/agents/master.md`, the Skills section, and `docs/orchestration/SKILLS.md` (binding review-skill rules since today).
5. `ORCHESTRATION.md` §2a, §6, §7 (items 1 and 12 are new), §8 and §12 (new today: new master announces itself; clean the USB stick; equal leadership for the security researcher; the compaction rule for the owner's absence).
6. `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (new today: A-I18N-DIGITS, A-I18N-RELOAD, A-I18N-LANGS) and the "Decisions the master took on 2026-11-30" section of `docs/OPEN_QUESTIONS.md`.
7. `plans/QUEUE.md`, `RISKS.md` (R34 is new).

**Before you act:** run `date -u`, `git status`, `git worktree list | wc -l`, `gh pr list`, `gh run list --branch main --limit 3`, and ListAgents. If the repo and the LOG disagree, trust the repo for code and the LOG for intent, and log a `RISK`.

---

## 0. Working while the owner is away

### 0.1 Pre-approval
Owner to the master, 18:47Z, verbatim: "Owner will be gone for about 5-8 hours let everyone know. Whatever changes that need my approval do come I pre approve of it and log what i preapproved of so when i come back i can see".

- A decision that would wait for the owner is taken on the **recommended and most reversible option**, and written into `PREAPPROVED.md` **in the same turn**: what, who asked, the options, why, how to undo. Add a `DECISION` line in LOG marked `pre-approved`.
- Hold anything that can wait at no cost.
- **Not covered, not done by anyone:** releases or tags, public deploys, signing keys or secrets, force-push or history rewrites, wholesale deletion of branches or worktrees, a product rename, spending money, legal matters, any session's permission settings.
- The ledger is empty as of this handoff.
- The session plan you must present per "plan first": write it in chat, log it as `PLAN`, and proceed under the pre-approval with a ledger entry ("session plan of master <name>"). Do not enter plan mode: agents are running, and plan mode pauses them (it happened again today, during a timed slot).

### 0.2 Compaction rule for this absence (owner, 2026-11-30, new)
Owner to the master, verbatim: "Write a detailed handoff to a new master and make a special rule that allows it to compact itself upto 5 times and still continue making decisions and work while the master is away".

- While the owner is away, the master taking over from this handoff **may be compacted up to five times and keep working and deciding**. This replaces the "one compaction" limit for that master until wobbblefoot is back. It is in ORCHESTRATION §12 and `master.md` (Context continuity, item 6).
- What makes that safe is the file state, so before each compaction is likely (context heavy) and right after each one:
  1. write a `HANDOFF` entry in LOG (active agents with ids, CI runs, waiting on, next three actions, open decisions);
  2. bring `BOARD.md` up to date;
  3. commit and push;
  4. after the compaction: read this file's §0–§3, the last 60 LOG entries, `PREAPPROVED.md` and the board, then continue. Log a `NOTE` "compaction N of 5".
- Count the compactions in the LOG. Before a sixth, or when the owner is back (the normal limit of one applies again from then, counting from zero unless the owner says otherwise), rewrite this file, commit, push, and ask for a fresh master.
- If the owner is still away and you are near a sixth: write the handoff, push, tell every peer, and stop dispatching and merging. Let running agents finish; their branches hold the work.

### 0.3 The previous master's session
- It stays open only as a **relay** for the agents it started (they can be resumed only from it). After your announcement it writes nothing to shared files and does not merge, push or dispatch.
- Send it the exact text to pass on, for example `quiet slot: go` to `a75bf9bd213302808`. It forwards each agent report to you in full.
- If it is no longer listed: read the agents' branches and report files, and re-dispatch fresh agents from the branch tips (this is how CCR-STUDY-SUMMARY-b and the PERF-CHECKPOINT proof were recovered today). Final hand-backs can also be read from `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/9dfb31e2-c1e9-4469-a127-f46a4e84eaf7/subagents/agent-<id>.jsonl` (the `SubagentHandback` tool call's `message`).

### 0.4 Announce yourself (owner rule, today)
Run ListAgents and send every reachable session one message: you are the new master, your session name, since when (`date -u`), master messages go to you. Log each as `MESSAGE`. Session names change by themselves; the short ref is the stable part.

---

## 1. State at 2026-11-30T18:51Z

- **main:** `8d126bd3` locally and on origin. Code tip is BATCH-20b `8bcd564c` (CSV-GUID-PARITY, CCR-STUDY-SUMMARY-b); the rest is docs. main's last full CI run was green (46471846204 on BATCH-20a + 21). The push run on BATCH-20b (46480656605) was in progress when last seen: **check it first**.
- **metrics.json:** tests rust 1466, vitest 1887, e2e 665; `ignored.rust` 3.
- **Disk:** /home 71 % (58 GB free), 40 worktrees. USB stick 67 %.
- **PROGRESS:** 146/166. Work today was follow-up and fix steps, tracked in `plans/QUEUE.md`, not P-steps.

### 1.1 In CI and waiting to merge
- **BATCH-22, PR #26**, branch `master/BATCH-22` @ `c6492eff`, CI run `46487056551` (linux gates pending at 18:51Z). Contents: JOBID-EXPORT `0d658ada`, LEARN-FETCH-LIMIT `44a09643`, APKG-MTIME-PARITY `9fdc4b57`, plus the master's doc wording (OPEN_QUESTIONS, ANKI_ANALYSIS §20, ipc.md). All three are reviewed and approved (LOG REVIEW entries).
- **Its local picture check** (G6 visual) is running in the old master's session: `PW_VISUAL=1 pnpm exec playwright test --grep @visual --workers=2`, in `.claude/integ/app`, log at `/run/media/wobbblefoot/Cache/tmp/BATCH-22-g6.log` (190 of 417 at 18:51Z). Pass = `417 passed` and a clean tree. If the log is incomplete or missing, re-run it yourself from `.claude/integ` (branch `master/BATCH-22`).
- **To merge:** in the main checkout `git merge --no-ff origin/master/BATCH-22` with the message style of the earlier batches, read back the author e-mail (must be the noreply address), `git push origin main`. Then: metrics from the CI G1 line, delete `target/` in the merged agents' worktrees, delete `Cache/tmp/BATCH-22-g6*` on the stick, put the stick's `df` line in the MERGE entry, tell apple-designer and the security researcher (the researcher re-bases its copy on this), watch main's push run including native macOS and Windows.

### 1.2 Agents running (started by the old master; resume only through it)
| Agent | Step | Id | Branch (tip at 18:51Z) | State and what comes next |
|---|---|---|---|---|
| core-storage | PERF-CHECKPOINT round 2, fix P1 | `a75bf9bd213302808` | `agent/core-storage/PERF-CHECKPOINT-r2` (`c57add09`) | Building. Will stop with "PARTIAL: QUIET SLOT NEEDED (proof)", about 25 min. Before granting: ask apple-designer and the security researcher to idle (the researcher runs up to a dozen reader agents). Then relay `quiet slot: go`. |
| templates | LATEX-GEN-a R1-a (containment) | `a823aa80fb707996a` | `agent/templates/LATEX-GEN-a-r1a` (`bfccc205`) | Building. Security fix; see §2.2. |
| ui-study | CARD-WRAP round 1 fix | `a6cc7bcf288b03118` | `agent/ui-study/CARD-WRAP-r1` (`3770eb71`) | Building, runs Playwright. See §2.3. |

Every other lane is idle. Finished agents of today are listed in LOG with their ids.

### 1.3 Peers
- **apple-designer** (listed as `smooth-animation-checks-plan`, ref `c651d9`; equal lead; top priority). On AW-PRIM (P19.03): parts a and b done, part c in progress (tint layer `93713f9a`, motion rule test `4ac38f3e`), merging main into its branch, Vitest only. It asks "quiet please" before picture runs. Standing asks from it: JADE-RENAME steps before the freeze; it runs the in-flight recipe on AW-PRIM itself; the part-b rename diff for `AppFrame.tsx`, `SplitView.tsx`, `palette-model.ts`, `themes.ts` before merge; a4's diff (RTL charts) before merge, and it regenerates a4's two RTL pictures on a4's branch on your word. New today: an owner-approved smoothness plan (23 parameters; `motion-rules.test.ts`; specs under `app/e2e/smooth/` with each AW-REF step). It will send measurements for **THEME-BOOT** (a wrong-coloured first frame at start-up; windows are not created hidden: checked). AW-GATE (the owner's review of the three rebuilt screens) is **not** pre-approved. Since about 18:55Z it may run up to four helper sub-agents at Fable 5.2, high effort (the owner's word to it, relayed: "You are allowed to create upto 4 subagents at Fable 5.2 high"), in AW-PRIM parts d and e, Vitest only; it tells you before adding worktrees and keeps none running while you ask for quiet. It treats the pre-approval as a relay: it takes only a recommended, reversible option that cannot wait, and sends you the five points for the ledger.
- **Security researcher** (listed as `whole-repo-security-audit`, ref `eb7269`; equal lead by the owner's word, ORCHESTRATION §12). Its default, by the owner's own answer to it: report findings to the master, change nothing. Phase 4 started 18:46Z; base `6689e522`, it refreshes after BATCH-22 lands. It may run up to 45 read-only helper agents. It asks for slots with "QUIET SLOT NEEDED ~N min": A (core tests + cli build, PoC runs), B (sync-server build and local instance), C (real-webview check with `tools/smoke`; give it this one). It sends a heads-up at once for anything High or Critical: **hold merges that touch it**, dispatch a fix, and write the decision in the ledger. Its report goes to `/run/media/wobbblefoot/Cache/tmp/SECURITY-RESEARCH/`; copy findings into `reports/` and `RISKS.md` without secrets.
- **Project Hercules chat agent** (ref `86bf28`): relays owner questions; always confirm with the owner directly.
- Peer relays are not owner approval. Under the pre-approval you decide yourself and write the ledger.

---

## 2. Open work, with what each needs

### 2.1 PERF-CHECKPOINT (core-storage) — round 2, plan `plans/PERF-CHECKPOINT-R2.md`
- Round 1 (the backup pauses and interrupts the checkpointer) removed `checkpointBusy` but missed its proof (7 of 8).
- Round 2 measured the real cause: the size trigger fires in the middle of one huge transaction (46 of 14,129 frames committed), that pass holds the checkpoint lock, so the COMMIT skips its own autocheckpoint and the whole flush lands under the backup's collection lock (408–692 ms, once 1,049).
- **Fix P1 (approved):** the size trigger also needs a committed backlog read from the `-shm` header; every read error falls back to today's rule. Proof: 8 runs under 1000 ms, `checkpointBusy` 0.
- This is the last round allowed. If the proof fails again: escalation per §10 becomes a ledger entry; the reversible choice is to merge nothing of PERF-CHECKPOINT and keep main as it is.
- Review: `adversarial-reviewer` applies (data safety). The round-1 diff was read in full by the old master with no finding.
- At integration: the ADR-0008 line (background PASSIVE checkpointer; `wal_autocheckpoint` 10000 backstop; `journal_size_limit` 4 MiB; the committed-backlog rule). Follow-ups queued: BACKUP-FLUSH-OUTSIDE-LOCK, BACKUP-SNAPSHOT-NOLOCK, CKPT-STOP-INTERRUPT.

### 2.2 LaTeX (templates) — plan `plans/LATEX-GEN-a-R1.md` (owner-approved in plan mode)
- Round 0 (`agent/templates/LATEX-GEN-a` @ `2d681e56`) will not merge as it is: its text check for dangerous commands can be bypassed, and on MiKTeX nothing else contains it.
- **R1-a (building):** a structural gate (no latex run without a recipe; a recipe only for a recognised TeX Live on Unix), refusal for MiKTeX, unknown, too old, and **Windows** (no vetted Job Object crate; the workspace forbids unsafe code), kill of the process group with `rustix` (one-off manifest grant for that line), filtered child PATH, output validation, the filter as a first filter only, tests 1–22 with a bypass corpus.
- **Every TeX fact is unverified** (no TeX on this machine). The owner's manual check **M1** (plan file, section 8) gates LATEX-GEN-UI: do not dispatch the UI step before M1 passes.
- Review R1-a with mp-code-review, code-review at `high`, and a second security read against the eight questions used for round 0 (LOG, the dispatch to agent `a9801a52c0549ea09`). Merge only after all three.
- Then **R1-b** (store bound to the planned collection, batches, plan-phase cancel and progress, issue codes with counts, `toolchain_available: Option<bool>`; **CCR-LATEX-1** granted: you regenerate bindings and update the mock and `ipc.md`).
- Queued: LATEX-GEN-UI, LATEX-COLPKG-GUARD, LATEX-WINDOWS, LATEX-SANDBOX.

### 2.3 CARD-WRAP (ui-study) — findings `plans/CARD-WRAP-R1.md`
- Round 0 used `overflow-wrap: anywhere`, which can break ordinary short words in tables and flex rows. Round 1: `break-word`, `:where()` instead of `@layer`, every wrapping test seen red by name, controls proven able to fail. Ordinary cards must render exactly as on main.
- apple-designer has read the plan; if a picture moves, it regenerates it. Your G6 at integration must show zero differences.
- Follow-up for you: **WEBVIEW-MINIMUMS** (state and configure minimum webview versions; none exist).

### 2.4 Approved plans not yet dispatched (each a fresh agent, `PHASE: BUILD`, with its `plans/<STEP>.md`)
| Step | Owner | Effort | Waits for |
|---|---|---|---|
| CUSTOM-SCRIPT-UI part a, then b | ui-authoring | medium | nothing (the capability group `cmds-custom-script` is on main). Lands before AW-PRIM; follow the redesign rules in the plan's answer 8. |
| I18N-LANGS a1 (loader, registry, parity tests, pseudo-locale, `fmt`, typed-number parser) | ui-authoring | medium | a short confirming plan first. Use the **fifteen** languages (A-I18N-LANGS; plan answer 10), Western digits shown, local digits accepted when typed (A-I18N-DIGITS). One step per agent: after CUSTOM-SCRIPT-UI-a or before it, your call. |
| I18N-LANGS a4 (RTL time-axis charts, A-RTL-CHARTS) | design-system | medium | a short confirming plan. Its diff goes to apple-designer before merge. |
| STREAK-JOIN (A-STREAK-ORPHANS) | queues-search | high | plan-first. It also takes the six CCR-STUDY-SUMMARY-b review nits (LOG REVIEW entry), and the `missed-day` mock case must be agreed with apple-designer. |
| JADE-RENAME part a, then part b | platform | high | **the freeze**, see §2.5. |
| JOBID-CROSS-WINDOW (R34), then JOBID-UI (ui-authoring), then JOBID-STRICT | platform | high | after JADE-RENAME. **CCR-JOBID-1** granted. |
| BRAND-JADE-b2 | platform | high | after JADE-RENAME. Carry b1's three review findings (LOG 13:12Z REVIEW BRAND-JADE-b1). 3-OS batch. |
| LATEX-GEN-a R1-b | templates | high | R1-a merged. |

Queued follow-ups (plan-first each) are in `plans/QUEUE.md` tiers 0.5 and 2: QUEUE-MISSING-CARD (RULE), QUEUE-STATES-ONE-READ, APKG-ALWAYS-NOTETYPE (+ the APKG test nits), APKG-UPDATE-DETAILS, SUMMARY-WINDOW-CLAMP, BENCH-CID (+ run the `study_summary` bench), EXPORT-CARDS-TEXT, DBCHECK-CANCEL-MID, MEDIACHECK-CANCEL-ATOMIC, SYNC-ON-CLOSE, ZOOM, MENU-UNHANDLED-FEEDBACK, and more.

### 2.5 The JADE-RENAME freeze (plan `plans/JADE-RENAME.md`, PLAN-OK with 16 answers)
1. Preconditions: BATCH-22 merged; the three running fix builds merged or parked on their branches (a parked branch runs the in-flight recipe later).
2. Tell apple-designer and the security researcher before it starts (the researcher cites paths plus a quoted line so findings survive).
3. Dispatch part a (script, tests, mechanical rename). Merges stop until it is on main. 3-OS CI (`gh workflow run ci.yml --ref <branch> -f platforms=all`).
4. At integration you: wire `jade_rename.py --check` into G0, run `mv ~/.cache/athena-target ~/.cache/jade-target`, regenerate bindings and the public-api snapshot.
5. Then part b (migration `0003` that deletes nothing, legacy-storage helper, theme format, sweepers; CCR `APP_SCHEMA_VERSION` 2 → 3 granted).
6. This is a large, mechanical, reversible change (one revert). Starting it while the owner is away is within the approved session plan; put a ledger entry when you start the freeze.

### 2.6 Checkpoint debt
CP-06 (R15) is overdue by many merges: `tools/gates/run.sh --level checkpoint`, a bench baseline (`metrics.json` `"benches": {}` is empty), `ponytail-debt`, `codebase-design`, `test-audit` (report only). The whole-repo security audit part is now the researcher's work. The owner's absence is a good night window: agree it with apple-designer and the researcher. The nightly heavy CI job runs at 03:17Z: check it after.

---

## 3. Next actions, in order
1. Announce yourself (§0.4). Check main's run `46480656605` and PR #26's run `46487056551`.
2. Present and log the session plan; ledger entry (§0.1).
3. Merge BATCH-22 when CI and the picture check pass (§1.1).
4. As the three fix builds report: review each with the binding skills (§5), integrate, merge. Grant the PERF proof slot when asked.
5. Dispatch §2.4's ready steps into idle lanes: CUSTOM-SCRIPT-UI-a, I18N a1 and a4 confirming plans, STREAK-JOIN plan.
6. The freeze and JADE-RENAME (§2.5), then JOBID-CROSS-WINDOW and BRAND-JADE-b2.
7. Act on the security researcher's findings as they arrive.
8. CP-06 in the night window.

---

## 4. Waiting for wobbblefoot on return
- **`PREAPPROVED.md`**: everything decided in their absence.
- **M1**, the manual TeX check, before LATEX-GEN-UI (plan file, section 8), and M2, M3.
- The interim decisions in `OPEN_QUESTIONS.md` ("Decisions the master took on 2026-11-30"): goddess phrases stay; rename clean breaks; `<pre>` wraps; LaTeX off by default with a stricter header check; no LaTeX generation on MiKTeX, unknown distributions or Windows for now; Portuguese is one catalogue.
- AW-GATE (apple-designer's three rebuilt screens).
- Custom themes ("decide later"); a `just dev` check; the screen-reader pass (P15.04b); signing certificates (P16.03+).
- The dead agent's uncommitted notes edit in `.claude/worktrees/agent-ada21c1ad01dca716` (dropped; low value).

---

## 5. How work flows (unchanged parts are in ORCHESTRATION; these are today's changes and traps)

**Review, binding since today (owner; `master.md` Skills, ORCHESTRATION §7 items 1 and 12, §8):**
- Every review: `mp-code-review` with the spec handed over (the plan file, the owner answers), and the built-in `code-review` at `medium` (`high` for critical-path or data-safety steps). Plus at most two that apply: `m15-anti-pattern`, `security-review`, `adversarial-reviewer`, `red-green-proof`, `ponytail-review`.
- How it was run today, to save context: `code-review` as `Skill(code-review, "<level> <branch>")` (it runs as a background fork and returns JSON findings); `mp-code-review` as **one** read-only general-purpose sub-agent with two headings (Standards, Spec) and a tight word limit, given the diff command, the plan path and what to check. Verify at least the important findings yourself before acting.
- Each `REVIEW` entry carries `skills=` and `spec=complete` or `spec=deferred:<item>→<open step>`. **No silent deferral:** a part of the step not in the diff must name an open step, or you create and log one before approving.
- Verify the agent's skills from its transcript before accepting a report: `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/<project>/<your session id>/subagents/agent-<id>.jsonl | sort -u`.

**Dispatch:**
- Plan-first, two fresh agents (plan, then build). Save a plan by extracting the `SubagentHandback` message from the agent's transcript into `plans/<STEP>.md` (the old master did this with a short Python snippet each time; see LOG for the pattern), then append "Master's answers".
- Each brief starts with the Skill line, names the plan file, the base, the branch, the grants, and `tools/agent-target.sh <agent>` as the first command.
- Fix work at `effort: high`; ordinary steps at the default.
- Sub-agents cannot message you mid-run. For a quiet machine they stop with "PARTIAL: QUIET SLOT NEEDED" and you resume them by id.
- A branch cut before a later merge needs `git merge --no-edit main` first; say so in the brief.

**Integrate:** `.claude/integ`, `git checkout -b master/BATCH-<n> origin/main`, merge `--no-ff`, master edits, push, PR. The `linux` job is the only place the suites run. Locally only G6 visual when `app/` or `e2e` changed. Notes-file and `OPEN_QUESTIONS.md` conflicts are common: keep both sides.

**Machine:** one heavy job at a time; apple-designer first; timed slots need everyone idle, including the researcher's helpers. The picture check takes 9 min quiet and 21 min at load 20.

**USB stick (owner, today):** whenever you clear build folders after a merge, also delete that batch's folders under `Cache/tmp/` and put the stick's `df` in the MERGE entry. Do not clear `Cache/sccache` by hand.

---

## 6. Mistakes of the previous master today (logged as MISS or RISK; don't repeat)
1. Wrote the BOARD's header time and twelve "Since" cells from estimates. Every time you write comes from `date -u` in the same command or from a LOG entry.
2. Left the stick's temp folders of merged batches in place until the owner asked.
3. Plan mode ran during a timed measuring slot (the owner's `/plan`). If the owner types `/plan` while agents run, say at once what it pauses.
4. A batch's snapshot and generated files: run `git status` as the last step of every integration (an earlier master's lesson, still true).
5. Gave an agent an instruction it did not follow (generate a fixture only on a quiet machine): check such conditions in the report, and say in the review when one was skipped.

---

## 7. Risks in play (`RISKS.md` has the rows)
| Risk | State | What you do |
|---|---|---|
| R34 job ids collide across windows; any window with `cmds-jobs` can cancel any job | open, new | JOBID-CROSS-WINDOW after the rename |
| LaTeX containment | open | §2.2; nothing is exposed while generation has no UI |
| R15 checkpoint debt | open | §2.6 |
| R31 optical size in WebKitGTK | fixed on AW-PRIM's branch | closes when AW-PRIM merges |
| R33 fixed 5 s ready waits | open | GALLERY-LAZY only on a trigger (see the standing rules with apple-designer in earlier handoffs and LOG) |
| R19 total bundle, startup headroom about 13 KB on AW-PRIM | open | a budget re-measure is the owner's call |
| R24, R26 Preact | held (A-PREACT-HOLD) | no merge before AW-CLEAN |
| R3 screens on mocks | open | WIRE- steps after backend merges |
| main's push run can fail in the runner's package-install step | seen once today | re-check the next run; add a retry if it repeats |

---

## 8. Owner policies (all still hold)
- The name wobbblefoot; plain status in the ≤ 12-line format; up to 10 agents; skills verified; the `Co-Authored-By: Claude <noreply@anthropic.com>` trailer and the noreply e-mail on every commit; named-file staging.
- No tags, releases, publishing, signing, deploys, renames or force-push without the owner's explicit go-ahead.
- Non-commercial forever; Anki compatibility both ways; tests may only grow; refused commands are reported, never disguised, never run for an agent; Anki's source only from `tools/parity/anki-ref/`; always `date -u`.
- Plan first; log everything (the most important rule); equal leadership with apple-designer and the security researcher; CI speed policy; no shareable pages unless asked.
- New today: a new master announces itself; the stick is cleaned with the build folders; binding review skills; pre-approval while away with a ledger; up to five compactions for the master working through this absence.

---

## 9. Where things are
- Log, board, risks, metrics, queue: `docs/orchestration/{LOG,BOARD,RISKS}.md`, `metrics.json`, `plans/QUEUE.md`. The board was last regenerated at 17:27Z and is stale: **regenerate it from the LOG first**.
- Plans written today: `plans/{JADE-RENAME,LEARN-FETCH-LIMIT,APKG-MTIME-PARITY,LATEX-GEN,LATEX-GEN-a-R1,CARD-WRAP,CARD-WRAP-R1,JOBID-EXPORT,CUSTOM-SCRIPT-UI,I18N-LANGS,PERF-CHECKPOINT-R1,PERF-CHECKPOINT-R2,JOBID-CROSS-WINDOW}.md`.
- Research: `notes/i18n-language-research.md`.
- Handoffs: `handoffs/SECURITY_RESEARCHER_HANDOFF.md`, apple-designer's on its branch.
- The owner-approved LaTeX plan as shown in plan mode: `~/.claude/plans/smooth-bouncing-wolf-of-9dfb31e2-c1e9-4469-a127-f46a4e84eaf7.md` (the same text is in `plans/LATEX-GEN-a-R1.md`).
- The previous master's transcript: `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/9dfb31e2-c1e9-4469-a127-f46a4e84eaf7.jsonl`.
