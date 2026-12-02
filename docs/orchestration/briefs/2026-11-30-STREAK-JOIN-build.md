Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: STREAK-JOIN — the collection study streak ignores review rows whose cards no longer exist (fix work; owner answer A-STREAK-ORPHANS)
PHASE: BUILD. PLAN APPROVED. The plan is docs/orchestration/plans/STREAK-JOIN.md on main: the plan, then "Master's answers" 1 to 7, which override it. Read all of it.
BASE: main
BRANCH TO CREATE: agent/queues-search/STREAK-JOIN
OWNED PATHS: yours per ORCHESTRATION §1. Granted for this step: app/src/ipc/mock/scenarios/study-summary.ts and its test (the file's header names you as owner), and one dated "Update (STREAK-JOIN)" line in docs/orchestration/reports/CCR-STUDY-SUMMARY-b.md.
OWNER ANSWERS: A-STREAK-ORPHANS, A-APPLE-WEB-3 (the streak comes from core), A-NAME-JADE, A-ANKI-REF, A-Q6. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: sql-queries, m10-performance
FIRST COMMAND: `tools/agent-target.sh queues-search`, before any cargo command. Leave CARGO_TARGET_DIR unset.

SETTLED SINCE THE PLAN
- apple-designer's answer on the missed-day case: one line serves both. Today and the end screen say "Day 1" whether it is the first day ever or the first day after a missed one. So `missed-day` becomes `streakDays: 1` as you proposed, and core sends no extra field. No contract change.
- The flipped test is approved under A-STREAK-ORPHANS (answer 4): show it before and after in the report.

THE POINTS THAT MATTER MOST
1. Tests first, seen red by name before the query changes: the three new streak tests and the agreement test across three decks. Record the red output. After the fix, revert the one SQL line locally, see the same tests fail, restore, and record that too.
2. One existing assertion changes, the approved one. For the fixture change (a real deck and card in `Fx::new`), list every existing test it touches and confirm each expected value is unchanged.
3. `session_summary` stays as it is. The rows themselves are never changed, imported or exported differently: this is display only.
4. The six carried nits, each done or named with the open step that takes it.
5. The timing. Do everything else first and commit it. Then stop with a final message that starts exactly `PARTIAL: QUIET SLOT NEEDED (measure) ~10 min` and gives the exact commands. The master resumes you with `quiet slot: go`; only then do you measure the three cases (365 days, 1,234 days, orphan-heavy) on the 2M-row, 200k-card fixture with the load recorded, set the 5 ms assertion from what you measured, and build the per-day fallback only if the orphan-heavy case is over 50 ms.

ORDER OF WORK: the red tests; the query; green and the revert-red check; the nits; `just check-fast`; `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string); commit; the PARTIAL message. After the slot: the measurements, the budget, the report, the final message. Report every G-line. Run one cargo command at a time: other builds share 15.7 GB of memory.

RULES THAT APPLY
- You cannot message the master mid-run; each final message must carry the whole status.
- Every query binds its values; `AppError` kinds; `unwrap()`/`expect()` only in tests.
- No new `#[ignore]`; every existing test stays active and as strict as it was, except the one approved change.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Run check-fast before every commit that touches code.
- A refused command: follow the refusal's own instruction if it gives one (compound shell commands are refused here: split them); otherwise stop and report it.
- The report (docs/orchestration/reports/STREAK-JOIN.md) follows the protocol's template, gives the wording for the ARCHITECTURE §7 row (the master adds it), and names SUMMARY-WINDOW-CLAMP and BENCH-CID as out of scope. Its "Owner answers applied" and "Skills loaded" lines must be true.

PARALLEL WORK RIGHT NOW: templates finishes LaTeX containment (crates/core/src/latex), platform builds in app/src-tauri, design-system builds right-to-left charts, apple-designer is on AW-PRIM. Nobody else edits stats/ or the study-summary mock.

DELIVER: commits on agent/queues-search/STREAK-JOIN, the report, a line in docs/orchestration/notes/queues-search.md, and the final message in the report format.
