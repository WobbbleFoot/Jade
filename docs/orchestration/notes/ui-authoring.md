# Notes — ui-authoring

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- No `app/src/i18n/` yet (P15.05). Each feature keeps a `strings.ts` (`STRINGS` + resolvers for core
  i18n keys), same pattern as `app-frame/strings.ts`. Core keys (`dbcheck.*`) are resolved there and
  fall back to a generic sentence, never the raw key.
- Feature panels take an `api` prop (a `Pick<typeof commands, …>`, default `commands`) so tests and
  gallery can inject failing / worst-case backends. `useAsync` in `features/maintenance/api.ts`
  is a lint-clean loading/ok/error hook (React Compiler lint rules forbid sync setState in effects
  and ref writes during render).
- Gallery: `dev-gallery/registry.ts` is master-owned; export `<FEATURE>_SECTIONS` from the feature
  and ask the master to register. `GallerySection.group` is a closed union (no "Features" group yet).
- Tests: `installMockIpc("?dataset=typical|empty")` + `renderThemed`, `clearMocks()` in afterEach.

## Gotchas
- `tools/gates/run.sh --paths` takes ONE comma-separated argument; it is slow (minutes) — run in background.
- jsx-a11y: `role="tree"/"treeitem"` must be on a non-list element and focusable.
- eslint `no-confusing-void-expression`: no `onX={() => setY(...)}` shorthand returning void; use braces.
- Compound git commands are refused in the worktree; run `git` as plain separate commands.

