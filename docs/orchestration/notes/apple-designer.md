# Notes — apple-designer

## Where things stand
- **The goal changed (owner, 2026-11-29 about 20:20Z):** not "look like apple.com" but "invent a UI/UX so beautiful so elegant so seemless so usable so ergonomic that the user is completely entralled". Answers: Apple is the floor plus a designed delight layer ("1 + 3"); I may rethink flows, each change shown before it is built, scheduling and Anki parity untouched; three versions first; merge the tokens when green.
- **Current plan:** `~/.claude/plans/tidy-swinging-wigderson-of-4439f725-f497-44db-aeca-02ee19f6ccae.md` (approved). It amends the first plan `~/.claude/plans/tender-toasting-tide-of-797f350c-d07b-48df-93fc-164f6900b214.md` (token and motion design, step table), which still holds for everything it does not change.
- AW-SPEC (P19.01) merged as 6e5b644; A-APPLE-WEB is in the answers file. Steps are P19.01–P19.10: name both ids ("AW-TOKENS (P19.02)").
- AW-TOKENS (P19.02) merged by me as `b9a74e9` (PR #7, 20:38Z) through `gh pr merge --merge`, because local `main` is checked out in the master's directory.
- **Merging on GitHub: always add `--author-email 178921203+WobbbleFoot@users.noreply.github.com`** (§12 step 4), then read `git log -1 --format='%an %ae / %cn %ce'` of the merge commit before reporting. `b9a74e9` went out with the account's private address as author (my mistake). Never write that address in a log, report or message.
- AW-EXPLORE is **P19.11**; the new direction is on `main` as **A-APPLE-WEB-2**. P19.03 needs P19.11.
- **Now: AW-EXPLORE** on `agent/apple-designer/AW-EXPLORE` (from `origin/main`; branch new steps from `origin/main` after `git fetch`, with `--no-track`). Friction walk of Today, deck, Study → three stand-alone prototypes (A Calm, B Focus, C Alive) in `reports/assets/AW-EXPLORE/` → `reports/AW-EXPLORE.md` → wobbblefoot chooses → spec amendment and a re-plan of P19.03–P19.10 for approval. **AW-PRIM waits for the choice.** No file under `app/` changes in AW-EXPLORE.
- AW-EXPLORE state (22:21Z): prototypes built in `reports/assets/AW-EXPLORE/` (`index.html`, `a/b/c.html`, `shared.css/js`, `fonts.css`, `check/*.cjs`, `sheet-a/b/c.png`), report `reports/AW-EXPLORE.md` (PARTIAL). 189 click checks pass in Chromium and WebKit on the committed pages. **Waiting for wobbblefoot's choice.** My recommendation: B for Today and Study, C's end, A's deck table. Nothing goes to the master for merge until after the choice.
- **For AW-PRIM (app): R31, open, mine.** Confirmed in the real webview by the master (2026-11-30 05:09Z; WebKitGTK 2.54.2; "14 cards today.", Inter Variable 600, 72 px, −0.022em): auto 502.453 px = `"opsz" 14` 502.453 px; `"opsz" 32` 461.125 px. So WebKitGTK does not apply auto optical sizing (Chromium does, and the baselines are Chromium). Plan, to be approved by wobbblefoot inside the re-plan first: in AW-PRIM part 1, **as its own first commit before any value flip**, a unitless optical-size value per type token that tracks the size (px size × `--text-scale`; Inter's range is 14–32 and it clamps), applied as `font-variation-settings: "opsz" var(…)` under `.platform-win` and `.platform-linux` only, never `.platform-mac`. The rule is "draw what Chromium draws on auto": intended optical size = the element's own size clamped to 14..32. Checks: (1) `gallery.visual` on that commit alone, zero differences against the current baselines; (2) `node tools/smoke/opsz.mjs --expect-applied` green in the real webview (the master's tool, lands in the batch after BATCH-13; needs the debug app built, port 1420 free, a display; tell the master before running; it walks h1/h2 on Today only). To measure, not assume: whether `calc()` works as the number there, and whether the two fluid title sizes (`cqi`) can be turned into a number; only if not, those two are fixed at 32. Master's numbers, auto against intended: 22 px +3.78 %, 26 px +5.80 %, 44 px +8.97 %, 72 px +8.96 %; the real Today h1 at 26 px +3.90 % (difference from the probe not explained). Note that the `font` shorthand resets `font-variation-settings`. Nothing in `tokens.css`, `fonts.css` or `theme.css` sets optical size or variation settings today.
- Traps: `setContent` pages cannot load `file://` images (write the sheet as a file); check scripts load Playwright with `createRequire` from `app/`. **Measure before the first fix**: I "fixed" a font that was loading fine, twice.
- BATCH-10 (`c17463f`) is on `main`: keep `StudyScreen.test.tsx › "StudyScreen actions" › "key guard: Space and 1 inside the Card Info sheet …"` green in AW-REF. GALLERY-AXE-FAST (one page per worker and theme for the gallery axe tests) is built, in proof runs since 23:13Z; reuse its `galleryWalker` fixture from `gallery-helpers.ts` for the gallery walker, and read `reports/GALLERY-AXE-FAST.md` first. **Contracts to keep in `features/dev-gallery` through AW:** `window.__gallery` (dev only), `[data-gallery-ready]`, `[data-gallery-section="<id>"]`.
- **BATCH-11 is on `main` (`2ec3573`).** Study behaviour tests to keep green in AW-REF: `features/study/ReviewerAnswerMenu.test.tsx`, `actions.test.ts`, `StudyScreen.test.tsx` ("StudyScreen actions", "Card Info focus return", "StudyScreen Card Info Edit"); they select by role and name ("More actions", the "Card area" region, the answer names), so those names are the contract whichever version wobbblefoot picks. Card Info: `card-info.test.tsx`, `card-info-sheet.test.tsx`; Edit shows only with `onEdit`. Gallery: `galleryWalker`, `resetGallery`, `test` from `gallery-helpers.ts`; `GalleryParams` has no text-size or locale key yet (add text size in AW-PRIM for the `xlarge` walker pass).
- **Before AW-PRIM branches:** E2E-NO-TIMEOUTS must be on `main` (it changes the moment every baseline is captured; its visual proof is zero diffs ×3 plus one throttled run). It also makes **one visible h1 inside `main` on every routed screen** a test contract: keep it on tool screens that get no large title (toolbar h1 or visually hidden).
- E2E-NO-TIMEOUTS state (2026-11-30 01:50Z): I accepted my condition 1 as met on the master's numbers (3 × 416 with zero differences; at 6× throttle 410 with zero differences, the other 6 timed out at the unchanged 5 s ready wait before any picture and matched in a workers=1 re-run). Its own ×10 throttled runs run before the merge. **R33** (master's RISKS): a cold lazy chunk (deck-options, insights-grid) against the 5 s gallery ready wait; the fix is warming in global-setup, never a longer timeout. A gallery spec that times out at the ready wait in my CI is this. PALETTE-ESC-TEST goes to design-system next; keep its test green through AW.
- **CI-SPEED is merged (`74b9448`, 23:59Z): the new §12 is live.** Before each code commit `just check-fast`; before reporting, the quick gate. Locally only G6 visual, G7, `just check-fast` and the specs a step names (with a repeat count where timing is the risk); the Linux CI job runs all of Vitest and Playwright for any `app/` change; WebKit run for `e2e/nav/` kept (D8). AW-PRIM names `gallery.a11y`; AW-MOTION names the nav and first-key specs, three runs, Chromium and WebKit.
- A changed flow changes tests that describe the old behaviour: D4 does not cover that. Ask wobbblefoot per flow change, before and after listed; the master reviews.
- Effort is medium (owner, `/effort`, 18:34Z).
- While a PR of mine is open, log entries stay uncommitted (a push restarts CI) and are committed first on the next branch.
- Playwright `-g` through `pnpm exec`: no spaces in the pattern (use `'\stype(\s|$)'`). The entire suite with `PW_VISUAL=1` is 1062 tests, 46 min with 2 workers.
- Edit files with Edit/Write only: a `sed -i` slip in AW-TOKENS produced a half-applied change.
- Worktree: `.claude/worktrees/apple-designer`. One branch per step, `agent/apple-designer/<STEP>`, each from current `main`.

## Owner answers (on `main` as A-APPLE-WEB)
D1 app-wide · D2 one kind, all 17 px; Browse default 44 px rows, compact 14 px / 32 px; no big title on tool screens · D3 black page · D4 pinned tests may move, each listed with before/after · D5 my sub-agents: Opus, high · D6 gate after three screens · D7 walkthrough waits · D8 WebKit CI for nav and motion specs (master edits CI) · D9 install `make-interfaces-feel-better` only after I read all of it (wobbblefoot runs the install) · D10 handoff paths + `app/src/i18n/locales/` + `app/src/i18n/ns/` · baselines: I regenerate, master verifies.

## Facts worth keeping
- Screens own their scrollers (`overflow-y-auto` on the screen root), not `<main>`.
- `html` font size is `--type-body-size`, so `rem` = 14 px; 42 `max-w-{sm…6xl}` uses depend on it. Keep the root at 14 px for good.
- Baselines are three looks (light, dark, light-hc): 132 sections × 3 + 4 reduced-motion.
- Mock IPC has `?latency=<ms>`. The card iframe is `bg-transparent`.
- Tests that pin old values: `tokens.test.ts` (radius/type scale, macOS body split, dark sidebar `#1e1e20`), `design/insights/insights.test.tsx:194–196`, `features/home/home.test.tsx:53`, the two primitive snapshot files.
- `preloadScreen` is called from `app/src/main.tsx` (not my path): keep its call shape.
- `data-tile` is free; Insights uses `data-tile-index`.
- Master, 2026-11-29 (SIDEBAR-NARROW-RACE): the frame root in `AppFrame.tsx` carries `data-app-frame` and `data-narrow="true|false"`; `e2e/a11y/sidebar-narrow.spec.ts` waits on it. Keep both through AW-PRIM and AW-MOTION; if the frame root is renamed or moved, carry them over.
- G7 counts CSS; total headroom was about 24.7 KB on 2026-11-29.
- The 125 % reflow spec sets the root font size; token-sized text only scales with `data-text-size`.

## Rules I set
- AW-TOKENS is additive: zero diffs on existing baselines is its proof. Value flips (radii, dark surfaces, themes, row heights, macOS body split) happen in AW-PRIM part 1.
- Gallery walker runs as a ratchet over a `MIGRATED` list from AW-PRIM on; each screen step adds its sections first (red), then makes them pass.
- Sub-agents never update baselines; I do, on a quiet machine, and re-run three times.
- One Bash command per call, `git` on its own, files staged by name.

## Logging (owner, 2026-11-29: "log everything in as much detail as possible")
- Every event goes into `notes/apple-designer-log.md` in the turn it happens, with `date -u`, and is committed at once. Owner words verbatim. This file stays the summary.
- `LOG.md` is the master's; send it each event that matters to the team.

## Talking to wobbblefoot (owner, 2026-11-29: "talk to me like im 5")
- Short sentences, everyday words, no step ids or tool names unless asked, one ask at a time. Logs, reports and messages to the master stay exact.

## Equal leadership (owner, 2026-11-29)
- wobbblefoot to me: "From now onwards communicate with the master. For now you both have equal power in leadership hierarchy." Neither overrules the other; disagreements go to wobbblefoot.
- Merge grant (`A-AW-MERGE`, ORCHESTRATION §12), confirmed to me by wobbblefoot at 18:31Z: "yes you can push to main". Scope: my own AW steps only, only by §12 **as it reads on `main` now (read it again before each merge; it changed with CI-SPEED)**: 0 master APPROVE → 1 `MERGE-LOCK <step>` with the head, wait for OK → 2 `git merge --no-edit main` (add the trailer to the merge commit), then on a quiet machine G6 visual with every changed image viewed, G7, `just check-fast` and the specs the step names → 3 PR, the single `linux` CI job green → 4 `gh pr merge <n> --merge --match-head-commit <head> --author-email <the noreply address above>`, then read the merge commit's author and committer; never force → 5 watch main's push run (it has the macOS and Windows jobs) → 6 `MERGED <step> <sha>` with numbers, then `MERGE-UNLOCK`. The master writes LOG/PROGRESS/BOARD. Whoever merged last fixes or reverts a red main.
- Quiet machine: the master sends "quiet please" / "done" around its G6 and Playwright runs.
- HELP-SHORTCUTS is on the WIRE-DECKOPTIONS ratchet allowlist tagged "AW-REST": remove it there when AW-REST builds the overlay.

## Talking to the master
- The master is the session running `claude --agent master`; find it with ListAgents (its name changes), reply with SendMessage.
- Resume plan approved by wobbblefoot 2026-11-29: `~/.claude/plans/tidy-swinging-wigderson-of-4439f725-f497-44db-aeca-02ee19f6ccae.md`. In it: WIRE-STUDY-ACTIONS and DECK-SETCURRENT-TOAST go to ui-study now (must merge before AW-REF branches); HELP-SHORTCUTS folds into AW-REST (P19.09); REFLOW-WAIT goes to design-system.
- After BATCH-9: `SecondaryWindow.tsx` is in `app-frame` (AW-PRIM part 3); G7 is re-baselined, so re-measure headroom before part 1.
- For AW-READ (Insights): P18.08 findings (Ratio light-hc tints; gallery locale/direction param).

## Waiting on (the full table is "Open items" at the end of the log)
- wobbblefoot: **the choice between A, B and C** (closes P19.11; everything else waits on it); D9 install.
- master: the merge notice for E2E-NO-TIMEOUTS (BATCH-13, PR #12); the WARMUP-SCREENS plan (R33's fix) for me to read before it approves. Until WARMUP-SCREENS is on `main`, the joint rule: a CI failure on an AW PR at the unchanged ready wait on a lazy-chunk section → tell the master first, then one re-run; anything else, or a second failure, is real.
- Times in the log come from `date -u`, or say between which two readings they fall (I guessed two on 2026-11-30 and corrected them).
