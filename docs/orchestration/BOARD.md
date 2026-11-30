# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T17:13Z by the fresh master, session **project-hercules-25**. Progress 146/166 (PROGRESS.md header). main `16ef0dab` (BATCH-19 a2e21bca and TOOLING-2 23029db3 merged, plus docs); main's last CI run green (schedule 46431726151). Disk 61 % (76 GB free), 32 worktrees. Priority order: `plans/QUEUE.md`._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-CHECKPOINT round 1 | **PARTIAL, QUIET SLOT NEEDED** (~10 min: backup-lock 8/8 on ext4 + one answer re-probe). Branch e3a89036. Agent a13a194d2ceea4581 belongs to the old master's session (resume only through it) | 2026-11-30T17:10Z | PERF-BACKUP merged |
| templates | — | idle; next LATEX-GEN plan (wave 4) | — | TEST-CMD-NOTES2 merged |
| scheduler | — | idle; LEARN-QUEUE-PARITY approved, in BATCH-20a; next LEARN-FETCH-LIMIT after 20a | 2026-11-30T13:01Z | WIRE-CMD-SCHED merged |
| queues-search | CCR-STUDY-SUMMARY-b | **STOPPED UNFINISHED**: agent ada21c1ad01dca716 died when the old session's process exited (17:09Z). Branch 1bbb13a5 (bench, 200k perf test, mocks; +304). No report, no gate lines, bench slot not run. Needs a fresh agent to finish | 2026-11-30T17:09Z | CCR-STUDY-SUMMARY-a merged |
| interop-parity | — | idle; CSV-GUID-PARITY f17731d1 approved, waits for BATCH-20b; next APKG-MTIME-PARITY, EXPORT-CARDS-TEXT | 2026-11-30T17:05Z | NEXTPOS-PARITY merged |
| platform | JADE-RENAME (plan phase) | **PLAN received 17:10Z**, master review pending (plans/JADE-RENAME.md is an untracked draft by the old master with proposed answers; not PLAN-OK). BRAND-JADE-b1 9f272a1c approved, in BATCH-21 | 2026-11-30T17:10Z | BRAND-JADE-a merged |
| design-system | — | idle; next I18N-LANGS-a plan | — | PALETTE-* merged |
| ui-study | — | idle; next CARD-WRAP (A-CARD-WRAP) | — | CARDFRAME-REVEAL merged |
| ui-authoring | — | idle; WIRE-P15.01b be9a030c approved, in BATCH-20a; next JOBID-EXPORT, CUSTOM-SCRIPT-UI | 2026-11-30T13:21Z | MAINTENANCE-MOUNT merged |
| sync | — | idle; SYNC-JOBID c1f763b4 approved, in BATCH-20a | — | CI-SPEED-SYNC merged |
| apple-designer (session plan-part-b-visual-refresh; equal lead; **top priority**) | P19.03 AW-PRIM part b | part a a58f0951 proven; part b: b1 52c23041, b2 ae1785a0, b3 b716b6fb, h1 merged 6f42fb45, wiring test e0d4df4b; h2 (saved accent → jade.appearance.v2) building, Vitest only. gallery.visual red from b1 to f by design. It holds master-decision messages until wobbblefoot confirms who leads | 2026-11-30T17:12Z | P19.11 merged |
| wave-3-batch-19-dispatch-plan (the previous master, session 75c5969a, twice compacted, background) | — | **stood down 17:12Z**: writes nothing, relays to its three agents only on request | 2026-11-30T17:12Z | handed off 17:06Z |
| Project Hercules chat agent | — | relays owner questions (always confirmed with the owner directly) | 2026-11-30 | 5 answers relayed |
| incremental-tsc-check-fast (side session) | — | idle, read-only | 2026-11-30 | feature-gaps audit |

