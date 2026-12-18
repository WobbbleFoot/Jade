# Plan 16: STUDY-CARD-RESTYLE + AW-GATE-ANSWERS (2026-12-05)

## Owner's decisions (verbatim)
- LOG 17:05Z: prefers the old "Card position, Card frame / border, Answer buttons, Show Answer button"; position "Near the top after all"; card look "Old frame, subtle"; answer buttons "Current pills + details" with "Interval on top, Coloured dot, Key number below"; Show Answer "Tinted, not filled"; Focus: "In Focus mode there's no side and tool bars respectively but users can opt out of focus mode and have side and tool bars if they wish to by changing a single setting that sits in the correct section" + "Study section, on by default (Recommended)".
- My session, 2026-12-05 ~20:45Z: Focus toolbar **"Keep the thin strip"** (Focus = sidebar folded + today's quiet toolbar, unchanged); answer buttons **"All four alike"** (Good no longer filled or highlighted); width: **"disregard the 900px. keep the current Narrow, Default, Wide standards."** (560/720/960 unchanged).
- AW-GATE: Q3 the end screen shows one number, "7 studied" (drop "6 cards done."); Keep going: "Keep button, drop number".

## Parts (branch agent/apple-designer/STUDY-CARD-RESTYLE from origin/main; helpers code, I review)
**R1 card (helper A; Reviewer.tsx, Reviewer.test.tsx, tokens.css only if a token is needed):**
- Position: the card sits near the top under the Study bar: drop the 50cqh − `--study-card-anchor` padding; a fixed top gap (spacing token, ~32 px). Top-anchored as now, so the reveal never moves the question.
- Frame: "old, subtle": no fill (the page colour shows), a 1 px `--separator` hairline, radius `--r-xl`, padding as now; no shadow (the walker's no-resting-shadow rule holds); a stronger hairline under `contrast-more`.
- Width: unchanged (CARD_WIDTHS 560/720/960).
**R2 answer bar (helper B; Reviewer.tsx answer buttons + Show Answer, their tests, study.json):**
- Four equal pills, all `--fill-3` (no filled Good): line 1 the interval (`ui`/fine, secondary, tabular), line 2 a coloured dot (aria-hidden) + the rating name, line 3 the key number (`fine`). Bar keeps one height; accessible names stay "Good, in 4 days" via the sr-only name span (lesson 4: visible lines aria-hidden).
- Show Answer: tinted, not filled: accent text + 1 px accent outline on a dark/neutral fill, the Space hint kept.
**R3 Focus setting (helper C; settings model/panels/strings, AppFrame.tsx Focus switch, tests):**
- `UiPrefs.studyFocus: boolean`, default true, sanitised like `cardWidth`; Settings › Study › Review: a switch "Focus mode while studying" with one-line help. ON = today's Focus layout (sidebar folded, quiet toolbar strip, toggle peeks); OFF = Study keeps the sidebar as saved and the full toolbar (Search, Add, Back/Forward) like any screen.
**R4 end screen (helper B or C; StudyEnd.tsx, study.json, tests):** remove the "{cards} done." headline (the ring's "7 studied" is the one number); "Keep going" plain, no count.
**R5 (me):** DESIGN_SYSTEM §3 (answer buttons, Show Answer), §5.3 (position, frame, Focus setting, end screen), report, pictures.

## Tests (red first, each listed before → after in the report)
- Reviewer.test anchor assertion (line ~244, `pt-[max(… 50cqh − anchor)]`) → the near-top gap; reviewer.spec rule 1 (question stays put) unchanged.
- Answer-button tests that pin the two-line layout / filled Good → three lines, all alike; walker "at most one filled primary" still holds (Show Answer tinted, no filled pill in Study).
- New: Settings switch persists; Study with studyFocus=false shows the sidebar and Search/Add; default true keeps today's Focus.
- StudyEnd tests: no "cards done." headline; "Keep going" with no count.
- Gallery: Study + study-end + settings pictures `=all`, per-picture diff, viewed; a gallery entry with Focus off (closes the "frame-in-Study" gap for the toolbar).
- Slots: reviewer.spec, reveal.spec, keyboard.flows, walker + a11y study/settings, pictures.

## G7
Expect ≈ +1 KB total, startup ≈ 0–300 B (AppFrame reads one pref). Headroom: total ~546 KB, startup 42,850 B. Stop if a helper diff adds > 1 KB startup.

## Order and owner check
R1–R4 in parallel worktrees (≤ 2 vitest at once), merged into the step branch in order R1, R2, R4, R3; owner confirms in `just dev` on jade-latest at my head; master review; §12.
