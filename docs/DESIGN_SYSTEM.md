# Design System & UX Specification

> The bar: **someone who uses Apple's own apps all day should feel at home within ten seconds and never hit a rough edge.** "Apple-like" means Apple's *principles* — clarity, deference to content, depth through layering and motion, restraint, and relentless attention to detail — applied natively on each platform. It does **not** mean faking macOS chrome on Windows/Linux, nor bundling Apple's SF fonts or SF Symbols (their licenses forbid that outside Apple platforms).
>
> **Since A-APPLE-WEB (owner, 2026-11-29)** the visual language follows apple.com: its type scale, flat tiles, pill buttons, spacing and motion curves. The app still behaves natively on each platform (menus, window chrome, shortcuts, scrolling). Jade takes a language, not assets: no Apple font, icon, logo, image or copy, and no page of apple.com is reproduced. Where one of Apple's values fails a contrast test, the nearest passing value is used.
>
> **Since A-APPLE-WEB-2 and A-APPLE-WEB-3 (owner, 2026-11-29 and 2026-11-30)** Apple's look is the floor, not the goal. The owner chose from four clickable prototypes (version D is the choice): **the look, layout and flows of "Alive" at the speed of "Focus", kept fluid; a barely visible page background in three chosen colours; and an action colour that sits well with those colours and with black.** Where this document and a prototype differ, this document is right: the prototypes are sketches.
>
> **Since A-NAME-JADE (owner, 2026-11-30)** the app is called **Jade**. Nothing a user reads holds the name as a literal: strings take the i18n app-name variable. The approved look is the built-in theme **Jade**; a second built-in theme, **Deep Jade**, sets the same language on jade-green surfaces (§2.1).
>
> While the AW steps run, old and new tokens coexist in code (§2.2, §2.3). This document describes the target; `docs/orchestration/ASSIGNMENTS.md` says which screens have moved.

---

## 1. Principles

1. **Content first.** The card is the hero. Chrome recedes; controls appear when needed and get out of the way while studying.
2. **One obvious next action** on every screen ("Study Now", "Show Answer", "Add"). It is the screen's one filled primary pill (§3); Study is the exception: its Show Answer is tinted, not filled, and its four answer buttons look alike (owner, 2026-12-05, §5.3). Everything else is a quiet pill, a plain link or behind a menu.
3. **Instant.** Every interaction gives feedback within 100 ms; answering a card feels *physical* — never waits.
4. **Keyboard-complete, pointer-friendly.** Every action has a shortcut, and is discoverable through menus, tooltips and ⌘K.
5. **Forgiving.** Every destructive action is undoable (⌘Z), or confirmed with a clear explanation when it can't be undone (full sync, deleting a deck with cards).
6. **Calm and warm.** Progress is shown honestly and warmly, never as pressure (owner, 2026-11-30: the feel of "Alive"). No nagging, no loss messages, no rewards to chase, no sound. A streak is a fact on the screen: a missed day starts "Day 1" and says nothing more.
7. **Explain, don't expose.** Scheduler concepts (FSRS, desired retention, learning steps) get plain-language explanations and live previews of their effect.
8. **Platform-respectful.** Native menus, window controls, font rendering, scrolling physics and shortcuts on each OS.
9. **Everything Anki does, nothing in the way** (owner, 2026-11-29). Jade has all of Anki's core functions (studying, scheduling, decks, note types, templates, cloze, media, search, browsing, filtered decks, custom study, statistics, import/export, sync) and its decks stay fully compatible with Anki (`.apkg` in and out). Completeness never shows up as clutter: the everyday path is short and obvious, and power features live one level down (menus, "More options", ⌘K), never on the main surface.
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
    | Optimise | "Tune to My Reviews" | — |
    | Reschedule cards on change | "Update due dates to match" | — |
    | Filtered-deck sort orders | "Most overdue first", "Least likely remembered first", "Shortest wait first" | — |
    | Errors | what happened and what to do next, never codes | technical details (copyable) |

    Anki's own nouns that users meet everywhere (card, note, deck, note type, tag) stay as they are, for compatibility and familiarity. Every screen review checks rule 10 (§9 checklist and `/design-review`).
