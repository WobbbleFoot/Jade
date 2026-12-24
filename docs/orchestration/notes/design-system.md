# Notes — design-system

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Global stylesheet: `app/src/design/global.css` (imported once by main.tsx) = tailwind (source scoped to app/src) → fonts.css → tokens.css → theme.css → @layer base.
- `tokens.css` is the ONLY place for raw hex/px. Guarded by `design/no-raw-values.test.ts` (scans all of app/src: CSS files + string literals in TS/TSX; tests and ipc/ exempt). Numeric JSX props (e.g. Base UI `sideOffset={6}`) are fine; name them as constants.
- Theme state lives on `<html>` as classes: `theme-light|theme-dark`, `contrast-more`, `reduce-motion`, `reduce-transparency`, `platform-mac|win|linux`; attrs `data-accent`, `data-text-size`. Tailwind variants `dark: contrast-more: motion-reduce: motion-safe: reduce-transparency: platform-*:` follow these classes (not media queries).
- Tailwind v4 `@theme inline`, default palette/radii/shadows/fonts/text sizes reset. Utility names: colours `bg-window bg-content bg-elevated bg-grouped bg-grouped-row bg-sidebar bg-material-bar bg-material-popover bg-fill-1..3 text-label text-label-2 text-label-3 text-label-disabled border-separator ring-control-border bg-control-knob bg-accent text-accent-fg text-accent-text text-danger-text bg-danger-fill text-danger-fg …`; type `text-large-title … text-footnote text-numeral-xl`; radius `rounded-xs..xl, rounded-full`; shadows `shadow-raised shadow-popover shadow-sheet`; spacing = 4-pt (`p-1` = 4 px).
- Colour roles: hue tokens (`--system-*`, again/hard/good/easy, flags, danger/warning/success) are INDICATORS only. Text uses `*-text`; filled controls use `*-fill` + `*-on-fill`. Counts use `--count-*` (text-safe). `*-text` on `--fill-3` FAILS AA in many combos → no tinted coloured badges; use filled, outlined or plain coloured text.
- `--control-border` = boundary of unfilled controls (≥ 3:1, tested); `--control-knob` = switch thumb.
- ThemeProvider API (`app/src/design/theme`): `useAppearance()` → `{ preferences, system, resolved, setPreferences, resetPreferences }`; `useOptionalAppearance()` (null outside). Props: `storage`, `source`, `platform`, `root` (null = no DOM writes). It also renders `MotionConfig reducedMotion` (resolved pref) and `Tooltip.Provider delay=500`.
- Test helper: `design/testing.tsx` → `renderThemed(ui, { system, preferences, platform })`, `staticSystem()`.

## Motion (P10.02)
- `design/motion.ts`: `SPRINGS`, `spring.*` (Motion transitions), `crossfade`, `durationMs`, `useReducedMotion()`, `useSpring(name)`, `presence(kind, reduced)`, `springEasing()` (spring → CSS linear()).
- CSS: tokens `--spring-{snappy,smooth,gentle}-{easing,duration}` (generated; test compares whitespace-insensitively since Prettier wraps them). `.reduce-motion` → linear 150 ms. Utilities: `spring-snappy|smooth|gentle`, `crossfade` (set --tw-ease/--tw-duration so they compose with `transition-*`), `press` (scale .97 + fill-2 ::after wash; needs no other position). Default `transition-*` timing = snappy.
- Under reduce motion components must drop transforms themselves (`motion-reduce:transition-none` / `motion-reduce:scale-100`), keeping opacity.
- Tailwind v4 `translate-x-*`/`scale-*` use the `translate`/`scale` properties; `transition-transform` covers them.

