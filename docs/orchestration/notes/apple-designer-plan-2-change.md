# Plan change: from "look like apple.com" to "a UI people love using"

## Context

wobbblefoot, 2026-11-29, verbatim: "Like bro I know its about apple but what I truly meant is that you have to invent a UI/UX so beautiful so elegant so seemless so usable so ergonomic that the user is completely entralled by using Athena. You get me?"

So Apple was the example, not the goal. The approved AW plan restyles screens to an agreed look and keeps every screen working the way it does. The real goal is bigger: Athena should feel wonderful to use. That needs three things the old plan does not have: freedom to go past Apple's look, freedom to change how screens work, and a way for wobbblefoot to choose between real alternatives before the whole app is rebuilt.

This is a change to the approved plan (`tender-toasting-tide-…md`), so it comes back for approval, as my instructions require.

## wobbblefoot's answers (this session, verbatim choices)

| Question | Answer | What it means |
|---|---|---|
| How much of the Apple look to keep? | "1 + 3": "Apple is the floor" plus "Keep Apple, add delight" | Everything agreed so far stays as the starting point (17 px text, flat tiles, pills, black dark page). I go beyond it where something better exists, and I add the things that make it feel great. Nothing done is thrown away. |
| May I change how screens work? | "Yes, rethink the flows" | I may move things, remove steps, change what a screen shows first, add shortcuts. Each change to how something works is shown to wobbblefoot before it is built. Scheduling and Anki compatibility are never touched. |
| How to choose the design? | "Show me 3 versions first" | Three clickable versions of Today and Study before anything is built for real. wobbblefoot picks one or mixes parts. |
| The letter sizes in flight (PR #7)? | "Merge when green" | Finish the AW-TOKENS merge as agreed with the master. |

## What stays exactly as it is

- Every Hard rule in `CLAUDE.md`: tokens only, Base UI, CSS-only motion with no animation library, Reduce Motion and Reduce Transparency, i18n, no SF Pro or SF Symbols, card HTML only in the iframe, all scheduling and search logic in `crates/core`.
- `A-APPLE-WEB` as the floor: the type scale, 12 px minimum, flat resting surfaces, pills, black dark page, contrast tests outrank any chosen value, WCAG 2.2 AA, RTL, 125 % text.
- Anki parity. A flow change never alters what a review does, how a card is scheduled, or what an `.apkg` contains.
- How I work with the master: equal standing, the §12 merge procedure, my path grant, the log.
- AW-SPEC (merged) and AW-TOKENS (PR #7). The new tokens are a text scale; any direction needs one.

## What changes

1. **A new step comes first: AW-EXPLORE** (three versions to choose from). AW-PRIM waits for the choice.
2. **A flow review** is part of every screen step: before I restyle a screen I list what is slow, confusing or needless in it and propose changes.
3. **A "delight" layer** is designed on purpose, not left to polish at the end.
4. **The spec and the recorded answer are amended** after the choice, so `DESIGN_SYSTEM.md` stays the only design source.

## Step 0 — finish what is in flight (first action after approval)

- If the Windows re-run on PR #7 is green: merge `--no-ff`, push, watch `main`'s run, send the master `MERGED P19.02 <sha>` and `MERGE-UNLOCK` (§12 steps 4–6). If it is red again: stop, release the lock, tell the master and wobbblefoot (already agreed with the master as option b).
- Commit the log entries held back during the PR.
- Tell the master about this plan change in one message: wobbblefoot's sentence verbatim, the four answers, the new step, and that AW-PRIM (P19.03) now waits for wobbblefoot's choice. Ask it to hear the new direction from wobbblefoot directly and record it (an amendment to `A-APPLE-WEB`; the master names it), and to give AW-EXPLORE a P19 id.

## Step 1 — AW-EXPLORE: three versions of Today and Study

**What wobbblefoot gets:** three small clickable prototypes. Each one has Today, a deck page, Study (question, answer, the four answers, the end of a session), in light and dark. Same sample data in all three, so only the design differs. One index page links them side by side.

**How they are built:** as stand-alone HTML and CSS files (plus a few lines of plain script for clicking through), under `docs/orchestration/reports/assets/AW-EXPLORE/`. Not inside the app.
- Why outside the app: nothing reaches `main`'s code, no bundle cost, no gate to satisfy for throwaway work, and nothing to delete afterwards. Three directions inside the real app would mean three sets of tokens and components that two of which die.
- They use the app's own Inter font file and the real token values as a starting point, CSS-only motion, and honour Reduce Motion, so what wobbblefoot sees can really be built under the Hard rules.
- wobbblefoot opens the index page in a browser. To judge smoothness on the real engine, the same page opens in GNOME Web (WebKitGTK, the engine Athena uses on this laptop).
- They are prototypes: sample data, no real scheduling, not accessible-complete. The report says so.

**The three directions** (each keeps the Apple floor; they differ in what the app is *about*):

| | A — Calm | B — Focus | C — Alive |
|---|---|---|---|
| Idea | The agreed Apple look, done purely. The honest baseline. | The app is one thing: your next card. Everything else steps back. | The app is your progress. It feels warm and personal. |
| Today | Title, one sentence, one button, then tiles (progress, decks). | One big invitation fills the screen: "14 cards, about 3 minutes" with a single button. Decks sit below, quiet. | Your streak and the 12-week map are the hero. Decks are rich tiles with their own progress rings. |
| Study | Card tile centred, four pill answers below. | Chrome fades away while you study. Only the card, a thin progress line, and the answers when you reveal. Keyboard first, hints on demand. | Card with depth and a soft turn on reveal. Answer buttons show what each choice does in plain words. |
| Session end | Numbers and one button. | One calm line, next due time, straight back. | A small moment of celebration: what you did today, streak ticking up. |
| Motion | Short fades and one 12 px rise. | Almost none during study; smooth in and out of focus. | More expressive, still under the frame budget. |
| Risk | Safe; may feel plain. | Hides things; power users must find them. | Most to build; must not become decoration. |

These are starting points, not a menu to accept whole: wobbblefoot may take the Today of one and the Study of another.

**Flow ideas each prototype shows** (so "how it works" can be judged, not just looks):
- One click from opening the app to the first card.
- The answer buttons say the next interval in words a person reads at a glance.
- Undo the last answer, always visible for a few seconds.
- A deck's secondary actions (options, browse, custom study) one step away, not four equal buttons.
- The end of a session tells you when the next card is due and offers the one sensible next thing.

**Before building them**, a read-only walk through the three real screens (`features/home/`, `features/deck/`, `features/study/`, their gallery states and baselines) to list what is slow or confusing today. That list goes in the report and drives the flow ideas above; where it contradicts them, the list wins.

**Delight layer, designed in the prototypes** (answer "3"): feedback on every answer that confirms without slowing; numbers that change in place; the progress ring filling; hover and press states with character; an empty state and a finished state that feel cared for; sound is out of scope. Rule kept from the old plan: what is used hundreds of times a day moves least.

**Skills loaded first:** `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`; for the prototypes also `micro-interaction` and `break-ui`. I do this step myself; no sub-agent.

**Ends with:** the index page opens with no console error in Chromium and in GNOME Web; each prototype clicks through Today → deck → Study → answer → end → back in light and dark; screenshots of each on a contact sheet; a report `docs/orchestration/reports/AW-EXPLORE.md` with the friction list, what each direction costs to build, and my own recommendation with reasons. No app code changes, so no baseline changes.

## Step 2 — the choice (a new owner gate, before the old one)

wobbblefoot clicks through the three and answers: which Today, which Study, which end-of-session, which flow ideas to keep, what still feels wrong. I record the answer verbatim in my log and send it to the master.

## Step 3 — carry the choice into the spec and the plan

- Amend `docs/DESIGN_SYSTEM.md` (my path): the chosen direction, the flow changes for the three reference screens, the delight rules, any token that changes value. One branch, reviewed by the master, merged by §12.
- Re-plan the later steps and bring that plan to wobbblefoot for approval. What I expect, to be confirmed then:
  - AW-PRIM, AW-REF, AW-MOTION, AW-READ, AW-WORK, AW-REST, AW-CLEAN keep their order and their checks (walker, one baseline regeneration, entire Playwright suite, G7, contact sheets).
  - AW-REF builds the chosen design and flows for real, and its owner gate stays: the prototype is a promise, the real screens in `just dev` are the proof.
  - Each later screen step starts with its own short flow review; changes to how a screen works are shown to wobbblefoot first.
- A flow change that needs new data or a new command from the core is a request to the master (contract, IPC, `crates/core` are not my paths). Until it exists, the screen keeps its current behaviour.

## Risks

- **Scope.** "Rethink the flows" can grow without end. Guard: flow changes for the three reference screens are decided at the choice; every other screen gets at most a short list, each item approved before it is built.
- **Tests.** Changing how a screen works changes e2e and unit tests that describe the old behaviour. D4 allowed updating tests that pin a superseded look or position; a changed *flow* is a new kind. I ask wobbblefoot for that approval per flow change, listed with before and after, and the master reviews each one. Nothing is skipped, deleted or weakened.
- **Prototype versus real.** A stand-alone page is lighter than the app; it can feel smoother than the real thing. The report says this, and the real judgement stays at the AW-REF gate on the laptop.
- **Time.** AW-EXPLORE adds about a day before AW-PRIM. It can save redoing the whole app.
- **The master's lane work** (dead-button fixes in `features/`) continues; none of it depends on the direction.
- **P15.04b and P15.06** still wait for the last AW step, which is now later.

## Verification

- Step 0: PR #7 all green, `main`'s push run green after the merge, the master's log shows MERGE for P19.02.
- Step 1: the checks under "Ends with" above, run by me in both browsers; screenshots looked at one by one.
- Step 2: wobbblefoot's own words in my log and in the master's.
- Step 3: quick gate on the spec branch; the re-plan approved by wobbblefoot before any app code.
