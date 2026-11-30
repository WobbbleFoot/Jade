# Resume plan: carry your pick into one design, then come back with the build plan

## In plain words

You picked, and you confirmed how I read it:

- **The look and the way it works: Alive (C).**
- **The speed: Focus (B), kept fluid.**
- **New: a faint glow in the background**, in Athena's own colours.
- **New: the buttons leave Apple blue.** They get a colour that is easy on the eyes next to Athena's colours and on black. Links and the focus outline follow the buttons, so the app has one action colour. Blue stays as a choice in Settings.

With your OK I do four things, in this order:

1. Write down that I took over, and your words, exactly.
2. Build **one more clickable page: your mix.** Alive at Focus speed, with the glow set to "whisper" and the new button colour. I try two button colours there (a soft gold with dark writing; an owl-grey blue-green), check both, pick one and the glow strength myself, and move on. No second round of looks.
3. Put the result into the design rulebook and merge it. Documents only.
4. Come back to you with the build plan for the real screens, for a second OK.

**Nothing in the app changes under this plan.** No screen, no colour, no letter size. You next see the design on the real screens, at the check after the first three are built. The mix page stays there to open whenever you like.

---

## Context

- AW has begun. Two plans are approved and stay in force: plan 1 (`docs/orchestration/notes/apple-designer-plan-1-aw.md`: steps, token design, motion design) and plan 2 (`apple-designer-plan-2-change.md`: Apple is the floor, add delight, rethink flows, three versions first).
- The previous session stopped at the owner's choice and wrote `docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md`. This session (`apple-designer-f7`) takes over.
- The choice came during this planning. It names a mix nobody has seen and adds a new element (the background). So this plan changes plan 2 in one place: **AW-EXPLORE gets a fourth page, the mix, before the spec is amended.**

## wobbblefoot's words (2026-11-30, verbatim)

The choice, between 09:14Z and 09:29Z:
> "I really love the fast animation speeds in focus and I love the overall feel of Alive the best so try to incorporate the mixture of the two and if possible, try to use some very light Gradient Diffusion in the bg (Should be barely visible) and make it according to lore accurate colour for Athena the Greek Goddess"

> "Appendation to previous prompt: Keep animations fast and yet still feel fluid"

On the first version of this plan, between 09:30Z and 09:37Z:
> "1. The choice reading: correct. The look and layout are C (Alive), the speeds are B (Focus) kept fluid, and the new element is a faint background glow in Athena's colours. Nothing else needs correcting."
> "2. Mix page and glow strength: build it, default to "whisper". "Barely visible" in your words points to the middle setting. Pick one strength from the page, then move on. Another round of looks would stall the work."
> "3. D9, the extra skill: not blocking, so install it after the mix page is approved. Read it in full before any use, as the plan says. Installing it now would only add a second variable to the look you are choosing."
> "4. Local checks: yes, run the named specs locally and the full suites once in CI. That follows the CI speed rule. For the baseline regeneration in AW-PRIM, run the full suite once before merge so the three-run stability check is done on the whole picture."

On the second version, between 09:37Z and 09:40Z:
> "Make sure the buttons are in a colour that eases viewing pleasure with athena's own colour and black"

| Answer | What I do with it |
|---|---|
| Buttons | The default action colour moves from blue to an Athena colour: the filled primary pill, and with it links, the focus ring and selection (the spec ties these four together). The accent picker keeps Blue and the others. This replaces "buttons stay blue" in my first version |
| 1 | The reading is settled: C's look, layout and flows; B's speeds, fluid; the background glow. B's bare Today is not taken, so the "4 due" question (A-Q19) does not arise |
| 2 | The mix page is built with **whisper** on. I pick one strength from the page: whisper, unless a check below forces weaker. Never stronger. No question back to wobbblefoot |
| 3 | No install now. When the mix page is finished and the step has the master's APPROVE, I say so once; wobbblefoot runs the install; I read all of the skill as data and report before any use |
| 4 | Named specs locally, entire suites once in CI. **For AW-PRIM** I read it as: the entire Playwright suite once locally before the merge, and the three no-update visual runs over every image. The exact wording goes into the re-plan for approval; the master is told (it is more local load than §12 has today) |

