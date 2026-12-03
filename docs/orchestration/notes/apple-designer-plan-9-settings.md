# Plan 9: AW-SETTINGS: bigger titles, and explanations in a Jade ⓘ

## In plain words (for wobbblefoot)

You said Settings' titles are too small and every setting explains too much. This step:

- **Titles:**
  - each tab opens with its name as a title the size of "Decks" on Today (28 px);
  - group headers grow to the size of a deck tile's name (21 px), in the main text colour (now 14 px grey);
  - setting names stay 17 px.
- **Explanations:** the grey sentences under settings disappear. A small Jade **ⓘ** sits next to each setting that had one:
  - pointing at it or tabbing to it shows the explanation after a short pause, in a soft Jade-tinted bubble;
  - clicking it or pressing Enter keeps it open until you click away or press Escape;
  - screen readers still read the explanation with the setting, without opening anything.
- Messages that tell you *why* something is off (for example "Turn on Insights first") stay visible, because they aren't explanations.
- The old small type that is left in Settings moves to the new type scale.
- The menu bar stays the system's own (your answer: "Menu bar: redraw? NO").

Nothing about what any setting does changes.

## Context

- **Owner, via the master's questions (A-SETTINGS-COPY)**, verbatim: "Also in settings, The font sizes are too small for the titles and there is over explanation for what a particular setting does." Explanations: "Move into an info hover and make the info hover Jade themed".
- **The title answer needed a second look.** The option chosen earlier said section titles match "Last 12 weeks" on Today. That is a 14 px caption, the size Settings' headers already are.
- **Owner, asked directly this session (AskUserQuestion)**, verbatim options:
  - "Like Today's 'Decks' (Recommended)": the page title at `section-title` (28 px), group headers at `tile-title` (21 px), setting names 17 px;
  - "Hover, focus or click (Recommended)" for the ⓘ.
- **A-MENUBAR-NATIVE** (relayed by the master), verbatim: "Menu bar: redraw? NO". No menu-bar work.
- **Plan 4** puts Settings in AW-WORK. This step takes only its titles and explanations, now, at the owner's request. The rest of Settings' look stays for AW-WORK.

## What I read (this session; a read-only survey that I checked against the files it names)

- `features/settings/*` (18 files):
  - `SettingsWindow.tsx` (8 tabs, no page title);
  - `panels.tsx` (`PanelBody`, `GroupRow`, `ToggleRow`, `NumberRow`, five panels);
  - `AppearancePanel.tsx`, `InsightsSection.tsx`, `BackupsPanel.tsx`;
  - `settings.test.tsx`, `insights.test.tsx`, `gallery.tsx` (7 sections, 21 baselines).
- `features/plugins/PluginsSettings.tsx` (the Plugins tab). `locales/en/settings.json`.
- `design/primitives/Field.tsx`:
  - `FormSection`: its header is a `div` in `text-ui font-semibold text-label-2`;
  - `FormRow`: label `reading`, description `fine` via Base UI `Field.Description` → `aria-describedby`;
  - `Popover.tsx` (click only); Base UI 1.9 `Popover.Trigger` has `openOnHover` + delays; `Tooltip.tsx` (visual only, not a description).
- `features/options/rows.tsx` `InfoButton`: Deck Options' click-only ⓘ, the closest precedent.
- DESIGN_SYSTEM §3 (grouped form, popovers, tooltips), §4 (tool screens: "a window or sheet title is `section-title`"), §5.9.

### What moves into an ⓘ (9 row notes, 3 group footers, 3 hint paragraphs, the Plugins intro)

| Tab | Explanations | Stay visible (state, not explanation) |
|---|---|---|
| General | `languageNote` | — |
| Study | `rolloverNote`, `learnAheadNote`, `timeLimitNote` | — |
| Editing | `addToCurrentNote`; footer `pasteNote` | — |
| Appearance + Insights | `enabledNote`; footer `accessNote`; hints `mapThemeNote`, `statRowsNote` | `offReason`, `statRowsNoneShown`, `customEmpty`, `customUnavailable` |
| Backups | footer `keepNote`; hint `restoreNote` | — |
| Advanced | `fsrsNote`, `loadBalancerNote`, `parentLimitsNote` | — |
| Plugins | `plugins.intro` (ⓘ beside the page title) | — |
| Sync | none (placeholder state) | `sync.body` |

