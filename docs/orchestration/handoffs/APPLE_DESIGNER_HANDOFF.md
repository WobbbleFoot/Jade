**This file:** /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md. Start a fresh designer with: "you are the new apple designer, read /home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/handoffs/APPLE_DESIGNER_HANDOFF.md"

# Apple Designer handoff: the choice is made; the mix page is being built

Written 2026-11-30T09:07Z (`date -u`) by the Apple Designer session `redesign-athena-ux-plan` (id `4439f725`), at wobbblefoot's request, verbatim: "can you write a detailed handoff for the next apple designer agent?"

## 0. Successor start here (written 2026-12-05T02:29Z, reviewed 03:11Z at the owner's request; refresh after every merge)

**Role check first (CRITICAL, owner 2026-12-05): run ListAgents and confirm your session name and ref are the designer's ([935380] tonight). If another live session holds the role, stop and ask the master; do not take over.**

Everything from §1 down is the 2026-11-30 record: history, not status. This section and the state box below it are the status.

**Who you are:** the Apple Designer (`claude --agent apple-designer`), worktree `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`. Equal lead with the master; you merge your own AW steps by ORCHESTRATION §12 (MERGE-LOCK from the master, `git switch --detach origin/main`, `git merge --no-ff --no-commit <branch>`, `git restore --source=origin/main --staged --worktree -- docs/orchestration`, quick gate, commit with the trailer, `git push origin HEAD:main`, MERGED <sha>, watch main's CI with `gh run watch`, MERGE-UNLOCK). Log every event in `notes/apple-designer-log.md` with `date -u`; carry the log between branches (copy the file, it is not on main).

**Owner rules in force:**
- Coordinate, don't code (owner 2026-12-04, verbatim: "I want you to give more coding work to your subagents with the appropriate skills while you act more like the co-ordinator. You will also report to master regarding this"). Helpers code in their own worktrees (`../apple-designer-<id>`, branch `agent/apple-designer/<STEP>-<id>`), Opus at medium effort; you brief, review every diff, merge into your step branch, own design decisions, pictures and reports.
- Skill cap (owner, 2026-12-05): at most 7 skills per step for you, at most 3 per helper (SKILLS.md "Skill cap").
- Overnight (A-OVERNIGHT-2026-12-05, `record:docs/orchestration/MORNING2.md`): "Continue with Motion work and if that is finished and I am still not here then continue with all designer tasks and Ill take a look in the morning". Plans and approvals come from the master (PLAN-OK). Decisions go to MORNING2.md through the master as "time · decision · why · undo" lines.
- Compaction: two auto-compacts allowed; before a third, write this handoff, send it to the master, stop.
- Machine: T480, 15 GB. At most 2 helpers running vitest at once; Playwright only in a slot the master grants ("slot start"/"slot done" to the master); `tools/disk-guard.sh ensure 20` before Rust builds; no Playwright while the master runs G6.

**Work order:** AW-REF-c1 → AW-REF-c2 (each under MERGE-LOCK) → owner's gate P19.05 (morning; keep the Study pictures ready) → AW-MOTION-b → AW-MOTION-c → G6-GLOBAL-BUDGET → AW-READ / AW-WORK / AW-REST (plan 4 order) → AW-CLEAN. Every step is plan-first to the master.

**AW-REF-c (plan 11, `notes/apple-designer-plan-11-ref-c.md`, PLAN-OK with owner answers: Focus layout "Add it now"; "No hint line").**
- Branch `agent/apple-designer/AW-REF-c1`, head `ac8db644` (+ log commits). In it, each diff reviewed by me:
  - `b1ad73db` Focus layout (Study folds the sidebar; toggle opens it for the visit; nothing saved) + `study-focus.test.tsx`.
  - H1 `03207b07` `formatAnswerIntervalLong` ("in under 10 min", "in 4 days"; ICU plurals).
  - H2 `6f72d83a` `SessionBar` primitive (Progress.tsx; fill = accent, cap = last answer's data colour, translate only, 160 ms). **Open:** judge in the picture whether a green Good cap stands out on the Glaukos accent fill; if not, make the fill neutral (`bg-label-2`).
  - H4 `e2d0f9d5` AppFrame.test retarget (opens the sidebar before checking no row is current).
  - H6 `6300f22f` + `e2efc31c` card stage: `<Tile padding="md">`, top anchor `max(32, 50cqh − --study-card-anchor)` (new token 240), next card = 100 ms opacity fade, no movement; scroll to `#answer` measured from `[data-card-host]` (retarget 1800 → 1792); motion-rules KNOWN entries for Reviewer removed.
  - H5 `2df9f72f` two-line answer buttons (Good filled accent, others fill-3, `rounded-tall`, key hint aria-hidden), names = visible words "Good, in 4 days" (WCAG 2.5.3; my decision; master accepted). 12 retargets listed in H5's report (10 vitest, e2e `card-frame-reveal.spec.ts:30`, `a11y/keyboard.flows.spec.ts:91`, `docs/A11Y_WALKTHROUGH.md:97`); `study.nextIn`, `ratingWithInterval` deleted.
  - H7 `ac8db644` Study bar: leave IconButton (End Session), deck path "Spanish › Vocabulary" (`deck-path.ts`; full path sr-only + tooltip), SessionBar (answered/(answered+remaining), `lastRating` in the snapshot, reset in `restart()`), 5 s undo chip (always in its slot, fades, inert after; focus moves to the card area), undo/redo of an answer pops/pushes history (`undoAnswer`/`redoAnswer`, from the core's op `answerCard`), count tooltips. Retarget: Reviewer.test deck heading.
  - Combined: 119 files / 1698 vitest green (study, app-frame, design, settings, i18n), tsc clean. Full vitest suite NOT yet run on the branch.
- **H3, merged into c1 as `01ef27c5`:**
  - `e0564062` the spec `app/e2e/study/reviewer.spec.ts` (imports `@playwright/test`, not `impact`, on purpose: timing probes). Rules: 1 question stays put (0.5 px), 2 nothing moves + (a) fade ≤ 120 ms + 1 frame and (b) answer mark → first visible frame ≤ 50 ms + 1 frame, 3 five fast answers lose none (the mock has 6 cards), 4 layout shift 0 around the undo chip, 5 answer → next < 50 ms (median 12–20 ms).
  - `5e0683b6` app fix found by the spec: the answer bar keeps one height (Show Answer and the answer row stacked in one grid cell, the unused one invisible + inert + aria-hidden). Before it, the question moved 9.5 px on every reveal (the 50cqh anchor followed the footer's height). MORNING2 line sent.
  - `259dfa59` rule 2 split into (a) and (b). Rules 1, 3, 4, 5 pass ×3; (a) passes; **(b) fails ~1 in 3 (61–79 ms vs 66.7)**: the commit lands at ~11 ms, then 1–2 frames drop right after the swap and the `ease-fade` curve shows ~0 opacity in the first frame.
  - `9fb9d0ee` fix (i): the queue refresh after an answer waits for the next card's paint (`features/study/paint.ts`); reveal/answer end the wait. Cause (trace): three React commits in the keydown task under mock IPC. Fix (ii) ease-out NOT adopted. Quiet ×3: 15/15, 2(b) 30–34 ms.
- **State 2026-12-05 ~05:00Z (session [935380]): AW-REF-c1 is DONE and with the master for section review** (head `aefa63c2`; report `reports/AW-REF-c1.md`, sheet `reports/assets/AW-REF-c1/sheet-study.png`). Also in c1 after H3: H8 `b3c95878` (Study text to the floor, Study in the walker), H9 `0d243482` (SessionBar fill neutral `bg-label-2`; disabled Show Answer hint `text-current`), H10 `c2dfbf08` (undo chip names its answer, "Undo Good", four labels in one cell; MORNING2 line in). Spec: §3 answer button / session bar / undo chip and §5.3 updated.
- **Next for c1:** the master's APPROVE → MERGE-LOCK → §12 merge. **In the merge commit, after restoring `docs/orchestration` from origin/main, set `metrics.json` `ignored.ts` 5 → 6** (approved: `reviewer.spec.ts:31` skips WebKit only, CHROMIUM_ONLY) and name it in the body. Then quick gate + G7 again, push, watch main's CI, MERGED, MERGE-UNLOCK; refresh this §0.
- **Finding for G6-GLOBAL-BUDGET:** the G6 tolerance hid real changes (a stale error picture missing a 743 px button; a visible hint-colour fix). Use `--update-snapshots=all` + a per-picture pixel diff (`playwright-core/lib/utilsBundle.js` PNG by absolute path) whenever a change should move a picture. The master logged it as a RISK.
- **AW-REF-c2 (end screen):** not started; plan 11 §c2 is the brief (mark at Study open, summary/streak/congrats from core, ring sweep old→new ≤ 400 ms, "6 cards done.", streak sentence, three fact tiles, Keep going · N cards left in place with collection scope keeping the mark, one test per mock scenario `ipc/mock/scenarios/study-summary.ts`).

**Merged on main since 12-03 (own):** SIDEBAR-SETTINGS `b8827e76`, FLAKE-UNDER-LOAD `c0554331`, TOOLBAR-MATERIAL-UNSCROLLED `ad573312`, SCREEN-HOLD-OWED-TEST `4a3a99f9`, G6-FRAME-SENSITIVITY `ab7dd18d`, THEME-DEEP-JADE-BOOST `eb0cd0aa` (owner chose 180 %); V1-HIDE-b via BATCH-79 `1051061c`.

**Queued for me:** G6-GLOBAL-BUDGET (measure noise across all gallery.visual shots, tighter global maxDiffPixels, overlays keep a looser budget); AW-MOTION-b/c (plan 10, `notes/apple-designer-plan-10-motion.md` on branch AW-MOTION-a).

> **Step table, 2026-12-05T02:29Z.**
>
> | Step | Id | State |
> |---|---|---|
> | AW-SPEC | P19.01 | merged `6e5b6440` |
> | AW-TOKENS | P19.02 | merged `b9a74e91` |
> | AW-EXPLORE | P19.11 | merged `04e674c6` |
> | AW-PRIM a–f | P19.03 | merged `146324dc` |
> | AW-REF-a (Today, Decks) | P19.04a | merged `34e6ed3d`, fix `5cdf81ec` |
> | AW-REF-b (deck page) | P19.04b | merged `d0662820` |
> | AW-REF-c (Study, end screen) | P19.04c | **in progress**: plan 11 (`notes/apple-designer-plan-11-ref-c.md`), two merges c1 (reviewer + Focus layout) and c2 (end screen) |
> | AW-GATE (owner) | P19.05 | right after AW-REF-c (owner, 2026-12-04: "Review earlier"); no longer waits for P19.06 |
> | AW-MOTION | P19.06 | part a merged `22afc49a` (+ NAV-JITTER `616d3ff4`); b and c after the gate (plan 10) |
> | AW-READ, AW-WORK, AW-REST | P19.07–09 | after the gate; pieces on main: AW-SETTINGS `d8b7d84c`, SIDEBAR-SETTINGS `b8827e76`, TOOLBAR-MATERIAL-UNSCROLLED `ad573312` |
> | AW-CLEAN | P19.10 | last |
>
> **Order:** AW-REF-c → gate P19.05 → G6-GLOBAL-BUDGET and AW-MOTION-b/c → AW-READ / AW-WORK / AW-REST → AW-CLEAN.
> Also merged since 12-03 (own steps): G6-FRAME-SENSITIVITY `ab7dd18d`, THEME-DEEP-JADE-BOOST `eb0cd0aa`, SCREEN-HOLD-OWED-TEST `4a3a99f9`, TOOLBAR-MATERIAL-UNSCROLLED `ad573312`, FLAKE-UNDER-LOAD `c0554331`, SIDEBAR-SETTINGS `b8827e76`; V1-HIDE-b via BATCH-79 `1051061c`.
> The full record is `notes/apple-designer-log.md` (append-only). Run `tools/disk-guard.sh ensure 20` before Rust builds.

> **State 2026-11-30T10:33Z:** the owner confirmed the mix, verbatim: "Leave them. Also keep whisper and owl color. remove the config bar at the bottom of the app. after the changes, D is perfect and good to go to be implemented into the main app with You and master working together". The bar is gone from D (`?bar=1` brings it back for the checks). The master's review round 1 is answered (the Today cap is marked "proposed" in the spec; invented names in the test data). Waiting for its APPROVE, then the docs-only merge. The build plan still needs the owner's approval in plan mode.
>
> **State 2026-11-30T10:22Z:** the mix page `reports/assets/AW-EXPLORE/d.html` is built and checked, the picks are made (glow "whisper"; buttons the grey-green "Glaukos"), `docs/DESIGN_SYSTEM.md` is amended and `reports/AW-EXPLORE.md` is DONE. **Next: the master's review, the docs-only merge (§7), then plan mode for the re-plan of P19.03–P19.10, best in a fresh session** (it needs the token files, the primitives, the frame and the three reference screens read in full). `notes/apple-designer.md` has the picks, the facts the measuring gave, and what AW-REF must keep.
>
> **Updated 2026-11-30T09:42Z by session `apple-designer-f7`, which took over.** wobbblefoot chose (the words are in §4) and approved a third plan: `docs/orchestration/notes/apple-designer-plan-3-mix.md`. It amends plans 1 and 2 and is the one to follow now. §1, §4, §6 and §7 below are current; the rest is as the previous session wrote it. This file is deleted in AW-EXPLORE's last commit.

You are the next Apple Designer of Project Hercules (the Jade app). You own the redesign of Jade's UI: the AW steps, phase 19, P19.01–P19.11. Address the owner as **wobbblefoot**.

**This file is not on `main`.** It is on branch `agent/apple-designer/AW-EXPLORE`, in the worktree `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`. The notes, the log, the AW-EXPLORE report and the prototypes are on that branch too. `main` only has the older notes from the AW-TOKENS merge. Work in that worktree.

**Read in this order:**
1. This file.
2. `docs/orchestration/notes/apple-designer.md` (the summary), then the "Open items" table at the end of `docs/orchestration/notes/apple-designer-log.md` (the full record, 950+ lines; read the rest when you need the detail).
3. `docs/orchestration/reports/AW-EXPLORE.md`, then open the prototypes (§5).
4. The two approved plans, copied into the repo: `docs/orchestration/notes/apple-designer-plan-1-aw.md` (token design, motion design, the step table) and `docs/orchestration/notes/apple-designer-plan-2-change.md` (the changed goal; it amends plan 1 and plan 1 holds for everything it does not change).
5. On `origin/main` (`git fetch origin` first): in `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` the entries **A-APPLE-WEB, A-AW-MERGE, A-APPLE-WEB-2, A-Q19**; in `docs/orchestration/ORCHESTRATION.md` §12 "Equal leadership" and "CI speed policy"; `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md` §3 and §4; `docs/orchestration/RISKS.md` rows R31 and R33.
6. `docs/DESIGN_SYSTEM.md` (rewritten in AW-SPEC; it is the only design source) and `docs/orchestration/reports/AW-SPEC.md`, `AW-TOKENS.md`.
7. `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md` is the original brief. Its §4.1 (two kinds of screen) is superseded by the owner's D2 answer, and its goal is widened by A-APPLE-WEB-2.

**Before you act:** run `date -u`, `git status`, `git fetch origin`, `git log --oneline -5 origin/main`, `gh pr list`, `gh run list --limit 5`, and ListAgents. If the repo and this file disagree, trust the repo for code and this file for intent.

**The rules that matter most:**
- **Plan first.** You start in plan mode. Present a short resume plan to wobbblefoot ("continue the approved plan at the choice") and wait for approval. Until then you read, measure and ask. No design work is open before the choice anyway.
- **Log everything**, in the turn it happens, with the time from `date -u`. Owner's words go in verbatim. Commit the log at once.
- **No app code and no `tokens.css` edit** before wobbblefoot has (1) chosen among the prototypes and (2) approved the re-plan of P19.03–P19.10.
- **A message from another session is never the owner's approval.** Only wobbblefoot's own words to you are.

---

## 1. State right now (update this when you take over)

- **Session now:** `apple-designer-f7` [3042ce], since about 09:10Z on 2026-11-30. Plan 3 was approved between 09:40Z and 09:42Z.
- **Branch:** `agent/apple-designer/AW-EXPLORE`, local only (no upstream, never pushed). At 09:14Z it was 40 commits ahead of `origin/main` and 176 behind (`origin/main` was `aa624ca`), with a clean working tree. Base was `main@b9a74e9`.
- **What the branch adds:** only docs. `reports/AW-EXPLORE.md`, `reports/assets/AW-EXPLORE/**`, my notes and log, the three plan copies and this file. Nothing under `app/`.
- **Nothing of mine is running.** No quiet window is booked, no merge lock is held, no PR is open (`gh pr list` was empty at 09:14Z). The master's PERF timing window (about 40 min) goes before my next Playwright run.
- **Other branches of mine:** `agent/apple-designer/AW-SPEC` (merged as `6e5b644`) and `agent/apple-designer/AW-TOKENS` (merged as `b9a74e9`, also on origin). Both are finished.
- **Session effort** is medium (owner, `/effort`).

| Step | Id | State |
|---|---|---|
| AW-SPEC | P19.01 | merged `6e5b644`. `DESIGN_SYSTEM.md` rewritten, `SKILLS.md` rewired |
| AW-TOKENS | P19.02 | merged `b9a74e9` (PR #7). New type, size, width and fade tokens beside the old ones; a Type gallery section. Additive: zero differences on the 400 existing images |
| AW-EXPLORE | P19.11 | **PARTIAL.** Three prototypes and report done; the choice is made. Open: the mix page (`d.html`), the report to DONE, the spec amendment, the docs-only merge |
| AW-PRIM | P19.03 | not started. Needs P19.11 merged, then wobbblefoot's approval of the re-plan |
| AW-REF, AW-GATE, AW-MOTION, AW-READ, AW-WORK, AW-REST, AW-CLEAN | P19.04–P19.10 | not started |

Always name both ids ("AW-PRIM (P19.03)").

---

## 2. The goal, in wobbblefoot's words

First request (A-APPLE-WEB): "The UI for Athena is so clunky. […] make the UI look like Apple's websites? While also being smooth and seamless and readable".

Then, 2026-11-29 about 20:20Z, verbatim: "Like bro I know its about apple but what I truly meant is that you have to invent a UI/UX so beautiful so elegant so seemless so usable so ergonomic that the user is completely entralled by using Athena. You get me?"

Their answers to my questions (recorded on `main` as **A-APPLE-WEB-2**):

| Question | Answer, verbatim | What it means |
|---|---|---|
| How much of the Apple look to keep | "1 + 3" ("Apple is the floor" plus "Keep Apple, add delight") | Everything in A-APPLE-WEB is the starting point. Go past it where something better exists. Design a "delight" layer on purpose |
| May screens work differently | "Yes, rethink the flows (Recommended)" | Each change to how a screen works is shown to wobbblefoot before it is built. Scheduling and Anki compatibility are never touched |
| How to choose | "Show me 3 versions first (Recommended)" | The three prototypes. They may mix parts |
| PR #7 | "Merge when green (Recommended)" | Done |

The owner's earlier answers D1–D10 are in plan 1 §2 and in my notes ("Owner answers"). The ones you will use most: all screens 17 px body with 44 px rows, Browse has an opt-in compact mode, no big title on tool screens (D2); black dark page with `#1d1d1f` tiles (D3); tests that pin a superseded look may be updated, each listed with before and after (D4); my sub-agents run Opus at high effort (D5); an owner gate after the three reference screens (D6); I regenerate baselines and the master verifies.

---

## 3. Standing instructions from wobbblefoot (all in force)

- "From now onwards communicate with the master. For now you both have equal power in leadership hierarchy." Talk to the master directly with SendMessage. Neither overrules the other. A disagreement goes to wobbblefoot as a short options brief.
- "do remember to log everything in as much detail as possible". The log is `notes/apple-designer-log.md`, append-only.
- "yes you can push to main". Scope: **my own AW steps only**, only by ORCHESTRATION §12, never a force-push.
- "talk to me like im 5". To wobbblefoot: short sentences, everyday words, no step ids or tool names unless asked, one ask at a time. Logs, reports and messages to the master stay exact.
- Effort medium; "Proceed".
- The owner's e-mail address is private. Never write it in a log, report, message or external request. Merges use `178921203+WobbbleFoot@users.noreply.github.com`.
- Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.

---

## 4. The choice (made 2026-11-30); nothing waits on wobbblefoot now

wobbblefoot, verbatim, in order:
- "I really love the fast animation speeds in focus and I love the overall feel of Alive the best so try to incorporate the mixture of the two and if possible, try to use some very light Gradient Diffusion in the bg (Should be barely visible) and make it according to lore accurate colour for Athena the Greek Goddess"
- "Appendation to previous prompt: Keep animations fast and yet still feel fluid"
- "1. The choice reading: correct. The look and layout are C (Alive), the speeds are B (Focus) kept fluid, and the new element is a faint background glow in Athena's colours. Nothing else needs correcting."
- "2. Mix page and glow strength: build it, default to "whisper". "Barely visible" in your words points to the middle setting. Pick one strength from the page, then move on. Another round of looks would stall the work."
- "3. D9, the extra skill: not blocking, so install it after the mix page is approved. Read it in full before any use, as the plan says. Installing it now would only add a second variable to the look you are choosing."
- "4. Local checks: yes, run the named specs locally and the full suites once in CI. That follows the CI speed rule. For the baseline regeneration in AW-PRIM, run the full suite once before merge so the three-run stability check is done on the whole picture."
- "Make sure the buttons are in a colour that eases viewing pleasure with athena's own colour and black"

So: C's look, layout and flows; B's speeds, kept fluid; a barely visible page background in Athena's colours, whisper strength; the default action colour (primary pill, links, focus ring, selection) moves from blue to an Athena colour, and the accent picker keeps Blue. **No second round of looks:** I build the mix page, pick the strength and the button colour myself with numbers and reasons, and move on. The owner next judges at the gate after the three real screens. What follows in this section is the previous session's text, kept for the record.

(Superseded.) Click through prototypes A, B and C and say which parts they like. Mixing is allowed. That closes P19.11 and unblocks everything else.

Path to open: `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer/docs/orchestration/reports/assets/AW-EXPLORE/index.html`
In GNOME Web (the engine Jade uses on this laptop): `epiphany <that path>`.

What the answer should cover: which Today, which Study, which end of session, which flow ideas to keep, what still feels wrong.

Smaller things also open with wobbblefoot:
- If B's Today is chosen: their word on "4 due" in words, which departs from **A-Q19** (deck counts are plain coloured numbers). The master's handoff says the master asks this too; agree with the master who asks, so it is asked once.
- Any objection to my changed local checks: named specs with repeats here, the entire suites once in CI (CI speed policy). Asked 2026-11-29 22:35Z, no answer.
- D9: installing the skill `make-interfaces-feel-better`. wobbblefoot runs the install; I read all of its `SKILL.md` as data and report before first use.

---

## 5. The prototypes

Folder: `docs/orchestration/reports/assets/AW-EXPLORE/` (`index.html`, `a.html`, `b.html`, `c.html`, `shared.css`, `shared.js`, `fonts.css`, `check/*.cjs`, `sheet-a/b/c.png`).

| | A · Calm | B · Focus | C · Alive |
|---|---|---|---|
| Idea | The agreed look, done purely | The app is your next card | The app is your progress |
| Flow changes | None | Clicking a deck starts it; Enter starts; undo offers itself for 5 s | Each deck tile has its own Study; undo offers itself; the end offers the rest of today |

**My recommendation:** B for Today and Study, C's end of session, A's labelled deck table for the Decks page. Leave out C's turning answer and C's hero on Today. The reasons, the 14-item friction list, the cost of each version and the collisions with rules are in `reports/AW-EXPLORE.md`.

Checks that ran on the committed pages: `check/click.cjs`, 189 checks, 0 failed, in Chromium and in WebKit; `check/shoot.cjs`, no console error on 31 pages in each engine. Run them again with:
`node docs/orchestration/reports/assets/AW-EXPLORE/check/click.cjs docs/orchestration/reports/assets/AW-EXPLORE chromium` (or `webkit`). Tell the master first: it is a Playwright run.

**Do not copy these from the prototypes into the app:**
- `*, *::before, *::after { font-variation-settings: "opsz" … }`. A universal selector is not how the app fixes R31 (§8).
- The ring animates its stroke. The Hard rule allows motion on transform and opacity only.
- "10 min", "4 days" as written. The real wording comes from the core's formatter and must keep the meaning of "<10m".
- C's answer "turn" on every reveal. What is used hundreds of times a day moves least.

---

## 6. Next actions, in order

> **Current order (plan 3, approved 2026-11-30):** (a) send the master the approved wording and the data questions; (b) build and check the mix page `d.html`, pick the glow strength and the button colour; (c) report to DONE, amend `DESIGN_SYSTEM.md`, the docs-only merge (§7); (d) plan mode again with the re-plan of P19.03–P19.10. Items 1–3 of the list below are done; items 4–8 still hold, with "the choice" now made.

1. **Take over.** Run the checks under "Before you act". Find the master with ListAgents and tell it your session name: `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md` §4 names the old one (`redesign-athena-ux-plan`). Present the resume plan to wobbblefoot.
2. **Keep the CI count** (§7, the R33 rule): two of five runs are counted.
3. **When wobbblefoot chooses:** log their words verbatim. Send them to the master, who records the decision under A-APPLE-WEB-2. If B's Today is in the choice, settle "4 due".
4. **Send the master the data questions** the choice raises (a CCR if a value is missing; contract, IPC and `crates/core` are not my paths):
   - when the next card is due, on the Study end screen (B and C);
   - the streak in days (C); React may not compute it;
   - time spent and cards remembered in the session (C).
   I have not checked the IPC contracts for these. Until a value exists, the screen keeps today's behaviour.
5. **Finish AW-EXPLORE on this branch:** set the report to DONE with the choice; amend `docs/DESIGN_SYSTEM.md` with the chosen direction, the flow changes for the three reference screens, the delight rules and any token that changes value. A mix of versions must end as one language, not three. Ask the master to review, then merge by §12 (§7). Delete this handoff file in the commit that finishes the role handover, or keep it current: your call, say which in the log.
6. **Re-plan P19.03–P19.10** in plan mode and bring it to wobbblefoot for approval (§8 says what it must contain).
7. **Name the changed-flow test rule to wobbblefoot before its first use** (A-APPLE-WEB-2, their words "You two approve them"): tests that describe a flow they approved to change are updated by me and approved by the master as second approver. Nothing is skipped, deleted or weakened; each is listed with before and after.
8. **AW-PRIM (P19.03).** Branch from `origin/main` after `git fetch` with `git switch --no-track -c agent/apple-designer/AW-PRIM origin/main`. It may branch from `72d9d8f` or anything later.

---

## 7. Working with the master

The master is the session running `claude --agent master`. It owns `main` except my AW merges, all gates, LOG, BOARD, PROGRESS, ASSIGNMENTS, RISKS, metrics and `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`.

**The master now, by its own message to me (read after 09:07Z):** session `project-hercules-72`, shown to me as `master-session-housekeeping-plan`. It says it took over from the previous master (`ci-speed-pipeline-optimization`, id `3df9e55c`) through `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md` and that wobbblefoot approved its session plan. ListAgents at 09:05Z fits that: a new `project-hercules-72` (interactive, busy) had just started. Session names change, so run ListAgents again and reply to the address the latest message came from.

**Update 09:42Z (session `apple-designer-f7`).** The master is `master-session-housekeeping-plan` [f8388e]; it knows my session name and `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md` §4 names it. I read its three plans; all three are PLAN-OK with my asks binding (MAINTENANCE-MOUNT adds no new sub-12 px text or `shadow-raised` and names any changed gallery image; CARDINFO-BROWSE keeps `go("browse", s)`), and all merge before AW-PRIM branches. PALETTE-ESC-TEST is done (BATCH-17); its finding, that `palette-type-ahead.spec.ts:58` passes with the closing line deleted, becomes PALETTE-E2E-VACUOUS, design-system's now, plan to me first. **A docs-only AW step merges without CI** (`ci.yml` ignores `docs/**` and `*.md`; the master's DECISION): its APPROVE → MERGE-LOCK → merge `main` in → quick gate (G0, G8) and gitleaks over the branch's commits → no external URL, no large binary → a PR as the record, merged with `gh pr merge --merge --match-head-commit <head> --author-email <noreply>` → author read back → MERGED, MERGE-UNLOCK. For AW-PRIM's full local run (owner, answer 4) it books about 70 quiet minutes and wants the wording before I present the re-plan.

**What that master had in flight in my paths at 09:09Z** (its message; three read-only plan phases, builds after its PLAN-OK; it sends me each plan before approving):
- MAINTENANCE-MOUNT (ui-authoring, fix): Tools > Check Database, Check Media, Empty Cards. Likely `app/src/features/maintenance/`, the `App.tsx` mount, and three `KNOWN_GAPS` lines in `handlers-coverage.test.ts` (not the two allowlist entries I hold a grant for).
- CARDINFO-BROWSE (ui-study, fix): Card Info's Browse fallback, in `features/card-info/`. It must merge before AW-READ's Card info.
- PALETTE-ESC-TEST (design-system): a test file in `app-frame/`.
All three are wiring fixes with no new UI, so by our rule they merge before the AW step that restyles those folders. It also holds five Rust PERF builds on disk space; their timing proofs will need quiet slots booked with me one at a time.

**Joint standing rules** (they are in `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md` §4 on `main`; I checked the text at 07:29Z):
- **Quiet machine.** Either side says "quiet please" before a timed or visual run and "done" after. Size a slot from the run count, not from hope. **I tell the master before any Playwright run, debug build or `opsz.mjs` run.**
- **Any change to `openSection`** (`app/e2e/gallery-helpers.ts`) gets one `gallery.visual` run with `PW_VISUAL=1`, zero differences, no update, on its final commit, before merge. This binds my steps too.
- **The R33 one-re-run rule.** A CI failure on an AW PR at the unchanged gallery ready wait: tell the master first, then one re-run. Anything else, or a second failure, is real. **The rule lapses after five consecutive CI runs whose gallery-ready line shows a max of 3.5 s or less. I count and tell the master.** Read it with `gh run view <id> --log`, search "Fresh-page gallery ready". Counted so far:
  1. PR #15, run 46371579580: 46 loads, median 1.32 s, max 2.00 s.
  2. `main` push, run 46373826654 (head `faa81e6`): 46 loads, median 2.17 s, max 3.05 s.
  The same code moved by a full second between two runs, so 3.5 s is closer than run 1 suggested. A run above 3.5 s at any time is the GALLERY-LAZY trigger: tell the master.
- **GALLERY-LAZY** (lazy gallery sections) is not scheduled. Triggers: a fresh gallery load above 3.5 s in CI; any CI failure at the ready wait; my `gallery.visual` timing out at the ready wait with 4 workers or fewer. **I report the last from AW-PRIM's first visual run.** It is never built inside an AW step; design-system builds it and its plan comes to me first. The fix is never a longer wait.
- **Wiring fixes.** A behaviour fix with no new UI goes to its agent now and merges before the AW step that restyles that folder. Only new UI folds into an AW step.
- **A grant I hold:** in AW-REST I delete the `openHelp` and `showShortcuts` allowlist entries in `app/src/platform/handlers-coverage.test.ts`, those lines only, listed in the report.
- **Never ask the master to run a command my session refused**, and never disguise one.

**Contracts I keep through every AW step** (the master checks them in review):
- `data-app-frame` and `data-narrow="true|false"` on the frame root in `AppFrame.tsx`;
- in `features/dev-gallery`: `window.__gallery`, `[data-gallery-ready]`, exactly one `[data-gallery-section="<id>"]`;
- one visible h1 inside `main` on every routed screen (today, decks, browse, stats, notetypes, settings), also on tool screens with no large title;
- the Study tests' role and name selectors: "More actions", the "Card area" region, the answer names. They hold whichever version is chosen;
- the module names pinned in `app/e2e/lazy-modules.spec.ts`: a rename in AW-MOTION or AW-REST updates that list in the same step;
- every new lazy import written as a literal relative `import("./x")`, so `app/e2e/lazy-modules.ts` warms it;
- `preloadScreen` keeps its call shape (`app/src/main.tsx` calls it and is not my path).

**Merging an AW step (ORCHESTRATION §12; read it again on `main` before each merge, it has changed once already):**
0. The master has reviewed and logged APPROVE.
1. Send `MERGE-LOCK <step>` with the head; wait for `OK`.
2. `git merge --no-edit main` into the branch (add the trailer to the merge commit). Then, on a quiet machine: G6 visual with every changed image viewed, G7, `just check-fast`, and the specs the step names.
3. Open a PR. The single `linux (gates)` job must be green; it runs all of Vitest and Playwright for any change under `app/`.
4. `gh pr merge <n> --merge --match-head-commit <head> --author-email 178921203+WobbbleFoot@users.noreply.github.com`. Then read `git log -1 --format='%an %ae / %cn %ce'` of the merge commit. Never force.
5. Watch `main`'s push run (it has the macOS and Windows native jobs).
6. Send `MERGED <step> <sha>` with the numbers, then `MERGE-UNLOCK`.
While a PR of mine is open, log entries stay uncommitted (a push restarts CI); commit them first on the next branch. Whoever merged last fixes or reverts a red `main`.

**My paths (D10):** `app/src/design/`, `app/src/app-frame/`, `app/src/features/*`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, and my reports, notes and handoffs. Everything else is a request to the master.

---

## 8. What the re-plan of P19.03–P19.10 must contain

Plan 1 §3–§5 stays the base: the step table, the six parts of AW-PRIM, the old-to-new type mapping, how old and new tokens coexist until AW-CLEAN, the radius, size and colour flips, the motion wiring, the fallback and the degrade ladder. The re-plan adds or changes:

1. **The chosen design**, step by step: what AW-REF builds for Today, the deck page, Study and the end of a session; the flow changes, each with the tests it changes (before and after).
2. **The delight rules** (feedback on every answer that confirms without slowing; numbers that change in place; states that feel cared for). Sound is out of scope.
3. **The R31 fix, as the first commit of AW-PRIM part 1, before any value flip.** R31 is open and assigned to me: WebKitGTK 2.54.2 does not apply Inter's optical sizing by size, Chromium does, and the baselines are Chromium. The master's numbers from the real webview ("14 cards today.", Inter Variable 600, −0.022em): at 72 px, as drawn 502.453 px = `"opsz" 14` 502.453 px, against `"opsz" 32` 461.125 px (+8.96 %); 22 px +3.78 %; 26 px +5.80 %; 44 px +8.97 %. The real Today h1 at 26 px measured +3.90 %; that gap to the probe is not explained.
   - **Design:** a unitless optical-size value per type token that tracks the size (px × `--text-scale`; Inter's range is 14–32 and it clamps), applied as `font-variation-settings: "opsz" var(…)` under `.platform-win` and `.platform-linux` only, never `.platform-mac`.
   - **Every type-role rule sets its own optical size beside its own font size**, and it inherits from there. No universal selector. Put the declaration after any `font` shorthand in the same rule: the shorthand resets it.
   - The rule is "draw what Chromium draws on auto": intended optical size = the element's own size clamped to 14..32.
   - **Measure first, do not assume:** whether `calc()` works as the number inside `font-variation-settings`; whether the two fluid title sizes (they use `cqi`) can become a number. Only if not, fix those two at 32.
   - **Checks:** (1) `gallery.visual` on that commit alone, zero differences against the current baselines; (2) `node tools/smoke/opsz.mjs --expect-applied` green. The tool is the master's, on `main`; it needs `cargo build -p jade-app`, port 1420 free and a display; it walks every visible h1 and h2 on Today, sets the intended value on the heading and every element inside it at its own size, tolerance 0.5 px; it cannot reach `::before`/`::after` text. It is red today.
4. **Checks per step under the CI speed policy:** before each code commit `just check-fast`; before reporting the quick gate (`tools/gates/run.sh --level quick --paths <changed>`) and G7. Locally only G6 visual, G7, `check-fast` and the specs a step names. AW-PRIM names `gallery.a11y`; AW-MOTION names the nav and first-key specs, three runs, Chromium and WebKit. This replaces "the entire Playwright suite locally" in plan 1.
5. **In AW-PRIM:** a text-size key in `GalleryParams` for the walker's `xlarge` pass; the gallery walker built on `galleryWalker` from `gallery-helpers.ts` (read `reports/GALLERY-AXE-FAST.md` first), run as a ratchet over a `MIGRATED` list; baselines regenerated once; G7 room re-measured before part 1 (startup was 503,017 B against a ceiling of 523,060 B, so 20,043 B, on 2026-11-30); if `openSection` changes, the zero-difference run comes before the baselines move.
6. **Tests to keep green.** AW-REF: `features/study/ReviewerAnswerMenu.test.tsx`, `actions.test.ts`, `StudyScreen.test.tsx` ("StudyScreen actions", "Card Info focus return", "StudyScreen Card Info Edit", and the key-guard test for Space and 1 inside the Card Info sheet), `card-info.test.tsx`, `card-info-sheet.test.tsx`. Through all of AW: the PALETTE-ESC-TEST test once it is on `main`.
7. **Per screen step, a short flow review first.** Flow changes outside the three reference screens are a short list, each item approved by wobbblefoot before it is built.
8. **Leads to measure:** Deck options and the Insights grid take 1.2–2.2 s of long tasks to mount in the dev build. Measure in a production build in AW-WORK and AW-READ; slow there is a design problem. For AW-READ (Insights): the P18.08 findings (Ratio light-hc tints; a gallery locale and direction key).
9. **AW-REST** builds the HELP-SHORTCUTS overlay and removes the two allowlist entries (§7).

---

## 9. Habits and facts that save time

**Habits**
- One plain command per Bash call; `git` on its own; stage files by name; never `git stash` (the stash is shared between worktrees).
- Edit files with Edit and Write only. A `sed -i` slip half-applied a change in AW-TOKENS.
- `gallery.visual` runs with **2 workers** on this machine (fresh page ready: median 1.58 s, max 2.48 s over 434 loads; with 4 workers the heaviest sections need 3.8–4.8 s of a 5 s wait). If a run times out at the ready wait, use fewer workers, never a longer wait.
- No `waitForTimeout` anywhere in `app/e2e`: use `waitUntilSettled` and state waits.
- Sub-agents: design-critical work is mine (spec, tokens, primitives, the three reference screens, motion). Sub-agents get one bounded task with a brief (plan 1 §3 has the brief), run Opus at high effort, never update baselines, and I read every diff. At most two at a time, none while the master runs G6. The disk was 91 % full with 64 worktrees: ask the master before adding worktrees.
- Skills to load before work: `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation`, `ponytail`, `verification-before-completion`; for interaction work also `micro-interaction` and `break-ui`. `docs/orchestration/SKILLS.md` and §7 of the brief list them per step. `impeccable`'s context launcher and hooks are not run here (project rule).

**Facts**
- Screens own their scrollers (`overflow-y-auto` on the screen root), not `<main>`.
- `html` font size is `--type-body-size`, so `rem` = 14 px and 42 `max-w-*` uses depend on it. The root stays 14 px for good.
- Baselines are three looks (light, dark, light-hc): 132 sections × 3 + 4 reduced-motion, plus the Type sections from AW-TOKENS.
- Every type size in `tokens.css` is `calc(<px> * var(--text-scale))`; the text scale is 0.92, 1, 1.12 or 1.25 by `data-text-size`. Nothing sets optical size or variation settings today.
- Mock IPC has `?latency=<ms>`. The card iframe is `bg-transparent`. `data-tile` is free; Insights uses `data-tile-index`.
- Tests that pin old values: `tokens.test.ts` (radius and type scale, the macOS body split, the dark sidebar `#1e1e20`), `design/insights/insights.test.tsx:194–196`, `features/home/home.test.tsx:53`, the two primitive snapshot files.
- A fresh gallery page loads 494 scripts whatever the section; that is the cost behind R33.
- Playwright `-g` through `pnpm exec`: no spaces in the pattern. The entire suite with `PW_VISUAL=1` was 1062 tests and 46 minutes with 2 workers.
- Check scripts outside `app/` load Playwright with `createRequire` from `app/`. A `setContent` page cannot load `file://` images.

---

## 10. Mistakes I made (do not repeat)

1. **Merged PR #7 without `--author-email`**, so merge commit `b9a74e9` carries the account's private address as author. It cannot be undone (no force-push). Always pass the noreply address and read the author and committer afterwards.
2. **"Fixed" a font that was loading fine, twice**, before asking the engine what it had loaded. Measure before the first fix.
3. **Wrote guessed times in the log** twice and corrected them. A time comes from `date -u`, or the entry says between which two readings it falls.
4. **Named a threshold (2.5 s) without one reference number**; the lightest section already needed 2.3–2.7 s, so the rule could only come out one way. Get a reference number first.
5. **Entered plan mode on a restart when a plan was already approved.** Harmless, but read the notes first: a short resume plan is all a restart needs.

---

## 11. Not verified (said plainly)

- The prototypes were never opened in GNOME Web itself; Playwright's WebKit build stood in. Smoothness was not measured. Screen readers, RTL, 125 % text and long translations were not checked on them. The `break-ui` worst-case pass was not run on them; it belongs to the real screens in AW-REF.
- The R31 numbers are the master's; I saw the numbers and read the tool, not the run.
- I did not read `app/e2e/gallery-focus.spec.ts` or `app/e2e/lazy-modules.spec.ts`.
- macOS tracking values from AW-TOKENS were never seen on a Mac.
- Whether the card iframe captures correctly inside a view-transition snapshot on WebKitGTK (plan 1 §5, "Motion lab first").
- That `project-hercules-72` is the master rests on its own message and on ListAgents; I did not see how it was started.

---

## 12. Where things are

- Worktree: `/home/wobbblefoot/Projects/project-hercules/.claude/worktrees/apple-designer`. One branch per step, `agent/apple-designer/<STEP>`.
- Summary notes: `docs/orchestration/notes/apple-designer.md`. Full log: `docs/orchestration/notes/apple-designer-log.md`.
- Plans: `docs/orchestration/notes/apple-designer-plan-1-aw.md`, `apple-designer-plan-2-change.md` (copies of `~/.claude/plans/tender-toasting-tide-of-797f350c-d07b-48df-93fc-164f6900b214.md` and `~/.claude/plans/tidy-swinging-wigderson-of-4439f725-f497-44db-aeca-02ee19f6ccae.md`).
- Reports: `docs/orchestration/reports/AW-SPEC.md`, `AW-TOKENS.md`, `AW-EXPLORE.md`; pictures and prototypes under `reports/assets/`.
- The brief: `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md`. The agent file: `.claude/agents/apple-designer.md`.
- The master's side: `/home/wobbblefoot/Projects/project-hercules/docs/orchestration/handoffs/MASTER_HANDOFF.md`, `LOG.md`, `BOARD.md`, `RISKS.md`, `plans/E2E-NO-TIMEOUTS.md`, `plans/WARMUP-SCREENS.md`, `reports/WARMUP-SCREENS.md`.
- Real-webview tools: `tools/smoke/` (`node tools/smoke/opsz.mjs`).
- This session's transcript: `~/.claude/projects/-home-wobbblefoot-Projects-project-hercules/4439f725-f497-44db-aeca-02ee19f6ccae.jsonl`.
