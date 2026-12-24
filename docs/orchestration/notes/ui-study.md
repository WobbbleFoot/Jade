# Notes — ui-study

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions

- Study feature lives in `app/src/features/study/`: `session.ts` (StudySession, framework-free store with subscribe/getSnapshot), `Reviewer.tsx` (UI), `StudyScreen.tsx` (route entry, IPC api), `api.ts` (StudyApi over `commands`), `strings.ts` (STUDY_STRINGS, i18n later), `format.ts` (interval labels), `keys.ts`, `perf.ts` (marks), `gallery.tsx` (STUDY_GALLERY_SECTIONS), `test-fixtures.ts` (fakeApi/fakeCard).
- Three CardFrame slots rotate (active/next/outgoing); iframes stay mounted (BLANK_CARD when empty) so prefetch never reboots a frame.
- Card frame protocol v1 now has frame→host `key` (forwarded keys outside text fields) → `CardFrame onKey`.
- Perf measure name: `jade:study:answer-to-next` (markAnswer in session default onAnswer, markNextShown in Reviewer layout effect).
- P11.05a: actions are bus `MenuAction`s in reviewer scope (`ReviewerActions.tsx` useReviewerActions); frame keys map via `reviewerActionForKey` (catalogue + Z/F5). After an action: `session.idle()` → command → `session.start()` + toast with Undo. P11.05b done: `modes.ts` + `ReviewerModes.tsx` (auto-advance, two-button, time limit sheet, full screen edge reveal, leech via `StudyApi.answer` → `{ leeched }`).
- React Compiler memoises components: tests that rely on re-render with the same props need state changes (fake timers).
- Handoff rule (§2a): `docs/orchestration/handoffs/<STEP>.md` every ~40 calls; delete in final commit.
- Feature IPC via `api.ts` (`Pick<typeof commands, …>` + `defaultApi`) passed as a prop; tests and gallery inject failing/worst-case apis. Strings in `strings.ts` until i18n (P15.05).
- Screens fill their container: `flex min-h-0 w-full min-w-0 flex-1` (see `home/TodayScreen.tsx` SCREEN).
- Navigation out of a screen = optional props, defaulting to `bus.dispatch(action, "program")` (no frame nav API exists). Never register a bus action you also dispatch (recursion).
- Gallery entries live in `features/<x>/gallery.tsx`; master registers them. For screenshots: temporarily add to registry + section-ids, a temp e2e spec (`PW_PORT=14xx`, `--timeout 120000`), then `git checkout` both and delete the spec.

## Gotchas

- `tools/gates/run.sh --paths a,b` (comma-separated). It takes >2 min: run in background.
- G8 flags the word "Anki" even in code comments under app/src.
- eslint react-hooks/set-state-in-effect: in effects, `fetch().then(setX)` with a `live` flag; don't call a setState-ing async callback directly.
- Toast text appears twice (visible + live region): use `findAllByText`.
- Base mock deck ops only record the op; `scenarios/home.ts` applies them + snapshot-based undo.
- Hover row actions: use opacity (not display:none), or the ••• menu loses its anchor.

- P14.02b: `custom-scheduling/` (srcdoc sandbox iframe + blob Worker per run, ready handshake, 100 ms script limit, 1 s boot limit, host watchdog). Session `customizer` option runs at prepare time; `answerFromFrame` = A-P11.04 guard (frame grades ≥ 250 ms after reveal, one per card).

## Gotchas