### Where the sources disagree

| Source | Fact | Effect |
|---|---|---|
| A-SETTINGS-COPY's option text ("as 'Last 12 weeks'") | a 14 px caption | Superseded by the owner's direct answer above |
| §4 tool screens: "No large title…; a window or sheet title is `section-title`" | Settings has no title at all | The tab's title at `section-title` fits this rule |
| §3: "footnote `fine`" under grouped-form rows | the owner wants no footnotes in Settings | §3 gains the info hover; footnotes remain for other screens until their AW step |

## The design

**New primitive `InfoHover`** (`design/primitives/InfoHover.tsx`), built on Base UI `Popover` (`openOnHover`):
- **Trigger:** `IconButton` `sm`, lucide `Info` in the accent (Jade), accessible name "About {setting}".
- **Opening:**
  - hover opens after 300 ms and closes 150 ms after the pointer leaves (the bubble itself is hoverable, WCAG 1.4.13);
  - focus opens it the same way;
  - click, Enter or Space pins it until a click outside or Escape;
  - focus never moves into it (it only holds text); Escape returns focus to the ⓘ.
- **Bubble ("Jade-themed"):**
  - `bg-elevated` with a 1 px accent-tinted ring (`ring-accent/25`) and a faint accent tint behind the text (`bg-accent/6` over the surface);
  - the popover shadow, `rounded-lg`;
  - text `ui`, `label`, `max-w-72`;
  - it grows from the ⓘ (transform-origin at the trigger; scale 0.96 → 1 + opacity on `spring.smooth`); under Reduce Motion, opacity only.
  - In high contrast: a full-strength accent ring and no tint.
- **Screen readers:** the explanation is also rendered visually hidden as the row's `Field.Description`, so the control's `aria-describedby` reads it on focus. The ⓘ's popup is `aria-hidden` while it repeats the same text, so nothing is read twice.