## In progress
- **CI:** BATCH-20a PR #24 (SYNC-JOBID + LEARN-QUEUE-PARITY + WIRE-P15.01b + docs), linux (gates) run 46468045200 pending. Local G6 417/417 carries over.
- **CI:** BATCH-21 PR #22 (BRAND-JADE-b1 with revision 1): linux (gates) PASS (46468385323). platforms=all run 46468379144 in progress: native nextest macOS and Windows PASS, fork-build macOS PASS; the rest running.
- **Session plan:** presented to wobbblefoot at resume; no dispatch or merge before approval.

## In review / waiting to merge
- BATCH-20a (PR #24): merge on green.
- BATCH-21 (PR #22): merge when platforms=all passes on all 3 OSes.
- BATCH-20b (not built): CSV-GUID-PARITY f17731d1 (approved) + PERF-CHECKPOINT (after its proof) + CCR-STUDY-SUMMARY-b (after it is finished and reviewed). Integration: metrics `ignored.rust` 2 → 3, the ADR-0008 line, local G6 if `app/` changed.
- JADE-RENAME plan: review, then PLAN-OK or PLAN-CHANGES.

## Queued next (plans/QUEUE.md)
1. Tier 0: 20a merge → CCR-b finish and bench slot → BATCH-21 merge → PERF proof slot → BATCH-20b → JADE-RENAME (freeze) → BRAND-JADE-b2 (3-OS batch; b1 review findings 1–3).
2. Tier 1 (wave 4, plan-first): I18N-LANGS-a (design-system), LEARN-FETCH-LIMIT (scheduler, after 20a), SYNC-ON-CLOSE (platform + sync, after b2), LATEX-GEN (templates), CUSTOM-SCRIPT-UI (ui-authoring), Browser items around AW-WORK, I18N-LANGS-b.
3. Tier 2: CARD-WRAP, STREAK-JOIN, APKG-MTIME-PARITY, RTL-CHARTS, JOBID-EXPORT, DBCHECK-CANCEL-MID, MEDIACHECK-CANCEL-ATOMIC, BENCH-CID, ZOOM, MENU-UNHANDLED-FEEDBACK, DECK-BROWSE-SEARCH, EXPORT-CARDS-TEXT and the rest.
4. Machine-long: CP-06 (R15) in a night window agreed with apple-designer; the CI-SPEED nightly check after 2026-12-01T03:17Z; then P18.09.

## Blocked
- P19.04a/c: CCR-STUDY-SUMMARY-b on main. P19.04+ : AW-PRIM (P19.03).
- BRAND-JADE-b2: BATCH-21 and JADE-RENAME on main.
- P15.04 (owner screen-reader pass, after AW), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0. Preact held (A-PREACT-HOLD).

## Waiting on wobbblefoot
- This session's plan, and a word to apple-designer on who the master is.
- JADE-RENAME: whether the "goddess lore" colour phrases stay (the planner and the old master propose: keep).
- Optional: correct the 10-language list. Custom themes: "decide later" (ask before release).
- A `just dev` check (after AW output); the screen-reader pass (P15.04b); signing certificates (P16.03+).

## Decided today (2026-11-30)
A-CARDINFO-BROWSE-TEST, A-APPLE-WEB-3 (+ prototype D, three re-plan answers), A-CARDINFO-STUDY-TEST, A-PREACT-HOLD, A-NAME-JADE (+ amendments 1 and 2), A-CARD-WRAP, A-NO-VM, A-RTL-CHARTS, A-APKG-MTIME, A-STREAK-ORPHANS; wave 4 = FEATURE-GAPS; top-10 languages; the priority reset (QUEUE.md); new handoff rule: a new master announces itself to every reachable session.

## Merged (last 10)
TOOLING-2 (23029db3, PR #21) · BATCH-19 (a2e21bca, PR #20: BRAND-JADE-a, CARDFRAME-REVEAL, CCR-STUDY-SUMMARY-a) · BATCH-18 (PR #19) · BATCH-17 (PR #16) · TOOLING-1 (PR #17) · P19.11 AW-EXPLORE (04e674c, by apple-designer) · BATCH-16 (PR #15) · BATCH-15 (PR #14) · BATCH-14 (PR #13) · BATCH-13 (PR #12)