## Where it stands (checked 09:14Z–09:37Z)

| Step | State |
|---|---|
| AW-SPEC (P19.01) | merged `6e5b644` |
| AW-TOKENS (P19.02) | merged `b9a74e9` (PR #7); additive, zero differences on the 400 existing images |
| AW-EXPLORE (P19.11) | **PARTIAL**: three prototypes and report done; the choice is made; closes after the mix page, the spec amendment and the merge |
| AW-PRIM … AW-CLEAN (P19.03–P19.10) | not started; wait on the re-plan's approval |

Branch `agent/apple-designer/AW-EXPLORE`: clean, 40 ahead of and 176 behind `origin/main` (`aa624ca`), local only, docs only (20 files, +4474; prototype folder 812 K, no external URL). No PR, no merge lock, nothing running.

**The master** (`master-session-housekeeping-plan`) and I have talked during planning (messages only; I log them first thing). Its three wiring fixes in my folders (MAINTENANCE-MOUNT, CARDINFO-BROWSE, PALETTE-ESC-TEST) are PLAN-OK with my asks made binding, and merge before AW-PRIM branches. A fourth, PALETTE-E2E-VACUOUS (one e2e test that passes without proving anything), goes to design-system now under my review. The master holds the record of the choice until I send the approved wording, and will book about 70 quiet minutes for AW-PRIM's full local run when that step comes.

## What I read, and where it no longer matches

Read in full: `CLAUDE.md`, `APPLE_WEB_HANDOFF.md`, `APPLE_DESIGNER_HANDOFF.md`, `SUBAGENT_PROTOCOL.md`, `notes/apple-designer.md`, the log's "Open items", both approved plans, reports AW-SPEC, AW-TOKENS, AW-EXPLORE, `docs/DESIGN_SYSTEM.md`, the three contact sheets, the motion timings in the prototype pages, the master's three plans. On `origin/main`: A-APPLE-WEB, A-AW-MERGE, A-APPLE-WEB-2, A-Q19; ORCHESTRATION §12; `MASTER_HANDOFF.md` §3–§4; RISKS R31, R33; the triggers in `ci.yml`.

**Not read yet, said plainly:** `tokens.css`, `theme.css`, the primitives, `AppFrame.tsx`, `screens.tsx`, the three reference screens' code and their baselines. The previous session read them for plan 1. I read them in full for the re-plan, the plan that touches them. Nothing here edits them.

| Source says | Measured now | Effect |
|---|---|---|
| Brief §3: 141 `text-footnote`, 38 `text-subheadline`, 23 `shadow-raised`, 74 `border-separator` | 146 / 43 / 25 / 75 on `origin/main` | Same picture, growing slowly; the master made "add none" binding on its wiring fixes |
| Brief §4.1: two kinds of screen | Superseded by D2 | Already in the spec |
| Brief §1: the master merges every step | A-AW-MERGE: I merge my own AW steps by §12 | As my instructions say |
| Brief's line numbers in `Reviewer.tsx`, `AppFrame.tsx` | Study files grew by 713 lines since | Stale; re-read for the re-plan |
| Designer handoff §7 step 3: the `linux` CI job must be green on the PR | `ci.yml` ignores `docs/**` and `*.md`; AW-EXPLORE is docs only, so no job starts | The master's DECISION for a docs-only AW step is in step 3 below |
| Designer handoff §9: disk 91 % full, 64 worktrees | `/home` 60 % used, 78 GB free; 69 worktrees | I tell the master before adding a worktree |
| Designer handoff §4: ask about "4 due" if B's Today is chosen | B's Today is not chosen | Not asked |
| Spec principle 6 and §5.1: "no streak guilt", a quiet ring | C shows a streak | Amend: the streak is a quiet fact, never a loss message |
| Plan 2: AW-EXPLORE ends at the choice | The choice is a mix plus a new element | One more page first (this plan) |

## Owner answers in force

- **D1–D10** (A-APPLE-WEB): app-wide · one kind of screen, 17 px, 44 px rows, Browse compact opt-in, no big title on tool screens · black dark page, `#1d1d1f` tiles · tests pinning a superseded look may move, each listed before/after · my sub-agents Opus at high effort · owner gate after three screens · screen-reader walkthrough waits · WebKit CI for nav and motion specs · the extra skill only after I read all of it · paths: `app/src/design/`, `app/src/app-frame/`, `app/src/features/*`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, my reports, notes, handoffs · I regenerate baselines, the master verifies.
- **A-APPLE-WEB-2:** Apple is the floor plus a delight layer; flows may change, each shown first; scheduling and Anki compatibility never touched; changed-flow tests approved by the two leads.
- **Standing:** equal leads with the master · log everything with `date -u`, owner words verbatim · push only my own AW steps by §12, never force · plain words to wobbblefoot · merges use the noreply address.

## The approved designs (unchanged base, by reference)

- **AW steps, files, order, who does what, tests first, the check per step:** plan 1 §3. The re-plan adds the chosen design, the delight rules, the R31 fix as AW-PRIM's first commit, and the local checks as answered above (designer handoff §8).
- **Token design:** plan 1 §4, in `DESIGN_SYSTEM.md` §2.2–§2.3, with the tracking tuned in AW-TOKENS. Old and new coexist until AW-CLEAN; value flips happen in AW-PRIM part 1. **New here:** background-tint tokens; their values come from the mix page and go into the re-plan.
- **Motion design:** plan 1 §5, in `DESIGN_SYSTEM.md` §2.5: one navigation function, hold-then-swap, `startViewTransition` with instant swap as fallback, the degrade ladder. **Changed here:** the time budgets.

## The mix: what I build on the page and then write into the spec

### Flow changes that come with Alive (nothing in scheduling changes)
1. Every deck tile has its own **Study** button, always visible. Today it is a hover icon and a menu item. Clicking the tile still opens the deck page.
2. **Undo offers itself** for 5 seconds after each answer. Today it is a shortcut and a menu item.
3. **The end of a session offers "Keep going"** with the rest of today's cards. Today it is one line and Back.

### Motion: fast, and still fluid
| What | In C today | In the mix |
|---|---|---|
| Show answer, next card, pressing an answer (hundreds a day) | 160 ms fade in, 220 ms "turn" | At most 120–160 ms, a short fade or 8 px rise, no turn. The answer counts at the key press; the motion follows. The 50 ms budget is untouched |
| Entering a screen | 460 ms rise, 50 ms steps | Done within about 300 ms: one fade, one small move, at most three steps (plan 1 allowed 500 ms) |
| Bars, ring, streak (rare) | 500–600 ms, starts delayed up to 900 ms | At most about 400 ms, no start delay over 100 ms |
| Feel | — | Springs and ease-out, always interruptible, no bounce, no hard cut on a large change. Reduce Motion: 150 ms crossfade |

Numbers are tuned by eye on the mix page and then fixed in the spec.

### The Athena background
- **Colours from the sources:** grey-green (Homer's "glaukopis", her eyes and her owl), olive (her tree, her gift to Athens), gold (the tassels of the aegis; Phidias's gold-and-ivory statue), with ivory or saffron (the festival robe) as the warm light note. No purple.
- **At heart the page stays what was chosen:** `#f5f5f7` in light, black in dark (D3). The tint sits on top.
- **Strength:** the page carries off, whisper and soft; **whisper is the one that ships** unless a check forces weaker (contrast at the tint's worst point; banding on this laptop's panel, most of all on black). If dark cannot hold even whisper, dark gets none, and the report says so.
- **Rules it must keep:** tokens only · static, never animated · plain CSS gradients, no blur filter (integrated graphics) · behind the screens and outside the screen change, so it never moves or flashes · tiles stay opaque · off under increased contrast and in the high-contrast look · built-in themes get their own hue or none; a user theme has none unless it sets one.
- **Contrast tests decide.** A failing value moves to the nearest passing one.

### The action colour (buttons, links, focus ring, selection)
- **How the code is built today** (the accent lines of `tokens.css`, read): every accent is three values, a fill, the writing on the fill, and a text colour for links, in light and in dark. Eight accents exist; the default is blue. So this is **one more set of three and a new default**, not a rebuild.
- **Two candidates on the mix page:**

  | | Aegis gold | Owl grey-green ("glaukopis") |
  |---|---|---|
  | The pill | Soft, muted gold; **dark writing** on it (white on gold cannot be read) | Muted grey blue-green; light writing |
  | Next to the glow and black | Warm against the cool glow: the one action stands out. Gold and ivory on black is her statue | Same family as the glow: very calm, but the action may not stand out |
  | Its risk | Sits near the orange of "Hard" and "Learning" | Sits between the blue of "Easy" and the green of "Good"; can read as switched off |
- **Olive is out as a button colour:** it reads as "Good" and "success", which are green.
- **How I pick one:** (1) the reading tests: writing on the pill at least 4.5:1, the link colour at least 4.5:1 on the page and on a tile, the focus ring at least 3:1, in light and dark; (2) it stays clearly apart from the four answer colours and the three count colours, also for colour-blind eyes (measured, not guessed); (3) easy on the eyes: muted, no neon, not a glare on black even as the wide Show Answer pill; (4) by eye, light and dark, on this laptop.
- **My leaning, to be tested:** gold in dark. Light mode needs a deeper tone for links (gold on white cannot be read); the tests set it.
- A-APPLE-WEB keeps the accent picker; it stays. Only the default changes.

### Where Alive collides with a rule, and what I do
| Collision | Handling |
|---|---|
| "Good" is the filled pill in Study; today's blue equals the blue of "Easy" | The new colour ends that overlap. It must not create a new one with "Hard" (see above) |
| The streak, against "no streak guilt" | A quiet fact. A missed day reads "Day 1", never a loss. The number comes from the core |
| The ring animates its stroke; the Hard rule allows transform and opacity only | Built on the mix page the way the app can build it |
| Two-line answer buttons are not pills | A deliberate step past the floor, with its own radius token |
| "in 10 min" drops the meaning of "<10m" | Wording comes from the core's formatter and keeps the meaning |
| Deck tiles and a deep deck tree (hundreds of decks, nested, drag to reorder) | Worst-case pass on the mix page. My expectation: tiles on Today for the top level, a labelled list for managing on the Decks page. I decide from the pass and write the reason in the report |
| Streak, session time, cards remembered, next-due on the end screen | Questions to the master, then CCRs. Until a value exists the screen keeps today's behaviour |

## What I do after approval, in order

**0. Take over (docs only, on `agent/apple-designer/AW-EXPLORE`).** New session heading in `notes/apple-designer-log.md`: this planning turn, the measurements, every owner message verbatim, and the exchange with the master (its four messages; my replies at 09:30Z, 09:37Z and 09:40Z). Update the handoff's §1 and §7 and my notes. Commit at once, files by name, with the trailer.

**1. Send the master the approved wording** so it records the choice as a DECISION under A-APPLE-WEB-2: the reading, the button colour, and my reading of answer 4 for AW-PRIM. Send the data questions (streak, session time, cards remembered, next-due).

**2. Build the mix page (me, no sub-agent).**
- Skills first: `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `micro-interaction`, `break-ui`, `ponytail`, `verification-before-completion`.
- Files, all under `docs/orchestration/reports/assets/AW-EXPLORE/`: `d.html` (from `c.html`), small additions to `shared.css` and `shared.js` (the background layer; in the prototype bar a strength switch, whisper on by default, and a button-colour switch), a link in `index.html`, `check/click.cjs` and `check/shoot.cjs` extended to D, `sheet-d.png`. No external URL, no new large binary (the repo is public).
- Ends with: the click checks pass for D in Chromium and WebKit ("quiet please" to the master first; its PERF window goes before mine); no console error; no text under 12 px; contrast measured at the tint's worst point and for both button colours (pill writing, link, focus ring; light and dark); the distance of each button colour from the answer and count colours measured, also under simulated colour-blindness; the worst-case deck pass done and written down; the contact sheet looked at full size, light and dark; a look for banding in dark on this laptop's panel; **the glow strength and the button colour picked, each with its numbers and reason, in the report.**

**3. Finish AW-EXPLORE.**
- `reports/AW-EXPLORE.md` → DONE with the choice, the mix and the picked strength.
- Amend `docs/DESIGN_SYSTEM.md`: §1 (principle 6 wording), §2.1 (background tokens and rules; the new default accent and its three values; the accent picker's list), §2.5 (the time budgets), §3 (answer button, deck tile), §5.1–§5.3 (the chosen screens and the three flow changes), the delight rules. One language, not two.
- Ends with: no line contradicts A-APPLE-WEB, A-APPLE-WEB-2 or the choice. Then the docs-only merge the master decided (no CI job starts for docs): its REVIEW APPROVE → MERGE-LOCK → `git merge --no-edit main` into the branch → on that result the quick gate on the changed paths (G0, G8) and gitleaks over the branch's commits → the check for external URLs and large binaries → a PR as the record, merged with `gh pr merge <n> --merge --match-head-commit <head> --author-email <noreply>` (local `main` is checked out in the master's directory) → the merge commit's author read back → MERGED, MERGE-UNLOCK. If any file outside `docs/` or `*.md` changes, the full §12 procedure applies. The handoff file is deleted in this step's last commit.
- Then the one line to wobbblefoot that the extra skill may be installed (answer 3).

**4. Back to plan mode with the re-plan of P19.03–P19.10.** No app code and no `tokens.css` edit before wobbblefoot approves it. It names the changed-flow test rule before its first use.

## Risks beyond the brief's §11, and where I disagree

- **A faint gradient can band** into visible rings on an 8-bit panel, most of all on black. Checked on the mix page; the answer is weaker or none, never a blur.
- **The tint can break contrast tests** that pass with a thin margin on today's page (plan 1 found one orange text colour near the line). The tests decide.
- **The tint reaches every baseline image.** AW-PRIM regenerates them once anyway; the same picture must come out three runs in a row, over every image (answer 4).
- **The action colour reaches every screen**: every primary pill, link, focus ring and selection, and so every baseline (AW-PRIM regenerates them once anyway). The writing on the pill may have to turn dark, and light mode needs its own deeper link tone. The contrast tests for the accent decide; a failing value moves to the nearest passing one.
- **People who already chose an accent keep it.** Only the default moves. How the stored choice is read is checked in the re-plan (`tokens.css` and the theme code are not fully read yet).
- **Nobody but me looks at the mix before the real screens.** That is the owner's call, to keep the work moving. So the report shows the contact sheet and says what I chose and why, with the numbers, and the owner gate after the three real screens stays the judgement.
- **Alive is the most to build:** deck tiles, the answer track, the end screen, and four values the core does not hand over yet.
- **"Alive" must not turn into a game.** The spec keeps "calm": progress is shown warmly, never as pressure.
- **The only copy of the prototypes, the log and the handoff is this laptop** until the PR opens.
- **The prototypes were never opened in GNOME Web itself**; smoothness was not measured.
- **Disagreements with the brief** (§9.3 walker timing, §4.7 rise plus stagger) are plan 1's and stand. **With the previous designer's recommendation** (B for Today and Study): the owner chose otherwise, and the choice wins. I keep one piece of it as an expectation to test: a labelled list for managing many decks.
- **The merge carries** 153 KB of two font files in history and a 204 KB embedded font in the prototype folder: the known cost of prototypes outside the app.

## Open questions for wobbblefoot

None blocking. All four from the first version are answered above.

## Verification

- Steps 0–1: the take-over commits are on the branch; the owner's words are verbatim in my log and under A-APPLE-WEB-2 on `main`.
- Step 2: the check scripts' own output (count of checks, 0 failed, both engines) pasted in the report; the contact sheet attached; the measured contrast numbers and the picked strength written down.
- Step 3: the quick-gate and gitleaks lines in the report; the merge commit's author read back and showing the noreply address; the master's MERGE logged.
- Step 4: the re-plan is approved through plan mode before any file under `app/` changes.
