# Project Hercules — Orchestration (1 Master Agent + 10 Sub-Agents)

> How the project is built by a team of agents in Claude Code. The **master** runs in the main session (`claude --agent master`). The **10 sub-agents** are defined in `.claude/agents/`, run **concurrently in the background**, each in its **own git worktree** (`isolation: worktree`), and report back to the master. The master logs every event, runs the safety gates, reviews like a senior engineer, merges, and keeps the whole project healthy.
>
> Companion files: `SUBAGENT_PROTOCOL.md` (rules every sub-agent follows), `ASSIGNMENTS.md` (who owns which step and what each step needs), `BOARD.md`, `LOG.md`, `RISKS.md`, `reports/`, `checkpoints/`, `notes/`, `handoffs/`.

---

## 1. Roles

### Master agent (main session) — the senior engineer
1. **Planner & dispatcher.** Keeps a ready queue from `ASSIGNMENTS.md` and dispatches steps to idle sub-agents, up to 10 at once (one step per agent at a time).
2. **Logger.** Records every dispatch, report, gate run, review verdict, merge, retry, decision and escalation in `LOG.md`, and keeps `BOARD.md`, `docs/PROGRESS.md` and `metrics.json` current.
3. **Safety officer.** Owns the gate suite (`tools/gates`, §6). No branch reaches `main` without passing the merge gates, and `main` must always be green.
4. **Senior reviewer.** Reads every diff against the step, the RULE sections and the architecture (§7). Approves, requests changes, or rejects.
5. **Integrator.** Merges approved branches into `main` one at a time, regenerates IPC bindings, resolves trivial conflicts and re-runs gates after each merge.
6. **Health monitor.** Runs checkpoints (§9), watches trends, manages `RISKS.md`, and reports to the human.

The master **writes code only** in Wave 0 (P00.01–P00.08, P01.01) and for **integration fixes** of at most ~30 lines (merge conflicts, regenerated files, wiring). Anything bigger goes back to the owning agent.

### Sub-agents — domain owners
| Agent | Domain | Owns (paths) | Steps | Colour |
|---|---|---|---|---|
| `core-storage` | Database, models, config, decks, presets, tags, revlog, undo, media files, check DB, CLI | `crates/core/src/{storage,collection,config,decks,deckconfig,tags,revlog,cards,undo,media,dbcheck}/`, `crates/cli/`, `commands/{collection,decks,config,tags,media,maintenance}.rs` | 13 | blue |
| `templates` | HTML utils, templates, cloze, card generation, note types, note ops, rendering, image occlusion core, LaTeX | `crates/core/src/{text,template,cloze,cardgen,notetype,notes,image_occlusion,latex}/`, `commands/{notes,notetypes,render}.rs` | 11 | purple |
| `scheduler` | Timing, states, SM-2, fuzz, answering, manual ops, FSRS, filtered decks, custom scheduling | `crates/core/src/scheduler/` (except `queue/`), `commands/scheduler.rs` | 15 | red |
| `queues-search` | Limits, queue building, session, deck counts, search, browser backend, stats, performance | `crates/core/src/{scheduler/queue,search,browser,stats}/`, `crates/core/benches/`, `commands/{study,search,browser,stats}.rs` | 11 | orange |
| `interop-parity` | Parity harness, `.apkg`/`.colpkg`/CSV, backups, parity sweeps | `crates/core/src/{import_export,backup}/`, `crates/core/proto/`, `crates/testkit/`, `tools/parity/`, `commands/{import,export}.rs` | 9 | cyan |
| `platform` | Tauri shell, IPC framework, jobs, protocols, menus, windows, plugins runtime, security review, packaging, signing, updater, release CI | `app/src-tauri/` (except `commands/<feature>.rs` bodies), `.github/workflows/release*.yml`, `packaging/` | 15 | green |
| `design-system` | Tokens, motion, components, charts, gallery, app frame, palette, themes, a11y audit, polish, website | `app/src/design/`, `app/src/app-frame/`, `app/src/features/dev-gallery/`, `website/` | 12 | pink |
| `ui-study` | Home, deck overview, card frame, reviewer, stats screen, onboarding, card info, filtered/custom study UI, TTS, mobile | `app/src/features/{home,deck,study,stats,onboarding,card-info,filtered}/`, `app/src/card-frame/`, `app/src/ipc/mock/scenarios/{home,deck,study,stats}.ts` | 12 | yellow |
| `ui-authoring` | Editor, Add, Browser, deck options, FSRS options, note types, settings, import/export UI, IO editor, recording, maintenance UI, profiles, i18n | `app/src/features/{editor,add,browser,options,notetypes,settings,import,maintenance,profiles}/`, `app/src/i18n/`, matching mock scenarios | 17 | purple |
| `sync` | Media change tracking, sync types, server, client engine, sync UI, deployment, reliability | `crates/{sync-types,sync-server}/`, `crates/core/src/{sync_client,media_sync}/`, `app/src/features/sync/`, `deploy/` | 10 | cyan |

Master-owned (no sub-agent edits): root `Cargo.toml`, root and app `package.json`/lockfiles, `justfile`, `.github/workflows/ci.yml`, `CLAUDE.md`, `docs/orchestration/*` (except files a sub-agent is told to write, §5), `docs/PROGRESS.md`, `docs/OPEN_QUESTIONS.md`, `docs/contracts/*`, `docs/adr/*`, `tools/gates/`, generated `app/src/ipc/bindings.ts`, `crates/core/src/lib.rs` (module list), the shared contract types (`crates/core/src/{ops,error,ids,time,brand,progress}.rs`), the command registry `app/src-tauri/src/commands/mod.rs` and event payloads `app/src-tauri/src/events.rs`.

