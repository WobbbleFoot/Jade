# Priority queue (master, 2026-11-30, owner: "Priority reset, make priority of jobs queued up in order with your best decision of efficiency")

## Rules this order follows
1. **apple-designer's path first.** The redesign (AW-PRIM, then AW-WORK) is top priority; anything it waits on goes ahead of everything else.
2. **One heavy local job at a time:** a picture check, a timing slot or a full build. GitHub CI and read-only plans run alongside freely.
3. **Fixes before features. Small, unblocking jobs before big ones.**
4. **At most one active step per agent lane.** When an agent finishes, its next lane item starts at once.

## Tier 0: finish wave 3 (now → ~3 h)
| # | Job | Owner | Why here |
|---|---|---|---|
| 1 | BATCH-20a G6 → PR #23 CI → merge | master | Running. It puts WIRE-P15.01b on main before AW-WORK and unblocks LEARN-FETCH-LIMIT. |
| 2 | CCR-STUDY-SUMMARY-b build (bench in a ~10 min slot) | queues-search | Feeds AW P19.04a/04c (redesign critical path). |
| 3 | BRAND-JADE-b1 round 1 (macOS socket test) → BATCH-21 re-run → merge | platform | Tiny fix, CI-only after. Unblocks b2. |
| 4 | PERF-CHECKPOINT round 1 (backup pause) → ~20 min slot | core-storage | Big user win (answers 343 → 6 ms). Needs a slot, so after #2's bench. |
| 5 | BATCH-20b (CCR-b + PERF) → merge | master | |
| 5b | **JADE-RENAME** (owner: Jade everywhere, code too): the script-driven rename plus persisted-name migrations, at a freeze point | platform (plan now) | After 1–5 merge, so in-flight branches don't all conflict; before b2 so b2 is written once under the new names. |
| 6 | BRAND-JADE-b2 (wiring + id flip + review fixes) → BATCH-22, 3-OS | platform | Last wave-3 step. Data-safety critical, so after b1 is on main. |

