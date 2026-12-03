# Report AW-SETTINGS: bigger titles, and explanations behind a Jade ⓘ
**Agent:** apple-designer · **Branch:** agent/apple-designer/AW-SETTINGS · **Code head:** `5bbf83f7` · **Base:** origin/main `c5499e28` (merged in as `e4be2df0`)
**Status:** DONE, for the master's review. Merge by ORCHESTRATION §12 (code-only `--no-ff`). The owner looks afterwards (A-OWNER-0205).
**Plan:** plan 9 (`notes/apple-designer-plan-9-settings.md`), owner-approved 2026-12-03 via ExitPlanMode.
**Owner answers, asked directly**, verbatim options:
- **"Like Today's 'Decks' (Recommended)"** (A-SETTINGS-TITLES);
- **"Hover, focus or click (Recommended)"** (A-SETTINGS-HOVER).
These build on A-SETTINGS-COPY ("Move into an info hover and make the info hover Jade themed"). A-MENUBAR-NATIVE: no menu-bar work.

![before](assets/AW-SETTINGS/study-before.png) ![after](assets/AW-SETTINGS/study-after.png)
![before](assets/AW-SETTINGS/backups-before.png) ![after](assets/AW-SETTINGS/backups-after.png)

## Summary
| Part | What |
|---|---|
| **InfoHover** (new primitive) | A Jade ⓘ (the icon in the accent), named "About {name}". <br>• Hover (300 ms) or keyboard focus shows the explanation; the bubble is hoverable and hides 150 ms after the pointer leaves. <br>• A press (click, Enter, Space) pins it until a click outside or Escape; Tab closes it and moves on. <br>• Focus never enters the bubble, and Escape leaves it on the ⓘ. <br>• The bubble: the popover surface with a Jade edge (`ring-accent/30`) and a faint Jade wash, `ui` text, 18 rem wide, growing from the ⓘ on `spring.smooth`. Opacity only under Reduce Motion; a solid accent edge, no wash, in high contrast. |
| **FormRow `info`** | The ⓘ beside the label (outside it). The text is the control's accessible description (a visually hidden `Field.Description`). |
| **FormSection** | `headerStyle="title"` (an `h2` in `tile-title`, label colour, aligned with the page title and the tiles' edge) and `info` (an ⓘ beside the title, also the group's description). Both opt-in: the caption markup is byte-identical when they aren't used (the no-update pass over Deck Options, Add/Edit, the form and the fields is unchanged). |
| **Settings** | Each tab opens with its name as an `h1` in `section-title` (28 px), in the page column; it stays put while the settings scroll. Group headers are titles (21 px), including the hand-built Custom themes and Recent backups. |
| **Explanations** | 16 moved behind ⓘs: <br>• 9 row notes; <br>• 3 group footers (paste, accessibility, keep); <br>• 3 hints: card-map colours via `GroupRow info`, which is also the segmented control's description; stat rows and Recent backups beside their titles; <br>• the Plugins introduction, beside the tab title. <br>State messages stay visible: Insights off, nothing shown, no custom themes, theme API unavailable, failures. |
| **Type** | Settings' old tokens move to the new scale: `body` → `reading`, `callout` → `ui`, `footnote` → `fine`, `subheadline` headers → `tile-title`. Settings draws its own loading line in `ui` (the shared maintenance one is 11 px). |
| **Plugins tab** (cross-path, granted, look only) | Its own title is visually hidden (the tab title shows it), and its introduction is behind the tab title's ⓘ. Its list rows keep their old type until AW-WORK. |