- P11.09 Browser: nested SplitView needs `h-full` or the virtual Table grows to content height and
  renders every row (jsdom can't catch it; only a real-browser run does). Keep row cache columns
  memoised. FPS measured in dev server here is ~5 (primitive baseline ~12); real check = G7 prod.
- P11.06b: `FieldEditor`/`NoteEditor` in features/editor; ProseMirror in jsdom needs Range/Element
  getClientRects stubs (see editor-ui.test.tsx). PM adds `img.ProseMirror-separator` (alt="").
  Empty-field placeholder = `data-empty` attr toggled on transactions.

- P11.07: Add window in features/add; type into TipTap fields in tests via `(box as any).editor`
  (jsdom can't drive contenteditable). Card frame can't load in the dev gallery (CORS, origin null)
  until P09.04. Under gate load, first `findBy` after lazy chunks/initial loads needs ~10 s.
- P11.11: options in `features/options/` (drafts until Save, `TodaySource` prop for today-only limits;
  CCR `scheduler_today` pending). Screenshots/axe of unregistered gallery sections: temp-add to
  registry + temp spec, run `PW_PORT=<free> pnpm exec playwright test <spec> --workers=2
  --timeout=120000` (port 1430 is often taken), then revert. Big forms need describe timeout 20s.

- P12.08: deck extras in `features/options/extras/` (description, template override picker, export dialog, actions menu); no deck list screen exists yet to host the menu. Tool quirks: `git`/compound commands in one Bash call are refused; use the Write tool for many files; eslint --fix can strip assertions tsc needs, rerun tsc after it. Run `TMPDIR=<worktree>/.tmp`.
- FormRow (Base UI Field) relabels SegmentedControl radios with the row label: use `GroupRow`
  from `features/settings/panels.tsx` for radio-group controls.
- Settings (P11.15): UI-only prefs in config JSON key `athenaUiPrefs` (`features/settings/model.ts`);
  `useSettings` does optimistic save + rollback. Custom themes via `themes.ts` adapter (P14.03).
- P11.13: `features/notetypes` (NotetypesManager, ItemList reorder/rename list, TemplateCodeEditor
  lazy CM with own `{{` completion row since @codemirror/autocomplete isn't a direct dep).
  Schema-change detection is UI-side: compare `ord` sequences (`isSchemaChange`). Preview renders
  the SAVED note type (`renderNotePreview`); live draft preview needs CCR render_notetype_preview.
- Environment: /tmp quota can fill up and the Bash harness then loses ALL output. Redirect to
  /dev/shm/<file> and read it with Read. Playwright: `app/node_modules/@playwright/test/index.mjs`.
  Card sandbox iframe can't load Vite dev modules (CORS from opaque origin): for screenshots,
  route-intercept and add `access-control-allow-origin: *`.
- Gallery screenshots: temporarily add sections to registry.ts locally (don't commit), `vite --port 1499`,
  `?section=<id>&theme=light|dark|light-hc|dark-hc&motion=reduce`.
- Tauri event unlisten can reject after `clearMocks()`; wrap it (see `safeUnlisten` in
  `features/import/api.ts`) or tests log unhandled rejections.
- Shell commands with `cd x && ... > file` get refused; write scripts with the Write tool, run plain.

## Shared pieces from P11.16 (features/import)
- `useJob(cancelJob)` in `import/api.ts`: one background job, `events.progress` filtered by job id,
  cancel via `jobsCancel`, `Interrupted` → cancelled state. Reuse for FSRS optimise, Check Media.
- `FileBridge` (pickImport/pickSave/reveal) wraps plugin-dialog/opener; inject fakes in tests.
- `useLoad(key, fn)` in `import/shared.tsx`: keyed loader, lint-clean, no stale overwrite.
- `ExportFlow target={{kind:"notes", noteIds}}` is what Browser "Export Selection" should open.

- P11.10: bulk ops in `browser/BulkActions.tsx` + `bulk.ts` (`useBulkOp` → swap for P09.02b
  `useMutationOp`). Selection conversion via core `cid:`/`nid:` searches. Toasts need a
  `<ToastViewport>` in tests. Row cache lives in `ResultsTable` (`useRowCache`). Protocol §2a:
  handoff file + wip commit every ~40 calls; delete handoff in the final commit.

## Ideas for later steps
- Progress events (`events.progress`) not yet consumed: Check Database / Check Media show an
  indeterminate bar. Wire per-phase labels via `phaseMessage()` in the WIRE- step.
- P11.06a done: engine API in `features/editor/engine/index.ts` (`createFieldEditor`, get/setFieldHtml,
  pasteHtml/pastePlainText, insertMediaFile, wrapCloze). Headless editor without `element` has NO view
  (`editor.view` throws) — mount on a detached div in tests. Grow `__fixtures__/round-trip-snippets.json`
  on every editor bug. Field data with rgb()/px must live in JSON (token guard scans TS strings).
- G8 scans source comments too: don't write "Anki" in .ts comments (use "reference editor"/"collections").

- P11.08: `EditNoteSheet`/`useEditNoteSheet` in features/editor. Sheet makes the background inert: in tests
  host must unmount it on close or toasts are unreachable. Reviewer keys come via CommandBus
  (`bus.dispatch("editNote","keyboard")`), not keydown. Sticky pins persist in config `athenaAddSticky`.
  Don't chain `cd && python - <<E` in one Bash call (worktree guard refuses); keep commands simple.
  Playwright on cold Vite needs `--workers=1 --timeout=120000`.

- P12.06: recorder in `features/editor/recording/` (headless `recorder.ts` + `RecorderDialog` + `useRecordOwnVoice`).
  Inject `RecorderEnv` for tests; button handlers on Cancel must release the mic directly (parents may keep `open`).
  Tooling: never chain `cd && python - <<E`/`cd && cmd` with heredocs (guard refuses) — use Write tool for files.
  Worktrees need `pnpm -C app install --offline --frozen-lockfile`; `/home` disk can hit 100% (ENOSPC) — clean `.tmp`, `test-results`.
- P11.06a WIP lives on its own branch — paused.

- P11.12: FSRS in `features/options/FsrsOptions.tsx` (+ `fsrsJob.ts` useJob: id, progress listener, cancel;
  `fsrsLogic.ts`). Base UI Slider adds an empty `role=status` live region: query statuses by text.
  Accessible name of a control inside `OptionRow` is the row label, not an aria-label on the control.
  Type-heavy option tests need `{ timeout: 20_000 }` on the describe. `git`/`cd` combined in one
  command is refused in the worktree: split commands. Edits by file hooks reformat long files.
## P12.09 (profiles and backups)
- Screenshots: no registry commit is allowed, so temporarily add `...X_SECTIONS` to `dev-gallery/registry.ts`,
  run `VITE_IPC=mock pnpm exec vite --port N` in the background (first load takes ~60s for dep optimisation),
  script `@playwright/test` (chromium is in ~/.cache/ms-playwright), then `git checkout` the registry.
- Run commands as simple, separate Bash calls: `cd … && a; b` chains with `&` or `pkill` get refused in the worktree.
- `eslint --fix` turns `x as T` into `x!`, which the config then forbids; write a throwing helper instead.
- opener plugin exports function is `revealItemInDir`. `profiles/api.ts` has the injectable `Reveal`.

- P12.03b: IO editor in `features/editor/occlusion/` (model.ts pure; `OcclusionNoteEditorLazy` is the lazy entry;
  `OCCLUSION_SECTIONS` unregistered). Card script `card-frame/image-occlusion.ts` installs `anki.imageOcclusion.setup`
  (HTML lower-cases `data-occludeInactive` -> read `dataset.occludeinactive`). `TextField` uses `onValueChange`, not
  `onChange`; Spinner has no label prop. Test names: list buttons also match `/^Rectangle 1/`, use `/^Rectangle 1, group/`.
  Gate runs ~5+ min; run in background and wait for the task notification (no Monitor tool).

- P12.03b r1: Add window hosts the IO editor (isOcclusionNotetype in editor/occlusion/host.ts); headless-gate flakiness under load comes from Playwright global-setup 30 s goto; heredocs in Bash can be refused by the worktree guard, use Write.

## i18n (P15.05a)
- `app/src/i18n/`: `t(key, params)`, ICU subset in `format.ts`, English source `locales/en.json` (flat, sorted).
  Extracted so far: app-frame, options, fsrs. Pattern: feature `strings.ts` keeps its exported shape and calls `t()`;
  function strings become ICU messages. `hardcoded.test.ts` is a ratchet (empty baseline) for JSX literals.
- Mechanical extraction: node 24 can import `.ts` directly (`node x.mts`); walk the STRINGS object, emit `t("area.path")` source
  + JSON, hand-write function strings. Scripts were scratch, not committed. Locale switch needs a reload (module-level STRINGS).
- Worktrees start without node_modules: `pnpm -C app install --offline --frozen-lockfile`. Compound `cd x && git ...` is refused; use plain separate calls.
- P15.05a-2: AST converter (typescript API, edits by position, `t("area.path")`, template spans to ICU) cleared ~1300 strings in one pass; bail on conditionals/blocks and finish by hand. Narrow layouts: Tailwind v4 container queries (`@container` + `@2xl:`), not viewport breakpoints. A scrolled-out list item still counts as overlapping in `reflow.spec.ts` (rect-based), so cap list height only where items do not overflow in the mock.
- P15.05a-3: ICU quoting in this subset: only `'{'` before a brace starts a quote, bare `}` in top-level text is fine (`'{{'#{name}}} ...`); `#` is literal outside a plural; an empty case `other{}` works. Locale-aware numbers/ratios: format in code with `Intl` and pass a string (`{ratio}`). `card-frame/*` is the sandboxed bundle and may not import `i18n` (`no-ipc.test.ts`), so `frame-strings.ts` stays English until the host passes strings in. Flaky CodeMirror parse tests: starve the parser with a fake `Date.now` (+10 ms per read) rather than trying to reproduce load. A plain CPU-load loop did not reproduce FLAKE-HTML-LANG in 30 runs before the fix.

- P15.05b: locale is read synchronously in `i18n/index.ts` (module init) from `localStorage["athena.locale.v1"]` via `i18n/locales.ts`, because `main.tsx` imports App statically and top-level await does not delay sibling modules. `AppSettingsProvider` mirrors `ui.language` there (only once a saved value exists). Language change = applies on next start (documented in the control). `en-XA` is `pseudo.ts` applied in `translate()` over the registered English messages (flag from `resolveLocale`, guarded by a literal `import.meta.env.DEV` test so a release build drops it; main chunk has no pseudo code); `DEV_BUILD` = `import.meta.env.DEV || MODE === "test"`. Secondary windows are `WindowPlaceholder` in the browser build (one message each); real content is checked through the main screens. Palette action titles (`platform/actions.json`: Note Types, Settings…) are not in the catalogue yet. `e2e/i18n/pseudo-locale.spec.ts` clipped-label check: skips sr-only, grid cells, and text reachable by scrolling; has a self-test that injects a clipped label. CodeMirror: a partial tree (parsed only to the cursor) doubles a closing tag when the close follows far below; full parse needed for the real completion, capped 100 ms, skip on timeout.

- I18N-SPLIT: English catalogue is `locales/en/<feature>.json`; a feature imports `t` from `i18n/ns/<feature>` (registers its messages with the importer, typed to that file). Never import `t` from `i18n` (not exported). `i18n/startup.test.ts` fails if the entry reaches a namespace outside {frame, plugins}. Translations: `locales/<code>/<feature>.json` (glob excludes en/). Scratch scripts: put them in `app/.scratch/` and delete; heredoc and `cd x && git` are refused by the guard.

- P15.05c: RTL. `directionOf(code)` in `i18n/locales.ts` is the one place direction is decided; `applyDocumentLocale()` in `i18n/index.ts` sets `lang` + `dir` at module init. `ar-XB` = `bidiMessage()` (RLE + `[msg]` + PDF) in `pseudo.ts`, formats numbers as `en`. `e2e/i18n/helpers.ts` holds sizes, `layout()`, `openLocale()`, `goToScreen()` for both specs; `rtl.spec.ts` `KNOWN_PROBLEMS` lists a still-reproducing problem in a file we do not own (with a test that fails when it stops reproducing). The shared `layout()` strips U+202B/U+202C before matching `[...]`. A flip detector must read scale/rotate/matrix up the ancestor chain; prove a mirror test red by removing the class (a sed on `<ChevronLeft className=...>` hits more than you intend; match the whole `icon={...}`). User names go in `<bdi>`; composed "count label" pairs go in `<bdi>` (English text in an RTL embedding scrambles a bare run). Worktree guard refuses `python3 - <<EOF ... && cd x && ...`; use Edit/Write and separate calls.

- P18.07: Insights settings in `features/settings/` (`InsightsSection`, `insightsModel.ts` normaliser, `useInsightsSettings`
  exported from `features/settings/index.ts`, which must stay UI-free so the startup chunk stays small). Keys
  `insights.mapTheme|cardStatRows|showDeckStreak` via `configSetJson` (undoable). The section keeps local state
  (works without a QueryClient) and publishes saved values into the query cache; it does NOT follow an undo made
  while Settings is open (reload on reopen). Moving a keyed row drops focus: refocus in an effect, and at a list end
  focus the partner button. Room for the P18.11 on/off switch: top of `InsightsSection`'s FormSection.
  Gallery/axe: `settings-appearance` already covers it; temp spec trick for en-XA = localStorage `athena.locale.v1`.

- P18.11: Insights on/off. Key `insights.enabled` lives in import-free `app-frame/insights-enabled.ts` (`INSIGHTS_ENABLED_KEY`, `normaliseInsightsEnabled`); `AppSettingsProvider` reads it through the query cache (field `insightsEnabled`, optional, absent/not loaded = off) and `AppFrame` uses `insightsEnabledProp ?? settings.insightsEnabled === true`. The section publishes into the same cache key, so the sidebar entry appears without restart. Mock seed for e2e: `?insights=on` (scenarios/settings.ts). Unit tests that open the Insights section must seed the key on first (see `beforeEach` in insights.test.tsx). Compound python heredoc + other commands in one Bash call is refused: split.

- WIRE-WINDOWS: secondary windows are mounted in `App.tsx` (one lazy import per kind, wrapped in `app-frame/SecondaryWindow.tsx`: `<main data-window="<label>">`, sr-only h1 = window title, toast viewport). Only `stats` keeps `WindowPlaceholder` (A-Q24). `windows_open` takes a kind only, so a window cannot be told a card/deck/search: Deck Options reads the current deck (`DeckOptionsWindow`), Card Info shows its "no card" state, Add/Browse get no onEdit/onShowDuplicates. `App.test.tsx` loads the real entry (`?window=<label>`) and ties each window to its capability file (mount-time command recorder + a source scan of the window's feature folders); add a window or folder there when a screen grows. Run the whole Playwright suite after touching App.tsx. Bundle: the Add window and Deck Options had never been imported, so mounting them adds ~156 KB to the G7 total (the baseline needs a re-lock). No heredocs/chained commands in Bash (guard refuses); use Write/Edit.

- EDITNOTE-OUTSIDE-STUDY: the command bus carries no payload, so a component must never dispatch an id-needing action (`editNote`); it takes a callback prop and the host owns the sheet. `CardInfoSheet` now hosts `useEditNoteSheet` (returns `noteId`) and hides Card Info with `open={open && noteId === null}` (one modal at a time; Card Info re-fetches when it returns). `CardInfo` shows Edit only when `onEdit` is given; Browse keeps its `openBrowse` fallback (CARDINFO-BROWSE). Found while testing: `EditNoteSheet`'s Sheet closed on Esc without the dirty check (edits dropped); Esc now goes through the form's `close` via a ref set in an effect. mock `notesUpdate` receives `{ note }`, not the note. ProseMirror in jsdom needs the `Range.getClientRects` stub (see edit-note.test.tsx). The lazy `EditNoteSheet` chunk must be imported in `beforeAll` or a slow machine races the dialog. A "python3 - <<EOF" or sed -i in a Bash call is refused by the worktree guard; use Edit/Write.

- MAINTENANCE-MOUNT: `features/maintenance/MaintenanceMount.tsx` (action handlers + `{tool, nonce}`) lazy-loads `MaintenanceSheet`; `HeadlessMounts` lazy-imports the mount. Job UI is `maintenance/job.tsx` (`JobBody`, `useAutoStart`) on import's `useJob`/`JobProgress`/`Problem`; keep it out of `maintenance/shared.tsx` (Inspector, Settings and Options import that). `useJob` must not clear `current` on effect cleanup (StrictMode drops a mount-started job). A mount-started job needs a `useRef` once-guard. One job-id counter lives in `maintenance/api.ts` (1,000+; import re-exports; sync has its own, from 1). Check Media has no Cancel on purpose (renames files before it rewrites notes; `crates/core/src/media/check.rs`). Tests: dispatch only after `bus.handles(action)` (lazy handler); a progress event is pushed by spying `events.progress.listen`; there are other `role=alert` nodes in the frame, so scope alert queries with `within(dialog)`. G8 refuses the word "Anki" in code comments. Worktree starts behind the dispatch base: `git checkout -b <branch> <base-sha>`.

- WIRE-P15.01b: Browser on `browserSearchPage`. `ResultPages` (pages.ts) is one search generation; selection = indices + generation, cleared on new generation; after an op the selection rides as `held` ids and is re-indexed with one unpaged search. Table fires no visible-range change in jsdom (no layout), so scroll-to-end is e2e only. SearchField commits its text on blur, so a test cannot type then focus the grid without running the search. Compound shell with `node -e` + heredoc or `cd x && just` is refused by the worktree guard; use Edit/Write and plain calls. `vi.fn<typeof commands.x>(() => ...)` types a spy without unused params.

- JOBID-EXPORT: the export dialog now uses `newJobId` from `maintenance/api.ts` (the one counter, 1,000+); `extras/logic.ts` has no id helper. Any new progress-reporting command takes its id from there, never `Math.random`/`Date.now`. A fresh worktree has no `node_modules`: `pnpm install --frozen-lockfile --offline` in `app/`. `tools/gates/run.sh --paths` takes ONE quoted string. To freeze time under userEvent use `vi.useFakeTimers({ toFake: ["Date"] })`.

- DROP-MEDIA fix round: Anki's `focusIfField` ends in `moveCaretToEnd`, so a drop goes after the content; tests of anything inserted need a non-empty, never-focused field and a selection, not only empty fields. `typedError` rethrows `Error` instances, so an IPC call can throw: catch it per file.
- DROP-MEDIA: in the app the page never gets a file `drop` event (Tauri's native handler answers every one), so a DOM `onDrop` test proves only the browser. `shell/dropped.rs` sends `files_dropped`; `features/editor/dropped.ts` finds the field (`windowPoint`: Windows physical pixels, others logical and unzoomed). `unlisten()` rejects asynchronously when a test's IPC mock is gone: return its result into the promise chain. A Base UI `Toolbar.Button` takes `tabIndex={-1}` over its roving value.
- BROWSE-WIRE-bc: what core really answers to Browse is in `crates/testkit/fixtures/browse/core_answers.json` (written and checked by `crates/core/tests/it/browse_core_answers.rs`, `UPDATE_CORE_ANSWERS=1` to regenerate); take error replies from it instead of inventing them. A row's `state` is a tint, not a fact: a flag or mark hides "suspended", so ask core with a search. Toasts live outside React: dismiss them in `afterEach`.
- DESC-CAP: patterns over imported text must be linear; time them with `expectLinear` (`app/src/test/linear.ts`, 1x against 8x) and prove a rewrite equal to the old pattern with `samples`. `/x+$/`, `/\s*\n\s*/` and `/\[([^\]]+)\]/` are quadratic. `DOMParser` copies every unclosed formatting tag into each later paragraph, so `htmlToPlainBlocks` renames those tags. The deck page shows `DESCRIPTION_LIMIT` characters. Stored HTML goes through `reopensTooMuch` (`engine/html.ts`) before any `parseFragment`; a field that fails it is one `rawBlock`. In `htmlToPlainBlocks` the tag renaming must stay the last replace.
- LAST-KEYSTROKE: text a field holds back until blur is lost by a keyboard save, because the shortcut runs in the same event with the last render's state. `NoteEditor` hosts hold `tagText` and save `withTypedTags(tags, tagText)`; Deck Options calls `commitField()` (`platform/leave.ts`) and saves through a ref to the newest controller. `useLeaveGuard({ busy, saveNow })` is for a page that saves by itself: it saves first, asks only on failure or after 5 s. Starting to listen for a close takes a round trip to the shell, and stopping leaves a gap in which a close is swallowed: `leave.ts` therefore has one listener per window, from the moment a guarded page opens (`useCloseHold`; a page whose guarded part is built anew calls it at its root). `useAutosave.saveAll` also finishes a half-typed tag; the 600 ms timer and blur use `saveNow`, which doesn't. Tests: tiptap's `focus()` lands in a requestAnimationFrame, so under fake timers it steals focus later; an open suggestion list hides the rest of the page from role queries. For a red run while the fix is being written, copy `app/` (symlink node_modules and src-tauri) to `.claude/tmp/red/app` and run there.
- OPTIONS-WINDOW-a: the frame owns `openDeckOptions` (filtered deck: `filteredDeckOptions` overlay; else the window); inside Study the Reviewer's handler still wins (S3, part g). Study learns of a raised limit through the `limitsRaised` count (never on mount). Real core answers for UI tests: `crates/core/src/scheduler/filtered/app_fixture.json`, checked by `the_app_fixture_is_cores_own_answers` (it prints the new file when stale). The end screen shows Custom Study only when nothing is due elsewhere: in tests use `studySummaryHandlers("empty")`.
- EDITOR-MARKS: engine tests for marks/plain paste/cloze edges in `engine/editor-marks.test.ts`, real keys and clipboard in `e2e/editor-marks.spec.ts` (gallery `note-editor-empty`; set and read stored HTML through the field's HTML view). TipTap's `toggleMark` compares attributes by identity: never pass it an array attribute. `view.pasteText` needs an event in jsdom (`new Event("paste") as ClipboardEvent`). Cloze markers take only the marks covering the whole range (`clozeMarks`), so tags never open or close inside a cloze. Select all is an `AllSelection` with doc-level ends: text inserted there makes a new bare run, and two bare runs join with `<br>`. To settle "what would the reference write", run its `wrap.ts` steps in Chromium with `execCommand`. Red and green of one check fit one slot: a script that swaps base and new sources, under a `flock` when two scripts share the tree.

- FRESH-SCREENS / BROWSE-WIRE-AE: Browse keeps a selection through a quiet refresh only if every card of it is seen on a loaded page (`refreshOnce`); never carry an id for a row that isn't on show. `ResultPages.adopt(order)` pins all pages to one order. The inspector reloads only when its own note or note type changed (`changedElsewhere`); tests that announce a change must really change the note. The mock's `decksAdd` refuses a name that exists. `slot.sh rust` compiles a copy in a lane: files a test writes there don't come back.
- EDITOR-PASTE: a copy a web paste would damage carries its whole slice in `data-jade-copy` (`engine/field-copy.ts`), vouched for piece by piece by the carrier ledger; `carrier-check.ts` restores it in `transformPasted` of the second run. `pasteKeeps` (paste.ts) says what a web paste keeps: a tag added to `KEEP` needs a parse rule in `schema.ts`, or ProseMirror's DOM parser drops it. A pasted block at a slice edge is open and loses its tag when it joins a line (`withEdges` closes multi-line `pre`). Marks have a `run` number that keeps identical elements of a field apart (plain format-bar tags: 0/1 against a direct neighbour only, so toggled text joins). A paste into a `pre` joins it (`openEdges` in `handlePaste`). Chromium sends copy, cut and paste to `<body>` when a field holds only a table; jsdom can't show it. In Playwright wait a frame after a caret key before pasting: the editor hears of the move late. `cat > file` without input hangs a script; there is no rsync here (tar works).
- EDITOR-PASTE round 1: `formattingLoad` (`engine/html.ts`) must never count too few open elements. Whoever changes its groups checks it against parse5 with random HTML: `BARRIERS` holds every element that is a scope of its own or text only. The browser never pastes by itself: `watchPastes` (`carrier-check.ts`) runs after ProseMirror's handlers and puts what they left in as text. The text side of a copy is `copyText` (`field-copy.ts`), not TipTap's, which drops line breaks, formulas and sounds. A copy a ProseMirror editor made (`data-pm-slice`) is read with its white space as it is; a page's is not.
- GAP-SCREENS: a control with its own copy of a setting uses `useFollowStored(read, show)` (`features/settings/api.ts`; `saving()` before each save, `saved()` after): it re-reads after any config change, an undo included, and never lets an older read land over a save. The UI prefs are one JSON value, so `setUi` reads the stored value before each write, one write after the other. The mock's `configSetBool` keeps no undo entry. The Backups list is re-read every 15 s (`LIST_EVERY_MS`): core sends no event for automatic backups. Core's text import lists first-field matches apart whatever happened to them; `textLog(log, setting)` puts them where they belong. `RenderedCard.empty` from a render without `fillEmpty` is card generation's own rule.
- SCREENS-HARDEN: a chart draws one entry per day, so a span taken from data needs a cap: Statistics uses `MAX_DAYS` (100 years) and `foldFar`/`hasFar` (`features/stats/model.ts`). The Tag Manager's tree is virtual: rows are placed absolutely, and the active and the dragged row stay drawn wherever the list is scrolled. Work for a row's menu goes in a component inside `Menu`, which renders only while it is open.
