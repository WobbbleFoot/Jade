# Phase 09 — Tauri shell & IPC · Phase 10 — Design system

**Outcome:** a secure, multi-window Tauri app exposing the core through typed commands, and a complete Apple-grade component library with a gallery — before any real screen is built.

---

## Phase 09 — Tauri shell & IPC

### P09.01 — Profiles and collection lifecycle
**Read:** ADR-0007, ADR-0008.
**Do:** Profiles in the OS app-data dir (`profiles/<name>/collection.db` + media); `profiles.json` (last used). Open on launch (create "User 1" on first run), close on quit with backup; `Mutex<Option<Collection>>` in Tauri state; single-instance plugin focuses the existing window and forwards file-open args; a lock file prevents two processes opening one collection. `AppError` serialisation for the frontend.
**Done when:** launching twice focuses the first window; profile create/rename/switch works from a temporary dev UI.
**Commit:** `feat(app): profiles and collection lifecycle (P09.01)`

### P09.02 — Command layer and query hooks
**Read:** ARCHITECTURE §5; ADR-0003.
**Do:** Commands for everything built so far (collection, decks, presets, notetypes, notes, cards, scheduler/session, search/browser, stats, media, import/export, config, undo). Each wraps core in `spawn_blocking`, returns `Result<T, AppError>`; mutations return `OpOutput` and **also** emit an `op_changes` event (so other windows refresh). Frontend: `app/src/ipc/queries.ts` with TanStack Query hooks per read command and a single `invalidateFor(changes: OpChanges)` map; a `useMutationOp` helper that applies invalidation and surfaces undo toasts.
**Tests:** Rust command tests with a temp collection; Vitest for the invalidation map.
**Commit:** `feat(ipc): typed command layer and query hooks (P09.02)`

### P09.03 — Background jobs
**Do:** Job registry: `start_job(kind, params) -> job_id`, `progress` events `{job_id, label, current, total}`, `cancel_job(job_id)` (cooperative cancellation tokens in core), completion/failure events. Used by import/export, optimise, check DB, check media, recompute memory states, sync.
**Tests:** cancellation leaves the collection unchanged (transaction rolled back).
**Commit:** `feat(app): background jobs with progress and cancel (P09.03)`

### P09.04 — Secure custom protocols
**Read:** ADR-0006.
**Do:** `athena-media://localhost/<file>` serving only from the active media folder (percent-decoding, NFC, traversal rejection, MIME sniffing, HTTP Range for audio/video, cache headers). `athena-card://localhost/frame.html` serving the card-frame bundle with CSP: `default-src 'none'; img-src athena-media: data: blob:; media-src athena-media: blob:; font-src athena-media: data:; style-src 'unsafe-inline' athena-media:; script-src 'unsafe-inline' 'unsafe-eval' athena-card: athena-media:; connect-src 'none'; frame-src 'none'`. App window CSP without `unsafe-eval`. Tauri capabilities: least privilege per window.
- Gotchas: on Windows/Android, WebView2 exposes custom schemes as `http://athena-media.localhost/…` rather than `athena-media://localhost/…` — generate URLs and CSP source lists from one helper that knows both forms. The sandboxed frame has an opaque (`null`) origin, so the media protocol must send `Access-Control-Allow-Origin: *` or web fonts referenced by card CSS won't load.
**Tests:** traversal (`..%2f`, absolute, UNC) → 404; Range requests; CSP header present.
**Commit:** `feat(app): secure media and card protocols (P09.04)`

### P09.05 — Menus, shortcuts and windows
**Read:** DESIGN_SYSTEM §4, §6.
**Do:** Native menu bar (macOS full App/File/Edit/View/Go/Study/Window/Help; Linux/Windows equivalent) dispatching typed `menu_action` events to a frontend command bus; accelerators from one shortcut table with a `Mod` abstraction. Window manager: main, Add, Browse, Note Types, Settings, Card Info, Deck Options, Stats — open-or-focus semantics; per-window state persistence (window-state plugin). macOS: overlay title bar + traffic-light inset; vibrancy via `window-vibrancy` (sidebar material); Windows 11: Mica; Linux: opaque.
**Done when:** every menu item reaches the frontend bus; windows restore size/position.
**Commit:** `feat(app): menus, shortcuts, windows (P09.05)`

### P09.06 — File associations, drag & drop, deep links
**Do:** Associate `.apkg`, `.colpkg` (and `.athenaplugin` later); opening a file routes to the Import sheet; drag & drop files onto any window → import; `athena://` deep links (`athena://study/<deck>`, `athena://import?url=` disabled by default for security).
**Commit:** `feat(app): file associations and drag-and-drop (P09.06)`

