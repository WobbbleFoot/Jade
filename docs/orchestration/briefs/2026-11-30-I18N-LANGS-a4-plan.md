Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: I18N-LANGS a4 — time-axis charts mirror in right-to-left languages (owner answer A-RTL-CHARTS)
PHASE: PLAN (read-only), a short confirming plan. End your first and only turn with the PLAN message (SUBAGENT_PROTOCOL §0). You write no file and run no build; reading and `git`/`grep` only. A fresh agent builds after "PLAN APPROVED".
PLAN FILE: docs/orchestration/plans/I18N-LANGS.md on main. Read all of it: section 4 (right-to-left), the a4 row of the split in section 9, and "Master's answers" 1 to 10 at the end, which override the text above them. The plan was written for ten languages; answer 10 replaces them with fifteen.
BASE: main
OWNED PATHS (for the build you are planning): yours per ORCHESTRATION §1 (app/src/design/, app/src/app-frame/, app/src/features/dev-gallery/). apple-designer is rebuilding primitives and the frame on branch AW-PRIM in the same folders: name every file a4 touches so the two can be compared before the build starts.
OWNER ANSWERS: A-RTL-CHARTS (in right-to-left locales the time-axis charts, review history, forecast and heatmap, are mirrored so time runs right to left; numerals stay as normal; this overrules A-INSIGHTS-RTL-CHARTS), A-I18N-LANGS (fifteen languages; right-to-left is Arabic and Urdu), A-I18N-DIGITS (Western digits shown in every language), A-APPLE-WEB and its amendments, A-NAME-JADE. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: accessibility-compliance, vitest-v4

WHAT THE CONFIRMING PLAN MUST SETTLE
1. The file list for a4, checked against main as it is today (the plan's list: `useDirection`/`mirrorX`, ChartFrame, CartesianChart, HeatmapCalendar, Sparkline, the tooltip, the keyboard model, the charts' messages.ts reading the active locale, Sidebar `toLocaleLowerCase`, Select option `lang`). Say which of these still exist under those names and which moved.
2. The keyboard model in a mirrored chart: which arrow key moves to the later day, and what a screen reader announces. One sentence each, with the WCAG reference.
3. The four existing right-to-left chart tests that are re-pinned (master's answer 5 approves them under A-RTL-CHARTS): name each, with the assertion before and after, and the left-to-right control that stays.
4. The new unit tests by name, each with what it proves. Tests come first in the build.
5. Pictures: you regenerate none. List the baselines that will move (the plan expects two right-to-left chart ones); apple-designer regenerates them on your branch.
6. What a4 leaves to a5 (the lint rule and the 47 hits), a6 (fonts, apple-designer) and a7 (long-text spec), so nothing falls between the sub-steps.
7. Size against the 600-line limit, and whether a4 should be split.

THE PLAN MESSAGE, at most 500 words: the seven points above, any difference you found between the plan file and main, any contract or dependency request (say "none" if none), and your questions for the master.

PARALLEL WORK RIGHT NOW: apple-designer is on AW-PRIM (app/src/design/ primitives and tokens, app/src/app-frame/) with four helper agents. ui-study finishes CARD-WRAP (card frame). ui-authoring writes the confirming plan for a1 (the i18n runtime). Nobody else edits the charts.