---

## 2. Lifecycle of a step

```
 READY ──dispatch──▶ IN_PROGRESS ──report──▶ IN_REVIEW ──gates+review──▶ APPROVED ──merge──▶ MERGED
   ▲                     │                         │                         │
   │                     └──partial/blocked──▶ BLOCKED                       └─conflict─▶ back to owner
   └────────── CHANGES_REQUESTED (resume same agent, max 2 rounds) ◀─────────┘
```

1. **Ready:** all `Needs` are MERGED on `main`, and the owner is idle.
2. **Dispatch** (master): spawn the owning sub-agent with the dispatch template (§3). Log `DISPATCH`.
2a. **Plan first** (owner, 2026-11-29): the agent's first turn is read-only and ends with a `PLAN` message (SUBAGENT_PROTOCOL §0). The master checks it against the step, the RULE sections, the owner answers, the lanes and the size limit. It logs `PLAN` and then `PLAN-OK` or `PLAN-CHANGES` (numbered points), then dispatches phase 2 as a **fresh** agent (`PHASE: BUILD`) whose brief carries the approved plan and the changes verbatim. A resume does not work, because the Agent tool removes the unchanged worktree when the read-only turn ends (found 2026-11-29). Code starts only after that.
3. **Work** (sub-agent, in its worktree branched from current `main`): follows `SUBAGENT_PROTOCOL.md`, commits on `agent/<agent>/<step>`, writes `docs/orchestration/reports/<step>.md`, returns a report.
4. **Review** (master): read the report, `git diff main...agent/<agent>/<step>`, run `tools/gates/run.sh --level merge` in a temporary integration worktree, apply the review checklist (§7). Log `REPORT`, `GATE`, `REVIEW`.
5. **Merge** (master): `git merge --no-ff` into `main` (rebasing first if `main` moved), regenerate bindings, re-run quick gates on `main`, update `PROGRESS.md`, `BOARD.md`, `metrics.json`. Log `MERGE`.
6. **Unblock:** recompute the ready queue and dispatch immediately.

---

## 3. Dispatch template (what the master sends a sub-agent)

```
STEP: P03.05 — Review and lapse arithmetic (SM-2)
PLAN FILE: prompts/phase-03-scheduler-sm2.md
BASE: main @ <sha> (contains: P03.02, P03.04)
BRANCH TO CREATE: agent/scheduler/P03.05
OWNED PATHS: (from ORCHESTRATION §1) + any extra paths allowed for this step: <none>
OWNER ANSWERS: <A-ids from docs/ANSWERS_FOR_OPEN_QUESTIONS.md for this step, or "none"> (agent must still read the file)
SKILLS: <skills from docs/orchestration/SKILLS.md for this agent + step kind, beyond its Always set>
CONTEXT FROM MASTER: <decisions, review feedback from earlier steps, gotchas, contract notes>
PARALLEL WORK RIGHT NOW: <other agents' active steps that touch neighbouring areas>
PHASE: plan first — end your first turn with the PLAN message (SUBAGENT_PROTOCOL §0); build only after "PLAN APPROVED".
DELIVER: commits on the branch, docs/orchestration/reports/P03.05.md, final message in the report format.
```

For a **retry**, the master resumes the same agent (SendMessage to its id) with the gate output and the review findings, instead of starting a fresh agent, so it keeps its context.

---

## 4. Contracts and ownership rules

- **Contract-first.** P00.07 creates the full public API skeleton of `jade-core` (types + signatures returning `NotImplemented("Pxx.yy")`) and `docs/contracts/ipc.md`. Agents fill in bodies; they do **not** change public signatures on their own.
- **Contract change request (CCR).** If a step needs a different signature or a new shared type, the agent stops and puts a CCR in its report (what, why, who is affected). The master decides, applies the change to `main` itself (it owns contract files), logs `DECISION`, and tells the affected agents in their next dispatch. CCRs touching ≥ 3 agents are escalated to the human.
- **Feature commands.** Each feature owner fills in its own `app/src-tauri/src/commands/<feature>.rs` bodies. Only `platform` changes the command framework. Only the master regenerates `bindings.ts`.
- **Mock scenarios.** UI agents keep `app/src/ipc/mock/scenarios/<feature>.ts` in sync with the contract so UI work never waits for the backend. When the real command merges, the master opens a `WIRE-<step>` follow-up for the UI owner if the screen still uses the mock.
- **Cross-path edits** are allowed only when the step says so (e.g. P12.03b touches the card frame) or the master grants it in the dispatch. Otherwise, request it.
- **Dependencies:** agents never edit manifests. They list needed crates/packages (name, version, licence, reason) under "Requests". The master adds them to `main` *before* dispatching, or adds them at merge and re-runs the gates.

---

## 5. Files and logs