- /tmp quota (shared tmpfs) can fill up: Bash output is then lost. Export `TMPDIR=<worktree>/target/tmp`, redirect output to `target/*.txt` and Read it.
- The worktree guard refuses heredoc+python edits; use Edit.
- G8 flags the word "Anki" even in code comments; say "the reference" instead.
- Bash heredocs/complex `python3 - <<EOF` get refused by the worktree guard: write scripts to the scratchpad and run them, or use Edit.
- `pkill -f <pattern>` can kill your own shell if the pattern is in the command line.
- Card frame in a dev server/gallery needs CORS for origin `null` (the e2e uses `page.route`); requested `server.cors` in vite.config (master).
- Chromium paints an iframe opaque white when its color-scheme differs from the parent: runtime sets `documentElement.style.colorScheme`.
- jsdom: `Element.scrollTo` is missing; guard it.
- react-hooks lint forbids writing refs during render and mutating ref props in children; pass callbacks up instead.
- Mock store's `currentDeckId` = Default (no cards); set it to a deck with cards in tests.
- Gallery screenshots: temporarily add sections to registry.ts (don't commit), run a tmp playwright spec with `PW_PORT=<free>`, delete it after.
- Feature IPC via `api.ts` (`Pick<typeof commands, …>` + `defaultApi`) passed as a prop; tests/gallery inject failing/worst-case apis. Strings in `strings.ts` until i18n (P15.05).
- Screens fill their container: `flex min-h-0 w-full min-w-0 flex-1` (+ overflow-y-auto).
- Navigation out of a screen = optional props defaulting to `bus.dispatch(action, "program")` (no frame nav API). Never register a bus action you also dispatch.
- Gallery entries in `features/<x>/gallery.tsx`; master registers them. Screenshots: temporarily add to registry + section-ids, temp e2e spec (`PW_PORT=14xx`, `--timeout 150000`, `--workers 3`), then `git checkout` both and delete the spec.
- Display-only unit conversions live in a `format.ts` with tests; never scheduling maths.

## Gotchas

- `tools/gates/run.sh --paths a,b` (comma-separated), >2 min: run in background.
- G8 flags the word "Anki" even in comments under app/src.
- eslint react-hooks/set-state-in-effect: in effects, `fetch().then(setX)` with a `live` flag.
- Toast text appears twice (visible + live region): use `findAllByText`. Charts render their own `<table>`: query tables by name.
- jsdom accessible names drop whitespace at element boundaries: put `{" "}` text nodes between spans.
- axe label-content-name-mismatch: no aria-label on buttons with visible text; use sr-only text + `order-first` for visual order.
- Async retry flows: `findByRole` with a timeout, not a fixed microtask flush (gate machine is loaded).
- Bash tool refuses multi-line heredoc/python chains in the worktree: write scripts to the scratchpad, or use Edit.
- If a branch is checked out in another worktree, commit on `<branch>-r1` and tell the master.
- Base mock deck ops only record the op; `scenarios/home.ts` (P11.01) applies them with snapshot undo.

## IO-FRAME-CHECK

- `?io=1` on the mock (study scenario) adds an "Anatomy" Image Occlusion deck (1 note, 2 cards, data-URI image) and makes it current; e2e `image-occlusion-review.spec.ts` drives it (palette "study now"), injects the production frame CSP via `page.route`, reads canvas pixels through `contentFrame().evaluate`.
- Active card frame locator: `[data-slot-role="active"] iframe` (the attribute is on the wrapper div).
- Stock IO answer template has no `hr#answer`: the IO script now detects the answer by `#toggle`.
- `studyNow` route carries no deck name, so the Reviewer heading was empty (WIRE to app-frame).

## Ideas for later steps

- P11.03: tsconfig uses noPropertyAccessFromIndexSignature; untrusted-message objects are typed as Partial<Record<known keys, unknown>>. e2e tsconfig has no DOM lib, so use string page.evaluate.
- P11.02 congrats screen replaces the Reviewer's "done" EmptyState.
- WIRE for P11.04: pass `collapseSecs` from config collapseTime; 200k perf run.
- P11.03: tsconfig uses noPropertyAccessFromIndexSignature; untrusted-message objects are typed as Partial<Record<known keys, unknown>>. e2e tsconfig has no DOM lib, so use string page.evaluate. G8 flags the `[anki:play]` marker; an allowlist entry was requested.

## P11.02 (deck overview)

- `features/deck/`: `DeckOverview` (props deckId, onStudy, onBack, api, now). Congrats info is about the _current_ deck, so opening = `decks_set_current` first.
- `markdown.tsx` renders markdown as React nodes and legacy HTML as inert plain text; never innerHTML. No markdown dependency.
- Tests: wrap `commands` and override `studyDeckTree`/`studyCongratsInfo` for done states.
- Compound commands mixing cd/git/heredocs get refused in the worktree: use Write and separate Bash calls.
- TODO when `estimatedSecs` (CCR-18) lands: update `home/model.ts` `estimateOf` and callers.

## P12.02 (filtered decks, Custom Study)

- `features/filtered/`: `FilteredDeckSheet` (deckId 0 = create, `initialSearch`, `onSaved`) and `CustomStudyDialog` (`onApplied(builtDeck)`); both mount only while `open` and keep one `<Sheet>` across loading/error/loaded (a second Sheet would re-mount the dialog and detach test refs: query with `screen`, not a stale `within(dialog)`).
- Gallery entries for modals are a button that opens them (fixed overlays can't share a page); screenshot spec clicks `/^Open:/`.
- Under load vitest/RTL needs `configure({ asyncUtilTimeout: 5000 })` for slow first renders; Stepper needs `className="w-44"` or the number truncates.
- `estimatedMinutes` is gone (CCR-18 `estimatedSecs: number | null`); home `Summary.estimatedMinutes` is now derived.
- Compound `cd && python heredoc` commands get refused: write scripts with Write to the scratchpad, then splice with head/tail.
- Card Info window needs a card-id hand-off (P09.05 window params).

## P18.05a (Insights Dashboard)

- `features/insights/`: `InsightsScreen` (sub-view `SubView`, period, expanded set, scroll/focus restore; `headingLevel` prop for galleries), `Dashboard` (virtualised treegrid, roving tabindex, arrow keys), `columns.tsx` (COLUMNS + container-query drop classes), `useInsightsTree` (api prop + effect, not TanStack: no insights key in `READ_QUERIES`), `model.ts`, `strings.ts` (`insights.*` in en.json, one contiguous block).
- Row = stretched-link pattern: the open button's `::after` covers the row, chevron is `relative z-10`. Virtualised rows beyond the window are only reachable by arrows (roving tabindex), so keep those keys.
- Column drop thresholds are `@min-[Nrem]` container queries sized as name 16rem + columns; change widths and thresholds together.
- Mock: `sampleInsightsTree()` / `worstCaseInsightsTree()` exported from `scenarios/stats.ts`; the scenario serves `statsInsightsTree` from store decks.
- Gallery entry `insights-dashboard` in `dev-gallery/sections-insights-dashboard.tsx` (five screens on one page, so `headingLevel={4}` and no landmarks, or axe fails landmark-unique / heading-order).
- Axe runs in Playwright only: `PW_PORT=148xx npx playwright test e2e/gallery.a11y.spec.ts -g insights-dashboard`.
- Bash tool refuses chained `sed ... && sed ...` with newlines in the worktree; use Edit for multi-line changes.
- P18.05b/c: replace the placeholder in `InsightsScreen`; `load.tree` already holds the deck's node (fullName). Add `card` to `SubView`.

## P18.05b1 (Insights Deck screen)

- Insights data goes through the shared read hooks (`useStatsInsightsTree/Deck/TroubleSpots/DeckMap/CardInsights`, prefix `stats`); the `api` prop seam is gone. Tests: `mockCommands({...})` + `IpcQueryProvider client={createQueryClient()}`; refresh test: `applyChanges(client, {...NO_CHANGES, cards: true})`.
- Gallery states for hook-based screens: `SeededQueries` in `dev-gallery/sections-insights-deck.tsx` pre-seeds a per-variant cache (data via `setQueryData`; loading = never-settling `client.query`; error = rejects right after mount). Reuse it for the Card Map (P18.05b2).
- `features/insights/`: `DeckScreen` (header, tiles, trouble, Card Map slot comment), `DeckTiles`, `TroublePanel`, `LoadError` (plain sentence + ErrorDetails + Try again, shared with Dashboard). `LINK_CLASS` is the link style.
- Mock helpers in `scenarios/stats.ts`: `deckInsightsFor`, `sampleDeckInsights`, `emptyDeckInsights`, `worstCaseDeckInsights`, `sampleTroubleSpots`; `statsInsightsDeck` handler added (worst case = `WORST_CASE_DECK_ID`).
- Estimated minutes are not shown (A-P05.05). Tile labels follow PLAIN-LANG items 4-6.
- No `node_modules` in a fresh worktree: `pnpm -C app install --offline --frozen-lockfile`.

## P18.05b2 (Insights Card Map)

- `features/insights/card-map.ts` = pure arrange (filters AND, sorts, stable ties by server order) returning positions into the columnar `DeckMap`; `CardMap.tsx` = controls + `TileGrid` / kit `Table` ("Show as table"); `useDeckMapLoad` hook. Seams: `onOpenCard(cardId, orderedIds)` and `mapTheme` on `InsightsScreen`/`DeckScreen`/`CardMap`; picking a theme on screen overrides the prop for the session.
- "Wrong only" = last answer wrong (theme-independent); chosen because §8.3 only names it. Confirm with owner if wanted as "ever answered wrong".
- Table view is the kit `Table` primitive (role=grid, virtualised, Enter/double-click activates), not a role=table.
- Axe has a 30 s budget per gallery entry: a full window of tiles is ~1500 nodes, so the 50k worst case has its own entry `insights-map-worst` (17 s under load); keep sample variants at 60 cards.
- Playwright port collisions: use `PW_PORT=14377`. `pkill -f` on a command line kills your own shell; never use it.
- Heredocs with `cd` and relative paths get refused; Write the script file, then run it.

## P18.05c (Insights Card Detail)

- `features/insights/CardDetail.tsx` (sandboxed `CardFrame` via `useRenderCard`, stats via `useStatsCardInsights`, memory via `useCommandQuery("statsCard", …, {enabled})`), `card-stat-rows.ts` (`DEFAULT_CARD_STAT_ROWS`, `normalizeCardStatRows` for P18.07), `toLoad` is now exported from `useInsightsTree.ts`.
- InsightsScreen keeps the Deck screen mounted but `invisible` + `inert` + `aria-hidden` (absolute inset-0 in a relative body) while a card is open: same size, so scroll, filters, sort, view and the opener tile all survive Back with no snapshot code. `display:none` would resize the virtual grid to 0 and unmount the opener.
- Arrow keys are a document-level listener (inside the root or on body): while the next card loads, the focused button used to unmount and focus fell to body. The loading fragment keeps the same shape (button in the same slot) so focus also stays.
- Prev/next use `aria-disabled` + `DIMMED` classes, not `disabled`, so focus stays at the ends.
- Frame wiring: `ScreenContext` gained `onOpenStats(deckId)` (sets the current deck with `decksSetCurrent`, then `stats` route with param "deck" which the Stats adapter turns into `defaultScope="deck"`) and `onOpenCardInfo(cardId)` (OverlayProps got `cardId`, `CardInfoOverlay` passes it on; the plain `openCardInfo` action clears it).
- Dev-server Playwright: the opaque-origin card frame needs the CORS `page.route` workaround to become ready (copy `allowFrameScripts` from `e2e/insights/insights-flow.spec.ts`); without it `data-ready` stays false and the frame is blank (axe still passes).
- mockCommands replaces all handlers: pass everything in one call (see `install(h, extra)` in `card-detail.test.tsx`).
- In the mock app `tree.fsrsEnabled` is false, so the memory row is only visible in unit tests and the gallery.
- Bash tool in the worktree refuses `python3 - <<EOF` chained with other commands; use Edit.

## INSIGHTS-POLISH-1

- "Detailed charts": the route param for `stats` is a `deck:"Name"` search (`features/stats/pinned-deck.ts`, import-free so the frame can read it at startup); `StatsScreen` takes `deckSearch`, the "deck" scope option shows that deck's name, and `scopeSearch`/`dueSearch` take the pinned search. The frame reads only the deck name (`decksGet`) and writes nothing. Old param `"deck"` still means the current deck.
- Settings: the frame mounts `features/insights/InsightsRoute.tsx` (lazy chunk) which calls `useInsightsSettings()` and passes the three values to `InsightsScreen`. `insightsModel.ts` re-exports `normalizeCardStatRows` as `normaliseCardStatRows`. A saved `mapTheme` follows live until the user picks a theme on the map.
- KpiCard sizes the headline by text length (value + unit) and the tile is an `@container`; value is `whitespace-nowrap`, sparkline wraps below.
- Card Map tile grid: `max-h-96` (the scroller's content has an explicit height), not `h-96`.
- `worstCaseDeckMap` LCG: low bits repeat (a 1-in-4 draw never came up); use `seed >>> 8`. Decks of 12+ cards get forced wrong/suspended/buried/unseen at indexes 4-7.
- Scratch Playwright spec for screenshots: put a throwaway spec in `app/e2e/insights/`, write PNGs to `.claude/tmp/`, do not commit it.
- Bash tool refuses `python3 -I - <<EOF` and heredoc appends chained with other commands; use Edit/Write.

## DECK-EMPTY-ADD (empty deck offers Add cards)

- Empty vs done: `isEmptyDeck(node)` = core's `totalCards === 0` (subtree, any queue). Filtered decks never show the empty state (they hold no cards of their own; Rebuild/Empty live in the done view).
- Add window deck: it starts on the current deck (`curDeck` config, when "add to current deck" is on; otherwise the last deck used for the note type). So "Add cards" = `decksSetCurrent(deckId)` then `dispatch("openAdd")`; same pattern as `current("openBrowse")`. No change to `windows.ts` or the frame was needed.
- Deck row menu on Today has "Add cards…" (not on filtered decks) via `DeckActions.onAddCards`.
- Mock base `totalCards` counts only DUE cards (base.ts, master): a deck with only non-due cards looks empty in the dev app. Test/gallery `doneApi` set `totalCards >= 1` to model "has cards, none due". Ask master to fix base.ts.
- New gallery id needs a line in `dev-gallery/section-ids.ts` (master-owned file; added `deck-empty`).

## REVIEWER-SHOT-STABLE (card frame "drawn" signal)

- `data-ready` on the card iframe now means DRAWN: the frame acked the host's latest numbered render (`RenderPayload.seq`, echoed by the new frame->host `drawn {seq,height,answerTop}`). `booted` (frame loaded, `ready` message) is internal. `onDrawn(card)` prop; `sameRenderedCard` (content equality) exported. The iframe is `opacity:0` until it has drawn the current card (never shows a previous card's pixels; a side change keeps the old side visible).
- Frame runtime: `drawn` waits for images (load/error), `document.fonts` loading and MathJax, capped at 1.5 s; it carries the size so the host swaps placeholder->card in one React update. `measure()` returns null at zero viewport width (hidden/collapsed/dragged shut): no resize/drawn then, because every word wraps and the height is nonsense.
- Root cause of the reviewer screenshot flake: Playwright `fullPage` screenshots resize the viewport to 1x1 and back; at 1px the card re-wraps (404 px tall), the host followed it and the capture caught the stage mid-return. Fixed by the zero-width rule, not by waiting. Also `data-ready` used to be true before the first resize (frame at height 0).
- Reviewer `CardStage` shows the skeleton until `drawn[active]` matches the active card (no more `height === 0`).
- Gallery `SeededQueries` (dev-gallery/sections-insights-deck.tsx): a seeded error is rejected from an effect, after the screen mounted. A timer could fire before a heavy page committed; the mount then retried the failed query and the mock answered NotFound (Card Detail "error" variant showed "no longer exists").
- Specs: `waitForCardFrames(page)` in `e2e/gallery-helpers.ts`; `e2e/frame-cors.spec.ts` guards the dev server's `Origin: null` answer; no spec fakes CORS any more.
- Verifying screenshots without touching committed baselines: scratch config in `app/` with `snapshotPathTemplate` pointing at `.claude/tmp/` (delete it afterwards); `--update-snapshots` on the repo baselines is refused.
- Edits with `python3 -I - <<EOF` are accepted for a single command but refused when chained (cd, &&, git): split into plain calls.
- IO-FADE: a fixed time budget racing the card is never a precondition: stretch the palette exit to 3600 s and assert `toHaveCSS("transition-duration","3600s")`. Delay the frame's `main.ts` via `page.route` in a scratch spec to prove it. A page whose `frame.html` is answered by `route.fulfill` needs `grantPermissions(["local-network-access"])` (Chromium LNA) or its scripts never load.

## WIRE-STUDY-ACTIONS (+ DECK-SETCURRENT-TOAST)

- The bus runs only the TOP handler per action. A screen that registers a handler (the reviewer registers `openCardInfo` and `openDeckOptions`) shadows the frame's and the platform's. The screen must supply the real behaviour through its props and must never re-dispatch the same action (recursion).
- `StudyScreen` now passes `onDeckOptions` (`openWindow("deckOptions")`, toast `study.actions.windowFailed` on rejection) and `onCardInfo` (local state + lazy `CardInfoSheet`, unmounts on close).
- One Card Info sheet: `features/card-info/CardInfoSheet.tsx` (default + named export, lazy-loadable); `app-frame/CardInfoOverlay.tsx` just renders it. Its loading text is now card-info's "Loading card info…" (was the frame's "Loading…"); the fallback is effectively never shown because `CardInfo` is a static import.
- Reviewer keydown guard: keys whose target is inside `[role="dialog"], [role="alertdialog"]` are ignored by the reviewer's window handler (covers Card Info and the Edit sheet). It does NOT cover catalogue shortcuts that arrive through `installKeyboardShortcuts` (O, E, flags, bury...): those still reach the bus while a sheet is open. Pre-existing for the Edit sheet; follow-up.
- Key-guard test: `StudyScreen.test.tsx` > "StudyScreen actions" > "key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind". Verified red with the guard neutralised.
- Toast text is rendered twice (toast + live region): assert with `findAllByText(...).length > 0`.
- Test pattern for a screen that needs windows + stats: `buildMockHandlers("typical")`, override `windowsOpen` / `statsCard` in `mockCommands`, `installCommandBus(bus, {platform:"linux", tauri:false})` so keys and default handlers are real.
- Bash tool refuses chained `python3 - <<EOF`; use Edit/Write. No Monitor tool for sub-agents: a backgrounded gate notifies on completion.

## STUDY-ANSWER-MENU (+ CARDINFO-FOCUS-RETURN)

- Bare catalogue keys (Space, 1-4) must never get a bus handler that serves "keyboard": `installKeyboardShortcuts` runs before the reviewer's window listener, `preventDefault`s and bypasses repeat/dialog/limit guards. Pattern: serve only "menu"/"palette" and return `DECLINED` (platform/bus.ts) otherwise; `dispatch` then returns false and the key is untouched.
- `Reviewer.tsx` registers showAnswer/answerAgain..Easy via `useActionHandlers`; `modalOpen()` = `[role=dialog]:not([data-command-palette]), [role=alertdialog]`. Tests in `ReviewerAnswerMenu.test.tsx` (mount with `withKeys` to install the real keyboard layer).
- Five answer actions are in `FRAME_FORBIDDEN` (actions.ts): frame keys for Space/1-4 go through `handleStudyKey(..., fromFrame)` only.
- Card Info sheet in StudyScreen: state `{cardId, open} | null`, stays mounted after close. The `I` key has no focused opener, so `Reviewer` focuses the "Card area" region (`scroller`) before calling `onCardInfo` when `document.activeElement` is body; the Sheet's opener memory then returns there. Opening from the ••• menu already returned to the ••• button.
- `tools/gates/run.sh --paths` takes a comma-separated list, not several args.
- Do not start a Bash command with `cat > file;` and a heredoc to python in one call: it hung on stdin. Write the script to the scratchpad with a heredoc in its own call, run it in another.
- Open (native menu): Study menu items carry Space/1-4 accelerators; if the OS menu delivers them as `menu_action` events they bypass the `repeat` guard. To check in a real Tauri build (native-menu policy step).

## CARDINFO-BROWSE

- Card Info hosts pass handlers down; a button with no host handler is hidden (Browse, Edit). Search string only via `features/card-info/search.ts`.
- Hiding a button changes what `findAllByRole("button")[0]` is in other tests: StudyScreen "key guard" test took the first Card Info button (was Browse, now Edit Note; Space opens the edit sheet). Pick buttons by name in tests. Reported to the master, test left unchanged (owner scope: two tests).
- Study screen via `DEFAULT_SCREENS.study` has no due cards in the mock store by default (current deck is empty): set `store.currentDeckId` to the review card deck, and `installCommandBus` so `i` works.
- `tools/gates/run.sh --paths` is comma-separated.
- A fresh worktree: `pnpm -C app install --offline --frozen-lockfile`.

## CARDFRAME-REVEAL

- Fade lives in `card-frame/runtime.ts` (`startReveal`): runs in `render()` right after `innerHTML` + `runScripts`, only when the previous render was question and the new one is answer, and `#answer` exists. Teardown (`endFade`) on finish, cancel, and at the start of the next render.
- Bare text is wrapped in `<jade-reveal>` (no attributes); unwrap moves children back, so the original text node survives. Tested.
- Playwright facts (proved): `animations: "disabled"` DOES reach the sandboxed frame (2 running animations at reveal, none after a screenshot), so screenshots are safe. axe is NOT safe: with the fade paused at 60 ms axe reports `color-contrast` on `.back, .example`. So `waitForCardFrames` now also waits for no running finite animation in any child frame (`expect.poll`, no sleep).
- Gallery sections that really reveal: `study-reviewer-answer`, `study-reviewer-worst` (`DemoReviewer reveal` calls `session.reveal()` after mount). Also `insights-flow.spec.ts` runs `axeViolations` right after "Show answer" without `waitForCardFrames` (not my path; small race window, see report).
- Tooling: the Bash guard refuses chained `cmd && cmd` and `cd ... && ...` in worktrees and refuses `just --justfile` flags; use plain `just check-fast` and `pnpm -C <abs>/app exec ...`. A refused compound command runs NOTHING (my first test append silently did not happen: always grep after).

### CARDFRAME-REVEAL round 2
- Fix rounds: `agent/ui-study/<STEP>` can be checked out in another worktree; make `-r1` from it.
- `expect.poll` fails on a thrown callback error, so a helper used there should throw on unexpected errors and return 0 only for "frame went away" (`isDetached()` or "execution context was destroyed").
- `playState` of a paused animation is "paused", not "running": count both when waiting for a fade to be over.
- `page.addInitScript` runs in the sandboxed card frame too: a deterministic way to hold the reveal fade at 60 ms (patch `Element.prototype.animate`: pause, set `currentTime`).
- Unit-proving "nothing awaits X": give the fake `finished`/`ready` getters that count reads.
- Bash guard refused `python3 - <<EOF` and chained commands again: use Edit.

## STUDY-WIRE A2 (type in the answer)
- `session.type(text)` keeps the box's text outside the snapshot (typing redraws nothing); `reveal()` is synchronous unless the question has a box and the answer has a `data-expected` place. `snapshot.typedAnswer` = `{html, tokens, typed}`; the card object never changes, `CardFrame` takes `answerHtml` beside it.
- The frame never focuses the box by itself: host `focusTypeBox()` focuses the iframe, then sends `focus`. A frame redraw of the same question carries `keepTyped`; otherwise the box empties and the frame posts `typeAnswer ""`.
- Focus waits for an open layer (`OPEN_LAYER`, `:not([data-closed])`): the palette that ran Study Now still holds the focus when the first card is drawn.
- The comparison has 2 s (`COMPARE_LIMIT_MS`), then the reveal goes on without it.
- Known gap (after v1): text a card's script writes into the box without an `input` event is not seen (Anki reads the value at reveal).
- Mock: `?typeAnswer=1` (deck "Typing"), `mockTypedAnswer` in `ipc/mock/scenarios/study.ts`. `Reviewer.typed.test.tsx` has a `wire()` helper that plays the frame (records messages, acks renders).
- `.sr-only` is `position: absolute`: inside a scroller it needs a positioned parent there, or it stretches the page (`study/status-region.spec.ts`).
- `card-frames.spec.ts` in WebKit loses a probe line under load on main too (4 of 6 runs, 2026-12-22).
- Playwright's `evaluate` is a user gesture in WebKit, and `postMessage` passes it on: never prove focus or autoplay in WebKit by driving it from `evaluate`. Use the app's own flow.
- After navigation the focus is on the screen's `h1[tabindex=-1]`, not on body.
- T1: anything from the card that reveals or moves focus must come on the private key port (`postKey`, trusted events only). Window messages are forgeable: data only. Tests: `connectKeyPort(el).submit(text)`.
- The undo chip uses `session.lastAnswerStep()` as `onlyStep`; the fixture's n-th answer has step 100 + n.
- Anything in the frame between a real event and `postKey` is read through `card-frame/native.ts`; card scripts can replace every built-in. Test attacks with real keys (`page.keyboard`), `trace: "off"` (the recorder runs inside the frame).
- A card can move focus to the app with `parent.focus()` or a forged second `ready`; on type-in cards `useCardKeepsKeys` sends the keys back.
- jsdom ignores `iframe.blur()`.

## TEST-FLAKES

- `type-ahead.ts` is a document-level key recorder: whoever closes the palette must disarm it (AppFrame's layout effect does). A swallowed Escape in one test can come from the test before.
- A testing-library DOM dump in a CI log is cut at a fixed length: compare where it is cut with local dumps of known states to learn the page's state.
- Under load WebKit can run a whole fade with 0 or 1 frames: `probeCard` counts it as a miss of the fade's length.

## MATHJAX

- MATHJAX: in `card-frame/`, name an asset with `new URL("pkg/file.js", import.meta.url)`, not `?url`: a `?url` module lives in node_modules, so the `startup` chunk group would take it and tie the frame to the app's chunk.
- A Playwright page that loads the card frame under a CSP needs the `local-network-access` permission in Chromium, or the frame never says `ready`.
- MATHJAX fix: a host that shows a changing card keeps one `CardFrame` and passes the new `card`; a `key` per card reloads MathJax each time. For re-reads use `useAsync(fn, false)` with `refresh` in an effect.

## IO-PARITY

- Stored occlusion shapes: ANKI_ANALYSIS §19. Drawing is unit-tested with a recording 2D context (`image-occlusion.drawing.test.ts`); pixels in `card-media.security.spec.ts` (Chromium and WebKit, shipped CSP).
- Reference app for fixtures: `<main checkout>/.claude/tmp/anki-26.09.4/python tools/parity/gen_io_package.py <out> shapes`. After a wanted rendering change, run the io_tests with `JADE_EXPORT_DIR` and copy `io_shapes_cards.json`.
- The brand gate also reads comments in `app/src` (tests exempt): write "the reference app".
- `slot.sh rust` mounts the worktree at a fixed path: no absolute `cd` in a script run through it.

## STUDY-JOIN

- `session.refreshQueue()` is the only way to read queue and options again; `optionsVersion`/`optionsRead` mark a held card's options as old. `session.test.ts` waits exactly 10 microtasks: a `Promise.all` or an extra `await` on the answer path fails it.
- `boxOwnsKeys` in `runtime.ts` (K1): a new way for the user to leave the box must end it there too.
- `trackKeyboardFocus().reachedWithTab(el)`: only Tab counts, not a menu handing the focus back.
- Real-webview proofs run locally with a display: `vite build`, then `nextest -p jade-app --lib --run-ignored only -E 'test(/card_media_proof/)'`. The built frame's CSS is reordered: match rules, not text.
- Gallery pictures are `@visual`: `PW_VISUAL=1 … --update-snapshots -g <section>`.

## FRAME-FIX

- One frame page per card everywhere: Study (`useSlotPages`), Browse, Card Detail; Add and Note Types per note type. Tests that hold a frame across cards must look it up again.
- Measuring the built mock app: `VITE_IPC=mock vite build`, `vite preview`, drop `globalSetup`, and make `cardFrameUrl` use the dev address (the mock looks like Tauri, so production wants `jade-card:`). `page.clock.setFixedTime` (in `openApp`) also freezes `performance.now()`.

## TYPE-FOCUS

- WebKit (`Element::focus`): a field in the card's frame gets the focus only inside a user's own act or after one in that frame. `postMessage` carries the act along for 1 s; React's work after a native key listener runs without it. A script from the native side (`webview.eval`, Tauri events) counts as one.
- No focus means no input method and no dead keys, though typed letters still arrive (K1).
- Real-app lab: copy `tools/smoke` of WINDOW-LINUX, `WALK_BIN=<jade-app>`; a card whose script logs `keydown`, `input` and `focusin` tells the story without WebDriver calls in between.
- An event's `timeStamp` in WebKitGTK is the desktop's time for the key, so a busy page can tell how old a key is; jsdom counts it from 1970.
- A leaving card's page lives 150 ms (`LEAVE_MS`); keys still on their way to it then are lost.
- Waits run on `performance.now()`: the system clock can be set back. Tests that pass the frame gate move that clock, not `Date.now`.
- Playwright: the same key pressed twice at once is a held key (`repeat`), which Study ignores.
- `slot.sh rust` mounts the worktree elsewhere: `pnpm install` inside it leaves a `.pnpm-store/` in the worktree and relinks `node_modules`.

## GAP-STUDY

- This window's own `op_changes` reach `StudyScreen`'s `useOpApplied` too: only `op === "import"` on the end screen acts, and `useOnceReady` holds it until no sheet is open.
- Not every window may read decks (`cmds-catalog-read`), so the Deck Options window itself says "filtered deck", not the window that asked.
- `CongratsInfo.nextDayWhen` is when the study day turns, never that a card is due.
- Core's `InvalidInput` from undo or redo is an empty list; every other kind is a real failure (`errorSentence`).
- `slot.sh vitest` can queue for 10 minutes or more: run it in the background and write the output to a file.

## ANSWERS-UI

- `useFsrsRecompute.during(save)`: saving the FSRS switch updates every card inside the command, under the shell's fixed job id. A cancelled update is no error to that command. Any preference, preset or deck save runs one that is waiting: wrap new ones in `during`.
- A Stepper commits when it loses the focus: a test has to press Tab, not Enter.
- `card-frame/mail-link.ts` holds the one question for a card's `mailto:` link; `MailLinkDialog` is mounted in `HeadlessMounts`. "Always Allow" lives in `localStorage`, never in the collection.
