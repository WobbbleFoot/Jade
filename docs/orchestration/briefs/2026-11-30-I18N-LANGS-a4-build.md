Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: I18N-LANGS a4 — time-axis charts mirror in right-to-left languages (owner answer A-RTL-CHARTS)
PHASE: BUILD. PLAN APPROVED. Two files on main, read both in full: docs/orchestration/plans/I18N-LANGS-a4.md (the confirming plan, then "Master's answers" 1 to 7, which override it) and docs/orchestration/plans/I18N-LANGS.md (section 4 and its "Master's answers" 1 to 10).
BASE: main
BRANCH TO CREATE: agent/design-system/I18N-LANGS-a4
OWNED PATHS: yours per ORCHESTRATION §1 (app/src/design/, app/src/app-frame/, app/src/features/dev-gallery/). Granted for this step: app/e2e/i18n/rtl.spec.ts and app/e2e/insights/insights-zoom-rtl.spec.ts, for the four re-pinned tests only.
OWNER ANSWERS: A-RTL-CHARTS (overrules A-INSIGHTS-RTL-CHARTS), A-I18N-LANGS (right-to-left is Arabic and Urdu), A-I18N-DIGITS (Western digits shown in every language), A-APPLE-WEB with its amendments, A-NAME-JADE. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: accessibility-compliance, vitest-v4

THE POINTS THAT MATTER MOST
1. Left-to-right stays exactly as it is: the mirror is the identity there, and no left-to-right baseline may move. Every new right-to-left test has a left-to-right control beside it.
2. Keyboard, agreed with apple-designer: the arrows follow the eye. In right-to-left, ArrowLeft moves to the later datum and ArrowRight to the earlier; Home and End stay first and last in time; the heatmap's Up and Down stay by day. The live region text is the same in both directions.
3. The four existing e2e tests are re-pinned exactly as your plan lists them, each shown before and after in the report. No other existing assertion changes.
4. Two files overlap with apple-designer's branch, so keep your edits there as small as the plan says: in Select.tsx only the options map (its class constants changed on AW-PRIM); in Sidebar.tsx only the two lowercase calls (it edits that file next). Charts and Sparkline are yours alone.
5. Numbers: one private helper in the charts' messages.ts with the active locale and `-u-nu-latn`; name it in the report as taken by a3.
6. Pictures: you regenerate none. Name the two baselines that move; apple-designer regenerates them on your branch.

ORDER OF WORK: the fifteen unit tests from your plan first, seen red where they can be red (record the names); then direction.ts and the chart changes; green; then the four e2e re-pins. While you work, run single test files. At the end run the two e2e spec files once with `--workers=2`, then `just check-fast` once, then `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string). Report every G-line.

RULES THAT APPLY
- You cannot message the master mid-run; your final message must carry the whole status.
- Design tokens only, Base UI primitives, CSS on transform and opacity for motion, every string through i18n, no new dependency.
- Event-based waits in e2e; every existing test stays active and as strict as it was.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Run check-fast before the commit that carries code.
- A refused command: follow the refusal's own instruction if it gives one (compound shell commands are refused here: split them); otherwise stop and report it.
- The report (docs/orchestration/reports/I18N-LANGS-a4.md) follows the protocol's template with the DESIGN_SYSTEM §9 checklist, screenshots of one mirrored bar chart, the heatmap and a sparkline in Arabic, the four tests before and after, and a line for every item of a4 that is absent from the diff, naming a5, a6 or a7 where they take it. Its "Owner answers applied" and "Skills loaded" lines must be true.
- If the diff passes about 600 changed lines, stop at a clean commit: a4a is direction.ts, ChartFrame, CartesianChart and Sparkline; a4b is the heatmap, messages, Sidebar, Select and the e2e.

PARALLEL WORK RIGHT NOW: apple-designer is on AW-PRIM (primitives, tokens, app-frame). ui-study finishes CARD-WRAP (card frame). queues-search builds STREAK-JOIN (Rust). The machine has 15.7 GB of memory: one whole-suite run at a time, and a slow run is load; re-run a timing failure once before you judge it.

DELIVER: commits on agent/design-system/I18N-LANGS-a4, the report, a line in docs/orchestration/notes/design-system.md, and the final message in the report format.