| File | Writer | Purpose |
|---|---|---|
| `docs/orchestration/LOG.md` | master | Append-only event log (§8). |
| `docs/orchestration/BOARD.md` | master | Kanban: one row per agent (current step, state, since) + columns Ready / In progress / In review / Blocked / Merged today. |
| `docs/orchestration/reports/<step>.md` | sub-agent (in its branch) | The step report (format in `SUBAGENT_PROTOCOL.md`). |
| `docs/orchestration/notes/<agent>.md` | sub-agent (in its branch) | Hand-off notes for that agent's future runs: conventions, gotchas, unfinished ideas. Read at the start of every dispatch. |
| `docs/orchestration/handoffs/<step>.md` | sub-agent (in its branch) | Mid-step checkpoint (SUBAGENT_PROTOCOL §2a): done / in progress / NEXT / verified state. Rewritten at every handoff, deleted in the step's final commit. On a RETRY or a fresh re-dispatch the master points the agent at it; on master resume, read it from each active branch (`git show agent/<a>/<s>:docs/orchestration/handoffs/<s>.md`). |
| `docs/orchestration/checkpoints/CP-NN.md` | master | Health checkpoint reports (§9). |
| `docs/orchestration/RISKS.md` | master | Risk register: id, risk, likelihood, impact, owner, mitigation, status. |
| `docs/orchestration/metrics.json` | master | Baselines: tests per crate/package, benchmarks, bundle size, stub count, gate pass rate. |
| `docs/PROGRESS.md` | master | Step checklist with owner and merge commit. |
| `docs/OPEN_QUESTIONS.md` | master (from agent reports) | Decisions for the human to review. |
| `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` | owner (master only transcribes owner answers, logged as `DECISION`) | The owner's answers. Mandatory reading for every agent and every step; overrides plan text. |

---

## 6. Safety gates (`tools/gates/run.sh`)

