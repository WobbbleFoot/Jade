# Board

_Maintained by the master after every event. Regenerated from LOG.md at 2026-11-30T19:20Z by master session **project-hercules-a7** (ref 3da25f). Progress 146/166 (PROGRESS.md header). **The owner is away** until about 2026-12-01T00:00–03:00Z: decisions taken meanwhile are in `PREAPPROVED.md`. main `5a1247a8` (BATCH-22) + docs. Disk: /home 71 %, stick 66 %. Priority order: `plans/QUEUE.md`. Compactions of this master: 0 of 5._

## Agents
| Agent | Current step | State | Since | Last result |
|---|---|---|---|---|
| core-storage | PERF-CHECKPOINT round 2, fix P1: the proof | **stopped by the master at 19:26Z to free memory** (a8b5a620786e25bd7; it had merged main: branch agent/core-storage/PERF-CHECKPOINT-r2p @ cbe6f830, clean). Re-dispatch a fresh agent (high) from that tip with briefs/2026-11-30-PERF-CHECKPOINT-r2-proof.md once the LaTeX and CARD-WRAP runs have ended; then the quiet slot (ask both peers). Last round | 2026-11-30T19:26Z | PERF-BACKUP merged |
| templates | LATEX-GEN-a R1-a (containment), finishing | building (a8214e7eb6cac4b99, high; branch agent/templates/LATEX-GEN-a-r1a2 from -r1a@f023d92c + the saved patch). The old worktree agent-a823aa80fb707996a holds the uncommitted original: keep it | 2026-11-30T19:20Z | TEST-CMD-NOTES2 merged |
| ui-study | CARD-WRAP round 1, evidence and report | building (a84a2c13beab485a9, high; branch agent/ui-study/CARD-WRAP-r1b from -r1@550c098e). Playwright, three card-frame specs | 2026-11-30T19:20Z | CARDFRAME-REVEAL merged |
| ui-authoring | CUSTOM-SCRIPT-UI part a: **in review**; SEC-S03 plan | CUSTOM-SCRIPT-UI-a DONE 38c16016 (branch agent/ui-authoring/CUSTOM-SCRIPT-UI-a, base 40abfc02), reviews running (mp-code-review a7cdb607857870a66, code-review medium). SEC-S03 (security fix, private log): planning, read-only (a789bccb73d6f9d49, high). Then I18N-LANGS a1 build (PLAN-OK) | 2026-11-30T19:52Z | JOBID-EXPORT merged (BATCH-22) |
| design-system | I18N-LANGS a4 (RTL time-axis charts) | building (a979a1c8fca77fb7b; branch agent/design-system/I18N-LANGS-a4 from main). Its diff goes to apple-designer before merge; apple-designer regenerates two RTL baselines on the branch | 2026-11-30T19:52Z | PALETTE-* merged |
| queues-search | STREAK-JOIN | building (a47230f27108ea6c9, high; branch agent/queues-search/STREAK-JOIN from main). Will stop with "PARTIAL: QUIET SLOT NEEDED (measure) ~10 min" | 2026-11-30T19:52Z | CCR-STUDY-SUMMARY-b merged (BATCH-20b) |
| scheduler | — | idle. Next: QUEUE-MISSING-CARD with queues-search (plan-first) | 2026-11-30T19:05Z | LEARN-FETCH-LIMIT merged (BATCH-22) |
| interop-parity | — | idle. Next: APKG-ALWAYS-NOTETYPE, APKG-UPDATE-DETAILS, EXPORT-CARDS-TEXT (plan-first each) | 2026-11-30T19:05Z | APKG-MTIME-PARITY merged (BATCH-22) |
| platform | SEC-S01a (security fix; private log) | building (a34cfc27103097c40, high; branch agent/platform/SEC-S01a from main 9058bc99, LOCAL ONLY, never pushed until the owner answers the private ledger's question). Then SEC-S01b, SEC-S02 (plan-first), the JADE-RENAME freeze (PLAN-OK), JOBID-CROSS-WINDOW, BRAND-JADE-b2 | 2026-11-30T19:48Z | BRAND-JADE-b1 merged |
| sync | — | idle; next SYNC-ON-CLOSE (with platform, after b2) | — | SYNC-JOBID merged |
| apple-designer (session smooth-animation-checks-plan, c651d9; equal lead; **top priority**) | P19.03 AW-PRIM part c → d, e | head 1fb140dd (local); four helpers building in worktrees apple-designer-p1…p4 (Vitest only); owes THEME-BOOT measurements | 2026-11-30T19:13Z | P19.11 merged |
| security researcher (session whole-repo-security-audit, eb7269; equal lead; reports to the master) | phase 4 of its audit | reading; base 6689e522, refreshes on BATCH-22; slots A, B, C on request | 2026-11-30T18:48Z | — |
| fix-latex-sandbox-bypass (previous master, cb1d0b, background) | — | **stuck on a permission prompt** (its `rm -rf` clean-up command of 19:05:58Z); writes nothing; the owner should deny the prompt or close it | 2026-11-30T19:05Z | handed off |
| Project Hercules chat agent (86bf28) | — | relays owner questions | — | — |

## Security (private until fixed)
- Three open findings from the security researcher (S-01, S-02, S-03; RISKS R35 to R37). The first puts holds on some dispatches and merges: read `.claude/tmp/SECURITY/LOG-private.md` and `PREAPPROVED-private.md` on this machine before dispatching platform, card-frame, plugin or packaging work, and before any `workflow_dispatch` of ci.yml. Its fix step is planned and approved; the build stays local until the owner has answered the question in the private ledger.
- Researcher's slots: C (about 30 min) right after the PERF proof; A and B when it asks.

## In progress
- **CI:** main's run 46498866768 (full unfiltered, ci.yml changed) in progress since 19:46Z: no push to main until it ends. The run before it, 46494160620 on BATCH-22, passed every gate at 19:40Z.
- **Fix builds restarted** after the previous master's restart killed them at 19:05:14Z: the three rows above.
- **Quiet slot to come:** PERF-CHECKPOINT proof, about 25 min, when its agent stops with "PARTIAL: QUIET SLOT NEEDED (proof)". Ask apple-designer (and its four helpers) and the security researcher (its helper agents) first.

## In review / waiting to merge
- Nothing yet. BATCH-23 takes the three fix builds as each passes review (PERF: mp-code-review, code-review high, adversarial-reviewer; LaTeX: mp-code-review, code-review high, security-review; CARD-WRAP: mp-code-review, code-review, red-green-proof; local G6 visual must show zero differences).

## Queued next (plans/QUEUE.md; handoff §2.4)
1. CUSTOM-SCRIPT-UI-a build (ui-authoring) · I18N-LANGS a1 (ui-authoring) and a4 (design-system) confirming plans · STREAK-JOIN plan (queues-search, high).
2. LATEX-GEN-a R1-b (templates, high; CCR-LATEX-1) after R1-a merges. LATEX-GEN-UI only after the owner's TeX check M1.
3. The freeze → JADE-RENAME-a (3-OS CI) → JADE-RENAME-b → JOBID-CROSS-WINDOW (R34, CCR-JOBID-1) → JOBID-UI → JOBID-STRICT → BRAND-JADE-b2.
4. Tier 0.5 and tier 2 follow-ups: QUEUE-MISSING-CARD (RULE), QUEUE-STATES-ONE-READ, APKG-ALWAYS-NOTETYPE, APKG-UPDATE-DETAILS, SUMMARY-WINDOW-CLAMP, BENCH-CID, EXPORT-CARDS-TEXT, DBCHECK-CANCEL-MID, MEDIACHECK-CANCEL-ATOMIC, SYNC-ON-CLOSE, ZOOM, MENU-UNHANDLED-FEEDBACK, WEBVIEW-MINIMUMS (master), THEME-BOOT (platform, after AW-PRIM).
5. Machine-long: CP-06 (R15) in a night window agreed with both peers; the nightly heavy run after 2026-12-01T03:17Z; then P18.09.

## Blocked
- P19.04+: AW-PRIM (P19.03). BRAND-JADE-b2, JOBID-CROSS-WINDOW: JADE-RENAME on main.
- LATEX-GEN-UI: the owner's manual TeX check M1.
- P15.04 (owner screen-reader pass, after AW), P15.06, P16.03–P16.07 (signing certificates), P17.01–P17.02. P13.02b deferred after 1.0. Preact held (A-PREACT-HOLD).

## Waiting on wobbblefoot (on return)
- `PREAPPROVED.md`: four decisions so far (the takeover and push of BATCH-22; this session's plan; a security decision; one changed test under A-STREAK-ORPHANS) and the held items, one of them a security question in the private ledger that should be read first.
- The previous master's background session: deny its pending prompt or close it.
- M1, the manual TeX check, before LATEX-GEN-UI (`plans/LATEX-GEN-a-R1.md` section 8), and M2, M3.
- The interim decisions in OPEN_QUESTIONS ("Decisions the master took on 2026-11-30").
- AW-GATE (apple-designer's three rebuilt screens), not pre-approved.
- Later: custom themes; a `just dev` check; the screen-reader pass; signing certificates.

## Decided today (2026-11-30)
A-CARDINFO-BROWSE-TEST, A-APPLE-WEB-3 (+ prototype D, three re-plan answers), A-CARDINFO-STUDY-TEST, A-PREACT-HOLD, A-NAME-JADE (+ amendments 1 and 2), A-CARD-WRAP, A-NO-VM, A-RTL-CHARTS, A-APKG-MTIME, A-STREAK-ORPHANS, A-I18N-DIGITS, A-I18N-RELOAD, A-I18N-LANGS; the new-master announcement rule; binding master review skills; the stick clean-up rule; equal leadership for the security researcher; the pre-approval while away; five compactions for this master during the absence.

## Merged (last 10)
BATCH-22 (5a1247a8, PR #26: JOBID-EXPORT, LEARN-FETCH-LIMIT, APKG-MTIME-PARITY; + 4b045487 CI retry) · BATCH-20b (8bcd564c, PR #25: CSV-GUID-PARITY, CCR-STUDY-SUMMARY-b) · BATCH-21 (95a2f28b, PR #22: BRAND-JADE-b1) · BATCH-20a (549204ee, PR #24: SYNC-JOBID, LEARN-QUEUE-PARITY, WIRE-P15.01b) · TOOLING-2 (23029db3) · BATCH-19 (a2e21bca: BRAND-JADE-a, CARDFRAME-REVEAL, CCR-STUDY-SUMMARY-a) · BATCH-18 (PR #19) · BATCH-17 (PR #16) · TOOLING-1 (PR #17) · P19.11 AW-EXPLORE (04e674c, by apple-designer)
