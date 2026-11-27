# Master handoff — start of the build wave (2026-11-30)

You are the new master. Read this file, then the last ~60 entries of `docs/orchestration/LOG.md` (from the `HANDOFF` of 2026-11-30T07:00Z on), then `ORCHESTRATION.md` §12 (all standing policies). Trust the repo for code and the LOG for intent.

## State
- **Progress:** 132/154 steps merged (`docs/PROGRESS.md`). **Merge queue: empty.** Every `agent/*` branch is merged or closed: P02.02 and UI-ANS-1 superseded, P13.02b deferred until after 1.0 (never merge it; it uses sqlx).
- **main:** green on the local merge gates. G7 (bundle) is measured but **not enforced** until SIZE-1 sets new budgets. Pushed to the private origin `WobbbleFoot/project-hercules`.
- **No agents running.** 18 finished worktrees remain under `.claude/worktrees/` with their build caches deleted. 15 of them are locked by the harness; unlocking or force-removing them was denied by the permission classifier, so leave them for the owner.
- **Disk:** /home 61% (76 GB free). Clean idle worktree `target/` only above 95% (owner).

## CI (owner decisions, 2026-11-29)
- Hosted Actions minutes are exhausted until **2026-12-01**.
- **Self-hosted runner** `athena-thinkpad` (labels self-hosted/Linux/X64/athena-local):
  - installed in `~/actions-runner` (v2.338.2, checksum-verified);
  - runs as the systemd **user** service `actions-runner` (Nice 15, idle IO);
  - has its own RUSTUP_HOME/CARGO_HOME in `~/actions-runner/.env`;
  - runs only while the owner is logged in.
- **Per push to main** (docs-only pushes skip CI): `check`, `safety gates`, `cargo deny` and `bindings drift`, all on the self-hosted runner, one job at a time.
- **At the end only, by manual dispatch:** `gh workflow run ci.yml -f platforms=all` adds the macOS/Windows `check` and all three `fork-build` jobs.
- Self-hosted guards: `tools/ci/free-disk.sh` refuses to run off GitHub-hosted runners, and the apt/sudo, Docker and `--with-deps` steps are skipped on self-hosted.
- **Expected:** `safety gates` fails on G7 until SIZE-1. Everything else should pass. The last fix was the bulk.test toast timeout; confirm the run after commit "CI flake fix; handoff".

## Owner policies you must apply (all in LOG as DECISION; most are in ORCHESTRATION §12 or memory)
- **Agents:**
  - Run **all 10 sub-agents** concurrently, fresh agents only.
  - Effort: **medium** for queues-search, platform, sync, design-system and ui-study; **low** for the others.
  - A low-effort agent that needs a revision round for a missed rule is re-dispatched at medium.
- **Skills, verified:**
  - Every dispatch starts with "Your first tool calls are Skill(...) for each listed skill".
  - List only 2–3 skills, with the key rules written inline.
  - Before accepting a report, run `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/<session>/subagents/agent-<id>.jsonl`. If the claimed skills are missing, reject the report before review.
- **Commits:** every commit ends with `Co-Authored-By: Claude <noreply@anthropic.com>`. This repo only; it overrides the owner's global default.
- **Pushing:** pushing main is allowed (the owner asked). Never tags or releases, and never make the repo public (A-Q1).
- **Testing:** keep MCP-based testing minimal; use the local runners (tools/gates) and Playwright.
- **Anki compatibility, always both ways:** .apkg import, and decks made in Athena must export to .apkg that real Anki imports. Any regression is a merge blocker.
- **Deck stats lifecycle:**
  - Stats exist from deck creation.
  - Deleting a deck deletes its revlog; warn, but only on whole-deck delete.
  - Deleting cards or notes deletes those cards' revlog with no warning, and deck stats update.
  - Undoable in one step.
  - This is an intentional departure from Anki; record it in ANKI_ANALYSIS.
