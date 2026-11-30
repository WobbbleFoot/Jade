Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: CUSTOM-SCRIPT-UI part a — the "Custom scheduling" section in Deck Options: the section, load, save, states, warning, limit, tests, gallery
PHASE: BUILD. PLAN APPROVED. The plan is docs/orchestration/plans/CUSTOM-SCRIPT-UI.md on main: sections 1 to 7, then "Master's answers" 1 to 8, which override the text above them. Read all of it. Build part a ONLY, as answer 3 and section 7 define it. Part b (the "Test script" button, the sample fixture, the Playwright flow) is a later dispatch.
BASE: main
BRANCH TO CREATE: agent/ui-authoring/CUSTOM-SCRIPT-UI-a
OWNED PATHS: yours per ORCHESTRATION §1 (app/src/features/options/ and your other feature folders, app/src/i18n/, your mock scenarios). `app/src/design/primitives/` stays as it is (answer 4).
OWNER ANSWERS: A-APPLE-WEB with amendments 2 and 3 (the redesign rules already in force; answer 8 lists the ones that matter here), A-NAME-JADE, A-I18N-DIGITS (the "{used} of 100 KB" counter shows Western digits in every language), A-P16.01, A-Q6. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: frontend-design, accessibility-compliance, vitest-v4

THE POINTS THAT MATTER MOST
1. The capability group `cmds-custom-script` (get and set only, for the deck-options window) is already on main, so `App.test.tsx` is green on your base. You add no capability and no command.
2. Part a neither compiles nor runs the script. Nothing in this step evaluates script text anywhere.
3. Text only (a condition from the security researcher, 2026-11-30): the script and every error or warning are rendered as text, through React text nodes. The step adds no frame of any kind and no HTML rendering of script content. Prove it with a test: a script that contains markup (`<img src=x onerror=...>`, `</textarea><script>`) is shown literally and creates no element.
4. The redesign rules in answer 8: the new type utilities only (`text-reading` for the field and label text, `text-ui` for the explanation, warning and counter, `text-fine` only for a hint), nothing under 12 px, design tokens only, Base UI primitives, the mono token as answer 4 says.
5. Every string goes through i18n. The limit reads "{used} of 100 KB" (answer 6).
6. Every state exists and is tested: loading, empty, saved, unsaved changes, save failed, over the limit, and the worst case (a 100 KB script with very long lines).
7. Pictures: you regenerate none. List the deck-options baselines that will move in your report (answer 5); apple-designer remakes them once, in its part f.

ORDER OF WORK: the Vitest tests first, from section 5 of the plan (part a's share), seen red; then the section; then the gallery entry; then green. While you work, run single test files. Run `just check-fast` once at the end, then `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string). Report every G-line.

RULES THAT APPLY
- You cannot message the master mid-run; your final message must carry the whole status.
- React computes no scheduling. The section only loads and saves text through the two commands.
- Every existing test stays active and as strict as it was; a test you must change is listed before and after with the reason.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`. Run check-fast before the commit that carries code.
- A refused command: follow the refusal's own instruction if it gives one; otherwise stop and report it.
- The report (docs/orchestration/reports/CUSTOM-SCRIPT-UI-a.md) follows the protocol's template, with the DESIGN_SYSTEM §9 checklist, screenshots of each state, and a line for every item of part a that is absent from the diff, naming part b where part b takes it. Its "Owner answers applied" and "Skills loaded" lines must be true.
- If the diff passes about 600 changed lines, stop at a clean commit and say what is left.

PARALLEL WORK RIGHT NOW: the machine is busy (a Rust compile, a card-frame Playwright run, apple-designer's whole-suite checks one at a time), so a slow test run is load: re-run a timing failure once before you judge it, and name any failure outside your files in the report without changing that test. apple-designer is on AW-PRIM (design/, app-frame/, primitives; it has read this plan and agreed that this step lands first). design-system builds right-to-left charts soon (charts, Sidebar lines, Select options). Your own next build is I18N-LANGS a1 (app/src/i18n/). Nobody else edits features/options/.

DELIVER: commits on agent/ui-authoring/CUSTOM-SCRIPT-UI-a, the report, a line in docs/orchestration/notes/ui-authoring.md, and the final message in the report format.