11. **Large type, few flat surfaces, one filled action** (owner, 2026-11-29, A-APPLE-WEB). Content is set at 17 px on every screen and nothing is smaller than 12 px. Surfaces are flat tiles on the page colour: no resting shadow, no outline around a box (one exception: the Study card's 1 px hairline, owner 2026-12-05, §5.3), no tile inside a tile. Each screen, sheet and dialog has one filled primary pill. Screen changes move as one short, shared transition and never block input.
12. **Delight is designed, not sprinkled** (owner, 2026-11-29 and 2026-11-30, A-APPLE-WEB-2 and -3). Five rules:
    1. **Every answer is confirmed at once**, in its own colour, with nothing to wait for (§5.3, the session bar).
    2. **Numbers change in place.** They are tabular, their space is reserved, and a number that changes may tick once.
    3. **Fast, and still fluid.** What is done hundreds of times a day gets a fade of at most 120 ms and no movement; nothing large ever cuts hard (§2.5).
    4. **Rare moments get one authored motion each**: the end of a session, the first run. Never two at once, never on a repeated action.
    5. **Every state is cared for.** Empty, done and error states are designed, say what is so in plain words, and offer one next step.

---

## 2. Design tokens (`app/src/design/tokens.css`)

All styling comes from CSS variables. Tailwind's theme maps to these variables; **no raw hex values in components.**

### 2.1 Color (semantic)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg-window` | `#F5F5F7` | `#000000` | The page: behind every screen |
| `--bg-content` | `#FFFFFF` | `#1D1D1F` | Tiles and the study card |
| `--bg-elevated` | `#FFFFFF` | `#2C2C2E` | Popovers, sheets, menus |
| `--bg-grouped` | `#F5F5F7` | `#000000` | Settings-style grouped background (the page colour) |
| `--bg-grouped-row` | `#FFFFFF` | `#1D1D1F` | Rows inside grouped sections (the tile colour) |
| `--bg-sidebar` | `rgba(245,245,247,0.80)` | `rgba(0,0,0,0.70)` | Sidebar (translucent where vibrancy exists; opaque, it is the page colour) |
| `--fill-1` / `--fill-2` / `--fill-3` | `rgba(120,120,128,0.20/0.16/0.12)` | `rgba(120,120,128,0.36/0.32/0.24)` | Control fills, hover, pressed |
| `--label` | `rgba(0,0,0,0.88)` | `rgba(255,255,255,0.92)` | Primary text |
| `--label-2` | `rgba(60,60,67,0.64)` | `rgba(235,235,245,0.64)` | Secondary text |
| `--label-3` | `rgba(60,60,67,0.36)` | `rgba(235,235,245,0.36)` | Tertiary/placeholder |
| `--separator` | `rgba(60,60,67,0.14)` | `rgba(84,84,88,0.55)` | Hairlines |
| `--accent` | `#2A797D` | `#6BB6BA` | The action colour. The default is **Glaukos**, a grey-green close to jade stone (user-overridable) |
| `--accent-fg` | `#FFFFFF` | `#071F20` | Text on accent |
| `--accent-text` | `#1D676A` | `#89CFD3` | Links, plain buttons, the focus ring |
| `--tint-glaukos` / `--tint-olive` / `--tint-gold` | `#DCFCF4` / `#F0FAD4` / `#FFF5D6` | `#6FA39B` / `#8C9A4E` / `#D2AC47` | The page tint: three colours of one still layer behind every screen |
| `--tint-opacity` | `0.5` | `0.10` | The strength of that layer ("whisper") |
| `--focus-ring` | `color-mix(in srgb, var(--accent-text) 85%, transparent)`; 100 % under increased contrast | same | 3 px focus ring |
| `--danger` | `#FF3B30` | `#FF453A` | Destructive |
| `--warning` | `#FF9500` | `#FF9F0A` | Warnings |
| `--success` | `#34C759` | `#30D158` | Success |
| `--again` / `--hard` / `--good` / `--easy` | `#FF3B30` / `#FF9500` / `#34C759` / `#007AFF` | `#FF453A` / `#FF9F0A` / `#30D158` / `#0A84FF` | Answer buttons (as an accent dot/underline, never full-bleed fills at rest) |
| `--count-new` / `--count-learn` / `--count-review` | `#007AFF` / `#FF9500` / `#34C759` | dark variants | Deck counts (learning uses orange instead of Anki's red: calmer, still distinct) |
| `--flag-1..7` | red, orange, green, blue, pink, teal, purple | dark variants | Flags |

Also provide `prefers-contrast: more` variants (stronger separators, labels at 100 % opacity) and an **accent colour picker** in Settings (Glaukos, Blue, Purple, Pink, Red, Orange, Yellow, Green, Graphite). Glaukos is the default and is named "Grey-green" in the picker. A saved Blue from before the change moves to Glaukos once (Blue was the old default and was saved with every other setting, so it cannot be told from a choice; owner, 2026-11-30); Blue stays in the picker, and every other saved accent is kept.

**Built-in themes** (owner, 2026-11-30). A theme re-declares the scheme tokens for light and dark; the light/dark choice is separate, so a theme reads "Jade Light", "Deep Jade Dark". Settings › Appearance lists them.

| Theme (id) | Light | Dark | Action colour | Tint |
|---|---|---|---|---|
| **Jade** (`default`), the approved look | page `#F5F5F7`, white tiles | black page, `#1D1D1F` tiles | Glaukos `#2A797D` / `#6BB6BA` | whisper |
| **Deep Jade** (`deep-jade`) | a sage page `#D5E2D8` under near-white tiles `#F8FAF5`, deep green ink (owner, 2026-12-01: "Sage"; tested at least 15 % darker than Jade's page); pale again `#EEF3EF` under Increase contrast | a near-black green page `#020A07` under dark green tiles `#091D15` (A-DEEP-JADE-DARKER, owner 2026-12-03: "a lot more darker while keeping the green undertones and being distinct from the other appearance themes"; tested darker than Jade Dark's tiles and apart from every other dark theme) | a bold deep jade `#00785A` in light; a bright jade-teal `#00BDB8` in dark (tested more saturated than Jade's) | its own: in dark a barely visible jade with a fainter forest at 0.04, the brightest point 1.03 : 1 over the page (A-DEEP-JADE-GLOW-GREEN, owner 2026-12-04: "Remove the violet and plum, keep the green, be minimalistic yet not reductive"; A-DEEP-JADE-SUBTLE, owner 2026-12-04: "the BG green is fine, its the diffused lighting that is too bright"); in light a faint champagne and ivory at 0.5, the brightest point 1.03 : 1 over the page (A-DEEP-JADE-LIGHT-GLOW, owner 2026-12-04: "The ambient colour has to be faint and barely visible") |
| Graphite, Amber (`paper`; shown as Amber since A-THEME-AMBER, id kept, A-AMBER-NAME-ONLY) | cool slate; warm paper | the same hues, darker | Glaukos | none |

Deep Jade takes its surfaces from nephrite, the dark, low-chroma green jade, and its one bright note from imperial jadeite, deepened and, in dark, pulled toward teal: a pure jade green there sits too close to the green of Good (the distance test below). In light its glow is a faint champagne in the open top-end corner and a fainter ivory top-start (A-DEEP-JADE-LIGHT-GLOW, replacing the 2026-11-30 plum and violet): cream is the cool sage's warm partner and picks up the ivory of the tiles; each stop is at most 1.05 : 1 and ΔOk 0.02 from the bare page (tested), and the bottom slot is the page colour. In dark the glow is green only and barely visible (A-DEEP-JADE-GLOW-GREEN, A-DEEP-JADE-SUBTLE): a jade and a fainter forest at 0.04, at most 1.05 : 1 over the page (tested); the third slot is the page colour, so it adds nothing. On its darker light page, Deep Jade sets its own coloured text a shade deeper than Jade's (blue, purple, pink, red, orange, yellow, green and graphite text, and a deeper red for marks), so every count, warning and chart mark keeps its contrast; Jade keeps its own. In light no tint stop is darker than the page: the champagne and ivory stops are at most 1.03 : 1 brighter than it at full strength, and `--tint-olive` equals the page (all tested). The tint tokens keep their slot names (`--tint-gold` holds the champagne in light and the page colour in dark, `--tint-olive` the page colour in light and the forest in dark). Every contrast, distance and tint test runs over every built-in theme.

Rules (A-APPLE-WEB):

- **`tokens.css` holds the tested values.** Where this table and the file differ (label alphas and accent fills were raised for WCAG AA in P10.01), the file is right.
- **Page and tile.** The page is `--bg-window`; a tile is `--bg-content`. In dark the page is darker than the tile, in light the tile is lighter than the page. Every built-in theme keeps that order in its own hues (tested), and its grouped surfaces and opaque sidebar are its page and tile colours. Token names never change, so user themes keep working; when a user theme makes page and tile nearly the same colour, tiles gain a hairline.
- **The accent marks actions only:** the one filled primary pill, links, the focus ring and selection. It is not used on sidebar icons, headings or decoration.
- **Why Glaukos and not gold** (owner, 2026-11-30: "a colour that eases viewing pleasure with athena's own colour and black"; measured in `reports/AW-EXPLORE.md`). The action colour must stay apart from the answer and count colours. A gold pill sits next to the orange of Hard; a bronze link sits on the red count. Gold lives in the page tint.
  - **The test** (`design/accent-distance.test.ts`): for every built-in theme, light and dark, the fill is compared with the four answer colours and the link colour with the three count colours and the red text. The score is the distance to the nearest of them divided by the smallest distance between any two of them (OKLab); it must be at least 0.75, a line set between the rejected gold's best score (0.58) and Glaukos's worst (0.95). Normal vision only: the colour-blind figures in `reports/AW-EXPLORE.md` (gold lands on the green for protanopia) come from a simulation whose numbers were never checked against their source, so they are a prototype measurement, not a test.
- **The page tint** (owner, 2026-11-30: "very light Gradient Diffusion in the bg (Should be barely visible) … lore accurate colour for Athena"). The three colours were chosen when the app carried the goddess's name: *glaukos*, Homer's grey-green; the olive; gold. The owner kept them when the app became Jade (2026-11-30: "Keep them as they are"): the grey-green sits close to jade stone, and gold is what jade is set in.
  - One still layer behind every screen, outside the screen change (§2.5), so it never moves or flashes. Three radial gradients on it: glaukos from the top start corner, gold from the top end corner, olive from the bottom. The layer's opacity is `--tint-opacity`.
  - **At heart the page stays `--bg-window`**: `#F5F5F7` in light, black in dark. In light no tint colour is darker than the page (tested), so the tint changes the hue and never darkens what text stands on; in Jade they are about as bright as the page, and Deep Jade's light stops are at most 1.03 : 1 brighter, with `--tint-olive` equal to the page. On black they are the colours themselves, very thin.
  - Plain gradients only: no blur filter, no animation, no image. Tiles and bars stay opaque on top of it; the sidebar shows it through.
  - Off under increased contrast. Graphite and Amber (`paper`) carry none. A user theme carries one only in a scheme where it sets all three tint colours; a theme file cannot set the strength, and a file written before the tint existed still loads and shows none.
  - Text that stands on the page is tested for contrast at the tint's worst point, not on the plain page colour.
- **Data colours** (new, learning, to review; again, hard, good, easy; flags; chart series) appear as small dots, thin bars, chart marks and numerals up to `ui` size. Deck-list counts stay plain coloured numbers (A-Q19). Numerals at `lead` size and above take the label colour, with a data-colour dot beside their label.
- **Text colours** are `--label`, `--label-2`, `--label-3` and the `*-text` variants. They are darker than apple.com's greys because they must pass the contrast tests.

### 2.2 Typography

Font stack: `-apple-system, BlinkMacSystemFont, "Inter Variable", "Inter", "Segoe UI Variable", system-ui, sans-serif` (SF on macOS; **bundled Inter Variable** on Windows/Linux for a consistent identity). Monospace: `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace` (bundle JetBrains Mono, OFL). Code editors (CodeMirror) take their size from `--code-text-size`, which equals `fine`; it is not a type token, because the mono font has no optical-size axis. Enable `font-feature-settings: "cv11", "ss01"` for Inter and `font-optical-sizing: auto`.

| Token (utility `text-<token>`) | Size / line height (px @100%) | Weight | Use |
|---|---|---|---|
| `display` | 48 / 52 (fluid, never under 34) | 600 | Large numerals (tabular); headline of onboarding and done states |
| `screen-title` | 40 / 44 (fluid, never under 28) | 600 | The one title of a screen that opens with a title |
| `section-title` | 28 / 32 | 600 | Section headings; the title of a dialog, sheet or window |
| `tile-title` | 21 / 25 | 600 | The title of a tile |
| `lead` | 21 / 29 | 400 | The sentence under a screen title |
| `reading` | 17 / 25 | 400 | Content on every screen: body text, list and table rows, field text, large button labels |
| `ui` | 14 / 20 | 400 | Chrome and labels: toolbar, sidebar, menus, tooltips, column headers, control labels, legends, secondary text |
| `fine` | 12 / 16 | 400 | Hints, key hints, chart ticks, overlines |

- **One kind of screen** (owner, 2026-11-29). Content is `reading` on every screen, on every platform. The earlier 13 px macOS / 14 px elsewhere body split is gone. The Browse table's opt-in compact density is the one place content is set in `ui` (§5.5).
- **The floor is 12 px.** `fine` is the smallest text in the app at text scale 1. Anything a user must read to operate a screen (a control's label, a column header, a count, a button) is at least `ui`.
- **Weights** are 400 and 600. Emphasis inside a size is `font-semibold` on the same token.
- **Tracking per font.** On macOS the stack resolves to the system font, which applies its own size-specific tracking: the tokens add 0. On Windows and Linux the font is Inter with its optical-size axis on, so large sizes use the tighter display cut: 0 at `fine`, −0.006em at `ui`, −0.011em at `reading`, −0.014em at `lead` and `tile-title`, −0.005em at `section-title`, −0.01em at `screen-title` and `display`. These were tuned by eye on the gallery's Type page; `tokens.css` holds the values.
- **Optical size** (RISKS R31). Chromium picks Inter's optical size from the type size by itself; WebKitGTK does not and would draw every size with the 14 px text cut. So on Windows and Linux every type token names its own optical size (`--type-<token>-opsz`: its px size at the current text scale; the two fluid titles read it from their own size), and the `text-<token>` utility applies it beside its font size. Never a universal rule and never on `<html>`. A fallback font with no such axis ignores it. Known limit: text with no type utility, at a text size other than Default, keeps the 14 px cut in WebKitGTK.
- **Fluid titles.** `screen-title` and `display` shrink with their container through `clamp()` and container units, with unitless line heights (1.1 and 1.083).
- **Text behaviour.** Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`, every count, timer and table number `tabular-nums`. Prose columns are 45–75 characters wide, with a line height of at least 1.4.
- **The root font size is 14 px** on every platform and is not a type token: `rem`-based widths depend on it. It lives in `--root-text-size` and `--root-leading` (14 / 20 px × the text scale), which only `html` reads.
- **Old tokens (deleted in AW-CLEAN).** `large-title`, `title-1/2/3`, `headline`, `body`, `callout`, `subheadline`, `footnote` and `numeral-xl` are gone from code, and `retired-utilities.test.ts` fails if one comes back. A new token never reuses an old name. The mapping stays here for reading older code. Do not use an old token in new code. Mapping: `large-title` → `screen-title` (or `section-title` on a tool screen or window) · `title-1` → `section-title` · `title-2` → `tile-title` · `title-3`, `headline` → `reading` semibold (`ui` semibold in chrome) · `body` → `reading` (`ui` in chrome and control labels) · `callout` → `ui` · `subheadline` → `ui` for a label or header, `fine` for a hint or overline · `footnote` → `ui` if it is needed to operate, else `fine` · `numeral-xl` → `display`.

Text size preference (Small / Default / Large / Extra Large) scales a root factor (0.92 / 1 / 1.12 / 1.25). Zoom (⌘+ / ⌘− / ⌘0) scales the whole window, like the reference app; it is per window, not remembered, and multiplies with Text size (A-V1-GAPS). A per-note-type card zoom is a later feature (docs/FUTURE_FEATURES.md).

### 2.3 Spacing, radius, elevation

- Spacing scale (4-pt grid): `0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64`.
- Radius: `--r-xs 4` (badges, heatmap cells, `<kbd>`), `--r-sm 8` (inputs, small controls, thumbnails, row highlights), `--r-md 10` (menu items, toasts), `--r-lg 14` (popovers, menus, sheets, dialogs), `--r-tall 22` (controls and small tiles too tall to be a pill: the two-line answer buttons, the fact tiles of the end screen), `--r-xl 28` (tiles and the study card), `--r-full` (every other button and segmented control). Concentric rule: inner radius = outer radius − padding.
- Control and row heights (they scale with the text size): controls `--control-sm 28`, `--control-md 32`, `--control-lg 44`; text fields `--control-field 36`; rows `--row-chrome 32` (sidebar, menus) and `--row-list 44` (content lists, form rows); tables `--table-row-regular 44`, `--table-row-compact 32`.
- **Resting surfaces are flat.** Tiles, buttons, cards and inputs carry no shadow. `--shadow-1` (`shadow-raised`) was deleted in AW-CLEAN; `retired-utilities.test.ts` keeps it out.
- **Floating surfaces keep their shadows:** `--shadow-2` (popovers, menus, toasts, a row while it is dragged) `0 8px 24px rgba(0,0,0,.12), 0 0 0 .5px rgba(0,0,0,.06)`; `--shadow-3` (sheets, dialogs) `0 24px 64px rgba(0,0,0,.20), 0 0 0 .5px rgba(0,0,0,.08)`. Dark mode: lighter surface + stronger hairline instead of heavier shadow.
- Hairlines are 0.5 px on 2× displays (`@media (min-resolution: 2dppx)`), 1 px otherwise. **They mark structure, not boxes:** between rows inside a tile (inset to the text edge), under the toolbar once content scrolls beneath it, under table headers and between split-view panes. Outlines around cards and panels are not used.
- **Accessibility outranks flatness.** Text inputs keep their `--control-border` outline (WCAG 1.4.11). A control whose state shows through a moving thumb (segmented control, switch) keeps the edge it needs. Under increased contrast a tile gains a hairline.
- **Layout.** Tile grids are at most 980 px wide (`--width-page`, `max-w-page`) and prose at most 680 px (`--width-measure`, `max-w-measure`). Tiles sit 12 px apart; sections sit 48–64 px apart; a tile's padding is 24 px, or 32 px for a hero tile. Layout is fluid (`clamp()`, container queries) with no jump at a breakpoint; the narrow-window sidebar rule (§4) stays, and its width is the one breakpoint token: `--breakpoint-fold` (700 px, Tailwind `fold:` / `max-fold:`), mirrored for script in `design/breakpoints.ts`. At the largest text size nothing clips or overlaps, in English and in the longest shipped locale: button groups wrap, and a pill never truncates its own label.

### 2.4 Materials

| Material | Implementation |
|---|---|
| Window/sidebar vibrancy | macOS: `window-vibrancy` crate with the *Sidebar* material, title bar `Overlay` style so the sidebar runs under the traffic lights. Windows 11: Mica. Linux: opaque `--bg-sidebar` without alpha (no compositor blur). |
| In-app bars (toolbar, answer bar) | `background: color-mix(in srgb, var(--bg-content) 72%, transparent); backdrop-filter: var(--material-bar-blur);` (`material-bar` utility). `--material-bar-blur` is the shared `saturate(180%) blur(20px)` in every theme, Deep Jade included (THEME-DEEP-JADE-BOOST: its 110 % existed only to hide the band under the unscrolled toolbar, which no theme draws now). The toolbar's material, filter included, lives on its backdrop layer, never on the bar: at rest (nothing scrolled beneath) that layer is faded out and not drawn, so the page and its tint show through the bar unchanged (TOOLBAR-MATERIAL-UNSCROLLED; `e2e/smooth/toolbar-band.spec.ts`, ≤ 1 level). |
| Popovers/menus | `--bg-elevated` at 92 % with blur where supported (`material` utility, `--material-blur`: `saturate(180%) blur(20px)` in every theme). |
| Reduced transparency | `prefers-reduced-transparency` or the Settings toggle → all materials become opaque. Also an automatic fallback on Linux when blur proves to be what slows screen changes: the frame-time probe of §2.5 tries the opaque materials for five changes and keeps them only if those pass. Screen changes aren't timed under Reduce Motion, so that fallback never runs for those users; this toggle is their switch. |

Blur is used on the toolbar, the answer bar and popovers only. Tiles and the page are opaque.

### 2.5 Motion (`app/src/design/motion.ts`)

Springs are implemented in CSS (spring curves generated from these tokens, applied to transform/opacity), with no animation library at runtime: the Motion library was removed in SIZE-2 to cut startup size (owner decision, 2026-12-01). `design/presence.ts` handles enter/exit.

| Token | Spec | Use |
|---|---|---|
| `spring.snappy` | stiffness 520, damping 42, mass 1 | Buttons, toggles, small elements |
| `spring.smooth` | stiffness 320, damping 32 | Panels, list reorder, answer reveal, screen changes |
| `spring.gentle` | stiffness 180, damping 26 | Sheets |
| `ease.out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | CSS-only transitions |
| `ease.fade` | `cubic-bezier(0.4, 0, 0.6, 1)` | Fades (opacity), with `dur.medium` or shorter. Colours change at once; a soft colour change is an overlay whose opacity fades |
| `dur.micro / short / medium / long` | 120 / 200 / 300 / 450 ms | Fallback durations |
| `dur.card / land / enter / moment` | 100 / 160 / 240 / 400 ms | The budget by frequency, below: a card's content; a small landing; one step of entering a screen; a rare moment |
| `stagger`, `rise` | 30 ms, 8 px | Entering a screen: at most three steps, 30 ms apart, each rising 8 px |

Rules: animate **transform and opacity only**; every animation is interruptible; nothing blocks input; press feedback = scale 0.97 + `--fill-2` within one frame; with *Reduce Motion* every movement becomes a 150 ms crossfade.

**Budget by frequency** (owner, 2026-11-30: "Keep animations fast and yet still feel fluid").

| How often | What | Budget |
|---|---|---|
| Hundreds of times a day | Showing the answer, the next card, pressing an answer | A fade of at most 120 ms and no movement: the answer fades in, the card does not move. The answer counts at the key press and the motion follows; the 50 ms budget of §5.3 is untouched |
| Dozens of times a day | A screen change | Done within 300 ms |
| Rare | The end of a session, onboarding | One authored motion, at most 400 ms, with no start delay over 100 ms |

Hover highlights appear at once and leave in 120 ms. **Fluid** means: springs and ease-out curves, always interruptible, no bounce, and no hard cut where a large area changes. **Progress that moves** (a ring, a bar) moves by transform: a ring is two half rings turned under fixed clips, a bar is a full-length fill moved along its track. Never a stroke, a width or a gradient animation.

**Screen change** (main window; CSS and platform APIs only).
- It uses `document.startViewTransition`, called on the DOM directly and feature-detected. Without the API the screen swaps instantly.
- Every route change goes through one function (`app-frame/screen-transition.ts`, `changeScreen`). It sets `data-nav="forward|back"` and the incoming screen's `data-screen-kind="title|tool"` on `<html>`; both stay until the next navigation, so an entrance keeps its direction while it runs. Without the API, or at ladder level 0, the swap is instant and both marks are cleared. The marks change inside the update callback, after the old snapshot: set earlier, a title screen's own parts would restart their rise and the old snapshot would be blank. The ladder's level (below) decides how much runs: 3 full, 2 without the shared title, 1 fade only (no direction or kind marks, so nothing rises), 0 instant.
- Only `<main>` takes part (it carries the `view-transition-name`; the root is excluded), so the sidebar and toolbar stay live. `::view-transition { pointer-events: none }`: the new screen takes clicks from its first frame, and keys reach it throughout. A second navigation skips the running transition. `<main>` keeps its place and size between screens, so the group runs no animation of its own.
- The outgoing screen fades out in `dur.micro` on `ease.fade`. The incoming one fades in. One thing moves at a time: going forward to a screen that opens with a title, at most three steps (the opening block, the next heading, then all tiles together) rise 8 px, 30 ms apart, once per navigation; on Back, and going forward to a tool screen, the whole screen settles 8 px (from above on Back, from below forward), on the `spring.smooth` curve compressed to `dur.medium` so the change ends within 300 ms. Title screens are Today, Decks, the deck page, Statistics and Insights; the others are tool screens (Settings too, though it opens with a title). The steps are marked `data-enter="1|2|3"`, and a step rises only when its element is inserted: an element already drawn while loading (the Today hero, the Decks header and New Deck, the deck page hero) carries its mark from its first render, and no element ever gains a mark later, so data landing never replays a rise on something already on screen (NAV-JITTER). A screen remounts per navigation, so a refresh of parts already shown never replays them either. Parts that first appear after the change (first data that missed the hold, a first deck, data that loads after a failed first load and Try again) rise once, as they appear. On the deck page the steps are the hero tile, then the whole Coming up tile; a heading rising inside a still tile reads as a glitch. The page tint (§2.1) takes no part: it is behind the screens and stays still.
- **Hold, then swap.** A screen's code is preloaded on hover and focus of whatever leads to it. On navigation the outgoing screen stays live (it keeps painting) until the incoming one has its code, for at most 150 ms (`SCREEN_HOLD_MS`); a screen whose code hasn't come by then swaps in as a skeleton shaped like the screen. No spinner page is used any more. The swap itself waits for the new screen's **first data** at most 50 ms (`SNAPSHOT_WAIT_MS`, 3 frames): painting is paused while the transition takes its new snapshot, so a longer wait reads as a freeze (owner, A-NAV-DATA-WAIT). Data that comes later fills the screen in place (its loading outline, then the content, with no rise replayed), and scroll restore and focus still wait for it within the 150 ms hold. "First data" is a signal: Today, Decks and the deck page report it (`useScreenReady`, when their first load has finished, ok or not); any other screen counts as ready once mounted. A screen whose code is already fetched renders on its first frame, and a revisit of Today, Decks or the deck page shows its last data on that frame too, then refreshes it in place behind it (owner: "Show last data, refresh"). The data is kept in the app's query client until a profile switch, and the refresh replays no rise (SCREEN-DATA-WARM).
- **A screen that fails.** Each screen sits in its own error boundary, keyed by its route: a screen whose code fails to load, or that throws while rendering, shows an error state in the content area, and the sidebar, toolbar and the rest of the frame stay usable. The error state is the page-size empty state in an alert region, with no icon: the title "This screen couldn’t open", one sentence ("Something went wrong while opening it. Try again; if it keeps happening, restart the app.") and a primary **Try Again** button. The screen's h1 stays (sr-only, as in the skeleton), so the focus rule (§4) still lands on it, and the error state reports ready, so a screen change into it ends normally. Try Again asks for the code again (the button shows it is working); if the code arrives, the screen renders as on any visit and focus goes to its h1 (§4); if not, the error state stays. Navigating away and back starts clean: a failed import is never reused. A new visit makes a fresh attempt and loads like any visit (the hold, then the skeleton, then the screen or the error state again); code that arrived meanwhile (a preload) opens the screen on its first frame (SCREEN-ERROR-BOUNDARY).
- **Shared element.** The deck name the user activated (a Today deck tile's name, or a Decks row, by click or Space) glides into the deck page's title (owner, 2026-12-05: "Yes, build it"). The name gets `view-transition-name: deck-title` at that moment and the title takes it in the new state (names must be unique: one pair at a time, cleared when the change ends, is skipped, or the next one starts). The group runs on `dur.medium` with `spring.smooth`; the snapshots only fade and scale. It is one way (Back never glides), and is skipped below level 3, under Reduce Motion, when the deck page isn't ready within the hold (the name then fades out with the old screen), and when the change didn't start from a name (sidebar, palette, shortcut, Back).
- **Scroll.** A forward navigation starts at the top; Back and Forward restore the position the screen had, kept per history entry (each screen's own scroller carries `data-screen-scroller`; `<main>` doesn't scroll). The toolbar gains its hairline and material (colour, blur, saturation) once the screen's scroller is past the top (an opacity fade of one layer, `dur.micro` on `ease.fade`; inner scrollers don't count); once faded out again the layer is hidden, so at rest the bar filters nothing. Tiles below the fold (Today's deck tiles, the deck page's Coming up) fade and rise as they enter view: `animation-timeline: view()` over `entry 0%`–`entry 40%`, behind `@supports`, `--motion-rise` with `ease.out`, transform and opacity only; tiles already in view sit past the range and look static; the Decks list does not reveal. It runs once: when 40% of a tile is in view (or 40% of the screen, for a tile taller than it) the tile drops its mark and stays static, so it never replays and keeps no animation; and after Back or Forward restores a position, or the window resizes, a marked tile that crosses the fold shows its static look at once instead of resting half-faded (`design/reveal.ts`, AW-MOTION-c). It follows the app's Reduce Motion class only (no media query, so a user's Off wins).
- Data that arrives after first paint changes values in place; space is reserved, so nothing jumps. A data refresh never replays the entrance.
- **Reduce Motion:** the 150 ms crossfade only. No shared element, rise, stagger or scroll reveal.
- Card-to-card motion inside Study is the in-screen spring of §5.3, not a view transition. Secondary windows have no screen change.

**Frame-time probe and the degrade ladder.** One probe (`design/frame-probe.ts`, loaded lazily at the first screen change; until then the level is 3 and that change isn't timed) records frame times during each screen change from the moment the new screen is in (the designed data wait before the swap paints nothing and isn't counted) until the change ends, and during each card change in Study from the slot switch until the next card's fade has ended (plus one frame; AW-MOTION-c; a change with at most one frame, so nobody saw its fade, counts as one gap of the time it took, a miss, unless the window was hidden at any point); the motion lab shows the worst and median of the last screen change and of the last card change, and dev builds print them. Budget on the reference machine (ThinkPad T480, Intel UHD 620, WebKitGTK on Wayland): worst ≤ 34 ms, median ≤ 17 ms. When 3 of the last 5 screen changes miss it (worst or median) the app steps down one level and remembers it on the device (`localStorage`, a UI preference only): full → without the shared element → fade only → instant swap. Card changes have a ladder of their own, kept beside it and never moved by screen changes (nor the other way round): when 3 of the last 5 card changes miss, the next card swaps in at once, with no fade. Neither ladder steps up by itself; the motion lab's Reset brings both back, and the device is measured again from full motion after an app update (the stored ladder carries the build it was saved by: `<version>+<git short sha>`) and once a saved ladder is 14 days old (MOTION-LADDER-RESET), so one busy spell can't keep the effects off for good. Dev builds print one line per change, rounded up so a printed 34 is never a hidden miss: `[motion] screen today→deck worst 21 ms median 16 ms level 3 blur on` and `[motion] card worst 12 ms median 9 ms level 1`. The same probe decides the Linux blur fallback of §2.4 by measuring it: on Linux, the first time in a session that a screen step down is due while blur is on, the app doesn't step down; it makes the materials opaque (`materials-opaque` on the root, the opaque materials of Reduce Transparency) for the next 5 screen changes. If fewer than 3 of them miss, blur was the cost: the materials stay opaque on this device and the level stays. If 3 miss, blur wasn't the cost: blur comes back and the level steps down. One trial per session; only its outcome is remembered (and restored at launch, while the save is fresh by the same rules as the ladder). Under Reduce Motion screen changes aren't timed, so neither the ladder nor the blur trial runs; Reduce Transparency is those users' switch.

### 2.6 Iconography

Lucide icons at 1.5 px stroke, aligned to text baseline: 16 px beside `ui` text, 20 px beside `reading` text, 24 px and larger only in empty states and onboarding; icon + label in toolbars on first run, icon-only afterwards with tooltips (user preference). Custom glyphs (deck, cloze, occlusion) drawn to match Lucide's grid. App icon (owner's pick, 2026-12-24: "i pick 1"): two stacked study cards with a J on the front one, on a rounded tile in the accent's jade. `packaging/icon/jade-icon.svg` for 48 px and up, `jade-icon-small.svg` (larger shapes, no shadow) for 16 to 32 px; `render.sh` makes every platform size. On Windows the tile fills the icon's square, on macOS and Linux it keeps a margin.

---

## 3. Components (build in `app/src/design/primitives/`, each with a gallery page)

Tile · Button (primary, secondary, plain, destructive; sizes S/M/L; loading state) · IconButton · SegmentedControl · Toggle (switch) · Checkbox · Radio · Slider (with tick marks + value bubble) · Stepper (number with −/+) · TextField (with clear button, inline validation) · SearchField (token chips, autocomplete, recent searches) · Select/Popup button · Combobox (searchable deck/note type pickers) · Menu & ContextMenu (with shortcuts right-aligned) · Popover · Tooltip (500 ms delay, instant once one is open) · Sheet (slides from the window top on macOS-style, center modal elsewhere) · Dialog/Alert (title, explanation, destructive button on the right with ⌘⌫) · Toast (bottom-center, undo action, auto-dismiss 4 s, pausable on hover; the action sits beside a one-line message and under one with a second line) · Sidebar list (disclosure, drag & drop, badges, inline rename; of a long content list only the rows in view are drawn, PERF-START; below it, an optional pinned `SidebarButton`: one action shaped like a chrome row, a button rather than a tree item) · Table (virtualised, resizable/reorderable columns, sticky header, multi-select with ⇧/⌘) · Tabs · Disclosure group · Grouped Form (Settings-style rows: label left, control right, footnote) · Progress (bar, ring, indeterminate) · Badge/Count pill · Empty state (icon, title, one sentence, primary action) · Skeleton loaders (only if > 150 ms) · Keyboard hint (`<kbd>` chips) · Charts (axis, bars, line, heatmap, tooltip).

Every component: hover, pressed, focus-visible, disabled and loading states; light/dark; RTL-safe; keyboard operable; ARIA via Base UI; documented props. Primitives use the new type tokens only and no resting shadow.

**Tile.** The only container for content. `--bg-content`, radius `--r-xl`, padding 24 or 32 px, no border and no shadow at rest. A tile holds content, never another tile; inside it, grouping comes from spacing and inset hairlines. It carries `data-tile` (the gallery walker checks nesting and shadows by it). The Insights card map's small squares keep their own name and tokens (`--insights-tile-*`): they are map cells, not this primitive. **On a sheet or dialog** (`--bg-elevated`, which equals the tile colour in light) a tile takes the quiet fill `--fill-3` instead (`TILE_ON_SHEET`), so a group or a choice stays visible in light and dark; a sheet that shows a whole screen (Card Info) may instead paint the page colour behind ordinary tiles.

**Button.** Every variant is a pill (`--r-full`) with no resting shadow.

| Variant | Look |
|---|---|
| `primary` | `--accent` fill, `--accent-fg` label. One per screen, sheet or dialog. |
| `secondary` | `--fill-3` fill, `--label` text. |
| `plain` | `--accent-text`, no fill. As a navigation link it takes a trailing chevron that flips in RTL. |
| `destructive` | `--danger-fill`, `--danger-fg`. In dialogs. |
| `tinted` | `--accent-text` label and a 1 px `--accent` border on `--fill-3` (a border, not a ring: flat at rest). Study's Show Answer only (owner, 2026-12-05: "Tinted, not filled"); never counts as the view's filled primary. Disabled: the hue goes, the border turns clear, the box keeps its size. |

| Size | Height | Label | Horizontal padding | Where |
|---|---|---|---|---|
| `sm` | 28 px | `ui` | 12 px | Inside rows and dense toolbars |
| `md` | 32 px | `ui` | 16 px | Toolbars, dialogs, secondary actions |
| `lg` | 44 px | `reading` | 24 px | The screen's primary action; answer buttons |

Hover and pressed are colour shifts: the `press` utility lays a `--fill-2` wash over the pill (opacity only) and scales it to 0.97 on press. The quiet `secondary` fill gains a `--control-border` edge under increased contrast. An icon button is a circle of the same three heights. Disabled, loading and focus-ring behaviour are as before; the ring follows the pill. A pill never truncates its label: groups wrap.

**Answer button** (Study only; a deliberate step past the pill). Three centred lines, radius `--r-tall`, four of equal width in one row (at most 220 px each), all alike (owner, 2026-12-05: "Current pills + details", "Interval on top, Coloured dot, Key number below", "All four alike"; STUDY-CARD-RESTYLE).
- Line 1, `ui` in `--label-2`, tabular: when the card comes back, in words ("in under 10 min", "in 4 days"). The seconds come from the core; the wording is a formatter beside the short one (`<10m`) in `features/study/format.ts`, with the same units and the same meaning of "under" (inside the learn-ahead limit). No other words sit on the button (owner, 2026-12-04: "No hint line"). The interval never truncates. Without intervals (the setting off) the line is absent.
- Line 2, `ui` semibold: the data-colour dot and the answer's name (Again, Hard, Good, Easy: these names never change).
- Line 3, `fine` in `--label-2`: the key number, plain (no chip).
- All four share one look: `--fill-3`, `--label` text; none is filled, so Study shows no filled primary. They are identified by their words (WCAG 1.4.11 needs no 3:1 edge for a text button); under `contrast-more` each gains a `--control-border` ring.
- The button's accessible name is "Good, in 4 days" from one sr-only template, name first (WCAG 2.5.3: it contains every visible word except the key hint, so voice control finds it by what it shows); the three visible lines and the dot are `aria-hidden`.

**The rest.**
- **List row** (content lists such as the deck list). 44 px, `reading` name, numeric columns in `ui` under a header row so a number never appears unlabelled. Hover is a `--fill-3` highlight with radius `--r-sm`, instant in and 120 ms out.
- **Count** (`CountPill`). `ui`, tabular, plain coloured number (A-Q19), zero dimmed.
- **Deck tile** (Today). A tile with the deck's name as its `tile-title` (at most two lines, the whole name in a tooltip), a thin bar split into new, learning and to review in their data colours, the three counts as dot, number and label, the names of its subdecks on one line that may end in an ellipsis, and a **Study** pill (`md`, secondary) that is always visible. The name opens the deck. At rest the tile is flat; on hover it lifts 2 px (`--motion-lift`, a transform) and a floating shadow fades in, both at once, and both leave in 120 ms (§2.5). Under Reduce Motion it does not move.
- **Session bar** (Study). One continuous bar, 6 px, for a session of any length: a full-length neutral fill (`--label-2`, at least 5.7:1 on its `--fill-3` track) moved along its track by transform. Progress is not an action, so it never takes the accent (§2.1); the data colour alone marks the answer. Its leading end keeps the colour of the last answer until the next one, and lands there in 160 ms. Under Reduce Motion the fill does not travel: the value jumps and the end changes colour at once (no crossfade). This is the confirmation each answer gets (§1, rule 12.1).
- **Progress ring.** The value arc is `--success-text` (plain `--success` is about 2:1 on white, under the 3:1 a graphic needs) on a `--fill-3` track with round ends; it moves by transform only (§2.5). By default the ring shows its value at once (Today); given the old share (`sweepFrom`) it sweeps from it to the new value on mount: two half rings turned by `rotate` under fixed half clips, the half nearer the old value first, then the other on ease-out, in `dur.moment` (400 ms) from the next frame. The round ends are two dots, one fixed at 12 o'clock and one riding both turns. Under Reduce Motion the old ring crossfades into the new one in 150 ms. The value text and `aria-valuenow` are the new value at once.
- **Undo chip** (Study). A secondary pill with its key hint that offers itself for 5 seconds after each answer, then fades out and cannot be clicked. It only fades; it never moves. It names the answer it undoes, "Undo Good" (the answer's word is the answer button's own label), so the last answer is in text and not only in the session bar's colour (WCAG 1.4.1, 1.4.11). It is as wide as its longest label, so the bar never shifts. When it goes, its slot shows the answer's name alone ("Good", `fine`, `--label-2`) until the next answer or an undo, so the last answer is never colour alone (owner, 2026-12-23). The name fades with the chip, sits at the slot's leading edge, can't be clicked, and is hidden from assistive tech, because the status region says the rating with the next card (not yet after a session's last answer: a known gap, after v1).
- **Toolbar.** 48 px with the bar material. Its hairline and material appear once content scrolls beneath it (§2.5). Title in `ui` semibold; its buttons are `md`.
- **Sidebar.** As app chrome: rows 32 px, `ui` labels, icons in `--label-2`, the selected row a `--fill-2` row with radius `--r-sm` (`--fill-1` while the sidebar has focus, as on macOS; `--fill-3` is too faint to mark a selection), group headers `fine` semibold in `--label-2`. As a content list (the deck list): rows 44 px with `reading` names.
- **Segmented control.** A `--fill-3` pill track with a pill thumb; labels `ui`.
- **Table.** Regular rows 44 px in `reading`; compact rows 32 px in `ui`; header `ui` semibold in `--label-2`. Selected rows are filled with the accent while the table has focus; without it they keep a tint (`--accent-text` at 18 %) and a 3 px `--accent-text` bar at the leading edge, so a selection never passes for a stripe. Virtualisation reads the row tokens.
- **Inputs.** `reading` text, radius `--r-sm`, `--control-border` kept, at least 36 px tall. A label above a field is `ui` in `--label-2`.
- **Grouped form** (Settings-style rows). Rows at least 44 px, label `reading`, footnote `fine`, groups as tiles on the page colour. A group's header is a small `ui` caption by default, or a title (`tile-title`, label colour, an `h2`) where the screen asks for one (Settings). An explanation can sit behind an **info hover** instead of a footnote (below).
- **Info hover (ⓘ).** A small Jade ⓘ (accent colour) right after a setting's or a group's name (or, for a group with no visible header, at the header's place), named "About {name}". Pointing at it, or reaching it with the keyboard, shows the explanation after the same short pause (300 ms) in a bubble: the popover surface with a Jade edge and a faint Jade wash, `ui` text, at most 18 rem wide and scrolling when the window is short, growing from the ⓘ on `spring.snappy` (opacity only under Reduce Motion; a solid accent edge and no wash in high contrast). The bubble can be hovered and hides 150 ms after the pointer leaves both; while the ⓘ has keyboard focus, the pointer passing over it doesn't close it. A click, Enter or Space pins it: then only a click outside, Escape or another press closes it, and a click inside it (selecting its text) keeps it open. Tab closes it and moves on; Escape during the pause cancels it. Focus never moves into the bubble on its own (a pinned one that takes focus shows the focus ring); Escape leaves focus on the ⓘ. The same text is the described thing's accessible description (the control, the group, a list, a region or a tab panel), so screen readers hear it without opening anything. For explanations only: a message that says why something is off or what went wrong stays visible.
- **Menus, popovers, tooltips, command palette.** Items `ui`, shortcut hints `fine`.
- **Dialog and sheet.** `section-title`, a `reading` explanation, pills; the destructive pill on the right.
- **Empty state.** `section-title`, one `reading` sentence in `--label-2`, one primary pill, centred in the free space.
- **Skeleton.** Mirrors the screen's tiles (same radius, same positions), so content arriving does not shift the layout. Shown only after 150 ms.
- **Charts.** Tick labels `fine`, legends and captions `ui`, tile titles `tile-title`. An axis that reaches 10,000 uses short labels throughout ("2K", "1.5M"), while the tooltip, the data table and the spoken summary keep the full number; a chart of whole numbers has whole ticks only. A small control (Count / Time) sits at the end of the title's row and wraps below it when there is no room. Series colours and their contrast tests are unchanged.
- **`<kbd>` hints.** `fine`.
- **Links.** `--accent-text`; inside prose they are underlined, so colour is never the only cue.

---

## 4. App structure & navigation

```
┌───────────────┬───────────────────────────────────────────────┐
│  Sidebar      │  Toolbar: title · search (⌘F) · + Add · Sync  │
│  ─ Today      ├───────────────────────────────────────────────┤
│  ─ Decks      │                                               │
│  ─ Browse     │            Main content                       │
│  ─ Statistics │                                               │
│  ─ Insights   │                                               │
│               │                                               │
│  ⚙ Settings   │                                               │
└───────────────┴───────────────────────────────────────────────┘
```

- Sidebar is collapsible (⌘⌃S) and resizable (180–320 px); remembers state.
- Navigation is a stack with ← / → (⌘[ / ⌘]) like a native app.
- **A build without sync (v1, A-V1-NO-SYNC-PLUGINS) shows no Sync anywhere in the frame:** no toolbar button, no ⌘⇧Y, no palette entry, no File › Sync in the native or the Windows ••• menu, and nothing syncs at launch or on close. The build-time flag `app/src/platform/features.json` decides (`featureEnabled`); plugins work the same way (no plugin runtime).
- The sidebar lists the screens (Insights only while its setting is on), and **Settings is pinned to its bottom edge** (A-SIDEBAR-SETTINGS): a `SidebarButton` that runs the same `openSettings` action as ⌘, (no second path), shown with the selected fill and `aria-current="page"` while Settings is showing. It is the next Tab stop after the tree, not a tree item, and it goes with the sidebar when the sidebar is collapsed.
- Separate windows (multi-window allowed): **Add**, **Browse**, **Note Types**, **Card Info**. Each restores size/position. **Settings** opens in the main window, as a screen (⌘,, the menu, the palette or the sidebar); from another window (Browse, Add), or from the macOS menu with no window open, `openSettings` opens it in a window of its own.
- ⌘K command palette searches actions, decks, note types, settings and recent notes.
- **One visual language on every screen** (§2.2): `reading` content, 44 px rows, tiles on the page colour. How a screen *opens* follows its job:

  | | Opens with a title | Tool screens |
  |---|---|---|
  | Which | Today, Deck overview, Stats, Insights, Onboarding, Card info, the done state, every empty and error state | Browse, Add/Edit and the field editor, Image occlusion, Note types, Deck options, Settings, Import/Export, Maintenance, Profiles |
  | Opening | `screen-title`, one `lead` sentence, one primary pill (`lg`), then tiles. On Today and the deck page these three sit inside the first tile, the hero tile (§5.1, §5.2). Secondary actions are plain links beside the pill or live in the toolbar | Toolbar, then content. No large title above a table or an editor; a window or sheet title is `section-title` |

  Study opens with the card (§5.3).
- Sidebar and toolbar follow §3. The sidebar folds away below 700 px of window width (`--breakpoint-fold`). The stylesheet folds it, so the fold happens in the same layout as the resize, never one frame later. In a narrow window the toolbar's sidebar button opens it as a peek, which closes after a choice and whenever the window crosses 700 px. Widening brings back the choice made in a wide window. Under the macOS overlay title bar the toolbar's room for the window controls follows the same rule.
- Screen changes, scroll position and focus follow §2.5: Back restores the scroll position, focus lands where the user expects after every navigation, and a key pressed straight after navigating acts on the new screen. The focus rule: focus that has nowhere to be after the swap (it was on the old screen, or a palette or menu closed onto a removed element, so it is on `<body>`) moves to the new screen's h1, made focusable with `tabindex="-1"`, with no scroll. Focus that is somewhere (the sidebar, the toolbar, a field the user already clicked in the new screen) stays. If the heading arrives later (its code or data still loading), focus follows it when it appears, for up to 3 s, and stops waiting at any key or pointer press or once focus is elsewhere, so it never takes focus the user has moved. The heading shows no focus ring: it is not a control and is not in the tab order (WCAG 2.4.7 asks for a visible indicator on keyboard-operable components); the next Tab continues from it into the screen. Every state of every screen has exactly one h1.

---

## 5. Screens

### 5.1 Today (home)

```
┌──────────────────────────────────────────────────────────────┐
│  ◔ 0      Good morning                    12 day streak      │  hero tile, 32 px padding
│  studied  14 cards are waiting.           ▢▢▢▢▢▢▢▢▢▢▢▢       │  ring · screen-title · lead · the 12-week map
│           About 3 minutes.                Last 12 weeks      │
│           ( Study All )                                      │  the one primary pill, 44 px
└──────────────────────────────────────────────────────────────┘

Decks                                                + New Deck    section-title · plain link

┌─────────────────────────────┐ ┌─────────────────────────────┐
│ Biology                   › │ │ Japanese                  › │  deck tiles (§3), two across
│ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬ │ │ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬ │
│ ● 1 new  ● 3 to review      │ │ ● 2 new  ● 4 to review      │
│ Cells             ( Study ) │ │ Kanji, Vocab N5   ( Study ) │
└─────────────────────────────┘ └─────────────────────────────┘
1 deck has nothing due today.   All decks ›                         ui, secondary · link to Decks
```

- **Hero tile.** Today's ring (`--success`), a `screen-title` greeting by time of day, and one `lead` sentence in plain words: "**14** cards are waiting. About **3 minutes**." (time estimated from the user's average answer time per card type; A-P05.05; an hour or more reads "1 h 47 min"). After a session: "8 cards to go. About 2 minutes."; with nothing left: "Everything due is studied." and no pill; with nothing due and nothing studied: "Nothing is due today." and no pill.
- **The ring** shows today's answers as "**25** studied" (owner, 2026-12-02), never "of N": the core counts answers (repeats included) and the sentence counts cards, so a total would mix the two. It fills by answers ÷ (answers + cards still due); with nothing due and nothing studied it is empty and reads "0 studied". Its spoken value is "25 answers today".
- **Words for translators.** Each sentence is one message with its number inside (`{count}`), so a language puts the number where it belongs; the number is set in bold where the message places it. Lists of names (a tile's subdecks) use the locale's list style. The one primary pill is **Study All**. It has no page-wide key: Return presses whatever has focus (owner, 2026-12-02).
- **The long view** sits in the same tile: the streak in days as a `display` numeral with its label, above the 12-week map. The streak is collection-wide and comes from the core (CCR-STUDY-SUMMARY); it is a fact, never a warning (§1, principle 6). With no streak nothing is written there, but the line keeps its place, so the map and the tiles below land where the loading screen held them. The tile becomes one column when it is narrow. On a first load the decks, Study All and the streak show as soon as they are read; the ring, the sentence and the map come from today's statistics, which take longer on a big collection, and fill the places held for them (PERF-START); the sentence is laid out unseen meanwhile, so Study All doesn't move when it wraps in a narrow window.
- **Deck tiles** (§3): one for each top-level deck **that has cards due**, in the order the core keeps decks (by name, as Anki does), **at most eight** (owner, 2026-11-30: "Due decks, max eight"). Each has its own Study pill, always visible (owner-approved flow change, 2026-11-30; before, Study was a hover icon and a menu item). Clicking the name opens the deck.
- One line under the tiles says what is not shown ("192 more decks have cards due. 40 decks have nothing due today.") and links to **Decks** ("All decks", or "Your deck" when there is only one; no count; every number on Today and the Decks page's lead count top-level decks; A-HOME-DECKS-LINK, DECK-COUNT-TOPLEVEL); the whole tree is managed on the Decks page (§5.1a). The reason is in `reports/AW-EXPLORE.md`: with 200 decks, a tile for each is a wall, and tiles cannot hold a deep tree.
- **New Deck** is a plain link beside the "Decks" heading (⌘⇧N).
- Empty state (new user): the Empty state of §3: "Start by importing a deck or creating your first one", primary pill Import…, New Deck as a secondary pill and Try a Sample Deck as a link. "Empty" means no decks, or only an untouched Default deck with no cards (core's `totalCards`); a Default that holds cards with nothing due shows the day, so it stays reachable.
- When today's stats cannot be read, the ring is left out (its number is unknown, not 0) and the sentence never says "Nothing is due today."
- Error: the message and Try Again. While it tries again the error stays and the button shows it is working, so nothing blinks and the title moves at most once.
- States in the gallery: empty, loading, error, done, nothing due and nothing studied (`today-none`), worst case (long, CJK and right-to-left names, a count of 1, counts in the thousands, a dozen subdecks, 200 decks).

### 5.1a Decks

Approved by the owner on 2026-11-30 with the Today rule of §5.1: the deck list and its management move here from Today. (Before, `decks` was an empty placeholder screen and Today's list was the only place to manage decks.)

The whole deck tree, for finding and managing. A screen that opens with a title (§4): `screen-title` "Decks", one `lead` sentence with the totals, then **the deck list in one tile**: 44 px rows with the name, three plain coloured counts under labelled column headers (zero values dimmed, A-Q19), disclosure for subdecks; hovering or focusing a row reveals a small Study pill and the ••• menu (Study, Add Cards, Statistics, Options, Rename, Export, Delete; the same menu opens on right-click and the context-menu key). Drag a deck onto another to move it inside (decks are kept in name order, as in Anki, so a drag never reorders); ⌘⌫ deletes (undoable). Inline rename on Return. With 200 decks the list is measured; it becomes virtualised only if that shows a cost.

The lead counts the top-level decks, the rows the list shows ("4 decks, nothing due today."); subdecks are neither counted nor mentioned, so the number does not change when a deck is expanded (owner, 2026-12-05: "Top-level only"; DECK-COUNT-TOPLEVEL). Each row's counts are whole and grouped by the locale ("18,204"), as on Today, and a name cut to fit shows whole in a tooltip. An empty collection shows the welcome of §5.1 inside the tile (primary Import…, Try a Sample Deck as a link); New Deck stays in the header, and the lead line keeps its height. Error and Try Again as on Today. Gallery: `decks`, `decks-worst`, `decks-loading`, `decks-error`, `decks-empty`.

### 5.2 Deck overview

```
┌─ hero tile ──────────────────────────────────────────────────┐
│ ‹ Today                                       plain link, sm │
│ Japanese                                   2      0      4   │  screen-title · display
│ The N4 list from the textbook, plus…     ● New ● Learning    │  reading (680 px) · ui + dot
│                                           ● To Review        │
│ ( Study Now · 1 min )  Custom Study…  Options ›  Browse Deck › •••
└──────────────────────────────────────────────────────────────┘
┌─ Coming up ──────────────────────────────────────────────────┐
│  12    4    0    7    3    9    1                            │  fine, tabular, above each bar
│  ▇▇   ▃▃   ──   ▅▅   ▂▂   ▆▆   ▁▁                            │  today success, others fill-1
│ Today Thu  Fri  Sat  Sun  Mon  Tue                           │  fine
└──────────────────────────────────────────────────────────────┘
```

- **Since the owner's choice (2026-11-30) the opening is one hero tile**, not text on the page: the sketch above shows the parts, and they sit together in a tile with 32 px padding. The deck name is the `screen-title` (a long name wraps; only a word too long for a line breaks inside itself), the description (markdown) is `reading` text under it in the prose width, the actions come under that, and the three numbers stand at the tile's end side. When the tile is narrow the numbers go below and may wrap.
- **Back** is a small plain link above the name. With history it always goes back, and says where: "‹ Today", "‹ Decks", or "‹ Back" for any other screen (a deck opened from Browse's filtered-deck sheet, say). With nothing to go back to (the app opened on this deck) it reads "‹ Decks" and goes there.
- The one primary pill is **Study Now** (↩) and carries the time estimate ("Study Now · 1 min"; "Study Now" when core has none). Custom Study… (it asks, so "…"), Options › and Browse Deck › (they go somewhere, so a chevron) are plain links beside it. A filtered deck shows Rebuild, Empty, Edit Filtered Deck… and Browse Deck › there.
- **•••** ends the row (owner, 2026-12-03): **Statistics** (Statistics pinned to this deck), **Edit Description…** (a sheet with the description editor; not on filtered decks), **Export…** (the app's export sheet, scoped to this deck), then **Rename…** (a small sheet that opens on the deck's own name every time; renames the deck's own name, keeping its parent, as the Decks page's inline rename does; "::" nests it). Edit Description… asks "Discard your changes?" before Done, Escape or a click outside closes it over unsaved text. The ••• is there in every state with a deck, the empty state included.
- **Big tabular numerals** (`display`, label colour) for New / Learning / To review, each label with its data-colour dot; a zero is dimmed (`label-3`, A-Q19).
- "Coming up" tile: the next 7 days of due cards as bars scaled to the largest day, each with its number above it and its day under it ("Today", then the locale's short weekday, counted from the scheduler's day start, so between midnight and the rollover hour "Today" is still yesterday's date); today's bar is `--success`, the others a quiet fill (the numbers carry the values). Today includes overdue cards. One spoken sentence for the chart. With nothing due in the week, one line says so.
- When nothing is due: a calm completion state inside the hero tile, in place of the numerals: a check mark, "Done for today", when the next card is due (a live countdown while learning cards are pending), otherwise when the next study day starts (never "new cards arrive": the deck may have none left), the reasons when a limit or burying holds cards back, then the links (Unbury Cards as the pill when cards are buried). Coming up stays below.
- An empty deck (no cards, not filtered): the hero tile holds the empty state (primary Add Cards, Import… as a link, •••); no Coming up. Loading: the hero's shape with its Back link real from the first frame. Error: inside the hero tile, Try Again (busy while retrying, so nothing jumps) and Back to Decks.
- States in the gallery: `deck-overview`, `deck-filtered`, `deck-done`, `deck-done-learning`, `deck-done-limits`, `deck-empty`, `deck-loading`, `deck-error`, `deck-worst`.

### 5.3 Study (the reviewer) — the most important screen
- **Focus layout** (Settings › Study › Reviewing › "Focus mode while studying", on by default; owner, 2026-12-05. Off, Study is laid out like any other screen: the sidebar as the user saved it and the full toolbar. The switch applies at once and is kept with the other UI preferences): opening Study folds the sidebar away; the sidebar toggle opens it for that visit only, and nothing is saved: leaving Study brings the sidebar back as the user had it. The toolbar goes quiet, because the Study bar below carries the deck path, the counts and the ••• menu (AW-REF-c3): at its usual 48 px, with no motion, it shows only the Windows menu, the sidebar toggle and sync; Back, Forward, Search and Add leave it (End Session stands in for Back; the others keep their shortcuts and the command palette), the screen title stays only as `main`'s visually hidden name, and leaving Study brings everything back at once. Optional full-screen (⌃⌘F). Moving the pointer to the top edge reveals controls.
- Every card gets a frame page of its own; the next one is loaded ahead, so nothing is seen of it.
- **Card surface:** near the top, 32 px under the Study bar (owner, 2026-12-05: "Near the top after all"), **anchored at its top edge**, so showing the answer never moves the question and the card grows downward; reading width 560 / 720 / 960 px (Settings › Study; owner: "keep the current Narrow, Default, Wide standards"), `--r-xl`, a 1 px `--separator` hairline ("Old frame, subtle"; `--control-border` under `contrast-more`), flat: no shadow. The card fills its frame edge to edge (owner, 2026-12-05: "Card fills the frame"; STUDY-CARD-FILL): the tile has no padding and clips the card frame to its radius, and the note's own `.card` background (on the frame's `body`, so it paints the whole frame) shows up to the hairline; `--bg-content` sits beneath only for a note whose `.card` is transparent. The reading inset comes from inside the card: the frame's `body` has Anki's `margin: 20px` (anki-ref `ts/reviewer/reviewer.scss`), which a note's own `.card` margin overrides as in Anki; the stock note types' padding gives 24 px top and 20 px sides, applied once because `.card` is the frame's `body` only, as in the reference reviewer (anki-ref `qt/aqt/reviewer.py:338`, `ts/reviewer/index.ts:238-241`; CARD-QA-CLASS). The reported height includes the body margin. Card HTML renders in the sandboxed iframe and keeps its note type's own styling (parity). The tile takes its new height at once and the new content fades in: height is not animated (motion is transform and opacity only, §2.5).
- **Bar** (`ui`), from start to end: a round button that leaves the session; the last two parts of the deck path joined by "›" (never the raw `::`; the whole path in a tooltip); in the middle the **session bar** (§3); then the **undo chip** while it lives and the last answer's name after it (§3), the three counts in their colours (semibold, tabular, the current card's count underlined, each with a tooltip and the group with one accessible label), and the ••• **More actions** menu. The counts follow the "show remaining counts" setting.
- **Question state:** one wide **Show Answer** pill, 44 px (Space / ↩), in the answer bar, tinted, not filled (owner, 2026-12-05): `--accent-text` label and a 1 px `--accent` border (a border, not a ring: buttons stay shadow-free at rest) on `--fill-3`, with the `<kbd>` hint in the label's colour. The outline is at least 3:1 against the page in every built-in theme (lowest: Deep Jade light, 4.09:1). Disabled, the hue goes and the border turns clear, so the box never changes.
- **Reveal:** the answer section fades in within 120 ms and does not move (the card frame fades everything from `#answer` down, the same under Reduce Motion; a card with no `#answer` has no reveal motion). The fade starts from opacity 0 (its one keyframe sits at offset 0) and waits at 0 until the answer has settled (its images, fonts and MathJax loaded, at most 1.5 s) and the frame has grown to that settled height, then fades in once at full size; if the host has not grown the frame 300 ms after that, it fades in anyway. The host sets the frame's and the tile's height in the task that receives it, so no frame shows the answer cut off (STUDY-REVEAL-JITTER; owner, 2026-12-05: a slow answer image or font is "Wait, then show"). Known edges: content that grows after the answer has settled (an image slower than the 1.5 s settle) is not waited for again, so it grows the card after the fade, as before; and answer audio starts when the answer settles, up to 300 ms before the fade if the host is slow to grow the frame. If the frame never settles (it has no width), the fade plays after 1.8 s anyway. The question stays where it is; the page scrolls to `#answer` if needed; audio autoplays per settings.
- **Answer bar:** four **answer buttons** (§3), **Again · Hard · Good · Easy**, always at the same place at the bottom. All four look alike. Keys 1–4 grade from anywhere in the reviewer; Space/↩ = Good, except when a button or link has keyboard focus (an answer button, the undo chip, End Session, •••): there Space/↩ press that control, as a native button does. While an Undo or Redo is in flight no answer is taken, so the session bar cannot drift. Optional "two-button mode" (Again / Good) follows the same rule. The bar keeps one height in both states: Show Answer and the answer row share one grid cell and the one not in use is invisible, inert and hidden from assistive tech, so the card area (and the card anchored in it) never moves on reveal or on the next card, at any text size.

  ```
   ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
   │  in under 1 min  │ │  in under 6 min  │ │  in under 10 min │ │    in 4 days     │   ui, label-2
   │     ● Again      │ │     ● Hard       │ │     ● Good       │ │     ● Easy       │   ui semibold + dot
   │        1         │ │        2         │ │        3         │ │        4         │   fine, label-2
   └──────────────────┘ └──────────────────┘ └──────────────────┘ └──────────────────┘   all four alike, --fill-3
  ```
- **Next card:** the card tile stays where it is and its content fades in within 100 ms, with no movement. The answer just given shows at the leading end of the session bar (§3). Again uses the same motion (no punishing effects). Nothing else may share the answer's frame: the answer is written at once, and the queue refresh (counts, prefetch of the card after next) waits until the next card has painted, or until the user reveals or answers again (`features/study/paint.ts`). Budget: answer to the next card within 50 ms (the `answer-to-next` measure, `e2e/study/reviewer.spec.ts` rule 5); the next card's first visible frame comes within 2 frames of the answer's commit (the frame the active slot changes) and its fade ends within 9 frames (rule 2, counted in frames so a busy machine can't fail it; FLAKE-REVIEWER-TIMING). The frame-time probe (§2.5) times each card change; on a device where 3 of the last 5 miss the frame budget, the next card swaps in at once with no fade. Under Reduce Motion the fade stays (it has no movement) and is still timed.
- **Undo:** the undo chip offers itself in the bar for 5 seconds after each answer (owner-approved flow change, 2026-11-30); ⌘Z / Z work at any time; a toast "Undid Answer" confirms (it names the action, and has no Redo button in v1). In Study a toast sits 16 px above the answer bar, at any bar height, and never lies on it: right after Undo the user wants to answer again The Add window's bar works the same way, because "Added" follows every add. Any bottom bar that holds the button to press next takes `keepToastsClear` (design/primitives/toast-room.ts) as its ref (PASS-C).
- **Quick actions** (menu + shortcuts): Edit (E, opens inline editor sheet without leaving the session), Flag (⌘1–7), Mark (*), Bury card (−) / note (=), Suspend card (@) / note (!), Card Info (I), Replay audio (R / F5), Record own voice (V), Options (O), Delete note (⌘⌫).
- **Type-in answer:** native-styled text field inside the card; on reveal shows a character diff in the reference's own colours, the same in light and dark: black text on green for right (`#afa`), on red for wrong (`#faa`), on grey for missing (`#ccc`). Colour is not the only mark (WCAG 1.4.1): wrong text is also struck through and missing text underlined, and both marks survive forced colours. The rules are the card frame's defaults (`card-frame/frame.html`), placed before the note's CSS, so a deck can override them (STUDY-WIRE).
- **Timer** (if enabled) shows quietly in the toolbar; session time-limit reached → gentle sheet with "Keep going / Stop for now".
- **End of a session** (rare, so it is a moment; §1 rule 12.4). Centred on the page: today's ring running from its old value to the new one (transform only, at most 400 ms; the old value is Today's last data in the query cache, so after a cold start there is no old value and the ring shows the new one at once), the ring's "N studied" is the screen's one number (owner, 2026-12-05: "7 studied looks better"); it is today's total, as on Today ("53 studied" after 50 this morning and 3 now), not this session's count. The section's heading "Session complete" is visually hidden while the ring shows and visible when there is no ring, one `lead` sentence with the streak ("That makes a 13-day streak."; when this session extended the streak, its number ticks once from the old value, Today's last data in the query cache as for the ring, so a cold start or a new streak doesn't tick: the old number rises out as the new one rises in, in a slot as wide as the wider of the two, so nothing else in the sentence moves; translate and opacity on `spring.snappy`, starting `--motion-stagger` after the ring's sweep; the sentence stays one translated string, split at its number; screen readers get the final sentence only; under Reduce Motion it is the final sentence, still (AW-MOTION-c); on the first day of a streak it reads "Day 1 of a new streak."; with no streak value the sentence is absent), three facts as small tiles (`--r-tall`; a `section-title` numeral over a `ui` label): time studying (the sum of answer times, the number Statistics shows), answers remembered of answers given ("6 of 7 answers remembered": a card answered twice is two answers), and the time until the next card (a live countdown while learning cards are pending and the wait is above 0; when it reaches 0 the session restarts in its scope and the card shows; otherwise when the next study day starts, "Tomorrow" or "Later today" over "Next study day", which promises no card). Then the one primary pill: **Keep going** (no count: the tree's due count can overstate what the queue gives; owner: "Keep button, drop number") when cards are still due today in other decks and the session was not already over the whole collection (owner-approved flow change, 2026-11-30: it studies the set Study All would give at that moment, inside today's limits, and never passes a daily limit), with Back to Today as a link beside it; when nothing is left, Back to Today is the primary pill and Custom study a link (on a deck session only: a session over the whole collection has no deck to apply it to). When the end screen appears, focus moves to its primary pill if the old focus is gone; after Keep going it returns to the card area. Data: the next-card time comes from `studyCongratsInfo`; the streak (`statsStudyStreak`), and the cards, answers, remembered answers and time of this sitting (`studySessionSummary` since the mark `studySessionMark` gave when Study opened; "Keep going" keeps the mark) come from the core. They are asked for without holding up the first card. Where a value is missing, its part is absent; React computes none of them.
- **Performance:** next card's HTML and states are prefetched; answer → next card < 50 ms.

### 5.4 Add & Edit note
- Window (can stay open). Header: **Note type** picker and **Deck** picker (searchable comboboxes), History menu.
- Fields stacked as labelled rich-text boxes; label shows field name, description as placeholder; pin icon = sticky; per-field collapse; `plain_text` fields use a plain editor; RTL support.
- Floating format bar on selection: Bold, Italic, Underline, Super/Subscript, Color, Highlight, Clear formatting, Lists, Link, **Cloze** (⌘⇧C new / ⌥⌘⇧C same number), MathJax inline/block, Image, Record audio, HTML editor toggle (⌘⇧X, CodeMirror).
- Paste: images/audio become media files; HTML cleaned (strip styles unless ⇧-paste keeps them).
- Drag & drop pictures and sounds into fields. The native window takes every file drop: the shell sends deck files to Import and offers the others to the field under the pointer (`features/editor/dropped.ts`), which puts them after its content and leaves the HTML view for the rich text. The paperclip in the field's row picks a file.
- **Tab goes from one field's text to the next.** A field's row of buttons and its format bar are toolbars (one Tab stop each, arrow keys inside), and they are Tab stops only while focus is in that field: Shift+Tab from the text reaches them. A collapsed field keeps its row in the Tab order.
- Tags: token field with autocomplete and hierarchical suggestions.
- Inline **duplicate warning** under the first field with "Show duplicates".
- **Preview** toggle (⌘P): side panel rendering each card the note will generate, with card switcher. Shows "This note will create 2 cards".
- **Add** (⌘↩) → toast "Added" with Undo/Edit; sticky fields keep values; focus returns to first non-sticky field.
- Edit mode (from Browser/Reviewer): same editor, autosaves after 600 ms idle and on blur; shows "Saved".
- Look: a tool screen (§4). Field labels `ui`; field text `reading`; field editors keep their outline. The format bar is a flat pill-shaped strip. **Add** is the one primary pill. Image occlusion: tool labels and hints reach the 12 px floor; the canvas is untouched.

### 5.5 Browse
- Three panes: **sidebar** (Saved searches, Today [added, edited, studied, again], Flags, Card state, Decks, Note types, Tags), **table**, **inspector** (Editor | Preview tabs).
- Search field with syntax-aware autocomplete (`deck:` suggests decks, `tag:` suggests tags, etc.), inline error explanation, ⌘F focus, history.
- Cards/Notes mode toggle (⌘⌥T). Column chooser via header context menu; sort by clicking headers; row density compact/regular.
- Bulk actions in toolbar & context menu: Change Deck (⌘D), Change Note Type, Add/Remove Tags (⌘⇧A / ⌘⌥⇧A), Flag, Suspend (⌘J), Bury, Forget, Set Due Date (⌘⇧D), Reposition, Find & Replace (⌘⌥F), Find Duplicates, Toggle Mark (⌘⇧K — ⌘K stays reserved for the command palette), Card Info, Export, Delete (⌘⌫).
- 200k rows scroll at 60 fps; first page < 150 ms.
- Look: a tool screen (§4). Regular density is the default: 44 px rows in `reading`. Compact is the user's choice: 32 px rows in `ui` (owner, 2026-11-29). Sidebar rows follow the chrome sidebar; its group headers are `fine` semibold. The footer count and the modifier hint are `fine`. Zebra striping stays if it still reads calm; a hover highlight may replace it.

### 5.6 Deck options (presets)
- Sheet/window in **grouped Settings style**. Top: preset picker with "Used by 3 decks", Save (⌘S) with unsaved-changes guard, ••• (Add, Clone, Rename, Delete, Save to all subdecks).
- Sections: Daily Limits (preset / this deck / today only), New Cards, Lapses, Display Order, **FSRS**, Burying, Audio, Timers, Auto Advance, Easy Days, Advanced.
- Every option has a one-line footnote and an ⓘ popover with a fuller explanation.
- **Live previews:** learning steps → "Again <1m · Hard 6m · Good 10m → graduates in 1d"; FSRS desired retention slider → estimated daily workload chart and expected retention; Optimize button shows progress, then old→new log-loss/RMSE comparison.
- Validation inline (e.g. steps must be positive; "1d" learning step > graduating interval warning).
- Look: the grouped form of §3. Groups are tiles on the page colour; rows at least 44 px; labels `reading`; footnotes `fine`; live previews `ui`. Save is the one primary pill.

### 5.7 Note types
- Master list + detail. Detail tabs: **Fields** (drag to reorder, rename, options), **Cards** (template editor: Front / Back / Styling tabs in CodeMirror with field-name autocomplete, live preview using a real or sample note, light/dark preview toggle, error banner), **Options** (sort field, LaTeX).
- Changing schema-breaking things warns: "This will require a full sync."
- Look: a tool screen (§4). Master list rows 44 px in `reading`; tabs `ui`; CodeMirror keeps its mono size.

### 5.8 Stats
- Scope picker (deck / collection) and SegmentedControl (1 Month · 1 Year · All).
- Opens with a `screen-title`, the scope and period controls beside it. Insights (dashboard, deck, card and map views) follows the same rules; its KPI numerals are `display` in the label colour and the card map keeps its own cell tokens. See §5.8a.
- Charts sit in tiles on the 980 px grid, 12 px apart; the calendar heatmap spans its tile; the retention table is `ui` under a labelled header.
- Tile grid of charts: Today, Future Due, Calendar, Reviews, Card Counts, Intervals, Difficulty/Ease, Stability & Retrievability (FSRS), Hourly Breakdown, Answer Buttons, Added, True Retention table.
- Charts: clean axes, no chart junk, hover crosshair + tooltip, accessible data table fallback, light/dark aware.

### 5.8a Insights
A per-deck dashboard of a few plain numbers, a map of every card, and one card's own record (phase 18; owner answers A-P18, A-INSIGHTS-COLUMNS, A-INSIGHTS-WRONG-ONLY, A-RTL-CHARTS, which overrules A-INSIGHTS-RTL-CHARTS, and A-STREAK-ORPHANS).
- **Off by default** (A-P18). Settings › Appearance › Insights turns it on (`insights.enabled`, undoable config); once on, it stays on in later sessions. Off: no sidebar item, no palette entry, nothing requested, and the Insights route falls back to Today. On: a sidebar item directly after Stats and an "Insights" entry in the palette's Go To group. Main window only; no window of its own.
- **Local only.** No network, no AI, no telemetry; no polling.
- **Dashboard.** Title "Insights" and a Period control ("This week" / "This month", session state, resets to week). A deck tree: chevron expands, the rest of the row opens the deck. Columns, by their labels: Deck, "How often you remember" (true retention, with its delta and an info tooltip), "Remembered now" (FSRS) or "Well-known cards" (mature share), "Due today" (with "N overdue" and "Next 7 days: N"), "Average time per card", "Time today", "Time total", "Active days". When the tree is narrow, columns drop in this order: Time total, then Active days, then Average time per card, then mastery; retention, due and time today always stay (A-INSIGHTS-COLUMNS). The breakpoints are container queries on the tree, so they follow its own width (sidebar open or closed), not the window's. The tree is a table, not a tile grid: the screen takes the window's full width (32 px side padding, no `--width-page` cap), so a wide window shows every column. The title sits above one tile that holds the tree. No sparklines in the tree. Parent rows are computed over the whole subtree, never averaged.
- **Deck screen.** Breadcrumb, Period, links "Detailed charts" and "Open in Browser". Six KPI tiles, by their labels: "How often you remember" (true retention), "Remembered now" or "Well-known cards" (mastery), "Workload", "Average time per card" (speed), "Time spent studying" (time engaged) and "Active days" (consistency). Each is a §3 tile with §2.2 type: label in `ui`, the value as a `display` numeral in the label colour (a size smaller when the text is long), and a sparkline where the spec gives one (Workload shows seven forecast bars instead; mastery has none). Two tiles show a delta against the previous window: retention in points, Active days in days. A delta uses the positive and negative text tokens with an arrow and a spoken verdict, and stays neutral when it rounds to zero; the other tiles have no delta. A value that cannot be computed reads "No data", never 0 or an em dash. Retention from fewer than 20 reviews is dimmed (secondary label colour) and its tooltip says "Based on N reviews."; the same on the Dashboard.
- **Trouble spots.** One tile with three lists: "Cards you keep forgetting" (leeches), "Hardest cards" and "Hardest tags". Each item opens the Browser with the search core built for it. An empty list reads "Nothing here. Nice."
- **Card map.** One composite widget (roving tabindex; arrows, Home/End, PageUp/PageDown; Enter or Space opens the card). Tiles are plain elements, never card HTML. Themes, under "Colour by": Last answer (green right, red wrong, unseen in the content colour with a visible border) and Ratio (OKLab mix of the two tile colours by right/(right+wrong)). Every tile also carries a glyph (check, cross, none), so colour is never the only cue; in Ratio the glyph is a check when at least half the answers were right, else a cross. On suspended and buried tiles the fill fades, the glyph stays at full strength, a diagonal hatch sits on top, and a tooltip says "Suspended" or "Buried". Filter chips: "Wrong only" (the last answer was wrong, A-INSIGHTS-WRONG-ONLY), "Never answered", "Hide inactive". Sort: Added, Due, Most wrong. "Show as table" gives the same data as a table. Tokens: `--insights-*` in `tokens.css` only.
- **Card detail.** The card in `CardFrame` only (sandboxed, ADR-0006). The right/wrong tally is always shown; the other rows follow Settings (order and visibility). Previous and Next walk the map's current order. "Full card info" opens Card Info.
- **Tone.** Plain and neutral: no flames, no streak guilt, no celebration, no exclamation marks. The deck streak is opt-in plain text on the Active days tile ("Current streak: 12 days", then the longest). It counts only answers on cards that still exist (A-STREAK-ORPHANS).
- **Motion.** The shared screen entrance (§2.5), hover and focus feedback, and the chevron turning on expand. Springs on transform and opacity, none under Reduce Motion; Reduce Transparency honoured.
- **RTL.** Layout mirrors. Time-axis sparklines and the forecast bars mirror too, so time runs right to left; numerals stay as normal (A-RTL-CHARTS, which overrules A-INSIGHTS-RTL-CHARTS).

### 5.9 Settings (⌘, or the sidebar)
Tabbed screen: **General** (language, startup deck, sidebar), **Study** (next-day starts at, learn-ahead limit, show remaining counts, show interval labels, two-button mode, card width, timer), **Editing** (paste behavior, default deck), **Appearance** (theme System/Light/Dark, accent, text size, reduce transparency, reduce motion; **Insights**: Show Insights (off by default, A-P18; while it is off the other Insights controls are disabled and say "Turn on Show Insights to change these."), Card map colours Last answer / Ratio, Card statistics (which rows Card detail shows and in what order, with Move up / Move down; by default Last reviewed, How well you know it, Right in a row and Times forgotten are shown and Average time is hidden), Show study streak on deck screens (off)), **Sync** (account, auto-sync on open/close, media sync), **Backups** (frequency, retention, open folder, restore), **Advanced** (FSRS global toggle, load balancer, new cards ignore review limit, apply all parent limits, developer tools).

Look: the grouped form of §3, as Deck options (§5.6), with three differences (owner, 2026-12-03: titles "Like Today's 'Decks'"; explanations "Move into an info hover and make the info hover Jade themed", opening on "Hover, focus or click"):
- each tab opens with its name as its title, `section-title` (28 px, the size of "Decks" on Today), in the page column, staying put while the settings scroll;
- group headers are titles (`tile-title`, label colour);
- no footnotes or hint paragraphs: every explanation sits behind an info hover (§3) beside its setting's name, its group's title, or (Plugins) the tab title. Messages about state (a feature that is off, an empty list, a failure) stay visible.

### 5.10 Onboarding (first launch)
Three short slides (what spaced repetition is, how answering works, what the numbers mean) → choose **Import a deck** / **Try the sample deck** / **Start empty**. New collections enable FSRS with default parameters (presets imported from Anki keep their own settings). Never show onboarding again unless chosen from Help. The keyboard starts on Next on a slide, so Return goes on and never skips, and on the first choice after the slides; focus never leaves the dialog when a button disappears. A held Return presses only once.

Look: each slide has a `display` headline, one `lead` sentence and one primary pill; the three starting choices are tiles. The gallery renders the slides themselves, so they are in the visual baselines.

### 5.11 Other surfaces
- **Import:** drag a `.apkg/.colpkg/.csv` onto any window → import sheet (options + preview of counts) → results list (new, updated, skipped, duplicates) with "Browse imported".
- **Sync** (only in a build that ships sync, §4; v1 doesn't)**:** toolbar cloud button with states (idle, syncing (animated), error, needs full sync). Full-sync choice dialog explains each side in plain words; downloading over local changes requires typing nothing but shows exactly what will be lost.
- **Card Info:** timeline chart of intervals + table of reviews + FSRS D/S/R.
- **Image Occlusion editor:** canvas with tools Select / Rect / Ellipse / Polygon / Text, zoom & pan (pinch, ⌘+/−, space-drag), grouping, mode toggle, undo stack. Masks have a two-tone outline, the accent text colour over a wider line in the opposite tone (`--bg-content`), because the picture may be light or dark whatever the theme. The mask list scrolls beside the picture, at the picture's height (PASS-C).
- **Command palette (⌘K):** fuzzy search, grouped results, recent actions first, shortcut hints.
- **Look of these surfaces.** Import and export: result lists in `reading`, every count labelled. Card Info: plain-language facts as `reading` rows with `ui` labels; the timeline and review table in tiles. Custom study and filtered decks: a sheet with a `section-title`, `reading` choices and one primary pill. Sync and plugin prompts, the About window and the profiles sheet follow the dialog rules of §3. Maintenance and profiles follow the grouped form.

---

## 6. Platform adaptation

| | macOS | Windows | Linux |
|---|---|---|---|
| Title bar | `titleBarStyle: Overlay`, hidden title, sidebar under traffic lights | Native caption buttons; Mica | Native/GTK decorations |
| Menus | Full native menu bar (App, File, Edit, View, Go, Study, Window, Help) | In-window menu via the ••• button + Alt shortcuts; the same items, without those of a feature the build leaves out (§4) | Native menu bar (Tauri) |
| Modifier | ⌘ | Ctrl | Ctrl |
| Font | System (SF) | Inter (bundled) | Inter (bundled) |
| Text sizes | content 17 px, chrome 14 px | the same | the same |
| Vibrancy | Yes | Mica | Opaque |
| Dark mode | Follow system | Follow system | Follow system (GTK setting / portal) |

Shortcuts are defined once with a `Mod` key abstraction and rendered with the right glyphs (⌘⌥⇧⌃ vs Ctrl+Alt+Shift).

**Unsaved work is never lost silently (ASK-BEFORE-LOSING).** Add, Note Types, the Edit Note sheet (Study, Card Info) and the deck description sheet ask before their window closes, Quit included, and before another screen or item takes their place: "Discard your changes?" with **Discard Changes** and **Keep Editing**. A close asked for during a save waits for its outcome, and nothing typed during a save is dropped unseen: Edit Note keeps it and stays open; Note Types and image occlusion take no input until the save ends; what is typed in Add while a note is being added stays in its field for the next one. Browse saves by itself, so leaving it or quitting saves the last words first (a tag still being typed too), and only a save that failed or takes longer than 5 seconds asks. One question at a time, and none when nothing was changed. The one exception in v1: when the system itself ends the app (Dock > Quit, signing out, shutting down on macOS and Windows), nobody asks. `platform/leave.ts` is the one guard, and any new window or screen that can hold unsaved work uses it. Deck Options asks "Save changes?" instead, as saving is one step there.

**Who gets a key (KEYS-GUARD).** While a sheet, dialog or alert is open, a key, menu item or palette entry never acts on what it covers; only zoom, actions that open another window (not Deck Options, which follows the deck behind the sheet) and Custom Study (which says what to close first) still run. Find does nothing there, but its key is still taken, so no browser Find bar opens. A popover or an ⓘ bubble covers nothing, so it stops no key. In a text field, bare keys and Mod keys that act on a card (flags, Delete Note) edit the text. With the card itself focused, the reviewer's bare keys, the flags, Browse and Find work, and in its type-in box only the flags, Browse, Find and F5 (Replay audio: R is a letter there); Delete Note, Undo and Redo never come from the card. On a card preview elsewhere (Browse, Note Types, Card Detail) only Browse and Find work, and in Browse Find goes to the search box. A letter key is the letter typed, whatever the layout; the key's place counts only for digits, with Alt held, and where the layout types no Latin letter. A Mod key that a screen also uses (`pageKey` in `actions.json`: Mod+B, Mod+F, Mod+1–7, Mod+Backspace) goes to the screen first, so its native menu item shows no shortcut on macOS and Linux; tooltips, the ••• menus and the palette still show it.

---

## 7. Accessibility (non-negotiable)

- WCAG 2.2 AA contrast for all text and controls in both themes and high-contrast mode.
- Full keyboard operation; visible focus ring (3 px `--focus-ring`, 2 px offset, follows radius); logical tab order; focus trapped in sheets/dialogs and restored on close.
- Screen readers: all controls labelled; reviewer announces "Question", "Answer", counts, and button intervals; live region for toasts.
- Respect `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`; in-app toggles mirror them.
- Hit targets ≥ 28×28 px on desktop (44×44 on touch). One exception: the Insights card map's tiles are 24×24 px, 4 px apart (owner, 2026-12-23), because a dense data map is more useful with more cards in view. 24 px is WCAG 2.2 AA's minimum (2.5.8), and the arrow keys reach every tile. Content rows, form rows and the primary pill are 44 px.
- Never rely on colour alone (answer buttons have labels; flags have names; links in prose are underlined). Every count has a label, every icon-only button a tooltip and an accessible name.
- No text under 12 px at text scale 1.
- Text scales to 125 % without clipping or overlap.
- Flat surfaces never cost a boundary a user needs: inputs keep their outline, and tiles gain a hairline under increased contrast (§2.3).
- Forced colours (Windows High Contrast): every state and boundary drawn as a fill or a shadow gets a system-colour equivalent in `design/forced-colors.css` (Highlight/HighlightText for selected and checked states, ButtonBorder for control edges; system keywords only, no tokens). A control whose layered ring the system colours hide gets its ring again in Highlight (colour, width and style only, never the offset). A selected or highlighted row fills with Highlight: its contents follow the row (HighlightText), its controls keep their state fills, rings inside it use HighlightText, and fields in it go back to Field/FieldText. A state change must still change the pixels, and a control's edge must stay visible (`e2e/a11y/forced-colors.spec.ts`; P15.04d).

---

## 8. Voice & microcopy

- Short, warm, plain: "To review", "Learning", "New" (not "due", "lrn", "rev"). "Again / Hard / Good / Easy" stay as is.
- Buttons and menu items use Title Case, as on macOS ("Try Again", "New Deck", "Export…"); everything else (window and page titles, headings, labels, body text) uses sentence case (A-BUTTON-TITLE-CASE, owner 2026-12-03). An action drawn as a plain link is still a button here ("Browse Deck ›", "Custom Study…"). These stay in sentence case: "Keep going" (the owner's wording), links that only lead to more detail ("Full card info"), segments, filter chips, switches, tooltips, and the onboarding choice cards ("Start empty"), whose label is a title with a hint below. No exclamation marks except completion ("You're done for today!").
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
- [ ] No text under 12 px; content is `reading`; only new type tokens are used.
- [ ] One filled primary pill on the screen, sheet or dialog.
- [ ] No resting shadow on tiles, buttons, cards or inputs; no tile inside a tile; no outline drawn around a box (except the Study card's hairline, §5.3).
- [ ] A screen that opens with a title has its title, lead sentence and primary pill before the first tile, or inside the hero tile (§4).
- [ ] Screen changes use the shared transition, and Back restores the scroll position (§2.5).
- [ ] Motion stays inside the budget by frequency (§2.5): nothing done all day moves, a screen change ends within 300 ms, a rare moment within 400 ms.
- [ ] The page tint is behind the screen and nothing but tiles, bars and text sits on it; text on the page passes contrast at the tint's worst point (§2.1).
- [ ] A screenshot budget is small enough to see the smallest change that matters on the screen: the app frame pictures allow 64 px, under the 172 px of one sidebar row, and a `test.fail()` check in `gallery.visual.spec.ts` proves it (G6-FRAME-SENSITIVITY).
- [ ] A single-column grid that holds text may shrink (`minmax(0, 1fr)`): a long name or number wraps or ends in an ellipsis inside its tile, and never widens it.