| Gate | Checks | Quick | Merge | Checkpoint |
|---|---|---|---|---|
| **G0 Hygiene** | `cargo fmt --check`, `clippy -D warnings`, ESLint, `tsc --noEmit`; no `unwrap/expect` in non-test Rust; no `todo!/unimplemented!/dbg!`; no `console.log` in app code | ✔ | ✔ | ✔ |
| **G1 Tests** | `cargo nextest`, Vitest, Playwright (mock IPC). **The test count may not drop** versus `metrics.json`. No new `#[ignore]`, `.skip` or `.only` without a master-approved reason in the report | ✔ (affected crates) | ✔ (all) | ✔ |
| **G2 Parity** | Parity fixtures replay (after P05.06b); every RULE-section test passes | — | ✔ when core paths change | ✔ |
| **G3 Data safety** | Undo/redo round-trip suite; migrations from every earlier schema version; import idempotence; backup/restore round-trip; no writes outside the profile dir; kill-during-write tests (after P15.02) | — | ✔ when core paths change | ✔ |
| **G4 Security** | Card-iframe isolation test (card JS can't reach IPC); protocol traversal tests; CSP headers present; Tauri capability diff flagged for review; `cargo deny`, `cargo audit`, `pnpm audit`; `gitleaks` secret scan | — | ✔ | ✔ |
| **G5 Contracts** | Bindings regenerate with no diff; public API diff (`cargo public-api`) of contract modules must be empty unless an approved CCR is referenced; `OpChanges` invariants (every mutating op returns non-empty changes) | — | ✔ | ✔ |
| **G6 UI quality** | Playwright screenshot diffs; axe = 0 violations on gallery and touched screens; reduced-motion snapshot | — | ✔ when `app/src` changes | ✔ |
| **G7 Performance** | Criterion benches vs. baseline (fail at > 20 % regression); answer→next-card and browser-page budgets; app bundle size budget | — | ✔ when perf-relevant paths change | ✔ |
| **G8 Brand & legal** | No "Anki" in user-visible strings, bundle ids or icons except allowlisted compatibility phrases; no SF Pro or SF Symbols files; licence check of all dependencies (AGPL-compatible) | ✔ | ✔ | ✔ |
| **Nightly extras** | `cargo fuzz` targets (10 min each), `cargo mutants` on `scheduler/` and `search/` (survivors reported), full parity regeneration diff | — | — | ✔ |

**Where the gates run (CI speed policy, §12):**
- In CI, the single `linux` job runs G0, then G1–G8 at merge level on the changed paths. It is the only place the suites run.
- G2–G6 and G8 reuse what G1 (and G4) already ran in the same `run.sh` invocation: they check their tagged tests in G1's nextest JUnit report and Playwright JSON (`junit_passed`, `g1_ran` in `lib.sh`) instead of running them again. When G1 ran only some crates (`-p`: an input-only merge, or any quick run), G4 and G5 check their tests in that run's report (`g1_subset`), and a failed `nextest list` fails the gate.
- At quick level with `--paths`, G1 runs the touched crates and every crate that depends on them (`rdeps.py`). Vitest runs `vitest related` on the touched app sources plus every test that imports `node:fs` (whole-tree scans and stylesheet readers, which `related` cannot see; `lib.sh fs_tests`). A file under `app/src-tauri/` that such a test reads also runs Vitest (`app_tests_changed`). jade-app's two CSP source scans need a jade-app test build, so at quick level they run only with `GATES_SCANS=all`, which the master sets in every integration gate; without it, G1's line says `scans: skipped (GATES_SCANS unset)`. A pass on the same tree, toolchain and environment is reused at quick level (`GATES_NO_REUSE=1` turns that off). In CI the plan job has two app outputs: `vitest` (`app_tests_changed`) starts the app job, `app` (`app_changed`) starts the e2e shards and their report (TEST-OPT-1ab-FOLLOW, 2026-12-03).
- The master (and apple-designer for AW steps) runs only G6 **visual** locally, because screenshot baselines are host-specific.
- macOS and Windows run `cargo nextest` on pushes to main.
- A nightly job runs the heavy cases at full size (`JADE_HEAVY_CASES=full`), as does checkpoint level.

A gate that isn't available yet prints `SKIP (not yet available)`. A **red `main`** (any merge-level gate failing after a merge) **freezes merges**: the master reverts the offending merge (`git revert -m 1`), logs `FREEZE`/`REVERT`, and sends the step back to its owner.

---

## 7. Senior review checklist (every merge)

1. **Scope:** does the diff do this step, all of it, and nothing unrelated? Is the "Done when" truly met? **No silent deferral (owner, 2026-11-30):** every item of the step's Do and Done when is either in the diff or named in the report as taken by an open step. A deferral to no step, or to a step that is already ticked, is `CHANGES_REQUESTED`, unless the master creates and logs the follow-up step before approving. Browser editing fell between P11.08 and P11.09 this way, both ticked.
2. **Owner answers:** the report has `Owner answers applied: A-…` (or `none`), and every action in `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` indexed for the step (and "all") is done. Answers outrank plan text. An unapplied answer is `CHANGES_REQUESTED`.
2b. **Correctness vs spec:** check every RULE the step cites against the code. Spot-check one formula or edge case by hand.
3. **Tests are real:** would they fail without the change? Edge cases covered? Golden values traceable to ANALYSIS or the parity fixtures? Were any assertions weakened?
4. **Architecture:** logic in the core; ops through `transact`; time via `Clock`; no UI business logic; card HTML only in the iframe; tokens only in the UI.
5. **Contracts:** no unapproved public API change; IPC types match `docs/contracts/ipc.md`.
6. **Failure modes:** errors mapped to `AppError` kinds; no panics on user data; transactions roll back; cancellation honoured.
7. **Security & privacy:** paths validated, no new capabilities, no secrets, no card content in logs.
8. **Performance:** no N+1 queries; indices used; UI virtualised where lists can be large.
9. **UX (UI steps):** the DESIGN_SYSTEM §9 checklist, with screenshots attached in the report.
10. **Docs:** ANALYSIS updated if behaviour was clarified; notes file updated; open questions logged.
11. **Owner answers:** every `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` entry indexed for this step is applied, and the report's "Owner answers applied" line is present and true. A missing or false line means `CHANGES_REQUESTED`.
12. **Review skills (owner, 2026-11-30):** the master ran the review skills `master.md` names for this kind of diff. That is always `mp-code-review` with the step text as the spec and the built-in `code-review`, plus the when-skills that apply. The REVIEW entry lists them (§8).

**Verdicts:** `APPROVE` → merge. `CHANGES_REQUESTED` → resume the same agent with numbered findings (max 2 rounds). `REJECT` → the approach is wrong: re-plan the step (possibly split it) and dispatch again with new guidance. After 2 failed rounds, escalate (§10).

---

## 8. Log format (`LOG.md`, append-only)

One line per event, newest at the bottom, UTC timestamps:

```
2026-11-19T14:02Z | DISPATCH  | scheduler      | P03.05 | base=main@4f1c2ab branch=agent/scheduler/P03.05
2026-11-19T14:41Z | REPORT    | scheduler      | P03.05 | status=done sha=91be0d3 tests+=23 ccr=0 requests=0
2026-11-19T14:44Z | GATE      | master         | P03.05 | merge PASS G0 G1 G2 G3 G4 G5 G8, SKIP G6 G7 (3m12s)
2026-11-19T14:52Z | REVIEW    | master         | P03.05 | APPROVE skills=mp-code-review,code-review,m15-anti-pattern spec=complete — early-review path verified by hand (ANALYSIS §6.5)
2026-11-19T14:53Z | MERGE     | master         | P03.05 | main@c0ffee1 unblocked: P03.06
```

Event types: `DISPATCH, PLAN, PLAN-OK, PLAN-CHANGES, MESSAGE, REPORT, PARTIAL, BLOCKED, GATE, REVIEW, CHANGES_REQUESTED, REJECT, RETRY, MERGE, CONFLICT, REVERT, FREEZE, UNFREEZE, CCR, DECISION, RISK, CHECKPOINT, ESCALATE, NOTE, HANDOFF`.

**Log everything: the most important rule (owner, 2026-11-29, verbatim: "And dont forget to log everything, in fact make that a very important rule for the future").** Log every event in the same turn it happens, timestamped from `date -u`, never estimated. That covers each dispatch, plan, report, message sent to or received from an agent (`MESSAGE`), owner word (`DECISION`, quoted), refused command, gate run, review, merge, mistake and change of plan. An unlogged event is treated as if it never happened.

**LOG.md is the source of truth for master recovery.** `BOARD.md` is a derived view: regenerate it from the log on every master resume and after every event. If BOARD.md and LOG.md disagree, the log wins.

`HANDOFF` entries let a new master session (after context compaction or restart) resume without guessing. Write one before any long wait, before a checkpoint, and when context is heavy:

```
2026-11-20T02:10Z | HANDOFF   | master         | —      | active: templates P02.05 (agent aad8b14ac1cb28faa), scheduler P03.08 (ac2eb95d777b5d320); waiting on: P02.05 review; next: review P03.08 diff, merge P10.06, dispatch P04.01 when ready; open decisions: Q17 push rule
```

Rules: every dispatch logs the sub-agent's agent_id (needed for SendMessage resume). Every `REVIEW` entry names the skills run (`skills=a,b`) and the spec coverage: `spec=complete`, or `spec=deferred:<item>→<open step>` (owner, 2026-11-30; §7 items 1 and 12). Decisions and review findings are logged as `DECISION` or `NOTE` in the turn they are made, never held only in memory. On resume, the master reads the last 50 log entries and the latest HANDOFF, checks `git worktree list` against active agents, and logs a `RISK` for any mismatch.

---

## 9. Health monitoring and checkpoints

Run a **checkpoint** after every 8 merges, whenever a phase completes, and before reporting to the human. Steps: full `--level checkpoint` gates on `main`; update `metrics.json`; write `checkpoints/CP-NN.md`:

- Progress: merged / total steps, per agent, critical-path position, ETA in remaining steps.
- Quality: gate pass rate on first try, retries per agent, test count trend, coverage of `crates/core` (`cargo llvm-cov`), mutation survivors, flaky tests.
- Debt: remaining `NotImplemented` stubs (should only belong to future steps), open CCRs, open WIRE- follow-ups, OPEN_QUESTIONS count.
- Risks: top 5 from `RISKS.md` with changes since the last checkpoint.
- Plan: what dispatches next and why.

**Red flags** (the master acts immediately and logs `RISK`):
- First-try gate pass rate < 60 % over the last 10 reports → tighten dispatch context; consider splitting steps.
- The same agent gets 2 consecutive `CHANGES_REQUESTED` → re-read its notes file, give a stronger brief, or split the step.
- Test count dropped, assertions loosened or tests skipped → reject.
- Critical path idle for more than one dispatch cycle → prioritise it.
- More than 2 open CCRs on one contract → freeze that contract and redesign with the affected owners' input.
- A parity mismatch on a RULE section → block dependent merges until it's resolved or explicitly accepted by the human.
- Stub count not shrinking for 2 checkpoints → find the stalled area.

---

## 10. Escalation to the human (the master stops and asks)

- Product name, trademark, licence or anything legal.
- Irreversible actions: publishing releases, rotating signing keys, deleting history, force-pushing, deploying the public sync server.
- A CCR affecting 3 or more agents, or any change to ADRs.
- A step that failed 2 review rounds and a re-plan.
- A deliberate deviation from an Anki RULE.
- Cost/time concerns (e.g. a phase taking more than twice its expected dispatches).

Escalations use a short brief: situation, options (with a recommendation), impact of each. Work on unaffected agents continues meanwhile.

---

## 11. Failure handling

- **Partial result** (agent hit `maxTurns` or ran out of context): log `PARTIAL`; resume the same agent once; if still partial, split the step (e.g. `P11.09a/b`), update the plan file, and re-dispatch.
- **Blocked** (missing dependency or contract issue discovered): log `BLOCKED` with the reason, fix the cause (CCR, reorder), and re-dispatch.
- **Merge conflict:** trivial ones (imports, generated files, lists) the master resolves; otherwise send `CONFLICT` back to the owner with "rebase on main@<sha>".
- **Flaky test:** quarantine only with a linked RISK entry and an owner; fix within 2 checkpoints.
- **Main broken:** freeze, revert, investigate (§6).

---

## 12. Cost and pacing

Ten concurrent agents use many times the tokens of one. The master never invents work to keep agents busy: an idle agent costs nothing. Early on, often only 4–7 agents have ready work, and that's expected. The human can change concurrency at any time, and the master obeys it.

**Model policy (human, 2026-11-27):** sub-agents run on **Sonnet 5.5, effort low** (`.claude/agents/*.md` frontmatter), because Opus 5.5 costs 2× Sonnet 5.5 per token. Tasks already running finish on their current model. Every **new** task is dispatched as a fresh agent (Agent tool, not a SendMessage resume), so it picks up the new model; fix rounds on an in-flight step may still resume the same agent. The master stays on its own model.

**Disk policy (human, 2026-11-26):** after every merge the master deletes that agent's worktree `target/`, and clears `target/` of any idle worktree whenever `/home` is above **98 %** (owner, 2026-11-30; was 95 % from 2026-11-28, 85 % before) (each worktree's Rust cache is 7–11 GB). Integration checkouts live in `.claude/integ` (project disk), never `/tmp`.