## Primitives (P10.02) — props are a contract
- `design/primitives/index.ts`: Button, IconButton, Tooltip, Kbd (+ `formatShortcut`, `parseShortcut`; grammar "Mod+Shift+K", "Mod++"), Badge, CountPill (+`formatCount`), Toggle, Checkbox, RadioGroup/Radio, SegmentedControl, Spinner, `cx`, `useControllableState`.
- Class constants are exported (`BUTTON_VARIANTS`, `TOGGLE_TRACK`…) and snapshot-tested in `classes.test.tsx`; update snapshots with `vitest -u` only for intentional changes.
- Optional props are typed `?: T | undefined` (exactOptionalPropertyTypes on).
- Labels are always props (i18n is the caller's). IconButton requires `label`.
- Base UI: Checkbox/Switch/Radio render `<span role=…>` + hidden input; enclosing `<label>` works. Button: `focusableWhenDisabled` for loading. Tooltip: `Trigger render={child}`; tooltips have no aria-describedby.

## Overlays & feedback (P10.04)
- Menu.tsx (Menu, ContextMenu, MenuItem/CheckboxItem/RadioGroup/RadioItem/Group/Separator, Submenu), Popover.tsx (+PopoverClose), Dialog.tsx (Dialog, Sheet placement auto|attached|centered, Alert, DialogClose), toast-store.ts (`toast`, `createToaster`), Toast.tsx (`ToastViewport label closeLabel`), Progress.tsx (ProgressBar/Ring, value null = indeterminate), Skeleton.tsx (+`useDelayedFlag`, `SKELETON_DELAY_MS`).
- Overlay motion = CSS via Base UI `data-starting-style`/`data-ending-style`; transforms under `motion-safe:` or reset with `motion-reduce:` (invariant test in overlays.test.tsx). Toasts use Motion AnimatePresence.
- Alert ⌘⌫ uses `platform/shortcuts` parse/match (pure module). Menus display shortcuts only; binding is the bus's.
- Tokens added: `--scrim` (`bg-scrim`), `material` utility (backdrop blur), `animate-progress-slide`.
- Kbd subtle + `shortcut` joins with "+" off macOS ("Ctrl+N").
- Lint: `react-hooks/set-state-in-effect` forbids sync setState in effects → subscribe to stores and set in callbacks, or adjust state during render with a prev-value state. jsx-a11y forbids handlers on ol/div → attach DOM listeners via ref in an effect.

## Structure (P10.05)
- Sidebar.tsx (tree: `TreeNode` {id,label,icon,badge,children,section,renamable,draggable,droppable,disabled}; selection/expanded/renamingId controllable; `onMove(TreeMove)`, `canDrop`, `contextMenu(node|null)`), tree.ts (pure: flattenVisible, findPath, dropPosition, isValidMove).
- Table.tsx (`rowCount`, `getRowKey`, `getRow`→undefined = placeholder; selection Set<RowKey>; sort/columnOrder/columnWidths controlled; `onVisibleRangeChange`; row + header context menus), selection.ts (Finder rules), virtual.ts (`useVirtualRows` = TanStack-shaped seam, fixed row height measured from `--table-row-regular|compact`).
- Tabs.tsx (Base UI owns uncontrolled state; we mirror value for the Motion layoutId underline), Disclosure.tsx, EmptyState.tsx (`animate-fade-in`), SplitView.tsx (window splitter, persists `athena.split.<key>`), Toolbar.tsx (actions as data, `fitCount` overflow via RO on an inert measuring copy).
- Context menus over a composite: put Base UI ContextMenu Trigger `render={element}` and resolve the target in `onContextMenuCapture` (runs before the trigger opens).
- Drag listeners: start on row pointerdown → set state → effect adds window listeners; keep latest props in refs updated by an effect (lint forbids ref reads in render).
- Perf harness: production build via a temp `vite.config` with `rollupOptions.input` = preview.html, served by `python3 -m http.server`; CDP `Performance.getMetrics` gives script/layout/style ms.

## Inputs & forms (P10.03)
- Field.tsx (FormField label/description/error/validate/layout, Form → Base UI Form `onSubmit(values)` + `errors`, FormSection header/footer = role group, FormRow = row layout), TextField.tsx (TextField, TextArea, ClearButton, INPUT_FRAME/SIZES/CONTROL), SearchField.tsx (Base UI Autocomplete, mode none, controlled `open`), Select.tsx, Combobox.tsx (+ OPTION_DETAIL, COMBOBOX_POPUP/SCROLL shared with search), Slider.tsx, Stepper.tsx (NumberField), ColorPicker.tsx, filter.ts (foldText/matchesQuery), refs.ts (mergeRefs).
- Controls are bare; FormField wraps them (Base UI Field context gives label, describedby, aria-invalid). Field.Error: never pass `children={undefined}` (it hides Base UI's message).
- `focus-ring-within` utility (theme.css) = §7 ring on a composite whose focusable child is inside; child gets `outline-none`.
- Tailwind conflicts: `cx(A, B)` does NOT let B override A (CSS order wins). Don't bake widths/radii into shared constants; derive variants via `.replace()` (SELECT_POPUP).
- Lint: no prop/ref mutation in render or ref callbacks (use mergeRefs, name refs `*Ref`); `autoFocus` banned by jsx-a11y; `keyCode` deprecated (IME: `isComposing || key === "Process"`).
- Base UI Autocomplete fires onValueChange after compositionend too → dedupe live searches.
- Screenshots: same temp preview harness (now with ThemeProvider + memory storage).

## Charts (P10.06)
- `design/charts/` (index.ts): BarChart/Histogram/LineChart (CartesianChart.tsx; `ChartDatum {key,label,values[]}` + `SeriesDef {key,label,color}`), HeatmapCalendar (injected `today`), DonutChart (`Slice`), RetentionTable; ChartFrame (figure + summary + legend + focusable plot + live region + table), scales.ts (pure: yScale/xBand/stack/indexAtX/moveCursor/calendarCells/heatLevel), messages.ts (English defaults, `messages?: Partial<ChartMessages>`), adapters.ts (GraphsData → data), palette.ts (`ChartColor` → literal fill/stroke/bg class maps; Tailwind needs literal names).
- Tokens: `--chart-1..8`, role aliases, `--chart-heat-0..4`, `--chart-axis/grid/label/crosshair`; `chart-grow` utility (use `motion-safe:chart-grow motion-reduce:animate-fade-in`).
- `sr-only` on a `<table>` does not work (tables ignore height → page stretches). Put it on a wrapper div.
- Colour utility names drop the `bg-` prefix of the token: `--bg-grouped-row` → `bg-grouped-row`/`stroke-grouped-row`/`fill-fill-3`.

## App frame (P10.08)
- `app/src/app-frame/`: AppFrame (SplitView + Sidebar + Toolbar + `<main aria-labelledby=h1>` + CommandPalette + ToastViewport), navigation.ts (pure stack), fuzzy.ts, palette-model.ts (rankPalette, recents `athena.palette.recents`), CommandPalette (Base UI Dialog + combobox; pointer events delegated on the listbox), useActionHandlers.ts (`CommandBusContext`, `useActionHandlers(map)` = scoped handlers), windows-menu.ts (TS mirror of Rust non-mac menu; completeness test), screens.tsx (placeholders + AboutView), strings.ts (all frame labels; i18n replaces it in P15.05).
- The bus IS the action registry (MenuAction ids, actions.json titles/shortcuts, `bus.handles` = enabled). Palette lists handled actions only; frame controls toast when unhandled.
- One shortcut formatter: `shortcutText()` in design/primitives/shortcut.ts; platform's `formatShortcut(Shortcut)` → `shortcutToString` → `shortcutText`.
- Tests: wrap in `<CommandBusContext value={createCommandBus()}>` + `installKeyboardShortcuts(bus, window, {platform:"linux", nativeMenu:false})`; user-event needs `[[` for a literal `[`.
- e2e reaches About via the palette (`ControlOrMeta+K`, fill "about", Enter). Run: `PW_PORT=<free> pnpm exec playwright test`.
- G8 brand gate matches at word start (since P10.08 review).

## Insights components (P18.04)
- `design/insights/` (index.ts): KpiCard (`label value unit status delta sparkline footer help loading headingLevel`; a `role=group`, NOT a landmark: axe landmark-unique fires on repeated names), Sparkline (`values label color baseline min|zero`; reuses charts `yScale` for zero baseline), DeltaBadge (`delta unit better up|down digits`; plain coloured text + arrow + sr-only verdict), InsightsTile (`state right wrong inactive theme role gridcell|img name`), TileGrid (`label count getTile theme onOpen activeIndex columns className`), messages.ts (`InsightsMessages`, `tileName`), tile-logic.ts (pure: `tileLook`, `ratioBackground`, `columnsFor`, `moveIndex`).
- Tokens: ten `--insights-*` (right/wrong -bg/-fg per scheme incl. increased contrast, hexes derived from OKLCH; unseen/inactive/tile-size/gap shared in the first :root block). Tailwind utilities need an explicit `--color-insights-*` line in theme.css (a missing line silently renders NO fill; tests now read theme.css). `oklab.ts` = OKLab/OKLCH maths for tests (`mixOklab` mirrors color-mix in oklab).
- TileGrid: role=grid > rowgroup > rows > gridcells, roving tabindex, grid itself takes the tab stop when the active row is virtualised away; columns from ResizeObserver + probe spans measuring `--insights-tile-size/gap`; `className` REPLACES the default `h-96` (CSS order beats cx order).
- Gallery group "Insights": sections `insights-kpi`, `insights-tiles`, `insights-grid`. e2e baselines for them live in app/e2e/__screenshots__ (generated; P18.08 owns further insights e2e).
- Show-as-table fallback for the grid is the screen's job (P18.05): TileGrid takes `getTile` so the same data feeds a table.

## Gotchas
- jsdom: Base UI focus guards redirect Tab asynchronously → `await waitFor` after each `user.tab()` in trap tests. Base UI dialogs don't set aria-modal (they inert the outside).
- Motion exit animations never unmount in jsdom under fake timers → mark leaving items `inert`/`aria-hidden` (useIsPresent) and assert with role queries.
- Vitest stubs CSS imports (even `?raw`) to "". Read CSS from disk in a `// @vitest-environment node` test.
- tsconfig `types` is restricted: node APIs in tests need `/// <reference types="node" />`.
- Lightning CSS strips `/*! */` comments in the build.
- **Semantic tokens resolve on `:root`**: a nested `.theme-dark` wrapper does NOT re-map `--accent-text`, `--count-*` etc. (they're `var(--system-*)` computed at html). Real theming must be on `<html>`. Gallery panes → iframe per theme (or re-declare the mapping). `[data-accent]` on a nested element is fine (it re-declares `--accent` there).
- Vitest fake timers + user-event + Base UI tooltip hung (and a timed-out test leaves fake timers on for later tests). Use real timers with short waits.
- After `user.click(x)` focus is on x: `user.tab()` moves AWAY. Blur first (in `act`) to test Tab focus.
- `pkill -f <pattern>` kills your own shell if the pattern is in the command line. Kill by PID.
- Worktree guard sometimes rejects heredoc + cd combos: write scripts to the scratchpad and run them.
- Context value functions must be arrow properties (lint `unbound-method`).
- jsdom: no ResizeObserver (guard `typeof ResizeObserver`); stubs must call back with `[]` (floating-ui destructures entries). `dataset.x` needs `dataset["x"]` (noPropertyAccessFromIndexSignature).
- jsx-a11y: handlers + roles must be literal JSX attrs (not via spread) or it flags them; focusable `role="separator"` needs eslint-disable block (APG window splitter is interactive).
- An open Base UI context menu hides the rest from the a11y tree: query with `{ hidden: true }`.

## Gallery + visual/a11y tests (P10.07)
- Dev page `/src/features/dev-gallery/index.html` (dev server only; not a build input). Query: `theme=light|dark|light-hc|dark-hc`, `motion=reduce`, `transparency=reduce`, `section=<id>`, `compare`. Entries in `sections-*.tsx` (`GallerySection{id,title,group,covers,isolated?,render}`); `isolated` = open overlays + `frame` (only via `?section=`).
- NEW COMPONENT => add it to a section's `covers` (gallery.test fails otherwise) AND its id to `section-ids.ts` (plain list the e2e imports; test keeps it equal to the registry), then `PW_PORT=<free> pnpm exec playwright test --grep @visual --update-snapshots` and look at the new PNGs.
- Baselines: `app/e2e/__screenshots__/gallery.visual.spec.ts/<id>-<theme>.png`, 1280×800, animations disabled, maxDiffPixelRatio 0.002. Linux only.
- axe: tags WCAG 2.0–2.2 A/AA + best-practice; `region` disabled, `[data-base-ui-focus-guard]` excluded (gallery-helpers.ts). Until `@axe-core/playwright` is installed, a stand-in can inject `node_modules/.pnpm/axe-core@4.14.1/node_modules/axe-core/axe.min.js` via `page.addScriptTag` (don't commit it).
- e2e is typechecked with tsconfig.node (no DOM lib): `page.evaluate("…string…")` for DOM globals.
- Lessons from axe: `invisible` drops text from the a11y tree (use `opacity-0`); a bare `has-disabled:` on a frame matches disabled child buttons (Stepper at min); grids may only own rows; coloured count numerals fail 4.5:1 on fill-2 selected rows (sidebar uses neutral pills, as documented).

## Screenshots
- Use the gallery: `?section=<id>&theme=…` on a Vite dev server, or copy from `app/e2e/__screenshots__`.

## Ideas for later steps
- P15.04: live announcement of inline errors; Combobox chevron gets the field's label. P15.06: Lucide strokes are 2 px (spec 1.5).
- Later: Playwright 200k-table scroll benchmark + real-browser DnD test (not done in P10.07).
- Sidebar follow-ups: DnD auto-scroll + hover auto-expand; windowing for huge tag trees.
- P15.04: indicator dots 3:1 (yellow/orange on light fail); off-switch ring looks heavy in light mode, so revisit for polish (P15.06).
- Acknowledgements screen should show the OFL notices from `design/fonts/*.txt`.
- P15.06: Kbd subtle spacing off mac looks loose ("Ctrl+ Alt+ D").
- Frame follow-ups: bus change event → grey out unhandled menu/toolbar items; Windows Alt-key menu access; real-window smoke of overlay title bar.

## FIX-DS-1
- Base UI Field labels *every* control inside it (each Radio.Root too) via aria-labelledby; children that must keep their own name set aria-labelledby to their own text span. Explicit aria-label loses to inherited labelledby unless you pass `aria-labelledby: undefined`.
- Playwright on a loaded box: use `--workers=1`. Verify regenerated PNGs by eye (a stale light baseline once passed).
## DS-2
- Screenshot gate: Playwright per-pixel threshold default 0.2 hid light-theme changes; config now threshold 0.02 (noise: 0 px except overlay sections <=1455). Guard test "the screenshot gate itself" must keep failing as expected.
- Charts: onActivate on CartesianChart/ChartFrame; MARGINS.bottom 26, X_LABEL_PAD 10.
## DS-3
- TagInput primitive (no magnifier): Space/Enter/comma/blur commit, case-insensitive dedupe, IME-safe. Gallery `tag-input`.
- Evidence logs now go under docs/orchestration/reports/assets/<step>/ (target/ gets cleaned).
## Themes (P14.03)
- Built-ins `graphite`, `paper` in tokens.css as `[data-theme="x"].theme-light|dark`, placed BEFORE contrast-more (same specificity, order wins). tokens.test runs every contrast check × BUILT_IN_THEME_IDS. Theme light surfaces must not be darker than stock or `*-text` fails AA.
- User themes: `design/theme/themes.ts` (parseTheme/serializeTheme/themeCss/themeContrastWarnings, storage `athena.themes.v1`); ThemeProvider injects `<style id="jade-user-theme">` with `.theme-x:where([data-theme=id])`. Context: userThemes, activeUserTheme, cardCss, importTheme, exportTheme, removeTheme. Preference `theme`.
- Gallery `?palette=graphite|paper`. Screenshot script pattern: node script copied into app/ (needs @playwright/test resolution), vite on a free port; first load is slow (dep optimisation) — warm up first.
## FRAME-WIRE-1
- Screens load via import.meta.glob + lazy in app-frame/screens.tsx (missing file => placeholder). Frame tests pass screens={} so feature IPC never runs in them.
- About is not a screen (A-Q8); openStats routes in-frame (A-Q24); palette "Open Browse in New Window" dispatches openBrowse.

## FRAME-WIRE-2
- About = `app-frame/AboutWindow.tsx` (`AboutView` pure + `embedded` for the gallery; `AboutWindow` loads). Strings in `STRINGS.about`.
- Playwright: visual specs need `PW_VISUAL=1` (grepInvert otherwise); `-g about` plus `--grep @visual` together match nothing.
- `pgrep -f <name>` in a wait loop matches the loop's own shell and never ends. Use `ps -eo args | grep "[n]ame"`.
- Windows menu completeness test excludes openStats (A-Q24).

## FRAME-WIRE-3
- Feature galleries register via eager glob in dev-gallery/feature-sections.ts; ids in `FEATURE_GALLERIES` (section-ids.ts). Update when a feature changes its entries; e2e helper filters by file existence.
- Frame handlers for openNoteTypes/openSettings/import/export/openCardInfo are registered only if the screen/overlay exists in the registry.
- Guard rejects multi-line heredoc + git combos: write python scripts to scratchpad and run them.
## P15.04a
- a11y specs live in app/e2e/a11y (helpers: openApp seeds athena.appearance.v1; goTo uses the palette). Run with --workers=2 and a free PW_PORT; A11Y_SHOTS=<dir> writes screenshots.
- Never put outline-none on a focusable element: it removes the global :focus-visible ring (Tabs, Disclosure and TAB_PANEL had it). SplitView and Table draw their own focus by design.
- Mock app has no onboarding, Add or Deck options mounted; test those on gallery sections (onboarding is now one).
- Known gaps: F1 sideways scroll at 200 percent on Settings and Note Types (SIDEWAYS_AT_200 in reflow.spec.ts). P15.04b walkthrough doc still to write.
## A11Y-FOLLOWUPS
- Lint: `jade/no-bare-outline-none` (app/eslint-rules/focus-ring.js + .d.ts, test src/design/focus-ring-rule.test.ts). `outline-none`/`outline-0` needs `focus-visible:` in the same string, else an `eslint-disable-next-line jade/no-bare-outline-none -- <why>` (popup surfaces, roving items, framed inputs).
- Sidebar: `useNarrowWindow` (matchMedia max-width 699px). Narrow = a peek (`narrowOpen`, not saved, closes after a choice); `savedCollapsed` is the wide-window choice. `SIDEWAYS_AT_200` is now empty (kept as the mechanism).
- Study route: `study()` in AppFrame resolves the viewed deck (or curDeck) to its full name via `commands.decksGet`, then `go("study", name)`; no deck known => immediate `go("study")`.
- Menu "Enter doesn't open": not reproducible (also with MenuPopup delayed); specs in e2e/a11y/menu-keyboard.spec.ts need a Windows userAgent to show the button.
- Heredocs with python in the Bash tool are blocked in worktrees at times; use Edit/Write.
## IO-MAC-SPACE
- Command palette: the popup keeps its input mounted and focused during the fade-out, so keys pressed right after choosing an item are typed into it (reviewer ignores editable targets). `run` now blurs focus inside the popup. Red test: stretch `[data-command-palette]` transition to 4s via addStyleTag, press Space.
- CPU throttling (CDP) does not reproduce timing races where polls outlast the window; stretch the specific transition instead. `pkill -f` on a pattern in your own command kills your shell (again).
- Quick gate paths are comma separated: `--paths app/src,app/e2e`.
## PALETTE-OPENER / FOCUS-COLD-START
- Lazy triggers (tooltip, menu, dialog chunks) are REBUILT when their code arrives. Anything that remembers an element across a modal (Base UI's own return-focus, the palette's opener) holds a dead node if the swap lands while the modal is open: focus falls to <body>. Fix: `rememberFocus()` (lazy-popup.ts) + `useOpenerMemory()` (opener-memory.tsx) feed Base UI's `finalFocus` on Dialog, Sheet, Alert and the palette.
- Each lazy trigger now marks its element with its own attribute `data-lazy-popup-<id>`; before, a Menu button inside a Tooltip shared one attribute and the loser of the overwrite could not restore focus on its swap. Use `useLazyTrigger(...).key` for the id.
- Red loops: hold the chunk with `page.route(/TooltipPopup/, ...)` and release it while the palette / sheet is open. Poll `window.__x.isConnected` to know the swap happened. Under CI-style load the natural flake is rare (0/24 under 8 workers locally), so deterministic holding is the loop.
- Tooling: worktree has no node_modules; `pnpm -C app install --frozen-lockfile --offline` works. Compound commands (heredocs, `mkdir && ...`) get refused: use Write/Edit.
## AXE-HEAVY (axe cost on tile grids)
- Time was NOT the DOM: in-page `axe.run` on 560 tiles is 0.5-0.8 s. The cost was AxeBuilder's default partial-results mode (`runPartial` per frame + `finishRun` in a second page), which carries every rule result for every node, passes included. `gallery.a11y.spec.ts` now uses `.setLegacyMode(true).options({ resultTypes: ["violations"] })`: same rules, same elements, same violations (seeded control incl. iframe). Any new axe spec on a big page should do the same.
- A lighter `InsightsTile` (fill painted on the tile, no fill span) was measured and gained nothing in-page; reverted. Don't retry.
- Unit pin: `insights.test.tsx` "pins the DOM size for 50,000 cards" (22 rows x 10 columns in jsdom).
- Measuring: scratch Playwright spec timing `analyze()`, plus a node worker_threads busy-loop script for CPU load (`yes`/`pkill` are awkward in the guarded shell). Other agents' load on this host was 8-20 during runs; compare before/after in the same session.

## P18.06
- Insights nav: ScreenId `insights` after stats; `INSIGHTS_ENABLED` constant in app-frame/insights-enabled.ts is the one line P18.11 changes; AppFrame prop `insightsEnabled` overrides it (tests). Off: no sidebar/palette entry, `go("insights")` ignored, an insights route shows Today.
- InsightsScreen owns its h1 (in SCREENS_WITH_OWN_H1). Stats has no Go-menu entry/shortcut, so Insights has none either.
- A fresh worktree has no node_modules: `pnpm install --offline --frozen-lockfile` in app/ takes about 1 s. Heredocs are refused by the tool in worktrees: use Write for scripts.
## PREACT-FOCUS
- Preact runs passive effects (`useEffect`) after the next frame (rAF, 100 ms fallback timer); React runs them before it handles the next discrete event. Base UI starts listening for Escape and moves focus into a popup in passive effects, so "the sheet is visible" is NOT "the sheet is usable" under Preact: an Escape sent right after `toBeVisible()` can be lost. Synchronise on focus inside the popup (same effect flush), not on visibility.
- Deterministic loop: `palette-opener.spec.ts` case "(late frames)" wraps `requestAnimationFrame` with +1000 ms in an init script, so Preact falls back to its 100 ms timer. React is unaffected by the stub.
- Running React locally: delete lines 78-84 (the `react*` aliases) of `vite.config.ts`, run, then `git checkout app/vite.config.ts`. Never commit that.
- App code had no ordering dependence on this path: the palette's `ranRef` reset (passive effect) cannot race a run, because the run needs focus in the input and Base UI moves it in the same effect flush.
- Palette type-ahead (PREACT-FOCUS r1): `app-frame/type-ahead.ts` is armed by the shortcut action and drained by `PaletteBody` (layout effect + input onFocus). Never disarm in an effect cleanup (StrictMode). For other overlays, tests wait for focus inside before keys (`toHaveValue` after typing, focus-inside before Escape).

## RTL-DS
- Charts in RTL: the plot `<svg>` in `ChartFrame` carries `direction: ltr` (CSS; the `dir` attribute is not applied on svg) (axes, bars, heatmap cells, SVG `text-anchor`, and the tooltip anchor in plot pixels stay physical); legend, title, summary, data table, tooltip rows and the heatmap scale (Less/More) mirror. Same for the donut (a circle has no time axis; its centre label is unchanged). Reading order of the table: `text-start`/`text-end`.
- User text (deck/tag names, palette titles, suggestion labels) goes in `<bdi>`. Pinned by `design/rtl-isolation.test.tsx` (jsdom cannot lay out text, so it checks the isolation, and `e2e/i18n` checks the layout).
- `settled(page)` in `e2e/i18n/helpers.ts` replaces fixed pauses: fonts ready, no finite animation running, text and width unchanged across two reads.
- `layoutProblems` (a11y/reflow) and `layout` (i18n) are different checks (overlaps and any clipped text vs bracketed catalogue messages); not merged.

## P18.08a
- Insights e2e: seeded typical data already has last-wrong < ever-wrong (Biology 2 vs 4), so no stats.ts card needed; the test asserts the inequality first.
- Record IPC calls in the mock app: pre-define `window.__TAURI_INTERNALS__` with an accessor for `invoke` in an init script; mockIPC assigns onto it.
- Settings > Appearance tab holds the Insights section. `@visual` tests need PW_VISUAL=1; use `--update-snapshots=none` to avoid writing baselines.
- `document.getAnimations()` keyframe property names are a timing-free way to assert "nothing moves" under Reduce Motion; keep a control with the class removed.
- Heredocs with `&&` chains are refused in worktrees: use Edit/Write.

## P18.08b
- AxeBuilder legacy mode: call `.options({resultTypes})` BEFORE `withTags/disableRules` (options() replaces the object, `region` returns otherwise). Legacy cannot see the sandboxed card iframe: Card level uses default mode.
- Insights levels have no plot svg yet; chart direction is asserted on Statistics. Statistics `chart-bar` `<g>` is hidden to Playwright: wait on x-axis `text[text-anchor=middle]`.
- Measure title start side with a Range on the text (the heading is a full-width block).
- The gallery does not load i18n; RTL visual entries set `document.documentElement.dir` by hand.
- A failed `@visual` run with no baseline writes the PNG into `e2e/__screenshots__/` as well: delete it.
- `tools/gates/run.sh --paths` takes a comma-separated list.
- Dashboard deck-name buttons are not in `<bdi>` (pinned, finding 1 in the report).
## SIDEBAR-NARROW-RACE (R22)
- `[data-app-frame]` carries `data-narrow="true|false"`, the media state the frame has COMMITTED. It is a test contract: specs that resize the viewport wait on it (web-first) instead of a matchMedia/rAF probe, because "viewport resized" is not "the app has seen it". Keep it through the AW steps.
- A peek (narrow sidebar opened by toggle) looks the same as the wide sidebar, so `today` visibility cannot tell them apart; narrowing again before the app saw the wide window is no change and the peek rightly stays open.
- Linux Chromium never reproduced it (old test and a no-wait back-to-back both 30/30 at 4x, 10x, 20x CDP CPU throttle). Do not claim a measured before/after; macOS CI is the evidence.
- CDP throttling at 20x makes the whole page slow: 4 workers on a loaded host gave 30 s timeouts on every variant. Use 3 workers and `--timeout=120000`, and never wrap playwright in `timeout N` (it kills the vite webServer, the rest fail ERR_CONNECTION_REFUSED). 90 tests at 20x take about 24 min.
- Waiting in the shell: `pgrep -f <pattern>` matches your own polling command; poll a log file for the result line instead. Run long Playwright jobs in the background with output to the scratchpad.
## INSIGHTS-NAV-WAIT (R30)
- Cause: the first visit to a lazy screen loads its chunk (Insights: about 190 modules) through the dev server inside the 5 s default `expect` window. The click landed; the screen was still "Loading...". Not a lost click, not `useLazyTrigger`.
- `openInsightsDashboard(page, { name? })` is the one click-and-wait (3 stages: click, `aria-selected`, h1 + treegrid). A failure now names its stage. No retry loop: the click is never repeated. ar-XB passes `{ name: /Insights/ }` (the pseudo-localised h1 matches it).
- `e2e/global-setup.ts` now also walks Insights > Biology > card map > a card (frame drawn). Add a screen there only when its first visit shows up in a trace.
- Measured on Linux (2 cores, workers=4, 30 fresh servers each): the failure does not reproduce (0/30 red before and after). Cold click-to-h1 median 2.9 s before, 2.5 s after: the warm-up removes only the server's transform time; the browser still fetches the module waterfall on a fresh context. Do not read the 0.4 s as a precise gain. Worst cold run stayed near 4.1 s, so the margin under 5 s is thin on a slow machine.
- Mechanism check recipe (throwaway): `page.route("**/InsightsRoute.tsx*", hold 6 s)`, a capture-phase click listener that `stopImmediatePropagation()`s for the click-swallowed case.
- Timing probe recipe: a throwaway spec clicks Insights, times click-to-h1 with a 120 s timeout, goes to Decks and back for the warm number; run it next to the real spec so the load is the same.
- Tooling: `until grep ... ; do sleep` loops over 180 s get moved to the background; use `timeout 170 bash -c '...'` per call.
## GALLERY-AXE-FAST
- Walker: worker-scoped fixture owns its page (`browser.newContext`), so the test's `page` and `trace` do not apply; a failure discards the worker and the fixture with it.
- Settle wait must be state-based and deeper than 2 frames: effect -> rAF -> setState -> transition start is 4+ frames (toast). Use 3 quiet frames (MutationObserver + finite running animations).
- `frame` shows `main "Today"` before its h1: wait for the heading too.
- e2e (tsconfig.node, no jsx) must not import app modules that reach .tsx, not even type-only. Restate small types.
- ESLint wants dot notation for `process.env.X`.
- Heredocs and `git -C ..` are refused; compound `&&` chains with playwright get refused sometimes. Use Write plus a scratchpad python script.
- No SendMessage tool in this sub-agent: cannot ask the master for a quiet slot; hand back with the proofs pending.
- Scratch old-spec copy for the equivalence diff: `git show 5fce5f4:app/e2e/gallery.a11y.spec.ts > app/e2e/zz-old-axe.spec.ts` (never commit).
- Proofs ran in the quiet slot: wall 602 s -> 151 s at 2 workers, median 2.7 s -> 0.52 s; 0 diffs in 399; planted violation (badge) gives the same 3 failures old and new; isolation via workerIndex in the JSON reporter (--reporter=json, grep workerIndex). The Step 0 command is the plain playwright run at --workers=2; an.py/fails.py scratch scripts parse the JSON.
## E2E-NO-TIMEOUTS
- `waitUntilSettled` is exported from `e2e/gallery-helpers.ts`; use it after any state wait, never a timeout. Self-test: `e2e/wait-until-settled.spec.ts` (red against a `return` stub: tests 1 and 3).
- Contract: every routed screen has a visible h1 inside its main landmark (`goTo` asserts it). A toolbar or visually hidden h1 is fine; AW must keep it.
- `data-narrow` on `[data-app-frame]` and html computed font-size 20px at 125 % are what reflow waits on.
- Browse has no aria-busy; keyboard flow waits on the status line "shown" + the grid + settle.
- Palette Escape test uses an init-script `__rafPending` counter plus a probe rAF.
- Visual proof: 3 normal runs 0 diffs; 6x run had 6 gallery-ready 5 s timeouts (not diffs), pass at workers=1. Mutation of CommandPalette.tsx:117 is not caught by the Escape test (old or new): open item. No throttle hook in e2e; a temporary CDP one in openSection works.
## WARMUP-SCREENS
- Setup (2026-11-30): worktree agent-a0585f95298c30285 at d67e4c3, branch agent/design-system/WARMUP-SCREENS created; `pnpm install --offline --frozen-lockfile` in app/ took 0.5 s (store warm). Playwright browsers present (chromium-1255).
- Order: setup, PARTIAL for the Phase A quiet slot, Phase A, PARTIAL with H1-H4 verdicts, then the fix after the master replies. H2 rule is fixed: CI-like proxy (nice -n 19 taskset -c 0,1, workers=4), longest fresh-context time to [data-gallery-ready]; under 2.5 s accept, else galleryWalker with focus-equivalence proofs.
- Every Playwright process gets its own PW_PORT and --output dir; never --update-snapshots.
- Phase A (06:07-06:23Z): H1 server cold compile ~nil (after global-setup 5 modules, ~140 ms total, 67 tests); H2 confirmed (eager gallery graph: 494 script requests, 4.7-5 s long tasks at 6x, one navigation, time to [data-gallery-ready] 8.9-9.4 s at 6x, 2.3-2.7 s even for `toggle` unthrottled); H3 no (1 navigation each); H4 no (load 9 -> 2 while time stayed 9.1 s). CI-like proxy max 12.0 s (132 sections) / 10.3 s (deck-options x10) so the pre-registered rule says (i). Palette: GIVE_UP_MS 2000 -> 0/5 pass at 6x, 10000 -> 5/5 pass; reverted.
- Recipe: a throwaway wrapper config in app/ (DEBUG=vite:transform DEBUG_COLORS=no, else no ISO timestamps; `exec sh -c '...' > log`) + a globalSetup wrapper that writes start/end ISO to a mark file; compare log timestamps. Transform lines logged within ~10 ms after the mark belong to global-setup (boundary artefact). performance.getEntriesByType("resource") is empty in the gallery (do not rely on it). Scratch copies in the scratchpad `wa/tools/`.
- Heredocs and compound `git ... &&` chains refused again: use Write/Edit, run git as its own call.
- Build (2026-11-30): commits bcee9fb (import-all in global-setup + lazy-modules.ts 39 lines + spec, red first against [] and an Insights-only stub) and 3357487 (keyboard "deck options" x3 on galleryWalker, gallery-focus.spec.ts, gallery-ready-ms annotation in openSection's fresh path only, pushed right after the ready wait, no new await).
- Focus equivalence: green with the current resetGallery AND green with `blur()` removed (the unmount already resets the sequential-focus starting point, tried "focus on last control" and "click on text" leftovers, 3 themes). So no resetGallery fix; the spec stays as a guard. Not forced red.
- Import-all failure proof: planting a throw in WindowPlaceholder.tsx only when location.pathname === "/" makes global-setup fail with "/src/app-frame/WindowPlaceholder.tsx: Error: planted warmup failure". A throw in a module the gallery also loads (SettingsWindow) fails earlier, at the gallery wait (120 s). Plants reverted.
- Heredoc into `python3 -I -` works; `git show A:path > file` combined with other commands is refused, run it as its own call. `git diff --stat` chained after other commands is refused too.
- Proofs (06:36-07:05Z): transform count after global-setup 5 -> 0 (target specs, proxy, full suite); global-setup 13.81 s -> 15.12 s (+1.3 s, 3 runs each); proxy 67/67 both arms (wall 176 s both); full suite 1081 expected / 0 unexpected, 0 screenshot diffs, gallery.a11y 402/402; mutation (focus a middle control on the reused arm) turns gallery-focus 6/6 red.
- goto-to-ready (the gallery-ready-ms annotation) includes page.goto; the failing 5 s expect starts after the load event. Over 434 fresh loads at workers=2 on 8 cores: median 1583 ms, max 2482 ms.
- A `test.fail()` test reports status "failed" in the JSON reporter but counts as expected; read stats.unexpected, not per-result status.
- Proof recipe: scratch wrapper config (PA_GS=old|new picks the global-setup, DEBUG=vite:transform DEBUG_COLORS=no, mark file with start/end ISO) + python parsers in the scratchpad wa/ dir; `rm -rf node_modules/.vite` before each timed arm.

## PALETTE-ESC-TEST
- Setup (2026-11-30): worktree was at aa624ca; branch agent/design-system/PALETTE-ESC-TEST created from main 2ed76cc (fast-forward, plan file only exists there).
- Build: `app/src/app-frame/command-palette-type-ahead.test.tsx` (2 tests, jsdom, no timers, real buffer + real CommandPalette via renderThemed, `recentsStorage={null}`). Test C (onFocus drain, line 234) skipped: focus timing under Base UI's Dialog is not deterministic without timers.
- Red proofs: line 117 deleted -> A red ("expected vi.fn() to be called 1 times, but got 0 times"), B green; lines 113-116 deleted -> B red (input value empty), A green. Restored both, green.
- E2E evidence (09:35:59Z, Chromium, workers=1, line 117 deleted): palette-type-ahead.spec.ts 4/4 PASS. So the Escape spec (:58) is vacuous. Diagnosis (probable, not confirmed): rAF is delayed 1 s per frame, the palette needs several chained frames after the lazy chunk, so the probe frame resolves before the palette mounts and `toHaveCount(0)` passes before the bug can show.
- Quick gate: G0, G1, G8 PASS.

## PALETTE-E2E-VACUOUS
- Setup (2026-11-30): worktree agent-ae7fbefa4ed539f4a at f8abb75 (no fast-forward needed), branch agent/design-system/PALETTE-E2E-VACUOUS; `pnpm install --offline --frozen-lockfile` in app/ 1.6 s. Own port 14871, `--output` under `.claude/tmp/PALETTE-E2E-VACUOUS/out`.
- Only `app/e2e/a11y/palette-type-ahead.spec.ts` `:58` test changed. Mutations were applied with Edit and reverted with `git checkout -- <file>`; `git diff app/src` shown before every run.
- Surprise (deviation from the plan, logged): a bubble-phase Escape counter on `window` is vacuous here. With `armTypeAhead()` skipped the counter still read 0, because Base UI's floating root (FloatingRootStore, a stopPropagation on the React synthetic Escape; found by wrapping Event.prototype.stopPropagation in a scratch spec) swallows the Escape on the focused Add button before it reaches window. The 2nd Escape did count (escapes 1), so the listener works. Fix: the counter is a capture listener on `document.documentElement`, added after load (no <html> in an init script). It sits just below the type-ahead's document capture listener, so it counts exactly the Escapes the buffer did not take. With the arm skipped it now reads 1 (fails at the early state assertion).
- Marker guard proof used a second mutation (the commandPalette action no longer opens: delete `setPaletteOpen((open) => !open)`): the `expect.poll(marker)` fails, received false.
- `page.on("console")` + `console.log("SCRATCH-...")` inside page.evaluate is the quick way to see what a key event passes through; the scratch spec was deleted.
- Contention (nice 19, taskset 0,1, workers=4, x20, 10:43-10:46Z): 39/40; the one failure is `type-ahead.ts` GIVE_UP_MS (2000 ms): the palette mounted 2.67 s after the shortcut (trace: Mod+K, release 200 ms later, marker only after 2.5 s), the buffer had expired, the buffered Escape was lost. Read trace timings with `unzip` into a fresh dir and python over `test.trace` (`before` rows, `startTime`) - the actions are in test.trace, not 0-trace.trace.
- Long (>2 min) runs get moved to the background by the tool; start them with run_in_background and read the file after the notification.

## PALETTE-GIVEUP
- Build (2026-11-30): GIVE_UP_MS 2000 -> 5000 plus comment (backstop for the palette code loading, ~1.9x worst mount 2.67 s; keys dropped, not given back). 3 new fake-timer tests (4.9 s claim, 5 s unclaimed, re-arm), existing test 2500 -> 5000 with title "stops recording when nothing claims the buffer" (master-approved). Red at 2000: 2 failed (4.9 s claim, re-arm); the 5 s test and the changed test pin the upper bound and pass at both. The :58 contention re-run is at BATCH-18 merge.

## I18N-LANGS-a4
- Build (2026-11-30): charts mirror from the document direction. direction.ts (isRtl, mirrorX, useRtl); geometry laid out LTR then mirrored; `useChartCursor` negates the horizontal step in RTL; the svg no longer forces direction:ltr (Chromium: text-anchor end follows direction, checked by measurement). Private number-format helper in charts/messages.ts taken by a3. Four e2e tests re-pinned, LTR controls added. Baselines to move: insights-dashboard-rtl-light, insights-deck-rtl-light (apple-designer regenerates).
- Worktrees have no node_modules: `pnpm -C app install --frozen-lockfile --offline` (1 s). Python heredocs in compound commands are refused by the worktree guard: use Edit/Write. `ar` has no catalogue yet (dir stays ltr); screenshots use ar-XB.
- Review round 1 (2026-11-30): only time-axis charts mirror: opt-in prop `timeAxis` (CartesianChart family, Sparkline; the heatmap is always one); `useMirror(timeAxis)` is the one source for geometry, svg `direction` and the cursor keys. Text: `unicode-bidi: plaintext` attribute on every svg `<text>` (BIDI_TEXT), `<bdi>` in the tooltip. Formatters: system tag kept when language and script match the app's, `Intl.Locale(tag,{numberingSystem:'latn'})`, pseudo-locales (-X?) format as en. Sidebar type-ahead takes `<html lang>` (primitives never import i18n; master's rule). Judgement calls for the master: hour-of-day chart is not mirrored; CardInfo's LineChart (review history of one card) needs `timeAxis` but sits outside the granted folders. Chromium only: WebKit not checked.
- Review round 2 (2026-11-30, re-dispatched after the first round-2 agent died; branch I18N-LANGS-a4-r2b from the master's WIP commit 1f9d6b3f). The WIP was read in full and kept: it was right. `formatTag`: pseudo-locale early return, then system tag while the app language is the English source, else app language (system tag still wins when it is the same language and script). System locale is `new Intl.DateTimeFormat().resolvedOptions().locale` (resolved once; `resetFormatCache` test hook). Labels: `isolate()` wraps in FSI..PDI and `bidiText()` adds `unicode-bidi` only when the plot is mirrored; the donut lost `BIDI_TEXT` (not mirrored, so untouched, identical to before a4). Sidebar: inline guard (`Intl.getCanonicalLocales`) at the two call sites, no helper. Fixed in tests: the `system()` helper stacked spies when called twice (RangeError, stack overflow), so it restores first. Heredocs are refused again in the worktree; use Edit.

## LIST-CLICKS
- Build (2026-12-23): findings 59, 62, 63, 64. A click-suppress flag after a drag must be cleared on the next press (and on Enter/Space for a real `<button>`): when a drag ends on another element neither one gets a click.
- `useVirtualRows` listens to the element its `scrollRef` holds at mount: never unmount that element while the hook lives.
- `SearchField`: text that differs from the field's own last text came from the owner; it resets the last query sent and cancels a pending one. So an owner that rewrites typed text in `onValueChange` must run its own search.
- Browse's sidebar selection is derived (row + its own search === the field's text), not kept by the Sidebar. A combined search (Alt/Ctrl-click) selects no row, or the next plain click on that row is dropped.
- Red/green under a shared queue: keep the unfixed and the fixed files in `.claude/tmp/{orig,fix}` and let one script swap them inside one slot (with a lock between the vitest and the Playwright script). WebKit for one spec: a scratch config in `.claude/tmp` that spreads the repo's config.
- Mock: `is:suspended` matches nothing and `__50k__` gives 50 000 cards; wait for the count before the next click, or the 150 ms search delay races it.

## DIGITS
- Every `Intl` number/date formatter and `toLocaleString` takes `formatLocale()` (`i18n/numbers.ts`), `wordLocale()` for words; Base UI number controls get `locale={formatLocale(locale)}`. `i18n/numbers.test.tsx` fails otherwise.
- Any new typed number goes through `westernDigits()` before parsing or storing.
- Base UI's NumberField refuses Bengali digits at keydown, change and paste. The Stepper skips Base UI's keydown handler for local digits (`preventBaseUIHandler`), hands its paste handler converted text, and rewrites the input in `onChange`, which runs before Base UI's; never while an input method composes (held in state, converted at `compositionend`).
- Search text stored in the collection goes to Anki through `search_for_anki`.
- The session scratchpad is shared between agents: use your own subfolder.