## Tier 0.5: fixes found in review (2026-11-30, master project-hercules-25)
- **JOBID-CROSS-WINDOW** (platform, high; PLAN-OK, plans/JOBID-CROSS-WINDOW.md): Rust allocates job ids (`jobs_new_id`), cancel scoped to the owning window (R34). Builds right after JADE-RENAME.
- **JOBID-UI** (ui-authoring, high): async `newJobId` from the new command at every call site; absorbs JOBID-FSRS-SIM (the literal id 0, the export dialog's Enter-while-busy guard, the two JOBID-EXPORT test nits, the stale notes clause). After JOBID-CROSS-WINDOW and the master's bindings.
- **JOBID-STRICT** (platform, ~20 lines): remove the legacy id range. After JOBID-UI.

- **Follow-ups from today's reviews** (each plan-first): QUEUE-MISSING-CARD (queues-search with scheduler; RULE: a queued card missing from storage is an error in Anki, `queue/mod.rs:109-120`, plus its mtime check; ours skips it) · QUEUE-STATES-ONE-READ (queues-search; each fetched card is read twice) · APKG-UPDATE-DETAILS (interop-parity; NFC on update and the duplicate preview, Anki `notes.rs:62-67, 461-482`) · APKG-ALWAYS-NOTETYPE also takes the APKG-MTIME-PARITY test nits (LOG REVIEW entry) · the study mocks' fetch limit with the intraday flag (whoever next edits `mock/base.ts` study handlers) · WEBVIEW-MINIMUMS (master: state and configure minimum webview versions). · LATEX-SANDBOX (templates with platform; an OS-level sandbox for the TeX run; after LATEX-GEN-a round 1). · LATEX-GEN-a-R1-b (templates; store binding, batches, issue codes, CCR-LATEX-1; after R1-a) · LATEX-WINDOWS (templates with the master: a vetted Job Object dependency, then the Windows recipe; until then generation refuses on Windows).

- **Added 2026-11-30 by master project-hercules-a7:** CUSTOM-SCRIPT-LIVE (ui-study; a saved or cleared custom scheduling script reaches a study session that is already open: reload on the config change event; found in the CUSTOM-SCRIPT-UI-a review) · CUSTOM-SCRIPT-UI-a round 1 (ui-authoring, high; plans/CUSTOM-SCRIPT-UI-a-R1.md) · GATE-JUNIT-PATH (master, tools/gates: the quick gate looks for nextest's JUnit file in the per-agent target dir) · security fix steps and their follow-ups are tracked in the private log (`.claude/tmp/SECURITY/`) until they have landed.

## Tier 1: wave 4 starts as lanes free up (plans start during tier 0; they're read-only)
| # | Job | Owner | Why here |
|---|---|---|---|
| 7 | I18N-LANGS-a plan (picker, plurals, RTL, script font fallbacks) | design-system | apple-designer needs the fallback fonts named for AW-PRIM; doing it early avoids a second restyle pass. |
| 8 | LEARN-FETCH-LIMIT | scheduler | RULE parity, small; right after #1. |
| 9 | SYNC-ON-CLOSE | platform + sync | Setting promises it; after b2 (platform lane). |
| 10 | LATEX-GEN | templates (core) + ui-authoring | Visible gap; the templates lane is idle, so start the plan now. |
| 11 | CUSTOM-SCRIPT-UI | ui-authoring | Small; ui-authoring's first wave-4 item, because Browser items wait for AW-WORK. |
| 12 | BROWSE-EDIT, then SAVED-SEARCH-EDIT, then BROWSE-PREVIEW-NOTES | ui-authoring | Agreed with apple-designer around AW-WORK (same files). |
| 13 | I18N-LANGS-b (9 translations) | ui-authoring / design-system | After a; strings settle after AW-WORK, which avoids translating twice. |

## Tier 2: small follow-ups (fill idle lanes, in this order)
CARD-WRAP (ui-study, owner A-CARD-WRAP; first, since ui-study is idle) · STREAK-JOIN (queues-search, A-STREAK-ORPHANS; after CCR-b) · APKG-MTIME-PARITY (interop-parity, A-APKG-MTIME; real-Anki fixture) · RTL-CHARTS (owner of the stats charts, A-RTL-CHARTS; with I18N-LANGS-a) · JOBID-EXPORT (ui-authoring) · DBCHECK-CANCEL-MID, then MEDIACHECK-CANCEL-ATOMIC (core-storage, after PERF) · BENCH-CID (queues-search, after CCR-b) · ZOOM, then MENU-UNHANDLED-FEEDBACK (platform, after SYNC-ON-CLOSE) · DECK-BROWSE-SEARCH · EXPORT-CARDS-TEXT (interop-parity, idle lane, so early) · TAG-COLLAPSE · EDITOR-COLOR-ALIGN · DEVTOOLS-SETTING · MIGRATE-BYTE-COMPARE · clean-ups (FEATURE-GAPS §D) · NOTICES-CHECK (master) · added 2026-11-30 by master project-hercules-25: LATEX-GEN-UI (ui-authoring, after LATEX-GEN-a) · LATEX-COLPKG-GUARD (interop-parity) · APKG-ALWAYS-NOTETYPE (interop-parity, after APKG-MTIME-PARITY) · CKPT-STOP-INTERRUPT (core-storage, small). · SUMMARY-WINDOW-CLAMP (queues-search; session summary with an old mark). **STREAK-JOIN also takes the six CCR-STUDY-SUMMARY-b review nits (LOG 2026-11-30, REVIEW CCR-STUDY-SUMMARY-b); BENCH-CID also runs and records the study_summary bench.**

## Tier 3: after AW-WORK restyles the Study screen
REVIEW-ACTIONS (ui-study): Previous Card Info, audio pause/seek, Set Due/Forget, Create Copy.

## Machine-long jobs (scheduled windows)
- **CP-06** (R15, overdue; hours of quiet): first night window with no AW run, agreed with apple-designer. Then P18.09.
- **CI-SPEED check:** the nightly heavy cron after 2026-12-01T03:17Z.

## Lane view (what each agent does next)
- **platform:** b1 fix → b2 → SYNC-ON-CLOSE → ZOOM → MENU-UNHANDLED-FEEDBACK → DEVTOOLS-SETTING
- **core-storage:** PERF fix → DBCHECK-CANCEL-MID → MEDIACHECK-CANCEL-ATOMIC → MIGRATE-BYTE-COMPARE (with platform)
- **queues-search:** CCR-b → BENCH-CID → DECK-BROWSE-SEARCH
- **scheduler:** LEARN-FETCH-LIMIT
- **templates:** LATEX-GEN (core)
- **interop-parity:** EXPORT-CARDS-TEXT
- **design-system:** I18N-LANGS-a
- **ui-authoring:** JOBID-EXPORT → CUSTOM-SCRIPT-UI → BROWSE-EDIT → SAVED-SEARCH-EDIT → BROWSE-PREVIEW-NOTES → TAG-COLLAPSE → EDITOR-COLOR-ALIGN
- **sync:** SYNC-ON-CLOSE (with platform)
- **ui-study:** REVIEW-ACTIONS (after AW-WORK)