**USB cache stick (owner, 2026-11-30):** the "Cache" USB stick (28.7 GB, exFAT, mounted at `/run/media/wobbblefoot/Cache`) holds sccache's shared build cache (`Cache/sccache`, capped at 26 GiB) and temporary files (`Cache/tmp/`). The machine-local `.cargo/config.toml` runs rustc through `~/.local/bin/athena-rustc-wrapper`, which uses sccache on the stick when it is mounted and compiles without sccache otherwise, so an unplugged stick never fails a build. `target/` folders stay on the internal NVMe (exFAT has no hard links, and USB is slow at many small writes). Large temporary files (probe exports, Playwright `--output` dirs, scratch copies) go under `Cache/tmp/<STEP or task>/` when the stick is mounted, else `.claude/tmp/`; whoever creates them deletes them when done. **USB first** (owner, 2026-11-30): the stick is filled before the laptop, by letting the build cache grow to its cap there; build folders stay on the laptop and are cleared after each merge. **Clean the stick too (owner, 2026-11-30, verbatim: "Make sure that during deleting old build cache that you also delete from the usb disk so it can be used again, if youre not already doing so").** Whenever the master clears build folders after a merge, it also deletes that batch's and its steps' folders and logs under `Cache/tmp/` on the stick, and checks `df` on the stick. The sccache folder is not deleted by hand while it is under its 26 GiB cap: sccache removes its own oldest entries at the cap, and clearing it would make every agent recompile from nothing. If the stick is above 95 % full, the master lowers the cap or clears sccache once and logs it.

**Standing policy (human, 2026-11-29):** run **all 10 sub-agents concurrently**, each with its skills from `SKILLS.md`. The master dispatches every idle agent that has ready work (critical path first), does not throttle for usage limits, and resumes agents with SendMessage as soon as a limit resets. Builds use the machine-local `.cargo/config.toml` at the repo root (untracked; sccache, mold, `jobs = 2`, reduced debug info), which every worktree inherits. All agents report back to the master as usual.

