# Master handoff: wave 2 in progress (2026-12-01)

You are the new master. The previous master session was compacted once. The owner asked that it hand off to a fresh master instead of compacting again.

Read, in order:
1. This file.
2. The last ~80 entries of `docs/orchestration/LOG.md` (from `2026-12-01T02:15Z` on).
3. `ORCHESTRATION.md` §12 (standing policies).
4. `notes/wave2-dispatch.md` (queued briefs).
5. `notes/preact-proof.md`.

Trust the repo for code and the LOG for intent.

## State at handoff
- **Progress:** 136/155 steps merged (`docs/PROGRESS.md`). P18.11 was added on 2026-12-01 (owner A-P18), so the total is now 155.
- **main:** green and pushed. Merged this wave:
  - UI batch;
  - TEST-CMD-NOTES2;
  - SIZE-2 + FRAME-H1 (startup 688→476 KB);
  - P15.03;
  - the Rust stack (SYNC-KEYCHAIN + FUZZ, RESTORE-GUARD, FSRS-RECOMPUTE-JOB, P18.02).
- **G7 is LOCKED** at startup 475,509 B and total 1,904,972 B, with **+10%** tolerance (owner).
- **The UI stack is gating now:** PLAIN-LANG + P12.03b-r1 + SETTINGS-PERSIST.
  - Checkout: `.claude/integ` (branch `integ/P08.01`). Log: `.claude/gates-UIS.log`.
  - The G8 allowlist for the Image Occlusion API is already committed in the stack.
  - Merge checklist if the gate is green (re-run flaky tests alone first):
    - merge `--no-ff`;
    - tick PLAIN-LANG/P12.03b/SETTINGS-PERSIST via LOG; tick P12.03b in PROGRESS with `node tools/progress.ts --tick P12.03b ...`;
    - push;
    - apply PLAIN-LANG's term table (in `reports/PLAIN-LANG.md`) to DESIGN_SYSTEM §1 rule 10, including SM-2 band thresholds once SM2-BAND lands.
- **Agents:**
  - Only design-system **PREACT-PROOF part (a)** is still running (agent id in LOG 06:05Z). Its result is evaluation only: **never merge `agent/research/SIZE-2-preact`** without the owner.
  - All other wave-2 agents have reported and been merged, or are part of the UI stack.
- **Side session** `size-2-startup-reduction-plan` (the owner's research session, on this machine): it implemented SIZE-2 and SETTINGS-PERSIST. Review its branches like an agent's. It messages the master by session name.

## Next actions (in order)
1. Finish the UI-stack merge (above).
2. Dispatch, all fresh, with skills first and the quick gate only (briefs in `notes/wave2-dispatch.md`):
   - **queues-search:** P18.03.
   - **ui-authoring:** P15.05 i18n (strings settled after PLAIN-LANG).
   - **ui-study:** SM2-BAND (owner), then IO-FRAME-CHECK.
   - **platform:**
     - FRAME-NO-REVEAL (owner: key messages from card scripts can't reveal the answer; card buttons may reveal only after a real user click);
     - SECURITY-MD (GitHub private advisories, no email);
     - then PER-COMMAND-CAPS (F5).
   - **sync:** SYNC-HARDEN (F8 lockout per email+IP, F9 prune + IPv4-mapped CIDRs, F10 Debug without hashes) and F11 token-storage recheck.
   - **interop-parity:** IO-ROUNDTRIP (IO note → .apkg → re-import identical).
   - **core-storage:** FSRS-RESUME-ON-OPEN (run a pending `fsrsRecomputePending` on profile open).
   - **design-system:** PALETTE-BROWSE, then P15.04 (after PREACT-PROOF a).
3. **Master small fixes:**
   - DROP-PLUGIN-FS (F6: remove tauri-plugin-fs from lib.rs/Cargo);
   - register `plugin_commands` (CCR-26) + bindings + ipc.md;
   - IO mock fixture;
   - mock onboardingDone seed;
   - SyncButton default shortcut;
   - `import_colpkg` → `announce_switched`.
4. **UI follow-ups:** the FSRS job progress/cancel UI (job id `u32::MAX-1`), and Browser edit for IO notes.
5. **Checkpoint (quiet machine):** benches including the new `deck_map` and `insights` (D16 < 200 ms @ 50k cards; if it misses → DeckMap cache CCR), G6 insights-grid axe recheck.
6. **Dec 1 or later (minutes reset):** `gh workflow run ci.yml -f platforms=all`, plus the PREACT-PROOF CI jobs (Windows tauri-driver/WebView2, Linux tauri-driver, macOS Playwright WebKit). Then the owner decides on Preact.

## Open owner items
- Preact merge decision (after the proof plus Dec 1 CI).
- In OPEN_QUESTIONS awaiting a possible veto:
  - G8 allowlist for `anki.imageOcclusion`;
  - schema-11 usn fallback;
  - the FSRS recompute undo/cancel design.
- SETTINGS-PERSIST leftovers: sync on close, Developer tools, Language.
- A real-keychain sign-in check on a desktop session (SYNC-KEYCHAIN was tested only with a mock).

## CI (owner decisions)
- Hosted Actions minutes are exhausted until **2026-12-01**. Self-hosted runner `athena-thinkpad` (systemd user service `actions-runner`, `~/actions-runner`).
- On push: check, safety gates, cargo deny and bindings drift, all on self-hosted Linux. Docs-only pushes skip.
- **All large CI runs wait for Dec 1** (owner).

## Owner policies you must apply (all in LOG as DECISION; most are in ORCHESTRATION §12 or memory)
- **Agents:**
  - Run all 10 sub-agents concurrently, fresh agents only.
  - Effort: **medium** for queues-search, platform, sync, design-system and ui-study; **low** for the others.
  - A low-effort agent that needs a revision round for a missed rule is re-dispatched **fresh at medium** (done for P12.03b).
- **Load:** this is an 8-core T480 with 15 GB of RAM. Wave 2 hit load 35–50 and out-of-memory, which made G6 fail at the dev-server warm-up. Don't dispatch while a G6 merge gate runs, and merge before you build (owner merge-priority rule).
- **Skills, verified:**
  - Every dispatch starts with "Your first tool calls are Skill(...)", with 2–3 skills.
  - Grep the transcript before accepting a report: `grep -o '"name":"Skill","input":{[^}]*}' ~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/<session>/subagents/agent-<id>.jsonl`.
- **Commits:** every commit ends with `Co-Authored-By: Claude <noreply@anthropic.com>`. This repo only.
- **Pushing:** main may be pushed. Never tags or releases, and never make the repo public (A-Q1).
- **Testing:** keep MCP-based testing minimal.
- **Anki compatibility, always both ways:** .apkg import, and Athena decks export to .apkg that real Anki imports. G2 checks this automatically. Any regression is a merge blocker.
- **Deck stats lifecycle:**
  - Stats exist from deck creation.
  - Whole-deck delete removes the revlog, with a warning.
  - Card/note delete removes that card's revlog with no warning.
  - Undoable.
- **Design:** DESIGN_SYSTEM §1 rules 9–10. Plain language, with detail on demand. SM-2 also shows an Easy/Medium/Hard band (owner, 2026-12-01).
- **Motion:** CSS springs, no animation library (owner, 2026-12-01; CLAUDE.md hard rule updated).
- **Bundle:** G7 is locked at the SIZE-2 numbers with +10%. The 330 KB / 1.85 MB targets are met only by Preact, which is pending the owner's decision.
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
