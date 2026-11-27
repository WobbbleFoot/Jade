# Report PLAIN-LANG — plain-language audit
**Agent:** ui-study · **Branch:** agent/ui-study/PLAIN-LANG · **Head:** see `git log` · **Base:** main@e43ebec
**Status:** DONE (own screens fixed; other owners' fixes listed in section "Fixes for other owners")

## Summary
- Card Info: plain labels first ("Chance you remember it now", "Memory lasts about", Difficulty as Easy/Medium/Hard, "Times forgotten", "Next review"). Raw FSRS/SM-2 names and values, Card ID and Note ID moved into a closed "Technical details" disclosure.
- Statistics: STATS-KEY titles kept (Ease in SM-2, Difficulty in FSRS) with direction-correct subtitles; FSRS charts renamed ("How long memories last", "Chance you remember it") each with a one-line subtitle that names the technical term ("Also called stability"); true retention table renamed "How often you remember" with a subtitle; Young/Mature became "Recently learned"/"Well known".
- Study: leech notice rewritten without the word "leech"; "Try Again" casing and straight apostrophes fixed. Filtered deck sheet: sort orders and delay labels in plain words. Only strings changed in StudyScreen/Reviewer (P15.03 safe).
- Term table proposed as a DESIGN_SYSTEM patch (below); 32 numbered fixes for other owners.
- Tests: all old-string assertions updated to the new strings (none deleted); added `difficultyLevel` unit test and a Card Info test that technical names are absent until "Technical details" is opened.
- Quick gate: see the footer of this file.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `card-info/format.test.ts` difficultyLevel | 1-10 difficulty maps to easy/medium/hard in thirds | §1 rule 10 |
| `card-info.test.tsx` "shows the backend's figures…" | plain labels visible, "Retrievability (FSRS)" absent until the disclosure opens, raw 93%/51% inside | §1 rule 10 |
| `card-info.test.tsx` SM-2 case | Ease lives under "Technical details" | §1 rule 10 |
| stats/filtered/study tests | assertions moved to the new strings | — |

## Decisions & assumptions
Owner answers applied: "all" (none altering this step), A-P18 (Insights labels: audited, see list), STATS-KEY (Ease/Difficulty titles kept as the owner decided; subtitles now state direction).
Skills loaded: writing-guidelines, copy-editing.
1. "Young"/"Mature" are Anki terms for card age (interval under or over 21 days). Plain labels are "Recently learned" and "Well known". Tooltip text is a follow-up for the chart owner (design-system) since tooltips live in chart components.
2. SM-2 "Ease" no longer shows in Card Info's main facts, only under Technical details. SM-2 users see no difficulty at first glance. If the owner wants one, map ease bands (display-only) like `difficultyLevel`.
3. Difficulty bands use thirds of the existing 0-100 % relabelling. Thresholds are a display choice, no scheduling maths.
4. The Statistics "Today" card keeps "Learning"/"Relearning"/"Filtered" (understandable in context).
5. "Bury", "Suspend", "Flag", "Custom Study", "Filtered deck", card/note/deck/tag stay as they are (§1 rule 10 last paragraph).

## Proposed DESIGN_SYSTEM patch (§1 rule 10 term table)
Replace the table in rule 10 with:

| Internal term | What the user sees first | Detail on demand |
|---|---|---|
| Retrievability | "Chance you remember it now: 87%" | "Retrievability (FSRS): 87%" in "Technical details" |
| Stability | "Memory lasts about 24 days" | "Stability (FSRS): 24.1 days" |
| Difficulty (FSRS) | "Difficulty: Easy / Medium / Hard" | "Difficulty (FSRS): 51%" |
| Ease (SM-2) | not shown first | "Ease (SM-2): 250%"; chart "Ease" (SM-2 mode) with the subtitle "Cards further right are easier for you." |
| Lapses | "Times forgotten" | not needed |
| Reviews (count) | "Times reviewed" | — |
| Due | "Next review" | — |
| Interval | "Time between reviews" | revlog column "Next review in" |
| Position (new card) | "Place in the new cards" | — |
| Desired retention | "How much you want to remember: 90%" | live workload preview; "Desired retention" under Technical details |
| True retention | "How often you remember" (+ subtitle "…Also called true retention") | the per-period table |
| Young / Mature | "Recently learned" / "Well known" | tooltip: "under / over 21 days between reviews" |
| Leech | "You keep forgetting this card" | tag `leech` in the browser |
| Revlog | "Review history" | — |
| Preset / deck config | "Options group" | — |
| Learning steps | "When you'll see it again" with plain times | the raw steps |
| Log loss / RMSE | "Your settings now fit your history better / about the same" | the numbers under "Details" |
| Parameters (FSRS) | "Memory settings" | the 17/19/21 numbers under "Advanced" |
| Optimise | "Tune to my reviews" | — |
| Reschedule cards on change | "Update due dates to match" | — |
| Filtered-deck sort orders | "Most overdue first", "Least likely remembered first", "Shortest wait first" | — |
| Errors | what happened and what to do next, never codes | technical details (copyable) |

Disclosure label for technical sections: "Technical details" (Card Info, Insights Card Detail); "Advanced" stays for options pages.

## Changed strings (own screens, no i18n plumbing change)
Card Info (`card-info/strings.ts`), Statistics (`stats/strings.ts`), Study (`study/strings.ts`: leech, error casing, curly apostrophes), Filtered (`filtered/strings.ts`: sort orders, second search, delays, description). Home, Deck overview and Onboarding were audited and are already plain; no change.

## Fixes for other owners
Insights (phase 18; ui-study will apply when the screens land, or the owning agent now):
1. "Memory (FSRS)" row: heading "How well you know it". Show "Chance you remember it now" first; "Memory lasts about" second; Difficulty as Easy/Medium/Hard; Difficulty/Stability/Retrievability (FSRS) with raw numbers behind a closed "Technical details" disclosure. Reuse `card-info` strings (D13).
2. Settings control "Card statistics" row label "Memory (FSRS)" -> "How well you know it".
3. Spec label list: "Difficulty", "Stability", "Retrievability" -> not top-level labels; "Lapses" -> "Times forgotten"; "Right in a row" fine; "Avg per card" -> "Average time per card".
4. "True retention" tile/column: label "How often you remember", tooltip "Share of reviews where you didn't press Again. Learning steps are excluded. Also called true retention." (D4 wording already close.)
5. Mastery "Remembered now" is good; keep. "Mature cards" -> "Well-known cards".
6. Workload "Ignores daily limits" tooltip OK. "Hardest tags"/"Leeches": "Leeches" -> "Cards you keep forgetting".
Deck options (ui-authoring, `features/options/strings.ts`, `fsrsStrings.ts`):
7. "Learning steps" -> "Steps for new cards" with note showing plain times ("10 min, then 1 day").
8. "Relearning steps" -> "Steps after you forget a card".
9. "Graduating interval" -> "First review after learning"; "Easy interval" -> "First review if you press Easy".
10. "Minimum interval" -> "Shortest wait after forgetting".
11. "Leech threshold" -> "Forgotten this many times = trouble card"; "Leech action" -> "When a card is forgotten too often".
12. "Starting ease", "Easy bonus", "Interval modifier", "Hard interval", "New interval", "Maximum interval": keep under "Advanced" with plain notes (e.g. Starting ease: "How quickly spacing grows for new cards.").
13. "Insertion order", "New card gather order", "Interday learning/review order": rename to "Where new cards go", "Which new cards come first", "Mix of learning and review cards"; keep under "Advanced".
14. "Bury new siblings" etc.: "Hide other cards from the same note until tomorrow" (Bury is fine as a menu verb; the option labels are not).
FSRS options (`fsrsStrings.ts`):
15. Section "FSRS" -> "Smart scheduling (FSRS)"; "Use FSRS" -> "Use smart scheduling". Info text: replace "how stable each memory is" with "how long you'll remember each card".
16. "Desired retention" label -> "How much you want to remember" (note already plain).
17. "Parameters" -> "Memory settings (FSRS parameters)"; badCount error "FSRS needs 17, 19 or 21 numbers" -> "That doesn't look like a full set of settings. Paste all the numbers, or leave it empty." Keep the text field in "Advanced".
18. "Optimise" -> "Tune to my reviews"; "Evaluate" -> "Check how well it fits".
19. Optimiser result: "Log loss" and "RMSE" rows -> one sentence first: "Your settings now fit your history better / about the same / slightly worse", the two numbers under "Details". "Lower is better…" stays there.
20. "Use These Parameters" -> "Use these settings"; progress "Measuring how well the parameters fit…" -> "Checking how well this fits your history…"; "Updating card memory…" -> "Updating your cards…".
21. "Reschedule cards on change" -> "Update due dates to match"; "Optimisation search" -> "Cards to learn from".
Editor / import / browser (ui-authoring):
22. Browser columns and Inspector: "Ease", "Lapses", "Interval", "Due" (kept as Anki column names) but tooltips in plain words; Inspector facts follow the Card Info table above.
23. Import results: use "skipped because it already exists" style sentences; no error codes (audit `features/import/strings`).
Design-system (frame, palette, charts):
24. `design/charts` RetentionTable: accepts a `subtitle`? Currently ui-study renders it outside; fine. Chart tooltips for "Recently learned"/"Well known" (item 1 decisions).
25. Gallery `dev-gallery/sections-charts.tsx` still shows "Hourly breakdown", "Young", "Mature", "True retention": update to the new strings, then regenerate its snapshots.
26. Command palette entries: "Card Info" fine; check "Optimise FSRS parameters" -> "Tune memory settings".
Platform (onboarding, sync, errors):
27. Sync (`sync/strings.ts`): "Sync failed" and "Couldn't load the comparison" lack a next step; use "Sync didn't finish. Check your connection and try again."
28. Sync full-sync dialog: keep plain words (already).
29. Error toasts: ensure every `AppError` maps to a plain sentence plus "Details" (copyable), never `kind` names. Audit `ipc` error toast mapper.
30. Settings (SETTINGS-PERSIST owner): "Settings > Study" labels like "Show answer timer", "Learn ahead limit"; learn-ahead -> "Show learning cards early by".
31. Profiles window: "Profile" is fine; "collection" wording -> "your cards" where possible.
32. Plugins tab: permission names must be shown in plain language ("Read your cards") with the raw id under "Details".

## Requests to master
- Apply the DESIGN_SYSTEM patch above.
- P15.05 i18n should start after merge (strings changed).
- Dependencies: none. CCRs: none.
- Follow-ups: Insights screens (P18) to use items 1-6; a chart tooltip for Young/Mature (design-system).

## Risks noticed
- Visual baselines changed for the sections listed below. Reviewed that only text/layout of the changed blocks differ.
- `dev-gallery/sections-charts.tsx` (design-system) still carries the old chart labels (item 25); no test depends on them.

## Screenshots (UI steps)
Baselines regenerated with PW_VISUAL=1 for the changed sections (see "Changed snapshots").

## Changed snapshots (regenerated with PW_VISUAL=1, 30 files, app/e2e/__screenshots__/gallery.visual.spec.ts/)
card-info, card-info-new, card-info-worst; filtered-create, filtered-edit-preview, filtered-error, filtered-loading, filtered-worst; stats, stats-worst: each in light, dark and light-hc. Every other targeted section re-ran with no diff.

## Quick gate
G0 prettier failed once on two files (fixed with prettier --write). eslint on card-info, stats, filtered, study: clean. vitest on study, stats, card-info, home, deck, filtered, onboarding, dev-gallery: 213 passed.