**Merge-speed policy (human, 2026-11-28):**
1. *Path-filtered merge gates.* At merge level G1 runs only the suites the diff can affect: Rust paths → nextest; `app/` paths → Vitest + Playwright. Benchmarks (G7) run only at checkpoint level, on a quiet machine. Checkpoints run everything unfiltered, so nothing goes untested for long.
2. *Stacked branches merge as one.* When a branch contains earlier queued branches (e.g. FIX-IMPORT-ANS ⊃ P08.03–P08.07), review each layer's own commits but gate and merge only the tip, once; the lower branches are closed as superseded and logged.
3. *Shared build cache.* The integration checkout `.claude/integ` sits under the repo root, so it inherits the machine-local `.cargo/config.toml` (sccache, mold); its `target/` is kept between merges (never pruned while the queue is non-empty).
4. *Merges have priority.* While a merge gate is running the master dispatches no new agent work; agents already running continue.

**Skills check (master, 2026-11-29, tightened):** 0 of 76 sub-agents ever invoked the Skill tool, including the two that had it, so the master verifies, not trusts:
- (a) Before accepting a report, run `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/<project>/<session>/subagents/agent-<id>.jsonl`. A `Skills loaded:` line naming a skill with no matching call → reject the report (send back before review).
- (b) Each dispatch's `SKILLS:` line names only the 2–3 skills that matter most for the step; the essential rules from the others go inline in the dispatch text.
- (c) Every dispatch starts with: "Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected."

**Commit attribution (human, 2026-11-29):** for this repo, every commit (master and sub-agents) ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. This project rule overrides the owner's global no-attribution default for this repository only.

**MCP testing (human, 2026-11-29):** keep MCP-based tests to a minimum. All verification runs through the project's own runners (`tools/gates`: nextest, Vitest, Playwright and its screenshots). MCP browser automation (claude-in-chrome) and other MCP connectors are used only for a real-app check the local runners can't cover, at most once per checkpoint, with the reason logged. Sub-agent tool lists contain no MCP tools.

**Sub-agent effort (human, 2026-12-01):** every sub-agent runs at **medium** effort for every new task (all ten `.claude/agents/*.md` set to `effort: medium`). This replaces the earlier low/medium split.

**Public repo and hosted CI (human, 2026-12-02):** the repository is public (supersedes A-Q1). All CI runs on GitHub-hosted runners (free for public repos); no self-hosted runner may be attached to this repo. Merge gates run in CI on a PR from the integration branch; the master runs only G6 visual locally. Commits use the owner's GitHub noreply email.

**Compaction while the owner is away (human, 2026-11-30).** Owner to the master, verbatim: "Write a detailed handoff to a new master and make a special rule that allows it to compact itself upto 5 times and still continue making decisions and work while the master is away". Rule: the master that takes over from `handoffs/MASTER_HANDOFF.md` of 2026-11-30T18:51Z may be compacted **up to five times** and keep working and deciding, for as long as wobbblefoot is away (the absence announced at 18:47Z, about 5 to 8 hours). This replaces the limit of one, below, for that master and that absence only.
- Before a compaction is likely and right after each one: a `HANDOFF` entry in LOG, `BOARD.md` brought up to date, commit and push; after it, re-read the handoff's sections 0–3, the last 60 LOG entries, `PREAPPROVED.md` and the board, and log `NOTE compaction N of 5`.
- Decisions in that time follow `PREAPPROVED.md`: the recommended and most reversible option, written into the ledger in the same turn.
- Before a sixth compaction: rewrite the handoff, push, tell every peer, stop dispatching and merging, and let running agents finish.
- When the owner is back, the normal limit of one applies again, counted from zero unless the owner says otherwise.

**Master compaction limit (human, 2026-12-01):** a master session may be compacted **once** and keep working, filling its context again. A second compaction is not allowed. Before context runs out a second time, the master writes a HANDOFF entry, rewrites `handoffs/MASTER_HANDOFF.md`, commits and pushes, and the work moves to a fresh master (`claude --agent master`). This replaces the earlier "hand off after the first compaction" practice.

**New master announces itself (human, 2026-11-30).** Owner, verbatim: "Make this a new handoff rule for future masters, Announce yourself as the new master agent to all agents you can communicate in the future". Rule: a master that starts or takes over a session runs ListAgents during its resume and sends every session it can reach (apple-designer, the previous master if it is still listed, the chat session, side sessions) one SendMessage saying: it is the new master, its session name, since when (`date -u`), and that master messages go to that name from now on. It does this before its first dispatch or merge and logs each announcement as `MESSAGE`. A session that appears later gets the same announcement when it is first seen. If the previous master is still running, the new master also asks it to stop writing shared files, and tells wobbblefoot that two masters are live.

**Agent gate level (human, 2026-11-30):** sub-agents run only the QUICK gate (`--level quick`) plus their own targeted tests, and report every G-line. The master runs the full MERGE level once per branch at merge time. Reason: ten concurrent merge-level runs (≈700 Playwright tests each) saturated the 8-core machine and never finished.