## Checks (code head `5bbf83f7`)
- `just check-fast`: exit 0 (1,223 tests). Quick gate (`GATES_SCANS=all`, 46 paths): PASS G0 G1 G8.
- **G7: PASS.** Total 2,378,764 B; startup 519,128 B. The startup chunk grew about 3.5 KB since AW-REF-b, because `Field.tsx` now imports Base UI Popover for `InfoHover`. Within budget; a possible follow-up is lazy-loading the bubble as Tooltip does (INFOHOVER-LAZY).
- Playwright, in the master's slot (08:49Z to about 09:04Z):
  - **Walker red first:** on the old Settings, 12 failures of the smallest-text rule (11 px "Custom themes" and "Recent backups", the loading line). On the new: green (walker settings/info-hover, 63 + re-run).
  - **Found and fixed in the slot:**
    1. **a keyboard trap.** `keyboard.flows` "Tab walks the page and never traps" went red on Settings: with the bubble opened by focus, Tab hit its focus guard and came back to the ⓘ. Tab now closes the bubble first (`flushSync`), and the test is green;
    2. the 11 px loading line;
    3. the ⓘ rendered grey (the button's colour won), so the icon now takes the accent;
    4. group titles were inset 12 px from the page title.
  - `keyboard.flows`, `rtl`, `axe.screens`, `insights-flow`, `insights-states`: green (123, then the trap re-run 69).
  - **No-update pass** (settings, info-hover, form, deck-options, add/edit, popover, fields): 78 passed, so no other screen changed.
- **Pictures:** `settings*` (21) changed, `info-hover*` (6) new. I viewed every one in light, dark and light-hc. The class snapshot gains `FORM_SECTION_TITLE`.

![open](assets/AW-SETTINGS/info-hover-open-light.png)

## Tests
- **Primitive (`info-hover.test.tsx`):**
  - hover shows and leaving hides; keyboard focus shows without taking focus; a press pins until Escape and focus stays on the ⓘ;
  - Tab closes it (the mechanism; jsdom chooses its next stop before the bubble closes, so the trap itself is `keyboard.flows`' job);
  - FormRow's description and the ⓘ's name; a titled group is an `h2` that names it; the caption is unchanged when not opted in.
  - Load shown by breaking: focus-open, the hidden description, and the Tab close each made their test fail with the behaviour removed. The pin test failed for real until the hover-close guard went in.
- **Settings:** each tab is titled by an `h1`; an explanation is the field's description and opens from its ⓘ.
- **Changed** (the master's second approval, with its condition): `insights.test` "is off on a fresh profile…" now asserts the full text as the switch's accessible description and the ⓘ's name "About Show Insights", instead of the visible paragraph.
- **The slip:** I wrote the Settings code (part 2) before its tests. To make up for it, I swapped the six old files back in and saw all three new or changed tests fail, then restored them. I also found that the old `insights.test` assertion still passed on the new code, because jsdom counts screen-reader-only text as visible, which is why it was rewritten.

## break-ui (scratch, screenshots, 1 worker)
| Case | Result |
|---|---|
| The Plugins introduction (~160 characters) at 560 × 420 | Inside the window (x 175–451, y 262–362) |
| The same in `ar-XB` (RTL) | Mirrored, inside the window |
| Extra Large text, dark, 800 × 600 | Inside the window, opaque, above the page (a first screenshot caught it mid-fade) |

![xlarge](assets/AW-SETTINGS/break-xlarge-plugins.png)

## Real window (WebKitGTK debug build): partly confirmed, stated plainly
- **Confirmed in both runs:**
  - the tab title is 28 px and the group title 21 px;
  - the field's `aria-describedby` reads the explanation;
  - Tab reaches the ⓘ and shows the bubble with focus on the ⓘ;
  - Enter keeps it open;
  - Escape closes it with focus on the ⓘ (one exception, below).
  - The dark run's picture shows the bubble beside "Show learning cards early by".
- **Not clean:** across two runs, a hover-open, two hover-close checks and one Escape-focus check (focus on `BODY`) failed, each in a different place. In the second run's light pass the **onboarding sheet came back over Settings** (a modal), so that pass tested a blocked page. The walk script is at fault there, not the ⓘ.
- **The same sequence in Playwright** (hover, move away, Tab, Enter, Escape with focus check), 5 times each: WebKit 4/5 (the fifth was a cold dev server's `page.goto` timeout) and Chromium 5/5.
- I read the real-window flakes as the walk (the WebDriver pointer under Hyprland, and the returning onboarding sheet), not the component. I'm listing it so it can be re-walked once the walk closes the onboarding reliably.

![real](assets/AW-SETTINGS/real-hover-dark.png)

## Departures from plan 9
- **The bubble is not `aria-hidden`.** It is a named popup ("About {name}") that a screen-reader user can read on purpose. The setting's description already carries the text, so nothing is read twice unless they open it.
- **Group titles align with the page title** (no inset), seen in the pictures.
- **Settings has its own loading line** (the shared one in `maintenance/shared.tsx` is another folder's).
- **Extra:** Tab closes an open bubble (the trap fix).

## Follow-ups
- **INFOHOVER-LAZY** (mine, small): lazy-load the bubble like Tooltip to win back the ~3.5 KB of startup.
- **WALK-ONBOARDING** (mine, scratch tooling): the real-window walk must dismiss onboarding reliably before testing hover.
- **Deck Options' `InfoButton`** (click-only, `text-callout`): adopt `InfoHover` in AW-WORK, so the app has one ⓘ.
- **The Plugins list rows'** old type: AW-WORK.

## Review round 1 (master: CHANGES_REQUESTED, mp-code-review + code-review addendum; fixed 09:31Z)
| Item | Done |
|---|---|
| Must 1: the loaded Insights group fell back to the caption | `headerStyle="title"` on it. The tab test now covers all 8 tabs plus the Insights title after load (red before) |
| Must 2: three ⓘs weren't descriptions | `InfoBeside` (the ⓘ and its hidden text together). Recent backups is a region described by the restore note; the card-statistics list by its note; the Plugins tab panel by the introduction (`TabPanel` passes `aria-describedby`). Tests for each (red before) |
| Must 3: blur closed a pinned bubble / a click inside closed it | Pinning is explicit state; blur keeps a pinned bubble, or one whose focus moved into it. Tests: Enter pins and survives focus moving; focus moved into an unpinned bubble keeps it (each red with its fix undone) |
| Should 4: focus opened at once | Opens after `INFO_HOVER_DELAY` (300 ms), like hover. Fake-timer test, absent at 100 ms and present after (red undone) |
| Should 5: `spring-smooth` | `spring-snappy` |
| Should 6: missing tests | Enter pins; an outside click closes a pinned bubble opened by the keyboard, and one opened by hover |
| Should 7: "Plugins" heard twice | The Plugins section has no heading of its own; one "Plugins" heading (test) |
| Should 8: Plugins full width under a centred title | Plugins sits in the tab's column |
| Should 9: a keyboard-opened bubble closed on pointer pass-over | Hover-close is ignored while the ⓘ has focus (test, red undone) |
| Nits | One `InfoProp` type; `about()` everywhere; the shared maintenance `Loading` takes `textClass` (Settings passes `text-ui`) and its visible line is `aria-hidden` (no double announcement, for every window that uses it); a group with `info` and no header still draws its ⓘ (test); the bubble scrolls in a short window (`max-h-(--available-height) overflow-y-auto`); status lines under the hand-built headers align; doc example key; `PluginsSettings` footnote → fine |
| Unasked changes, listed as asked | `callout` → `ui`, `footnote` → `fine` and `body` → `reading` in Settings; `settings.json` re-sorted by key when `settings.common.about` was added |
| Tried and removed | A component-level outside-press listener: with it undone no test failed (Base UI closes a pinned bubble on an outside press however it was opened, once focus waits 300 ms), so it was dead code |

Code head after the round: `1f2a721e` (check-fast exit 0, 1,329 tests). Short slot (09:31–09:36Z): pictures re-shot, `settings-appearance` ×3 changed (the Insights group titled; viewed), all other settings/info-hover pictures unchanged; `keyboard.flows` + walker settings/info-hover 90 passed (first run, no timing re-run needed); no-update over maintenance/check/backup/settings-loading 21 passed (the shared Loading's aria-hidden line changes no picture). Pictures commit after `1f2a721e`.

## Review round 2 (master: CHANGES_REQUESTED, last round; fixed 09:44Z)
| Item | Done |
|---|---|
| Should A: a click-focused ⓘ kept later hover bubbles open (WebView2, WebKitGTK focus a clicked button) | Keyboard focus is tracked on its own: `:focus-visible` and no pointer press just before. Test: pin, unpin, then hover and leave closes it (red; red again with the fix undone) |
| Should B: the shared `Loading` line was `aria-hidden` inside its live region, so nothing announced "Loading" | Readable again: the line is the region's one announcement (the bar has only an `aria-label`). `loading.test.tsx`: the label is in the live region once and isn't hidden (red with `aria-hidden` put back) |
| Should C: §3 and the outline justification | §3 Info hover rewritten (focus pause, Tab closes, Escape cancels the pause, a click inside keeps a pinned bubble, the ⓘ without a header, scrolling, `spring.snappy`, what it describes). The bubble no longer sets `outline-none`, so a focused pinned bubble shows the app's focus ring; the disable comment is gone |
| Nits | Escape during the pause cancels the opening (test, red undone); `INFO_HOVER_CLOSE_DELAY`; `useId()` for the Plugins intro and restore-note ids; one `noPlugins()` fake in `settings.test`; `PanelBody` wraps Plugins; the stale test comment removed; `Loading`'s default text is `fine` (the new scale), so the loading pictures that use it change (re-shot in a slot) |

Code head after round 2: `158360b3` (check-fast exit 0, 1,333 tests). Slot (09:44–09:55Z): a full no-update gallery pass, 452 passed (the 1 px change is within the threshold). Then every `loading` section re-shot with `--update-snapshots=all`; **changed pictures, by name:** `add-window-loading-light.png`, `add-window-loading-dark.png`, `add-window-loading-light-hc.png`, `deck-options-loading-light.png`, `deck-options-loading-dark.png`, `deck-options-loading-light-hc.png`. Viewed: only the "Loading…" line moves from 11 to 12 px. Pictures commit after `158360b3`.

## AW-SETTINGS-b (the master's re-plan after round 2: two accessibility regressions; fixed 10:06Z)
| Item | Done |
|---|---|
| 1: `pointerDown` cleared only on focus, so a keyboard arrival after a click on a focused ⓘ (or any click in macOS WebKit) counted as a click | Cleared on `pointerup`, `pointercancel` and blur. Test: click (pin), click (unpin), Tab away, Shift+Tab back opens it (red; red again with the fix undone) |
| 2: the `Loading` live region mounted already holding its text (NVDA/JAWS announce only changes) and held the bar's label | The status line (`role="status"`) mounts empty and gets its text one frame later; the bar sits outside it; the line's height is reserved (`min-h-[1lh]`), so nothing moves. Test: the first (server) render's status is empty, then it fills, with no progressbar inside (red with the text present at mount) |
| Nit: Escape after a click inside a pinned bubble reopened it after the pause | The focus that follows an Escape doesn't open it. Test (red undone) |
| Nit: commit `bbe56128` says footnote is 11 px | `tokens.css` says 10 px; the wording in that commit is wrong (11 → 12 should read 10 → 12). Left in history, corrected here |

**Tests that changed (for your second approval):** `options.test.tsx` "shows loading, then an error with retry", `settings.test.tsx` "shows a loading state, then an error with retry" and `insights.test.tsx` "shows loading first, then a plain error…". Before: the visible loading text at mount. After: the loading bar with the same label (`getByRole("progressbar", { name })`), present from the first moment. Their loading states end before the next frame, so the status text that now arrives a frame later can't be awaited there.

Code head: AW-SETTINGS-b commit after `a7d311f4` (check-fast exit 0, 1,336 tests). Pictures: no visual change expected (the line's height is reserved and the gallery waits to settle); the local G6 at merge confirms it.

## AW-SETTINGS-b, review round 1 (master: CHANGES_REQUESTED; fixed 10:12Z)
| Item | Done |
|---|---|
| Must: `skipNextFocusOpen` stuck after Escape (cleared only by a later focus) | Cleared on blur: it covers only the focus that comes straight back after Escape. Test: Tab to the ⓘ, Escape, Tab away, Shift+Tab back opens it. Red first. My first undo check removed the wrong line (the reset inside the focus handler) and stayed green; with the blur reset itself removed it is red |
| Should 1: five absence checks passed trivially (the loading text isn't there at first) | `refresh.test.tsx` ×4 and `extras.test.tsx` ×1 look for the loading bar by its name |
| Should 2: one frame is thin; frames don't run in a hidden window | Two frames, or 100 ms, whichever first. Two frames stay inside the gallery's settle wait (3 quiet frames after the last DOM change), so the loading pictures still show the text; the local G6 at merge checks it |
| Should 3: prove it in the client too | The client render's status is asserted empty at mount |
| Nits | `said` → `announced`; the Escape case is in the switch; the test pause is `INFO_HOVER_DELAY + 200` |
| Approvals given | The three changed loading tests (options, settings, insights) |

Code head: `27b7da6f` (check-fast exit 0, 1,337 tests).

## Head and spec
- Code commits:
  - `8c0cc2a3` (primitive);
  - `82dc50f2` (Settings);
  - `7860c257` (spec + walker);
  - `5bbf83f7` (slot fixes + pictures).
- Spec: DESIGN_SYSTEM §3 (grouped-form title headers; Info hover), §5.9 (the Settings look).
- Answers: A-SETTINGS-COPY, A-SETTINGS-TITLES, A-SETTINGS-HOVER, A-MENUBAR-NATIVE, A-OWNER-0205.
