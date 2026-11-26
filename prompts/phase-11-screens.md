# Phase 11 — Core screens

**Outcome:** every everyday screen built to `DESIGN_SYSTEM.md`. Each step's "Done when" includes the §9 Definition-of-Done checklist (screenshots light/dark on at least Linux + one other OS, keyboard pass, axe clean, budgets met).

---

### P11.01 — Today (home) and deck list
**Read:** DESIGN_SYSTEM §5.1.
**Do:** Summary card (to review / new / estimated minutes, **Study All**), daily progress ring, optional mini heatmap; deck list from `deck_tree_with_counts` with count pills, disclosure, hover actions, context menu (Options, Rename, Export, Delete), inline rename, drag & drop reparent, New Deck (⌘⇧N), delete with Undo toast; empty state with Import / New Deck / Sample deck.
**Tests:** keyboard navigation through the tree; rename/delete/undo flows (mocked IPC).
**Commit:** `feat(ui): today and deck list (P11.01)`

### P11.02 — Deck overview and completion
**Read:** DESIGN_SYSTEM §5.2, §5.3 (congrats).
**Do:** Large numerals for counts, description (markdown → sanitised HTML, in the app DOM only after sanitising), Study Now (↩), Custom Study…, Options, 7-day due sparkline; "done for today" state with next-due countdown (learning cards) or next day info.
**Commit:** `feat(ui): deck overview (P11.02)`

### P11.03 — Card frame
**Read:** ADR-0006; ANALYSIS §14; ARCHITECTURE §6.
**Do:** Separate Vite entry `card-frame/` built into the `athena-card://` bundle: receives `{html, css, side, theme, platform, fontScale, avTags}` via `postMessage` (origin + schema validated), writes `<div id="qa" class="card cardN nightMode…">`, injects notetype CSS, runs MathJax 3 (bundled), wires replay buttons and the audio playlist (autoplay, wait-for-audio, replay order), scrolls to `#answer` on reveal, reports height via `ResizeObserver`, hosts the type-in input and posts its value back, opens external links via a `link:open` message (app confirms + opens in the system browser).
**Tests:** a card script can't access `parent`, `window.__TAURI__` or IPC (Playwright); MathJax renders; audio queue order.
**Commit:** `feat(ui): sandboxed card frame (P11.03)`

### P11.04 — Reviewer I: core loop
**Read:** DESIGN_SYSTEM §5.3.
**Do:** Study route: focus layout, counts with the current kind underlined, card surface hosting the frame with animated height, Show Answer (Space/↩), answer bar with four buttons + interval labels from `SchedulingStates` (formatted `<1m`, `10m`, `1d`, `3.2mo`, `1.1y`), keys 1–4 and Space = Good, answer → `answer_card` → next card with the specified transitions; prefetch the next card while the user reads; measure answer time (paused while the window is hidden).
**Done when:** answer → next card < 50 ms p95 on the 200k fixture (measured with performance marks).
**Commit:** `feat(ui): reviewer core loop (P11.04)`

### P11.05 — Reviewer II: actions and modes
**Do:** Undo/redo (⌘Z / ⌘⇧Z and Z) with toast; ••• menu and shortcuts: Edit (E, editor sheet), Flag (⌘1–7), Mark (*), Bury card/note (− / =), Suspend card/note (@ / !), Card Info (I), Replay (R/F5), Record voice (V, wired in P12.06), Options (O), Delete note (⌘⌫); timer display; session time limit sheet; auto-advance (preset seconds + actions); two-button mode; full-screen (⌃⌘F) with edge-reveal controls; leech notice toast.
**Commit:** `feat(ui): reviewer actions and modes (P11.05)`

### P11.06a — Editor engine (headless)
**Read:** DESIGN_SYSTEM §5.4.
**Do:** TipTap/ProseMirror schema and extensions producing Anki-compatible HTML: round-trip of `<div>`, `<br>`, `<b>/<i>/<u>`, `<sub>/<sup>`, colours, lists, links, images, `[sound:]`, `{{c1::…}}`; cloze commands (new number / same number wrapping the selection); MathJax node; paste cleaning (basic formatting kept; plain-paste variant); media insertion API calling `media.add_file` through IPC. No visual polish yet.
**Tests:** HTML round-trip suite on 50 real-world field snippets; cloze numbering; paste cleaning cases.
**Commit:** `feat(editor): headless editor engine (P11.06a)`

### P11.06b — Field editor UI
**Do:** `FieldEditor` component on the engine: floating format bar (bold/italic/underline/sub/sup/colour/highlight/clear/lists/link/cloze/MathJax), ⌘⇧C / ⌥⌘⇧C, live MathJax preview, HTML source toggle (⌘⇧X, CodeMirror), drag & drop and paste of images/audio, plain-text fields, RTL fields, sticky pin, collapse, focus ring and keyboard navigation between fields.
**Tests:** interaction tests; gallery entry.
**Commit:** `feat(ui): field editor (P11.06b)`

### P11.07 — Add window
**Do:** Note type & deck comboboxes (remember last per note type if `addToCur` is off), fields, tags token input with hierarchical autocomplete, duplicate warning with "Show duplicates" (opens Browser search), preview panel (⌘P) rendering every card the note would create (`render` of unsaved note), Add (⌘↩) with toast (Undo · Edit), sticky fields, History menu (last 30 added).
**Commit:** `feat(ui): add window (P11.07)`