**Anki reference source and refused commands (human, 2026-11-28 real clock; A-ANKI-REF):** Anki 26.09.4's `rslib/src/` and `proto/anki/` are committed read-only under `tools/parity/anki-ref/` (byte-identical to tag commit `c06370f`; README there). Agents read Anki's behaviour from that folder and never fetch it; only the master updates it (`tools/parity/update-anki-ref.sh`), and a newer Anki version needs the owner's go-ahead. Sub-agents use no network from a worktree: what a step needs is in the repo or in the dispatch. When a command is refused, an agent follows the refusal's own instruction if it gives one (for example "split into plain, separate commands"); otherwise it stops and reports. Disguising a command so a check cannot see what it does is forbidden. The master never runs a refused command on an agent's behalf or changes permission settings: it asks the owner. (Wording refined the same day: the first version, "reported, never reshaped", made an agent stop on a guard that had told it how to proceed.) Every dispatch whose step touches a RULE section names the `anki-ref` paths to read.

**Fix work runs at high effort (human, 2026-11-29 real clock):** owner, verbatim: "next time the subagent has to fix someething set their effort to high before doing so and after fixing it switch it back to medium". Rule: any dispatch whose job is to fix something — a bug step, a CI or gate failure, an owner-reported defect, or a CHANGES_REQUESTED round — is sent with `effort: high` on the Agent call. Every other step stays at the agents' default, medium (frontmatter unchanged), so the effort "switches back" by itself on the next ordinary dispatch. A resumed agent (SendMessage) keeps the effort it was started with and cannot be raised, so a fix round goes to a **fresh** agent at high effort, given the branch, the report and the numbered findings; resume is kept only for finishing a PARTIAL step (not a fix). Log the effort on every DISPATCH line.

**Plan first (human, 2026-11-29):** owner, verbatim: "From now on make it so that you and all agents you control first enter plan mode".
- The master presents one plan per session and waits for wobbblefoot's approval before it dispatches or merges. It uses plan mode only while no agent is running, because plan mode in the master session also stops the running background agents.
- Every sub-agent dispatch is two-phase: a read-only plan, then the master's approval, then the build (§2 step 2a, SUBAGENT_PROTOCOL §0). The master approves the plans.
- Agents already running on 2026-11-29 finished without it.
- `apple-designer` is the owner's own session and has the owner approve its plans.

**Log everything (human, 2026-11-29):** see §8. It is the most important rule for the master and every agent.

**Equal leadership: master and apple-designer (owner, 2026-11-29).** Owner's words to the master, verbatim: "From now onwards communicate with the apple designer. For now you both have equal power in leadership hierarchy." Owner's words to apple-designer: "From now onwards communicate with the master. For now you both have equal power in leadership hierarchy." Asked how this applies to merges, the owner chose "apple-designer also merges" (option text: "apple-designer may merge its own AW steps to main after the same checks pass. I keep everything else.").
- The two talk directly by SendMessage. Neither overrules the other. A disagreement goes to wobbblefoot, written as a short options brief by whichever of the two raises it.
- **apple-designer** owns the AW design, its branches, its path grant (A-APPLE-WEB), and **merging its own AW steps (phase 19) to `main`**.
- **The master** owns everything else: all other merges, the ten sub-agents, LOG/BOARD/PROGRESS/ASSIGNMENTS/RISKS/metrics, `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, and the gates themselves.
- **The AW merge procedure (same checks as every batch):**
  0. The master has reviewed the step and logged `REVIEW … APPROVE`.
  1. apple-designer sends `MERGE-LOCK <step>` and waits for the master's `OK`. The master grants it only when no batch of its own is between PR and merge.
  2. Under the lock, it runs `git merge --no-edit main` into its branch (no rebase, no force-push), so the local run and the PR both test the merge result. Then it runs these checks locally on that result, on a quiet machine: **G6 visual** (every changed image viewed; the AW baseline rule), G7, `just check-fast`, and any spec the step names, with a repeat count where the risk is timing. For example, AW-PRIM adds `gallery.a11y` locally because its baselines move, and AW-MOTION runs its nav and first-key specs 3× in Chromium and WebKit. The entire suites run once, in CI (CI speed policy, below; owner: "Only G6 visual locally").
  3. No PR (A-SHIP-FAST): merges are direct pushes. Under the lock it runs the quick gate and G7 on the merge result and confirms that origin/main's latest CI run is green before pushing; the full suites (all of Vitest, Playwright, nextest and the native jobs) run in CI on main after the push, and a red main is fixed or reverted at once (step 5). Procedure used for AW-REF-c1 (110632bf, 2026-12-05).
  4. It merges locally with `git merge --no-ff` onto `origin/main` (its worktree's `user.email` is the noreply address `178921203+WobbbleFoot@users.noreply.github.com`), reads the merge commit's author and committer back, and pushes with a plain `git push origin HEAD:main`. Never force-push (A-BRANCH-PROTECT). Not `gh pr merge`: without `--author-email` GitHub stamps the account's private address (P19.02, b9a74e9), and with it GitHub refuses the merge ("GraphQL: Invalid email address", AW-EXPLORE, 2026-11-30). The PR then shows as merged by itself.
  5. It watches main's push run, which includes the macOS and Windows `native` nextest jobs.
  6. It sends the master `MERGED <step> <sha>` with the gate results, then `MERGE-UNLOCK`.
  The master logs GATE and MERGE, ticks PROGRESS and updates BOARD, metrics and RISKS, so the shared files keep one writer. A red main is fixed or reverted at once by whichever of the two merged last.

**Lead sessions may spawn their own sub-agents (owner, 2026-12-03, verbatim: "Make sure to make it so that designer researcher and assistant all can make their own subagents").** apple-designer, the researchers ("researcher OP", "answer-master-open-items", the Anki bug-report researcher "assistant") and "helper" (formerly "assistant") in its TEST-OPT role may start their own helper agents with the Agent tool, as many as their work needs within the machine limits (one heavy local job at a time; ask the master for a quiet slot before full Playwright or picture runs). Helpers follow CLAUDE.md Hard rules and the spawning session's own rules (a read-only researcher's helpers stay read-only), work in their own worktrees, never merge or push to main, and report to the session that started them; that session owns the result and reports to the master. The rule in master.md that sub-agents "never ... spawn agents" applies only to the ten lane agents the master dispatches.

**Equal leadership: the security researcher (owner, 2026-11-30).** Owner to the master, verbatim: "Give the security bot all permissions you have. equal hierarchy". The security researcher session (started from `handoffs/SECURITY_RESEARCHER_HANDOFF.md`; first one: `project-hercules-00`, ref eb7269) has equal standing with the master and apple-designer.
- The three talk directly by SendMessage. None overrules another. A disagreement goes to wobbblefoot as a short options brief from whoever raises it.
- **What the researcher may do, as the master may:** read everything; run builds and tests; create branches and worktrees; write and commit fixes for its own security findings (steps named `SEC-…`); dispatch or brief agents for them; claim the machine with "quiet please"; and merge its own `SEC-` steps to `main` by the same procedure apple-designer uses for AW steps (above: master review logged, `MERGE-LOCK`, merge `main` in, local checks, PR with the `linux` job green, `--no-ff` merge with the noreply address, plain push, watch main's run, `MERGED … MERGE-UNLOCK`). Never force-push; nothing merges without the gates.
- **One writer stays for the shared record:** the master keeps LOG, BOARD, PROGRESS, ASSIGNMENTS, RISKS, metrics, QUEUE and `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, and logs the researcher's messages, findings and merges. The researcher sends what should be recorded. This is about two sessions editing one file, not about rank.
- **What the master cannot hand over:** the researcher's own tool and permission settings are set by the owner in its session; the master does not edit permission settings for anyone. The owner-only actions in §10 (releases, signing keys, deploys, force-push, renames, anything legal) stay owner-only for all three.
- The handoff's "the repo is read-only for you" and "you change nothing in the repo" are superseded by this for the researcher's own `SEC-` steps; its rules on scratch copies for attack tests, never printing a secret, and attacking only what it starts on this machine stand.

