Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: STREAK-JOIN — the collection study streak ignores review rows whose cards no longer exist (fix work; owner answer A-STREAK-ORPHANS)
PHASE: PLAN (read-only). End your first and only turn with the PLAN message (SUBAGENT_PROTOCOL §0). You write no file and run no build; reading and `git`/`grep` only. A fresh agent builds after "PLAN APPROVED".
BASE: main (contains CCR-STUDY-SUMMARY-a and -b, BATCH-22)
OWNED PATHS (for the build you are planning): yours per ORCHESTRATION §1 (crates/core/src/{scheduler/queue,search,browser,stats}/, crates/core/benches/, commands/{study,search,browser,stats}.rs). The mock scenarios for study and home belong to ui-study and the AW screens to apple-designer: where the plan needs a change there, name the file and the exact change as a request.
OWNER ANSWERS: A-STREAK-ORPHANS (the streak joins cards, like the deck streak; display only: rows are still imported and exported untouched), A-APPLE-WEB-3 (the streak in days comes from core; React computes none of it), A-NAME-JADE, A-ANKI-REF, A-Q6. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: sql-queries, m10-performance

WHAT THE STEP MUST COVER (every item is in the plan, or the plan names the open step that takes it)
1. A-STREAK-ORPHANS in core: the collection streak counts a day only if it has a review row whose card still exists. Find the current query (CCR-STUDY-SUMMARY-b's study summary and the deck streak it should match), state the new SQL, and say which index serves the join. Tests first: a collection whose only reviews on a day belong to a deleted card; a mix; the deck streak and the collection streak agreeing where they must.
2. The six review nits carried from CCR-STUDY-SUMMARY-b (LOG, 2026-11-30T17:46Z, REVIEW CCR-STUDY-SUMMARY-b; read the entry):
   (1) the "missed-day" mock pairs streak 0 with 7 answers today, which core cannot return, and DESIGN_SYSTEM says a missed day reads "Day 1 of a new streak": propose the corrected case, as a request to ui-study and apple-designer;
   (2) a test resets the page URL only on its last line: use afterEach;
   (3) the perf test asserts only a 365-day streak and a 120-row window at a 10 ms budget where the plan said "a few ms": add a 1,234-day streak and a long window, and propose the tighter budget with the measurement behind it;
   (4) the perf fixture has no cards rows (this step needs them anyway);
   (5) the bench's temp file cleanup and its athena- name;
   (6) stale lines in the CCR-STUDY-SUMMARY report.
3. Cost: the join must not make Today slower than the budget in docs/ARCHITECTURE.md. Say how you will measure it on the 2M-row fixture, and what the fallback is if the join is too slow.

OUT OF SCOPE, name them as such: SUMMARY-WINDOW-CLAMP and BENCH-CID (queued steps of their own).

THE PLAN MESSAGE, at most 600 words: the facts you found (file and line for the current streak query and the deck streak), the change, the tests by name with what each proves, the requests to other owners, any contract change (a CCR if a signature or an IPC type changes; say "none" if none), the size estimate against the 600-line limit, and your questions for the master.

PARALLEL WORK RIGHT NOW: core-storage runs the PERF-CHECKPOINT proof (storage/, backup/), templates finishes LaTeX containment (latex/), ui-study finishes CARD-WRAP (card frame). apple-designer is on AW-PRIM. Nobody edits stats/ or the study commands.