### P11.08 — Editing in context
**Do:** Edit sheet in the reviewer (returns to the same card, re-renders after save); browser inspector editor with autosave (600 ms debounce + blur) and "Saved" indicator; conflict-safe saves (mtime check).
**Commit:** `feat(ui): in-context editing (P11.08)`

### P11.09 — Browser
**Read:** DESIGN_SYSTEM §5.5.
**Do:** Three-pane window: sidebar (saved searches, today, flags, states, decks, note types, tags — clicking builds a search; ⌥/⌘-click combine with AND/OR), search field with syntax autocomplete and inline errors, virtual table (columns menu, sorting, density), cards/notes toggle, inspector (Editor | Preview), status bar ("1,204 cards shown, 3 selected").
**Done when:** 200k-row fixture scrolls at 60 fps; first page < 150 ms.
**Commit:** `feat(ui): browser (P11.09)`

### P11.10 — Browser bulk actions
**Do:** Toolbar + context menu + shortcuts for: Change Deck, Change Note Type (mapping dialog with field/template dropdowns and a "will delete N cards" summary), tags add/remove/clear, flags, suspend, bury, forget (options), set due date (input with help), reposition (start/step/randomise/shift), find & replace (fields, regex, case), find duplicates (results with "tag duplicates"), export selection, delete; all with undo toasts.
**Commit:** `feat(ui): browser bulk actions (P11.10)`

### P11.11 — Deck options
**Read:** DESIGN_SYSTEM §5.6; ANALYSIS §3.6.
**Do:** Grouped settings window: preset picker ("used by N decks"), add/clone/rename/delete/save-to-subdecks, unsaved-changes guard, every option with footnote + ⓘ popover, Daily Limits tabs (preset / this deck / today only), learning-steps editor accepting `1m 10m 1h 1d` with live outcome preview, display order section, burying, audio, timers, auto-advance, Easy Days (7 sliders), Advanced (SM-2 multipliers).
**Commit:** `feat(ui): deck options (P11.11)`

### P11.12 — FSRS options
**Do:** FSRS section: global toggle (with explanation and memory-state recompute progress), desired retention slider (0.70–0.99) with the workload/retention chart from `simulate_workload`, Optimize (job progress → old vs new log loss & RMSE → Apply/Cancel), Evaluate, parameters text field (validated), "ignore reviews before" date, optimisation search, reschedule-on-change toggle, per-deck desired retention.
**Commit:** `feat(ui): FSRS options (P11.12)`

### P11.13 — Note types manager
**Read:** DESIGN_SYSTEM §5.7.
**Do:** List (add from stock/clone, rename, delete with note counts) + detail tabs: Fields (drag reorder, rename, options), Cards (Front/Back/Styling in CodeMirror with `{{` field autocomplete and template linting, live preview with real/sample note, light/dark toggle, template add/rename/reorder/delete, deck override, browser appearance), Options (sort field, LaTeX header/footer). Schema-change confirmation ("requires a full sync").
**Commit:** `feat(ui): note types manager (P11.13)`

### P11.14 — Statistics screen
**Read:** DESIGN_SYSTEM §5.8; ANALYSIS §22.
**Do:** Scope picker + range segmented control; cards for every graph from `GraphsData` using the charts kit; hover tooltips; click-through (e.g. clicking a Future Due bar opens the Browser with `prop:due=N`); accessible table fallbacks.
**Commit:** `feat(ui): statistics (P11.14)`

### P11.15 — Settings window
**Read:** DESIGN_SYSTEM §5.9.
**Do:** Tabs General / Study / Editing / Appearance / Sync (placeholder until Phase 13) / Backups / Advanced, all bound to config; live theme/accent/text-size changes.
**Commit:** `feat(ui): settings (P11.15)`

### P11.16 — Import and export UI
**Do:** Import sheet (detected type, options from P08.03/P08.06, CSV mapping table with preview), progress with cancel, results list (new/updated/skipped/duplicates) with "Browse imported"; Export sheet (scope, format apkg/colpkg/CSV, options incl. legacy), save dialog, progress, reveal in folder.
**Commit:** `feat(ui): import and export (P11.16)`

### P11.17 — Onboarding and sample deck
**Read:** DESIGN_SYSTEM §5.10.
**Do:** First-run flow (three short slides, then Import / Sample / Start empty); a bundled original sample deck (e.g. world capitals, plus a short "learn the app" deck that teaches the shortcuts), generated by our exporter in a build script; Help → "Show welcome again".
**Commit:** `feat(ui): onboarding and sample deck (P11.17)`

### P11.18 — Card Info
**Do:** Window/popover: added, first/latest review, interval, due, ease or D/S/R, reps, lapses, average/total time, position, note type, deck, ids; interval-over-time chart; revlog table; quick actions (Browse, Edit).
**Commit:** `feat(ui): card info (P11.18)`

### P11.05b — Reviewer II-b: modes
**Read:** DESIGN_SYSTEM §5.3
**Do:** Split from P11.05: time-limit sheet, auto-advance, two-button mode, full screen, leech toast.
**Tests:** Tests per mode.
**Commit:** `feat(ui): reviewer modes (P11.05b)`
