Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: CARD-WRAP review round 1 (fix work). FINISH an interrupted build: the evidence and the report.
PHASE: BUILD. The findings are docs/orchestration/plans/CARD-WRAP-R1.md on main: ten numbered findings, each of which is either fixed or answered with evidence. The original plan and its answers are docs/orchestration/plans/CARD-WRAP.md. Read both, and the report on the branch (docs/orchestration/reports/CARD-WRAP.md: it describes round 0 only).

WHAT HAPPENED: the agent doing this round (a6cc7bcf288b03118) was killed at 19:05Z when the previous master's process restarted. On branch agent/ui-study/CARD-WRAP-r1 it had committed the rebuilt spec with a shared frame mount (d3503be1; its message says "Red on main's frame.html: 32 of 63 Playwright cases and 3 Vitest cases (see report)") and the fix (550c098e; its message says "Layer kept: a zero-specificity :where() form loses to a note type's own @layer"). Its worktree was clean. It had run two deliberate breaks (rule switched to `anywhere`; `!important` on both rules plus `pre` moved out of the layer for the Vitest guard) and was running the final Playwright pass when it died. The report section was never written, and every recorded output was in its memory only. So the code is probably complete and the proof is missing.

BASE: branch agent/ui-study/CARD-WRAP-r1 @ 550c098e
BRANCH TO CREATE: agent/ui-study/CARD-WRAP-r1b (`git checkout -b agent/ui-study/CARD-WRAP-r1b agent/ui-study/CARD-WRAP-r1`), then `git merge --no-edit main` (main moved: BATCH-22 landed; keep both sides if the notes file conflicts). Leave the old worktree and branch alone.
OWNED PATHS: yours per ORCHESTRATION §1 (app/src/card-frame/), plus app/e2e/card-frame-wrap.spec.ts and the shared frame-mount helper in app/e2e/gallery-helpers.ts used by app/e2e/card-frame.security.spec.ts (that spec's assertions stay as they are).
OWNER ANSWERS: A-CARD-WRAP ("Wrap onto next line": a long unbroken word wraps, never clipped, never scrolled sideways), A-APPLE-WEB (note-type styling inside the iframe is kept), A-NAME-JADE. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: break-ui, red-green-proof, vitest-v4

YOU OWN WHAT YOU REPORT. Read the branch's diff against main (`git diff main...HEAD`) as a colleague's unreviewed work, finding by finding. Where a finding is not met, fix it. The round is done when all four hold, each with output you produced yourself:
1. Ordinary cards render exactly as they do on main. That outranks wrapping a long word inside an auto-layout table cell; finding 1 says what to do when both cannot hold.
2. Every wrapping test has been seen red on main's frame.html with the final spec, listed by test name (finding 4). Check out main's app/src/card-frame/frame.html into the working tree for that run, record the failing names, restore the file, and confirm `git status` is clean. A test that passes both ways is removed or rewritten, and you say which.
3. The negative controls can fail (finding 6): switch the rule to `anywhere`, show the table and flex controls go red by name, restore. Same for the author-wins guards with `!important`, and for the Vitest guard with `pre` moved out of the base block (finding 9).
4. Comments match behaviour (finding 2), and the layer decision is explained (finding 3 asked for `:where()`; the fix commit kept `@layer` and gives a reason: verify that reason with the test for a note type that declares its own `@layer`, and state in the report what an engine without `@layer` support does with the block, since no minimum webview version is configured).

ORDER OF WORK: read the findings and the diff; the red run on main's frame.html; the green run; the three deliberate breaks, each recorded and restored; any fix a finding still needs; then one final Playwright run of e2e/card-frame-wrap.spec.ts with the two existing card-frame specs (e2e/card-frame-reveal.spec.ts, e2e/card-frame.security.spec.ts) after your last edit, few workers (`--workers=2`); then `just check-fast` and `tools/gates/run.sh --level quick --paths "<changed files>"` (one quoted string). Report every G-line.

RULES THAT APPLY
- Card HTML and CSS stay inside the sandboxed card iframe (ADR-0006).
- Wait with `waitForCardFrameAnimations` before measuring on the answer side; use event-based waits throughout. Every existing test stays active and as strict as it was; a test you replace is listed before and after with the reason.
- Pictures are apple-designer's and the master's: leave baselines and gallery.visual alone. If you believe a picture would move, name it.
- You cannot message the master mid-run; your final message must carry the whole status.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.
- A refused command: follow the refusal's own instruction if it gives one; otherwise stop and report it.
- The report (docs/orchestration/reports/CARD-WRAP.md, a "Review round 1" section at the top) answers the ten findings by number, gives the red list by test name and the three break results, the paste-ready OPEN_QUESTIONS wording for any known limit, and follows the protocol's template. Its "Owner answers applied" and "Skills loaded" lines must be true.

PARALLEL WORK RIGHT NOW: two Rust agents are compiling (templates on LaTeX, core-storage on a release build), so Playwright may start slowly: that is load; re-run once before judging a timeout. apple-designer is on AW-PRIM (design tokens and primitives; it has read the plan for this step). Nobody else edits app/src/card-frame/. Use a port of your own for Playwright (`PW_PORT=1472` worked for the previous agent).

DELIVER: commits on agent/ui-study/CARD-WRAP-r1b, the report section, a line in docs/orchestration/notes/ui-study.md, and the final message in the report format.