- **Design:** DESIGN_SYSTEM §1 rules 9–10. All Anki core functions, uncluttered. Plain language for laypeople, with technical detail on demand (term table).
- **Bundle:** targets are startup ≤ 330 KB and total ≤ 1.85 MB (plan: `notes/bundle-size-plan.md`; tool: `tools/gates/bundle_attrib.py`).
- **Notify the owner** when the build wave starts.

## Merge procedure (learned the hard way)
1. Integrate in `.claude/integ`: `git reset --hard main`, merge the branch (stack tips only), and auto-join `docs/orchestration/notes/*` conflicts.
2. **Verify ancestry before gating:** `git merge-base --is-ancestor <branch> HEAD && git merge-base --is-ancestor main HEAD`. Two runs were wasted on a silently aborted or stale integration.
3. Run `just bindings` if any Rust contract changed; fix `app/src/ipc/mock/*` and the fixtures for new fields; accept `docs/contracts/public-api.txt` only for approved CCRs.
4. Run `PW_PORT=<unique> TMPDIR=.claude/tmp tools/gates/run.sh --level merge --paths <changed dirs>`. The merge level is path-filtered; the checkpoint level runs everything.
5. Rerun a single failing test alone before calling it a flake, and log it.
6. Merge `--no-ff` into main, tick with `node tools/progress.ts --tick <step> --commit <sha> --note "…"`, log GATE/REVIEW/MERGE, then push.
7. Before declaring the queue empty, sweep: `for b in agent/*; git merge-base --is-ancestor $b main`.
8. Never edit tests to pass without owner approval. The classifier blocks security-test or scope changes; ask the owner.

## First build wave (dispatch in this order; all queued in LOG)
1. **SIZE-1** (design-system lead, grant `features/**` imports): lazy rich-text editor, CodeMirror only in the template editor without the JS grammar, LazyMotion, Base UI per-component imports, startup trim, G7 two budgets + GATE-BUNDLE.
2. **PARITY-EXPORT** (interop-parity): a deck built from scratch is exported and real Anki imports it; run check_export.py automatically in G2.
3. **STATS-LIFECYCLE-a** (core-storage) and **-b** (ui-authoring) as above.
4. **PLAIN-LANG** audit (ui-study, ui-authoring, design-system) against DESIGN_SYSTEM §1 rule 10.
5. **STUDY-ALL** (ui-study): A-P11.01, "Study All" on the collection-wide queue. P11.01 is not complete until this lands.
6. **WIRE-** steps: every screen still on mock IPC (list in `notes/prereview-2026-11-28.md`), now that P09.02 is merged. Mounts and registrations: OnboardingHost, ProfilesWindow, PluginRuntime and the Plugins tab, the sync button and ⌘Y, sync keychain store, `import_colpkg` command body, ProfileSwitchedEvent.
7. Small fixes:
   - **FRAME-H1** (design-system): each screen owns its h1; the frame title becomes a non-heading label.
   - **STATS-KEY** (ui-study): duplicate "Ease" key; label Ease for SM-2 and Difficulty for FSRS.
   - **GALLERY-OPEN** (ui-authoring): custom study, filtered and deck options render open in every state.
   - **PALETTE-BROWSE** (design-system): the palette's "Open Browse in New Window" should dispatch openBrowseWindow; fix the test with it.
   - **FLAKY-PLUGINS** (platform).
   - **PLATFORM-WIRE-3** (platform): mic permissions on macOS/Linux, CSP blob: is already in.
8. **P15.01b** (queues-search): CCR-25 paged browser search plus the NOCASE sfld index (handover in `reports/STORAGE-PERF.md` Revision 2). It needs a measured benefit.
9. **P18.02, P18.03, P18.05–P18.09** (Insights), and **P18.01b** (rollup table) only after an idle bench at the checkpoint.
10. Remaining plan steps: P12.03b, P15.02–P15.07, P16.03–P16.07, P17.x. Check `docs/PROGRESS.md` for unticked steps and their Needs.

## Open items for the owner
- The 15 locked finished worktrees, if the owner wants them removed.
- On or after 2026-12-01: run the final `platforms=all` CI (macOS, Windows, fork-build).
- Never run real deploys or MinIO/Docker steps here: this machine has no Docker.