**`FormRow`** gains `info?: { text: ReactNode; label: string }`:
- the ⓘ sits right after the label text (outside `Field.Label`, so clicking it doesn't focus the control);
- `text` becomes the visually hidden description.
- `description` stays for other screens, unchanged.

**`FormSection`** gains:
- `headerStyle?: "caption" | "title"` (default `caption`, so every other screen is unchanged). `title` renders an `h2` in `tile-title`, `label` colour, still naming the group;
- `info?` (the ⓘ beside the header, for former footers).

**Settings:**
- each tab panel opens with an `h1` in `section-title`, the tab's name;
- every `FormSection` uses `headerStyle="title"`;
- the explanations above move to `info`; the hand-built h2s (Custom themes, Recent backups, Plugins) use the same `tile-title`;
- old type in Settings moves to new: `GroupRow` and Insights' stat rows go to `reading` (matching `FormRow`), `subheadline`/`callout`/`body`/`title-3` → `ui`/`reading`/`tile-title`.

**Strings:** `settings.about`: "About {name}". The note strings keep their keys and words; they now live in the ⓘ.

**Tokens:** none new. `ring-accent/25` and `bg-accent/6` use Tailwind's opacity over existing tokens (no raw values). Motion uses existing tokens.

## Steps (branch `agent/apple-designer/AW-SETTINGS` from my AW-REF-b head merged with `origin/main`; about 450 changed lines; no sub-agent)

| # | What | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|
| s0 | Log (both owner answers verbatim; A-MENUBAR-NATIVE), plan copy `notes/apple-designer-plan-9-settings.md`, `handoffs/AW-SETTINGS.md`, start note to the master (mention the Plugins tab file is in `features/plugins`, look only) | notes | — | branch |
| s1 | **`InfoHover`**, `FormRow` `info`, `FormSection` `headerStyle` + `info`; gallery sections `info-hover` (closed) and `info-hover-open` | `design/primitives/InfoHover.tsx`, `Field.tsx`, `index.ts`, primitive gallery, `section-ids.ts` | new primitive tests (below) | `check-fast` green |
| s2 | **Settings:** page titles, `title` headers, explanations → ⓘ, new type, `settings.about` | `features/settings/*`, `features/plugins/PluginsSettings.tsx`, `locales/en/settings.json` | `settings.test`, `insights.test` changes (below) | `check-fast` green |
| s3 | **Spec:** §3 Info hover (and grouped-form headers' `title` style); §5.9 the look (page title, headers, ⓘ, what stays visible) | `docs/DESIGN_SYSTEM.md` | — | doc matches code |
| s4 | **Checks, pictures, report:** settings sections join the walker's screen list (red first on the old look); re-shoot `settings*` (21) + `info-hover*` (6 new); real window (the Settings window: hover, Tab, Enter and Escape on an ⓘ, with Orca not available: check `aria-describedby` by reading the DOM); master review; merge by ORCHESTRATION §12 | report, baselines | walker red on old Settings | §9 checks |

## Tests

**New, primitive** (`design/primitives/info-hover.test.tsx`):
- hover shows the text after the delay, and leaving hides it;
- focus shows it;
- click pins it (it stays after the pointer leaves); Escape closes it and focus is on the ⓘ;
- focus never moves into the bubble;
- in a `FormRow`, the control's accessible description is the text, and the ⓘ's name is "About {label}";
- `FormSection` with `headerStyle="title"` renders an `h2` that names the group.

**New, Settings:**
- each tab shows an `h1` named after the tab;
- no explanation is visible on a tab (Study's learn-ahead note is not in the visible text), but each is the accessible description of its control;
- the Study ⓘ opens on click and shows the learn-ahead note.

**Changed (before → after; the master is second approver; nothing skipped or weakened):**

| Test | Before | After |
|---|---|---|
| `insights.test.tsx:77` "is off on a fresh profile…" | `getByText("Adds an Insights screen…")` is visible | the switch's accessible description is that text, and "About Show Insights" ⓘ exists; the `offReason` assertion unchanged |
| `e2e`: `keyboard.flows` "settings: tabs by arrow keys, switch by Space" | as is | unchanged; must stay green (the ⓘ adds Tab stops after each label; arrow keys in the tab list don't change) |

## Risks (beyond handoff §11)

1. **Base UI's hover popover and focus:** it must not take focus on hover, and Escape must return it. The primitive tests check both before anything else is built. Fallback: Base UI `PreviewCard` (hover-first), with the same props.
2. **More Tab stops** (one ⓘ per explained setting, 16 in all). Accepted: the owner chose a focusable ⓘ, and the arrow-key model inside groups doesn't change.
3. **The Settings window at its minimum (560 × 420):** the bubble flips sides to stay inside; `rtl.spec` and the 560 px i18n check cover the window.
4. **Shared primitive:** `FormRow`/`FormSection` are used by Deck Options, Add/Edit and others. The new props are opt-in, so other screens' pictures don't change. G6 confirms it.
5. **`features/plugins/PluginsSettings.tsx`** is outside my folders; the edit is look only (title, ⓘ). I tell the master at s0.

## Where I disagree

None.

## Verification (ends the step)

- `just check-fast` before each commit, exit code read; quick gate (`GATES_SCANS=all`) and G7.
- Walker on `settings*` and `info-hover*` (5 looks, Extra Large); axe on Settings (`axe.screens`); `keyboard.flows`, `rtl.spec`, `insights-flow`, `insights-states`.
- Pictures (`PW_VISUAL=1 --update-snapshots=all --grep-invert "gate itself"`), every changed one viewed; a no-update pass; local G6 before merging.
- **break-ui:** the longest note (the Plugins intro, ~160 characters) at 560 px, in `ar-XB` pseudo-RTL and at Extra Large text.
- **Real window** (WebKitGTK debug build): open Settings (⌘,), hover an ⓘ, Tab to one and press Enter, Escape; light and dark.
- Report `reports/AW-SETTINGS.md` with before/after pictures of two tabs.

## Open questions

None. Both were answered directly this session.