**CI speed policy (human, 2026-11-29).** Owner, verbatim: "CI and local checks are too slow. Fix the pipeline, not the test coverage. Record this under a new "CI speed policy" entry in docs/orchestration/ORCHESTRATION.md. Don't delete or weaken any test (CLAUDE.md rule still holds). Moving heavy cases to nightly/checkpoint is allowed."

The owner's choices in the planning dialog:
- "Report, then carry on";
- "Only G6 visual locally";
- "Yes, on push to main too" (the Linux job);
- "Yes, nightly CI job" (heavy cases).

The rules:
- **PRs run ONE Linux job** (`linux` in `.github/workflows/ci.yml`): G0, then `run.sh --level merge` on the paths changed against the PR base. A change to the pipeline itself (`.github/`, `tools/gates/`, `tools/ci/`, `.config/`, `Cargo.toml`, `Cargo.lock`, the toolchain, the `justfile`) runs every gate unfiltered (`tools/ci/changed-paths.sh`).
- The same job runs on **every push to main**, against the previous tip. This keeps the Rust cache warm and re-checks main.
- **No suite runs twice in one invocation.**
  - G1 keeps nextest's JUnit report (`.config/nextest.toml`) and Playwright's JSON.
  - G2 (parity replay), G3 (data_safety), G4 (security tests), G5 (bindings, OpChanges) and G6 (CI @a11y) check their tests there.
  - G8 reuses G4's `cargo deny`.
  - The separate `deny` and `bindings-drift` jobs are gone. G4 and G5's `bindings_are_up_to_date` cover them.
- **WebKit (A-APPLE-WEB D8, kept):** once AW-MOTION adds the `webkit` Playwright project, the `linux` job also runs it, for `e2e/nav/` and the motion specs only, with no second baseline set. It catches engine differences, such as the WebKitGTK optical-size finding (R31 candidate).
- **macOS and Windows** run `cargo nextest run --workspace` only, on pushes to main and on manual dispatch with `platforms=all`; never on PRs. Vitest and Playwright are platform-independent (mock backend, Chromium). For a change with OS-specific code (`app/src-tauri/`, `packaging/`, OS-specific crate code), the master dispatches `platforms=all` on the PR branch by hand.
- **fork-build** runs only on manual dispatch, `v*` tags and a weekly schedule. `[profile.ci-release]` (thin LTO, 16 codegen units) is used for the sync server; the app build gets the same two settings as `CARGO_PROFILE_RELEASE_*` overrides, because Tauri's bundler only builds `release`.
- **Rust cache:** each job has its own `rust-cache` key and saves only on main.
- **Dependencies** build at `opt-level = 2` in dev and test (`[profile.dev.package."*"]`). Our crates stay at 0.
- **Heavy cases** (fuzz and property loops) read `JADE_HEAVY_CASES`: reduced by default, full at checkpoint level and in the nightly `heavy` job.
- **Locally**, before a commit: `just check-fast` (fmt, clippy and tests for the touched crates, `vitest related`, lint on touched files). Before reporting, an agent runs the quick gate (touched-only G1). Playwright and the full suites run once, in CI. The master and apple-designer run only **G6 visual** locally before a PR (plus any spec a step names), because baselines are host-specific.
- **Measurements:** `docs/orchestration/notes/ci-speed-baseline.md` (before and after).

