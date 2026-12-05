# Report AW-REF-c1 (P19.04c, part 1) — Study: the reviewer, Focus layout, answer buttons, card stage, bar
**Agent:** apple-designer (helpers H1–H8) · **Branch:** agent/apple-designer/AW-REF-c1 · **Base:** main@f8139813 · **Plan:** plan 11 (`notes/apple-designer-plan-11-ref-c.md`, PLAN-OK 2026-12-05T02:01Z with the owner's answers "Add it now", "No hint line")
**Status:** DONE — ready for the master's section-by-section review. The quick gate and G7 run again at the merge (§12); the full vitest ran before H9 and H10 (those two have their own targeted red/green runs below), and CI runs the full suites on the PR.

## Summary
- **Focus layout.** Opening Study folds the sidebar away; the toggle opens it for that visit only; nothing is saved.
- **Answer buttons.** Two lines (name with key hint, then the interval in words: "in under 10 min", "in 4 days"). Good is the filled accent pill; the others are `fill-3` with their data-colour dot; radius `--r-tall`. No gloss (owner). The accessible name is the visible words, "Good, in 4 days" (WCAG 2.5.3); key hints are `aria-hidden`.
- **Card stage.** The card is a flat `<Tile padding="md">` anchored at its top edge (`max(32 px, 50cqh − --study-card-anchor)`, new token, 240 px). The next card is a 100 ms opacity fade with no movement. Scrolling to `#answer` is measured from the card host.
- **Answer bar keeps one height.** Show Answer and the answer row share one grid cell; the unused one is invisible, inert and `aria-hidden`. Before this, the question moved 9.5 px on every reveal, found by the new e2e spec.
- **Study bar.** End Session button; the deck path "Spanish › Vocabulary" (whole path sr-only and in a tooltip); the `SessionBar` primitive (6 px, a fill moved by transform, its end in the last answer's colour, 160 ms); a 5 s undo chip in a reserved slot (fades, inert after; focus moves to the card area); timer; counts with tooltips; More actions. Undo/redo of an answer pops/pushes the session history.
- **Next card comes first.** The queue refresh after an answer (counts, prefetch) waits until the next card has painted (`features/study/paint.ts`, two animation frames and a task, 100 ms fallback), or until the user reveals or answers again.
- **12 px floor in Study.** The Show Answer key hint is `fine`; the card timer is `ui`. The Study sections join the gallery walker.

## Section map (for a section-by-section review)
| Section | Commits | Main files |
|---|---|---|
| Frame: Focus layout | `b1ad73db`, `cc35fba7` (retarget) | `app-frame/AppFrame.tsx`, `study-focus.test.tsx` |
| Formatter | `14c2dad8` (H1) | `study/format.ts` |
| SessionBar primitive | `135fc875` (H2) | `design/primitives/Progress.tsx`, `feedback.test.tsx` |
| Answer buttons | `798caefa`, `8c89a3de` (H5) | `study/Reviewer.tsx` (AnswerBar), `AnswerBar.test.tsx`, `strings.ts`, `i18n/locales/en/study.json` |
| Card stage | `9767dade`, `6d32780f`, `96ddce1e` (H6) | `study/Reviewer.tsx` (CardStage), `tokens.css`, `motion-rules.test.ts` |
| Study bar | `16380c61`, `3a7c37ee` (H7) | `study/Reviewer.tsx`, `ReviewerActions.tsx`, `deck-path.ts`, `session.ts` |
| e2e + bar height + paint defer | `e0564062`, `5e0683b6`, `259dfa59`, `9fb9d0ee` (H3) | `e2e/study/reviewer.spec.ts`, `study/Reviewer.tsx`, `paint.ts`, `session.ts`, `StudyScreen.tsx` |
| Floor + walker + pictures | `b3c95878` (H8), `80cc5a8b`, `9f707ccb`, `fe77cd5b` | `Reviewer.tsx`, `ReviewerActions.tsx`, `e2e/gallery-walker.spec.ts`, `e2e/gallery.visual.spec.ts`, `__screenshots__` |
| Neutral session bar, disabled hint | `0d243482` (H9) | `Progress.tsx`, `Reviewer.tsx`, `feedback.test.tsx`, `AnswerBar.test.tsx` |
| Undo chip names its answer | `c2dfbf08` (H10) | `Reviewer.tsx`, `strings.ts`, `study.json`, `ReviewerActions.test.tsx` |
| Spec | `b9763a1f` | `docs/DESIGN_SYSTEM.md` §3, §5.3 |

Size under `app/`, pictures excluded: 34 files, +2028 / −172 (about 1200 of the added lines are tests). Pictures: 26 (22 changed, 4 new). The master agreed to one PR because the parts share `Reviewer.tsx` (2026-12-05 02:4xZ).

## "Done when"
- **Full vitest** (H8, `pnpm -C app exec vitest run` at `b3c95878`): 215/215 files, 3427/3427 tests, 0 failed, 308 s (two Rust builds running).
- **`just check-fast`** (H8, after all source edits): OK, 109 affected files, 1871/1871 tests.
- **`e2e/study/reviewer.spec.ts` ×3 in a quiet slot** (Chromium, 1 worker, at `101092d0`, load 4.81 → 2.49): 15/15 passed.
  | Rule | Limit | Run 1 | Run 2 | Run 3 |
  |---|---|---|---|---|
  | 1 question stays put on reveal | 0.5 px | 0 | 0 | 0 |
  | 2(a) the fade | ≤ 136.7 ms | 66.7 | 83.3 | 83.3 |
  | 2(b) answer → first visible frame | ≤ 66.7 ms | 33.7 | 30.4 | 31.3 |
  | 3 five fast answers, none lost | keys < 1000 ms | 299 | 343 | 277 |
  | 4 no layout shift around the undo chip | 0 | 0 | 0 | 0 |
  | 5 answer → next card, median | < 50 ms | 10.1 | 11.1 | 10.3 |
- **Pictures, slot 1** (Chromium, 2 workers): `gallery.visual --grep study` updated 15 changed and 4 new Deep Jade Study pictures, then 3 no-update runs, 37/37 each. `progress|frame|sidebar|toolbar|settings` with no update: only `progress` ×4 differed (the SessionBar rows), so those 4 were updated.
- **Pictures, slot 2** (after H9 and H10): a plain update changed only `progress`, although `study-parts` should have changed (the disabled hint). So `study|progress` was rewritten with `--update-snapshots=all` and each picture compared with HEAD pixel by pixel. The differences: progress 3320 px (the session rows); study-parts 334–337 (the Space hint); study-reviewer* 264–266 (the session bar's strip); **study-reviewer-error 743 px, where the old picture was stale: no leave button, and the old path; H7's change had passed under the G6 tolerance in slot 1.** Every picture was viewed and every difference was expected. Then 3 no-update runs, 41/41 each. The master logged the tolerance as a RISK, with G6-GLOBAL-BUDGET as its fix.
- **gallery-walker**, the 4 Study sections × 5 looks: 20/20 (12 px floor, no resting shadow, no tile in a tile, at most one filled primary). **gallery.a11y**, the Study entries × 3 looks: 60/60, axe 0.
- **Named specs** ×1: card-frame-reveal, a11y/keyboard.flows, image-occlusion-review, nav/screen-change, smooth/toolbar-band: 51/51.
- **reviewer.spec after H10** (the undo chip): run 1 at load 9.2: rule 4 passed (no shift); 2(b) 97.6 ms and rule 5 72.8 ms failed on timing. Rerun once at load 8.1 → 6.0, as the master's rule says: 5/5 passed (2(b) 30.5 ms, rule 5 median 20.1 / max 37.7, keys 262 ms).
- **Quick gate** (at `94a3effc`): G0 PASS, G8 PASS, G1 FAIL only on the skip count (6 > baseline 5). The one new skip is `e2e/study/reviewer.spec.ts:31`, on the WebKit project only (`CHROMIUM_ONLY`: layout-shift, long-animation-frame and frame-timing entries are Chromium-only; WebKit comes with row 23, AW-MOTION; same constant and reason as `smooth/helpers.ts:324`). The Chromium project runs all 5 rules. **Approved by the master** (2026-12-05): `metrics.json` `ignored.ts` 5 → 6, recorded in the c1 merge commit. Rerun at the merge.
- **G7 PASS:** total 2,422,478 B (baseline 2,263,753, +7.0 % of +10 %); startup 539,888 B (baseline 532,413, +1.4 %, +7,475 B).

## Why the next card was late (rule 2(b)), and the fix
H3 traced one answer in Chromium (DevTools timeline and long-animation-frame entries):
1. The keydown task ran 43 ms and held three React commits: the swap to the next card (ending in a 5.4 ms forced layout from `scrollTop = 0`), then the post-answer chain (`api.answer` → `queuedCards` → reconcile and prefetch). The mock IPC resolves as microtasks, so all of it ran inside the keydown task, and the first frame could only start at 42.6 ms.
2. Headless software compositing then dropped frames during the fade (`Display::DrawAndSwap` 33–43 ms; the fading slot holds an iframe, so it gets its own render surface). This is an environment cost.

**Fix (i), kept:** the session writes the answer at once and does the queue refresh after the next card has painted. `reveal()` and `answer()` end the wait early; without that, rule 3 lost answers in H3's runs. Pooled numbers under load 7–22: base 7/20 within 66.7 ms (median 73.2), fix (i) 15/24 (median 54.7). On a quiet machine: 3/3 (above).
**Fix (ii), not kept:** an `ease-out` curve for this fade. It did nothing alone, and helped only together with (i) for reasons H3 could not explain. It would also be a design change.
The rule was not loosened.

## Tests changed to the new spec (D4 and changed flows; the H5 set was approved by the master, the rest are for its review)
| File › test | Before | After | Why |
|---|---|---|---|
| `e2e/a11y/keyboard.flows.spec.ts:91` | `name: /^Good\b.*next in/` | `name: /^Good\s*,\s*in /` | Names are the visible words |
| `e2e/card-frame-reveal.spec.ts:30` | `name: /^Good\b.*next in/` | `name: /^Good\s*,\s*in /` | same |
| `Reviewer.test.tsx` › deck heading | `getByText("Spanish::Verbs")` | heading level 2, name "Spanish › Verbs" | Deck path in the bar |
| `Reviewer.test.tsx` › Good button | `/^Good, next in 8d\b/` | `"Good, in 8 days"` | Names are the visible words |
| `Reviewer.test.tsx` › four names | `/^Again, next in <1m\b/` … `/^Easy, next in 12d\b/` | `"Again, in under 1 min"` … `"Easy, in 12 days"` | same |
| `Reviewer.test.tsx` › scroll to #answer | `toBe(1800)` | `toBe(1792)` | Measured from the card host, 8 px margin |
| `StudyScreen.test.tsx` (2) | `/^Good, next in/` | `/^Good, in /` | Names are the visible words |
| `study-settings.test.tsx` (3) | `/next in/`; `/Again/` | `/^Again, in /`; `/, in /`; `"Again"` (exact) | same; stricter |
| `settings/next-launch.test.tsx` | `not … /next in/` | `not … /, in /` | same |
| `AppFrame.test.tsx` › routes studyNow to Study | checked the sidebar row directly | opens the sidebar with Toggle Sidebar first | Focus layout folds it |
| `motion-rules.test.ts` | two KNOWN entries for Reviewer.tsx (inline transition duration and timing) | removed | Their step (AW-REF-c) has landed: the fade uses tokens |
| `AnswerBar.test.tsx` › question state | `name: /Show Answer/` | `name: "Show Answer"` | Space hint is aria-hidden; stricter |
| `docs/A11Y_WALKTHROUGH.md:97` | "Good, 3 days" | "Good, in 3 days" | same as the names |

Removed strings: `study.nextIn`, `study.ratingWithInterval`, `study.leave` (End Session reuses `study.modes.end`); added `study.nameSeparator` and the bar's keys.

## Tests added
- `e2e/study/reviewer.spec.ts`: rules 1–5 above.
- `AnswerBar.test.tsx`: two lines, words, Good filled, names, two-button mode, no intervals; one height in both phases.
- `study-focus.test.tsx`: Study folds the sidebar; the toggle opens it for the visit; nothing saved.
- `feedback.test.tsx`: SessionBar.
- `session.test.ts`: lastRating, undo/redo of an answer, the paint wait (3 tests); `paint.test.ts` (2).
- `deck-path.test.ts`, `format.test.ts` (long formatter).

## Decisions & assumptions
- Accessible names are the visible words (WCAG 2.5.3); the master accepted it.
- Fix (ii) (ease-out) is not adopted.
- **SessionBar fill is neutral (`bg-label-2`)**, decided from the pictures: on the Glaukos accent fill the green Good cap was the weakest of the four caps, in light and dark, and Good is the most common answer. Contrast (H9, from the tokens): fill against track ≥ 5.74:1 everywhere (WCAG 1.4.11). Caps against the fill differ mostly by hue (dark: Good 1.04, Hard 1.06 by luminance; OKLab ΔE×100 18–43, where about 2 is just noticeable). The master's review asked where this is also in text. It was not: the chip said only "Undo". **Fix (H10, `c2dfbf08`): the undo chip names the answer it undoes, "Undo Good"** (visible and its accessible name; the word is the answer button's own label from `STUDY_STRINGS.ratings`; four labels stacked in one grid cell so the chip never changes width). The session's progress is in text through the bar's accessible name and value and the counts. So the cap is a redundant cue and WCAG 1.4.1/1.4.11 hold. Retarget: `ReviewerActions.test.tsx` `chip()` name "Undo" → "Undo Good" (4 tests); `study.undoChip` → `study.undoAnswer`.
- **Disabled Show Answer:** the Space hint takes the button's own colour (`text-current`), so it follows `text-label-disabled` and stays readable.

## Pictures
Before/after contact sheet: `reports/assets/AW-REF-c1/sheet-study.png`. It shows Study question, answer and worst case, in light and dark, `main@f8139813` against the branch. The Deep Jade, light-hc, error, done and parts pictures are in `app/e2e/__screenshots__/gallery.visual.spec.ts/`. All 26 changed or new pictures were viewed.

**For the owner's gate:** in the gallery the card tile is white on the gallery's white frame, so its edge shows only in light-hc. In the app the Reviewer sets no background and sits on the page colour, so the tile shows there. Check that in the app pictures for the gate.

## What AW-REF-c2 takes (P19.04c part 2)
- The end screen (plan 11 §c2): the mark at Study open, the summary, streak and congrats from the core, "6 cards done.", the streak sentence, three fact tiles, **Keep going · N cards left** in place (collection scope keeps the mark), one test per mock scenario (`ipc/mock/scenarios/study-summary.ts`).
- The **ring sweep** in `ProgressRing` (two half rings turned by transform, ≤ 400 ms; Reduce Motion a 150 ms crossfade). This retires §3's "Until AW-REF-c builds the sweep … the ring jumps" line.
- The **slim toolbar in Study** (§5.3 Focus layout; review round 1, item 4). c1 built the sidebar fold only, and §5.3 now names c2 for the toolbar.
- `study-reviewer-done` joins the gallery walker.

## Review round 1 (master, CHANGES_REQUESTED)
Decisions of mine:
- **Item 4 (slim toolbar):** moved to c2, and the requirement is restored in §5.3 with that step named. Reason: it changes the frame for every entry into Study (macOS overlay title bar, the toolbar and nav specs), and c2 is still Study and still before the owner's gate.
- **Item 10 (cap under Reduce Motion):** §3 amended. Under Reduce Motion the end changes colour at once, with no crossfade. Plan c1.6's crossfade is dropped: an instant change is the Reduce Motion behaviour.
- **Item 11 (rule 3 runs 5 answers, not plan c1.8's ten):** recorded. The study mock queue (`ipc/mock/scenarios/study.ts`) has six cards and is not in my paths. Follow-up for the master: a mock study queue of at least 11 cards, then rule 3 goes to ten answers.
- **Follow-ups not done in c1** (AW-CLEAN unless named): the key-hint classes as a Kbd variant; `[data-card-host]` lookup as a ref; `Progress` importing `Rating` (layering).

### Round 1: findings → commits (helpers H11, H12; each red, then green, then red again with the fix removed)
| # | Finding | Fix | Commits |
|---|---|---|---|
| 1 | A failed answer kept `lastRating` and its history entry; the chip then undid an earlier saved change | The catch drops the unsent answers from `history`, and `lastRating` only if this answer failed. An answer that saved but whose refresh failed keeps its Undo | `8f1cd407`, `d22823b5` |
| 2 | The chip key `${history.length}:${lastRating}` repeated after an Undo | `answerSeq` in the snapshot: counts up on every answer, never down | `1209b9ee` |
| 3 | The chip's focus fell to the page on the done or error screen (2.4.3) | Fallback order: card area → the screen's primary button (`data-screen-action`) → the reviewer section (`tabIndex=-1`); always `preventScroll` | `1209b9ee` |
| 4 | Slim toolbar silently dropped | Restored in §5.3 and moved to **AW-REF-c2** (my call, accepted) | `5ecccac2` |
| 5 | The answer name was assembled, so a translator couldn't reorder it | One ICU key `study.answerName` "{rating}, {interval}" in one sr-only span; the visible lines are `aria-hidden`; no `aria-label`. (An `aria-label` version, `dca81dc3`, failed axe `label-content-name-mismatch` on 9 Study entries because the visible key digit is not in the label: reverted in `8aed73fa`.) The walker now measures visible `aria-hidden` text, so the floor still covers these lines. `study.nameSeparator` removed | `7618e1b0`, `8aed73fa`, `7ef7a2a8` |
| 6 | Keyboard couldn't reach the path and count tooltips (2.1.1, 1.4.13) | The h2 path and each count are focusable triggers: focus opens, Escape closes. The Space/1–4 key guard is tested | `23a1654f` |
| 7 | `undone` was cleared before the save; other ops didn't clear it | `StudySession.changed()` after a saved answer, a card action, or a successful edit save from the E sheet | `8f1cd407`, `94bfc72c` |
| 8 | Paint wait when the answer left the session loading | No wait when no card is shown | `7babd545` |
| 9 | `ANSWER_MARGIN = 8` raw px | Token `--study-answer-margin`; the constant is kept equal by a test, as `breakpoints.ts` does (jsdom reads no stylesheet) | `aabf03d8` |
| 10 | Cap crossfade under Reduce Motion missing | §3 amended: the end changes colour at once (my call) | `5ecccac2` |
| 11 | Rule 3 runs 5 answers, not 10 | Recorded; the master queued STUDY-MOCK-QUEUE-11 (ui-study), then rule 3 goes to ten | — |
| 12 | Report: what c2 takes; next-launch positive check | The section above; `633a3121` | `633a3121` |
| tidy | Leave-button key, duplicate colour map, unused exports | `study.leave`; `RATING_FILL` shared; `SESSION_*` private | `d77306fb` |

**Retargets in round 1:** none to an existing assertion. After the revert, the AnswerBar and P11.04 tests keep "no `aria-label`" (the two retargets listed earlier were undone with `dca81dc3`). `ReviewerActions.test.tsx` `mount()` also returns `studyApi`; no assertion changed. **The walker changed** (`gallery-walker.spec.ts`): it no longer skips `aria-hidden` text, only sr-only text and card frames, and it drops text under a faded or hidden ancestor (`checkVisibility`). That makes it stricter: full walker 653/653.

**Deferred, named:** the slim Study toolbar → AW-REF-c2. CARDINFO-EDIT-REDO → AW-READ's Card info step: an edit saved from Card Info's own Edit sheet doesn't end the redo list, a display miscount on Redo only. STUDY-MOCK-QUEUE-11 → ui-study. Kbd variant, the card-host ref, and the Progress → Rating import → AW-CLEAN.

**Checks after round 1:** typecheck and eslint clean; **full vitest 215/215 files, 3451/3451 tests** (176 s). Playwright (slot, Chromium, load 2.7–7):
- reviewer.spec: 5/5 (2(b) 34 ms; fade 99.9; rule 5 median 10.2, max 11.5; keys 266 ms).
- keyboard.flows + card-frame-reveal: 28/28, then rerun on the final code together with reviewer.spec: 33/33.
- gallery.visual study|progress with `--update-snapshots=all`: 41 rewritten, **0 changed** (round 1 is names, focus and session logic only).
- gallery.a11y study: first run 9 failed (axe `label-content-name-mismatch` on the `aria-label` version) → reverted → 33/33.
- Full walker: 653/653.
- vitest study + settings after the revert: 452/452.

### Round 2 (master, the last round): findings → commits (H13 and me; each red, then green, then red again)
| # | Finding | Fix | Commit |
|---|---|---|---|
| 1 | Enter/Space on a focused bar button went to `handleStudyKey`; Enter on "Undo Good" answered Good | `isButtonTarget` (`keys.ts`): on a button, link or `[role=button]`, Space/↩ press that control; the digits grade from anywhere. Side effect accepted: Space on a focused answer button presses it (native). §5.3 updated | `1190b326`, `2a14890c` |
| 2 | An answer during `collectionUndo` made `undoAnswer` pop the new answer | `StudySession.whileReverting`: no answer is taken while an undo or redo is in flight. Chosen over per-entry undo, because an answer saved mid-undo would still end the redo chain while `undone` held an entry | `5d012d58` |
| 3 | `toggleMark`: save OK, re-read throws, so `changed()` was skipped | `runCardAction(…, saved)` calls `saved()` right after each write | `beddabd1` |
| 4 | The token was dead CSS; a TS literal drove the scroll | The card area carries `scroll-pt-(--study-answer-margin)`; `answerMargin` reads the computed `scrollPaddingTop` (8 when NaN in jsdom). Reading the custom property directly is NaN in a real browser (an unregistered `calc()` stays unresolved). The equality test went with the constant; a class test replaces it (accepted by the master) | `e4425db2` |
| 5 | The section's `tabIndex=-1` took mouse focus | `tabindex=-1` is set only inside `focusAway` and removed on blur | `afc1d452` |
| 6 | The walker's `checkVisibility` skipped text still fading in | The skip applies only inside inert or `aria-hidden` subtrees | `3488e103` |

No existing assertion changed. **Checks after round 2:** typecheck and eslint clean; full vitest 215/215 files, 3465/3465 tests (166 s). Playwright (slot, Chromium, load 4.3–7.5): reviewer.spec 5/5 (2(b) 33.1 ms, fade 100, rule 5 median 9.3 / max 11.4, keys 296 ms); keyboard.flows + card-frame-reveal + **full walker 681/681**; gallery.a11y study 33/33; gallery.visual study|progress with `--update-snapshots=all`: 41 rewritten, **0 changed**.

### Final check (master; round 3 as a logged exception: a Study regression from round 2)
- **Blocking, fixed in this step:** after a mouse pick from the ••• menu, focus returns to the trigger, and the round-2 guard (`isButtonTarget`) made Space reopen the menu instead of revealing. The guard now applies only when the target has keyboard focus. Fixed in `ecae4162`: `trackKeyboardFocus` (`keys.ts`) records whether each focus came from the keyboard (`keydown` vs `pointerdown`/`mousedown`, captured; focus from code with no pointer input before it counts as keyboard). jsdom matches `:focus-visible` like `:focus`, so it can't be tested there. The guard needs both `isButtonTarget` and keyboard focus. Red: mouse ••• → mouse pick Card Info → Space reveals ("expected 'question' to be 'answer'"); green; red again with the condition off. Kept green: Tab to "Undo Good" + Enter undoes; Enter on End Session leaves; 1 grades anywhere; the key-guard tests. vitest study + app-frame 693/693.
- **Follow-ups (not blocking; AW-CLEAN unless named):**
  - The section's blur listener drops `tabindex` on a window blur (Alt-Tab) or when a dialog takes focus, so focus falls to `body` on return. Remove it on `focusout` only when `relatedTarget` is a real element outside the section and `document.hasFocus()`.
  - `answer()` during `whileReverting` is dropped silently while callers think it was taken. It should return a boolean, so that `answerFromFrame` and auto-advance can react.
  - The 8 px fallback of the scroll margin is no longer tied to the token by a test. Add one.
  - Walker: text in overlays animating out, outside an inert subtree, could now fail falsely. Check the Study screens (none seen in 681/681).
  - Pre-existing: `toggleMark` saves, then a `notesGet` failure shows "Action failed" with no Undo.
  - Test-state leak in `ReviewerActions.test.tsx`: after the fake-timer undo-chip tests, a user-event click no longer opens the ••• menu. H13's menu test lives in `Reviewer.test.tsx` for that reason. Needs its own look.
