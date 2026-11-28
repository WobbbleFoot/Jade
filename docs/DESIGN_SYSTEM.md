# Design System & UX Specification

> The bar: **someone who uses Apple's own apps all day should feel at home within ten seconds and never hit a rough edge.** "Apple-like" means Apple's *principles* — clarity, deference to content, depth through layering and motion, restraint, and relentless attention to detail — applied natively on each platform. It does **not** mean faking macOS chrome on Windows/Linux, nor bundling Apple's SF fonts or SF Symbols (their licenses forbid that outside Apple platforms).

---

## 1. Principles

1. **Content first.** The card is the hero. Chrome recedes; controls appear when needed and get out of the way while studying.
2. **One obvious next action** on every screen ("Study Now", "Show Answer", "Add"). Everything else is secondary or behind a menu.
3. **Instant.** Every interaction gives feedback within 100 ms; answering a card feels *physical* — never waits.
4. **Keyboard-complete, pointer-friendly.** Every action has a shortcut, and is discoverable through menus, tooltips and ⌘K.
5. **Forgiving.** Every destructive action is undoable (⌘Z), or confirmed with a clear explanation when it can't be undone (full sync, deleting a deck with cards).
6. **Calm.** No gamified noise, no nagging. Progress is shown honestly and quietly.
7. **Explain, don't expose.** Scheduler concepts (FSRS, desired retention, learning steps) get plain-language explanations and live previews of their effect.
8. **Platform-respectful.** Native menus, window controls, font rendering, scrolling physics and shortcuts on each OS.
9. **Everything Anki does, nothing in the way** (owner, 2026-11-29). Athena has all of Anki's core functions (studying, scheduling, decks, note types, templates, cloze, media, search, browsing, filtered decks, custom study, statistics, import/export, sync) and its decks stay fully compatible with Anki (`.apkg` in and out). Completeness never shows up as clutter: the everyday path is short and obvious, and power features live one level down (menus, "More options", ⌘K), never on the main surface.
10. **Plain language for everyone** (owner, 2026-11-29). Anything too technical for a layperson is abstracted: say what it means for the user, not how it works. Technical detail is available but never required, behind a "Details" disclosure, a tooltip or an Advanced section. Examples:

    | Internal term | What the user sees first | Detail on demand |
    |---|---|---|
    | Retrievability | "Chance you remember it now: 87%" | "Retrievability (FSRS): 87%" in "Technical details" |
    | Stability | "Memory lasts about 24 days" | "Stability (FSRS): 24.1 days" |
    | Difficulty (FSRS) | "Difficulty: Easy / Medium / Hard" | "Difficulty (FSRS): 51%" |
    | Ease (SM-2) | "Difficulty: Easy / Medium / Hard" band from the ease factor; the default 250% reads Medium, lower ease reads Hard, higher reads Easy (owner, 2026-12-01; thresholds: ease under 220% Hard, 220–279% Medium, 280% and up Easy) | "Ease (SM-2): 250%"; chart "Ease" (SM-2 mode) with the subtitle "Cards further right are easier for you." |
    | Lapses | "Times forgotten" | not needed |
    | Reviews (count) | "Times reviewed" | — |
    | Due | "Next review" | — |
    | Interval | "Time between reviews" | revlog column "Next review in" |
    | Position (new card) | "Place in the new cards" | — |
    | Desired retention | "How much you want to remember: 90%" | live workload preview; "Desired retention" under Technical details |
    | True retention | "How often you remember" (+ subtitle "…Also called true retention") | the per-period table |
    | Young / Mature | "Recently learned" / "Well known" | tooltip: "under / over 21 days between reviews" |
    | Leech | "You keep forgetting this card" | tag `leech` in the browser |
    | Revlog | "Review history" | — |
    | Preset / deck config | "Options group" | — |
    | Learning steps | "When you'll see it again" with plain times | the raw steps |
    | Log loss / RMSE | "Your settings now fit your history better / about the same" | the numbers under "Details" |
    | Parameters (FSRS) | "Memory settings" | the 17/19/21 numbers under "Advanced" |
    | Optimise | "Tune to my reviews" | — |
    | Reschedule cards on change | "Update due dates to match" | — |
    | Filtered-deck sort orders | "Most overdue first", "Least likely remembered first", "Shortest wait first" | — |
    | Errors | what happened and what to do next, never codes | technical details (copyable) |

    Anki's own nouns that users meet everywhere (card, note, deck, note type, tag) stay as they are, for compatibility and familiarity. Every screen review checks rule 10 (§9 checklist and `/design-review`).