### P09.07 — Day rollover and periodic tasks
**Do:** A timer that emits `day_rolled_over` at `next_day_at` (and on resume from sleep / clock change), triggering unbury, counter reset and queue rebuild; periodic backup scheduling; idle detection for optional background sync.
**Tests:** simulated clock crossing rollover triggers exactly one event.
**Commit:** `feat(app): rollover watcher and periodic tasks (P09.07)`

---

## Phase 10 — Design system (build it all before screens)

### P10.01 — Tokens and theming
**Read:** DESIGN_SYSTEM §2.1–2.4.
**Do:** `tokens.css` with every token for light, dark and increased-contrast; Tailwind v4 theme mapped to variables (colors, radius, shadows, spacing, font sizes as text styles); `ThemeProvider` (System/Light/Dark from Tauri theme + `prefers-color-scheme`, accent choice, text size factor, reduce motion/transparency from OS + overrides); bundle Inter Variable and JetBrains Mono (woff2, OFL notices); `<html>` gets `platform-mac|win|linux` and theme classes.
**Tests:** contrast script asserting WCAG AA for every text/background token pair in all themes.
**Commit:** `feat(design): tokens and theming (P10.01)`

### P10.02 — Motion system and basic controls
**Read:** DESIGN_SYSTEM §2.5, §3.
**Do:** `motion.ts` (springs, durations, `useReducedMotion` → crossfade variants), press-feedback utility; components: Button (variants/sizes/loading), IconButton, Kbd, Tooltip, Badge/CountPill, Toggle, Checkbox, Radio, SegmentedControl (sliding selection indicator).
**Tests:** interaction tests (keyboard activation, focus-visible ring), snapshot of class output.
**Commit:** `feat(design): motion and basic controls (P10.02)`

### P10.03 — Inputs and forms
**Do:** TextField (clear button, inline validation), SearchField (token chips, autocomplete slot, recents), Select/PopUpButton, Combobox (searchable, keyboard), Slider (ticks, value bubble), Stepper, Grouped Form (section header/footer, row label-left/control-right), ColorPicker (accent swatches).
**Commit:** `feat(design): inputs and forms (P10.03)`

### P10.04 — Overlays and feedback
**Do:** Menu, ContextMenu (with shortcut column and checkmarks), Popover, Sheet (window-attached on macOS style, centered elsewhere), Dialog/Alert (destructive placement and copy pattern from §8), Toast system (queue, undo action, pause on hover, live region), Progress (bar/ring/indeterminate), Skeleton (shown only after 150 ms).
**Commit:** `feat(design): overlays and feedback (P10.04)`

### P10.05 — Structure components
**Do:** Sidebar (tree with disclosure, badges, drag & drop reparent with drop indicators, inline rename, keyboard navigation), Table (TanStack Table + Virtual: resizable/reorderable columns, sticky header, multi-select ⇧/⌘, context menu, 200k rows at 60 fps), Tabs, Disclosure, EmptyState, SplitView (resizable panes with persisted sizes), Toolbar (material background, overflow menu).
**Commit:** `feat(design): structural components (P10.05)`

### P10.06 — Charts kit
**Do:** SVG chart primitives on d3-scale/shape: axes, bar, stacked bar, line/area, heatmap calendar, donut, histogram; crosshair tooltip; responsive; token colors; accessible `<table>` fallback and `aria-describedby` summary.
**Commit:** `feat(design): charts kit (P10.06)`

### P10.07 — Gallery and visual tests
**Do:** `/dev/gallery` route (dev builds only) showing every component in every state × light/dark/high-contrast; Playwright screenshot tests per component (Linux runner baseline) + axe-core checks; a "motion lab" page to tune springs.
**Done when:** gallery covers 100 % of `design/primitives`; axe has zero violations.
**Commit:** `test(design): gallery, visual and a11y tests (P10.07)`

### P10.08 — App frame, navigation and command palette
**Read:** DESIGN_SYSTEM §4, §5.11.
**Do:** Main layout (sidebar + toolbar + content) with per-platform title-bar handling, collapsible/resizable sidebar, navigation stack with back/forward, global keyboard shortcut manager (scoped: global / window / reviewer / editor), action registry (id, title, shortcut, enabled predicate, run) shared by menus, toolbar and **⌘K palette** (cmdk, fuzzy, grouped, recents).
**Commit:** `feat(app): frame, navigation, command palette (P10.08)`