---

## 2. Design tokens (`app/src/design/tokens.css`)

All styling comes from CSS variables. Tailwind's theme maps to these variables; **no raw hex values in components.**

### 2.1 Color (semantic)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg-window` | `#F5F5F7` | `#1C1C1E` | Window background behind content |
| `--bg-content` | `#FFFFFF` | `#232325` | Main content surfaces |
| `--bg-elevated` | `#FFFFFF` | `#2C2C2E` | Popovers, sheets, menus |
| `--bg-grouped` | `#F2F2F7` | `#1C1C1E` | Settings-style grouped background |
| `--bg-grouped-row` | `#FFFFFF` | `#2C2C2E` | Rows inside grouped sections |
| `--bg-sidebar` | `rgba(246,246,248,0.80)` | `rgba(30,30,32,0.70)` | Sidebar (translucent where vibrancy exists) |
| `--fill-1` / `--fill-2` / `--fill-3` | `rgba(120,120,128,0.20/0.16/0.12)` | `rgba(120,120,128,0.36/0.32/0.24)` | Control fills, hover, pressed |
| `--label` | `rgba(0,0,0,0.88)` | `rgba(255,255,255,0.92)` | Primary text |
| `--label-2` | `rgba(60,60,67,0.64)` | `rgba(235,235,245,0.64)` | Secondary text |
| `--label-3` | `rgba(60,60,67,0.36)` | `rgba(235,235,245,0.36)` | Tertiary/placeholder |
| `--separator` | `rgba(60,60,67,0.14)` | `rgba(84,84,88,0.55)` | Hairlines |
| `--accent` | `#007AFF` | `#0A84FF` | Accent (user-overridable) |
| `--accent-fg` | `#FFFFFF` | `#FFFFFF` | Text on accent |
| `--focus-ring` | `color-mix(in srgb, var(--accent) 50%, transparent)` | same | 3 px focus ring |
| `--danger` | `#FF3B30` | `#FF453A` | Destructive |
| `--warning` | `#FF9500` | `#FF9F0A` | Warnings |
| `--success` | `#34C759` | `#30D158` | Success |
| `--again` / `--hard` / `--good` / `--easy` | `#FF3B30` / `#FF9500` / `#34C759` / `#007AFF` | `#FF453A` / `#FF9F0A` / `#30D158` / `#0A84FF` | Answer buttons (as an accent dot/underline, never full-bleed fills at rest) |
| `--count-new` / `--count-learn` / `--count-review` | `#007AFF` / `#FF9500` / `#34C759` | dark variants | Deck counts (learning uses orange instead of Anki's red: calmer, still distinct) |
| `--flag-1..7` | red, orange, green, blue, pink, teal, purple | dark variants | Flags |

Also provide `prefers-contrast: more` variants (stronger separators, labels at 100 % opacity) and an **accent colour picker** in Settings (Blue, Purple, Pink, Red, Orange, Yellow, Green, Graphite).

### 2.2 Typography

Font stack: `-apple-system, BlinkMacSystemFont, "Inter Variable", "Inter", "Segoe UI Variable", system-ui, sans-serif` (SF on macOS; **bundled Inter Variable** on Windows/Linux for a consistent identity). Monospace: `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace` (bundle JetBrains Mono, OFL). Enable `font-feature-settings: "cv11", "ss01"` for Inter and `font-optical-sizing: auto`.

| Style | Size / line height (px @100%) | Weight | Tracking |
|---|---|---|---|
| `largeTitle` | 26 / 32 | 700 | +0.2 px |
| `title1` | 22 / 28 | 700 | +0.1 |
| `title2` | 17 / 22 | 700 | 0 |
| `title3` | 15 / 20 | 600 | 0 |
| `headline` | 13 / 16 | 600 | 0 |
| `body` | 13 / 18 (macOS) · 14 / 20 (Win/Linux) | 400 | 0 |
| `callout` | 12 / 16 | 400 | 0 |
| `subheadline` | 11 / 14 | 400 | 0 |
| `footnote` | 10 / 13 | 400 | +0.1 |
| `numeral-xl` | 44 / 48, `tabular-nums` | 600 | −0.5 | Deck overview counts |

Text size preference (Small / Default / Large / Extra Large) scales a root factor (0.92 / 1 / 1.12 / 1.25). Card content has its own zoom (⌘+ / ⌘−) remembered per note type.

### 2.3 Spacing, radius, elevation

- Spacing scale (4-pt grid): `0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64`.
- Radius: `--r-xs 4` (badges), `--r-sm 6` (buttons, inputs), `--r-md 10` (cards, rows), `--r-lg 14` (popovers, sheets), `--r-xl 20` (study card surface). Concentric rule: inner radius = outer radius − padding.
- Elevation: `--shadow-1` `0 1px 2px rgba(0,0,0,.06), 0 0 0 .5px rgba(0,0,0,.04)`; `--shadow-2` (popovers) `0 8px 24px rgba(0,0,0,.12), 0 0 0 .5px rgba(0,0,0,.06)`; `--shadow-3` (sheets) `0 24px 64px rgba(0,0,0,.20), 0 0 0 .5px rgba(0,0,0,.08)`. Dark mode: lighter surface + stronger hairline instead of heavier shadow.
- Hairlines are 0.5 px on 2× displays (`@media (min-resolution: 2dppx)`), 1 px otherwise.

### 2.4 Materials

| Material | Implementation |
|---|---|
| Window/sidebar vibrancy | macOS: `window-vibrancy` crate with the *Sidebar* material, title bar `Overlay` style so the sidebar runs under the traffic lights. Windows 11: Mica. Linux: opaque `--bg-sidebar` without alpha (no compositor blur). |
| In-app bars (toolbar, answer bar) | `background: color-mix(in srgb, var(--bg-content) 72%, transparent); backdrop-filter: saturate(180%) blur(20px);` |
| Popovers/menus | `--bg-elevated` at 92 % with blur where supported. |
| Reduced transparency | `prefers-reduced-transparency` or the Settings toggle → all materials become opaque. Also auto-fallback on Linux if `backdrop-filter` is slow (detected once by a frame-time probe). |

### 2.5 Motion (`app/src/design/motion.ts`)

Springs are implemented in CSS (spring curves generated from these tokens, applied to transform/opacity), with no animation library at runtime: the Motion library was removed in SIZE-2 to cut startup size (owner decision, 2026-12-01). `design/presence.ts` handles enter/exit.

| Token | Spec | Use |
|---|---|---|
| `spring.snappy` | stiffness 520, damping 42, mass 1 | Buttons, toggles, small elements |
| `spring.smooth` | stiffness 320, damping 32 | Panels, list reorder, answer reveal |
| `spring.gentle` | stiffness 180, damping 26 | Sheets, page transitions |
| `ease.out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | CSS-only transitions |
| `dur.micro / short / medium / long` | 120 / 200 / 300 / 450 ms | Fallback durations |

Rules: animate **transform and opacity only**; every animation is interruptible; nothing blocks input; press feedback = scale 0.97 + `--fill-2` within one frame; with *Reduce Motion* every movement becomes a 150 ms crossfade.

### 2.6 Iconography

Lucide icons at 1.5 px stroke, sizes 14 / 16 / 20 / 24, aligned to text baseline; icon + label in toolbars on first run, icon-only afterwards with tooltips (user preference). Custom glyphs (deck, cloze, occlusion) drawn to match Lucide's grid. App icon: original design (a rounded-square "memory card" with a subtle depth fold), produced as a 1024 px master + all platform sizes.

---

## 3. Components (build in `app/src/design/primitives/`, each with a gallery page)

Button (primary, secondary, plain, destructive; sizes S/M/L; loading state) · IconButton · SegmentedControl · Toggle (switch) · Checkbox · Radio · Slider (with tick marks + value bubble) · Stepper (number with −/+) · TextField (with clear button, inline validation) · SearchField (token chips, autocomplete, recent searches) · Select/Popup button · Combobox (searchable deck/note type pickers) · Menu & ContextMenu (with shortcuts right-aligned) · Popover · Tooltip (500 ms delay, instant once one is open) · Sheet (slides from the window top on macOS-style, center modal elsewhere) · Dialog/Alert (title, explanation, destructive button on the right with ⌘⌫) · Toast (bottom-center, undo action, auto-dismiss 4 s, pausable on hover) · Sidebar list (disclosure, drag & drop, badges, inline rename) · Table (virtualised, resizable/reorderable columns, sticky header, multi-select with ⇧/⌘) · Tabs · Disclosure group · Grouped Form (Settings-style rows: label left, control right, footnote) · Progress (bar, ring, indeterminate) · Badge/Count pill · Empty state (icon, title, one sentence, primary action) · Skeleton loaders (only if > 150 ms) · Keyboard hint (`<kbd>` chips) · Charts (axis, bars, line, heatmap, tooltip).

Every component: hover, pressed, focus-visible, disabled and loading states; light/dark; RTL-safe; keyboard operable; ARIA via Base UI; documented props.

---

## 4. App structure & navigation

```
┌───────────────┬───────────────────────────────────────────────┐
│  Sidebar      │  Toolbar: title · search (⌘F) · + Add · Sync  │
│  ─ Today      ├───────────────────────────────────────────────┤
│  ─ Decks ▸    │                                               │
│  ─ Browse     │            Main content                       │
│  ─ Stats      │                                               │
│  Filtered ▸   │                                               │
│  Tags ▸       │                                               │
└───────────────┴───────────────────────────────────────────────┘
```

- Sidebar is collapsible (⌘⌃S) and resizable (180–320 px); remembers state.
- Navigation is a stack with ← / → (⌘[ / ⌘]) like a native app.
- Separate windows (multi-window allowed): **Add**, **Browse**, **Note Types**, **Settings**, **Card Info**. Each restores size/position.
- ⌘K command palette searches actions, decks, note types, settings and recent notes.

---

## 5. Screens

### 5.1 Today (home)
- Large title with a gentle greeting by time of day.
- **Summary card**: "**48** to review · **20** new · about **14 min**" (time estimated from the user's average answer time per card type). Primary button **Study All** (↩).
- **Daily progress ring** (reviews done vs. due today) — quiet, no streak guilt. Optional mini 12-week heatmap.
- **Deck list**: rows with name, three count pills (new/learn/review, zero values dimmed), disclosure for subdecks; hover reveals ▶ Study and ••• menu (Options, Rename, Export, Delete). Drag to reparent/reorder; ⌘⌫ deletes (undoable). Inline rename on Return.
- Empty state (new user): illustration-free card: "Start by importing a deck or creating your first one" + buttons Import… / New Deck / Try a Sample Deck.

### 5.2 Deck overview
- Title + description (markdown). **Big tabular numerals** for New / Learning / To Review with labels.
- Primary **Study Now** (↩). Secondary: Custom Study…, Options, Browse deck.
- "Coming up" sparkline: next 7 days of due cards.
- When nothing is due: calm completion state with when the next card is due and a link to Custom Study.

### 5.3 Study (the reviewer) — the most important screen
- **Focus layout:** sidebar auto-collapses, toolbar fades to a slim bar showing deck name, the three counts (current card's count underlined) and an ••• menu. Optional full-screen (⌃⌘F). Moving the pointer to the top edge reveals controls.
- **Card surface:** centered, max reading width 720 px (configurable), generous padding, `--r-xl`, `--bg-content`, `--shadow-1`. Card HTML renders in the sandboxed iframe; the surface animates its height smoothly as content changes.
- **Question state:** one wide **Show Answer** button (Space / ↩) in the answer bar, with a subtle `<kbd>` hint.
- **Reveal:** the answer section fades and rises 8 px (`spring.smooth`); the page scrolls to `#answer` if needed; audio autoplays per settings.
- **Answer bar:** four equal buttons — **Again · Hard · Good · Easy** — each with the next-interval label above (`<1m`, `6m`, `1d`, `4d`) and a colored dot; the default button (**Good**) is visually emphasised. Keys 1–4; Space/↩ = Good. Optional "two-button mode" (Again / Good).
- **Transition to next card:** current card exits up with opacity (180 ms), next enters from 12 px below (`spring.smooth`). Again uses the same motion (no punishing effects).
- **Undo:** toast "Undid **Good**" with Redo; ⌘Z / Z.
- **Quick actions** (menu + shortcuts): Edit (E, opens inline editor sheet without leaving the session), Flag (⌘1–7), Mark (*), Bury card (−) / note (=), Suspend card (@) / note (!), Card Info (I), Replay audio (R / F5), Record own voice (V), Options (O), Delete note (⌘⌫).
- **Type-in answer:** native-styled text field inside the card; on reveal shows a character diff (correct green, wrong red strikethrough, missing grey).
- **Timer** (if enabled) shows quietly in the toolbar; session time-limit reached → gentle sheet with "Keep going / Stop for now".
- **Congrats screen:** animated check (stroke draw), "Done for today", stats of the session (cards, time, % correct), when the next card is due (live countdown if learning cards are pending), and actions: Custom Study, Back to Decks.
- **Performance:** next card's HTML and states are prefetched; answer → next card < 50 ms.

### 5.4 Add & Edit note
- Window (can stay open). Header: **Note type** picker and **Deck** picker (searchable comboboxes), History menu.
- Fields stacked as labelled rich-text boxes; label shows field name, description as placeholder; pin icon = sticky; per-field collapse; `plain_text` fields use a plain editor; RTL support.
- Floating format bar on selection: Bold, Italic, Underline, Super/Subscript, Color, Highlight, Clear formatting, Lists, Link, **Cloze** (⌘⇧C new / ⌥⌘⇧C same number), MathJax inline/block, Image, Record audio, HTML editor toggle (⌘⇧X, CodeMirror).
- Paste: images/audio become media files; HTML cleaned (strip styles unless ⇧-paste keeps them).
- Drag & drop files into fields.
- Tags: token field with autocomplete and hierarchical suggestions.
- Inline **duplicate warning** under the first field with "Show duplicates".
- **Preview** toggle (⌘P): side panel rendering each card the note will generate, with card switcher. Shows "This note will create 2 cards".
- **Add** (⌘↩) → toast "Added" with Undo/Edit; sticky fields keep values; focus returns to first non-sticky field.
- Edit mode (from Browser/Reviewer): same editor, autosaves after 600 ms idle and on blur; shows "Saved".

### 5.5 Browse
- Three panes: **sidebar** (Saved searches, Today [added, edited, studied, again], Flags, Card state, Decks, Note types, Tags), **table**, **inspector** (Editor | Preview tabs).
- Search field with syntax-aware autocomplete (`deck:` suggests decks, `tag:` suggests tags, etc.), inline error explanation, ⌘F focus, history.
- Cards/Notes mode toggle (⌘⌥T). Column chooser via header context menu; sort by clicking headers; row density compact/regular.
- Bulk actions in toolbar & context menu: Change Deck (⌘D), Change Note Type, Add/Remove Tags (⌘⇧A / ⌘⌥⇧A), Flag, Suspend (⌘J), Bury, Forget, Set Due Date (⌘⇧D), Reposition, Find & Replace (⌘⌥F), Find Duplicates, Toggle Mark (⌘⇧K — ⌘K stays reserved for the command palette), Card Info, Export, Delete (⌘⌫).
- 200k rows scroll at 60 fps; first page < 150 ms.

### 5.6 Deck options (presets)
- Sheet/window in **grouped Settings style**. Top: preset picker with "Used by 3 decks", Save (⌘S) with unsaved-changes guard, ••• (Add, Clone, Rename, Delete, Save to all subdecks).
- Sections: Daily Limits (preset / this deck / today only), New Cards, Lapses, Display Order, **FSRS**, Burying, Audio, Timers, Auto Advance, Easy Days, Advanced.
- Every option has a one-line footnote and an ⓘ popover with a fuller explanation.
- **Live previews:** learning steps → "Again <1m · Hard 6m · Good 10m → graduates in 1d"; FSRS desired retention slider → estimated daily workload chart and expected retention; Optimize button shows progress, then old→new log-loss/RMSE comparison.
- Validation inline (e.g. steps must be positive; "1d" learning step > graduating interval warning).

### 5.7 Note types
- Master list + detail. Detail tabs: **Fields** (drag to reorder, rename, options), **Cards** (template editor: Front / Back / Styling tabs in CodeMirror with field-name autocomplete, live preview using a real or sample note, light/dark preview toggle, error banner), **Options** (sort field, LaTeX).
- Changing schema-breaking things warns: "This will require a full sync."

### 5.8 Stats
- Scope picker (deck / collection) and SegmentedControl (1 Month · 1 Year · All).
- Card grid of charts: Today, Future Due, Calendar, Reviews, Card Counts, Intervals, Difficulty/Ease, Stability & Retrievability (FSRS), Hourly Breakdown, Answer Buttons, Added, True Retention table.
- Charts: clean axes, no chart junk, hover crosshair + tooltip, accessible data table fallback, light/dark aware.

### 5.9 Settings (⌘,)
Tabbed window: **General** (language, startup deck, sidebar), **Study** (next-day starts at, learn-ahead limit, show remaining counts, show interval labels, two-button mode, card width, timer), **Editing** (paste behavior, default deck), **Appearance** (theme System/Light/Dark, accent, text size, reduce transparency, reduce motion), **Sync** (account, auto-sync on open/close, media sync), **Backups** (frequency, retention, open folder, restore), **Advanced** (FSRS global toggle, load balancer, new cards ignore review limit, apply all parent limits, developer tools).

### 5.10 Onboarding (first launch)
Three short slides (what spaced repetition is, how answering works, what the numbers mean) → choose **Import a deck** / **Try the sample deck** / **Start empty**. New collections enable FSRS with default parameters (presets imported from Anki keep their own settings). Never show onboarding again unless chosen from Help.

### 5.11 Other surfaces
- **Import:** drag a `.apkg/.colpkg/.csv` onto any window → import sheet (options + preview of counts) → results list (new, updated, skipped, duplicates) with "Browse imported".
- **Sync:** toolbar cloud button with states (idle, syncing (animated), error, needs full sync). Full-sync choice dialog explains each side in plain words; downloading over local changes requires typing nothing but shows exactly what will be lost.
- **Card Info:** timeline chart of intervals + table of reviews + FSRS D/S/R.
- **Image Occlusion editor:** canvas with tools Select / Rect / Ellipse / Polygon / Text, zoom & pan (pinch, ⌘+/−, space-drag), grouping, mode toggle, undo stack.
- **Command palette (⌘K):** fuzzy search, grouped results, recent actions first, shortcut hints.

---

## 6. Platform adaptation

| | macOS | Windows | Linux |
|---|---|---|---|
| Title bar | `titleBarStyle: Overlay`, hidden title, sidebar under traffic lights | Native caption buttons; Mica | Native/GTK decorations |
| Menus | Full native menu bar (App, File, Edit, View, Go, Study, Window, Help) | In-window menu via the ••• button + Alt shortcuts | Native menu bar (Tauri) |
| Modifier | ⌘ | Ctrl | Ctrl |
| Font | System (SF) | Inter (bundled) | Inter (bundled) |
| Body size | 13 px | 14 px | 14 px |
| Vibrancy | Yes | Mica | Opaque |
| Dark mode | Follow system | Follow system | Follow system (GTK setting / portal) |

Shortcuts are defined once with a `Mod` key abstraction and rendered with the right glyphs (⌘⌥⇧⌃ vs Ctrl+Alt+Shift).

---

## 7. Accessibility (non-negotiable)

- WCAG 2.2 AA contrast for all text and controls in both themes and high-contrast mode.
- Full keyboard operation; visible focus ring (3 px `--focus-ring`, 2 px offset, follows radius); logical tab order; focus trapped in sheets/dialogs and restored on close.
- Screen readers: all controls labelled; reviewer announces "Question", "Answer", counts, and button intervals; live region for toasts.
- Respect `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`; in-app toggles mirror them.
- Hit targets ≥ 28×28 px on desktop (44×44 on touch).
- Never rely on colour alone (answer buttons have labels; flags have names).
- Text scales to 125 % without clipping or overlap.

---

## 8. Voice & microcopy

- Short, warm, plain: "To review", "Learning", "New" (not "due", "lrn", "rev"). "Again / Hard / Good / Easy" stay as is.
- Sentence case everywhere. No exclamation marks except completion ("You're done for today!").
- Errors say what happened and what to do: "Couldn't import 'Spanish.apkg' — the file is damaged. Try downloading it again."
- Explain consequences before destructive actions, and offer Undo afterwards instead of confirming when possible.

---

## 9. Definition of done for any screen (Apple-grade checklist)

- [ ] Uses tokens only; matches spacing/typography scale; aligned to the 4-pt grid.
- [ ] Light, dark, high-contrast and reduced-transparency all reviewed with screenshots.
- [ ] Every interactive element has hover, pressed, focus-visible, disabled states.
- [ ] Keyboard-complete; shortcuts shown in menus/tooltips; ⌘K exposes the actions.
- [ ] Empty, loading (>150 ms only), error and "huge data" states designed.
- [ ] Animations are springs on transform/opacity, interruptible, and respect Reduce Motion.
- [ ] Copy reviewed against §8.
- [ ] Axe accessibility scan passes; screen reader walkthrough done.
- [ ] Performance budget met (see `ARCHITECTURE.md` §7).
- [ ] Looks native on macOS, Windows and Linux (screenshots in the PR).
