# Plan 23: AW-CLEAN (P19.10): remove the old look

**Source:** P19.10 (prompts/phase-19-apple-web.md:43: "delete the old type tokens, `--shadow-1` and `shadow-raised`; add a retired-utility test and a walker over every section. Done when: the final baselines are in"); APPLE_WEB_HANDOFF §9 checks 1–3, 9; the master's list (2026-12-17); handoff §7 follow-ups. Owner answers: A-APPLE-WEB (+ amendments), A-V1-NO-SYNC-PLUGINS, PREAPPROVED.md 2026-12-17 ("From now onwards, I pre approve any AW-WORK-x requirements, so continue building without asking me"). Surveys: 2 Explore agents on origin/main a5e152fc, 2026-12-17 ~23:10Z. Written by designer [922350] (fresh context).
**Design source:** DESIGN_SYSTEM.md §2.2 (type table, the floor, "The root font size is 14 px … not a type token", "Old tokens … then they are deleted"), §5.7 ("CodeMirror keeps its mono size"), §3 (grouped lists).

## Survey summary
- **Definitions:** tokens.css :47-48 (`--type-body-base/-leading-base`), :50-89 (10 old `--type-*` sets), :412-421 (old opsz), :91-95 (coexistence comment); `--shadow-1` ×4 (:483, :584, :867, :906). theme.css :13-18 (header), :139 (`--shadow-raised`), :193-232 (old `--text-*`), :241-270 (10 old `@utility`). global.css :18-19 (`html` on `--type-body-size/-leading`).
- **Uses left (non-test):** 33. 27 in the six out-of-v1 screens (FullSyncDialog 9, SyncPanel 8, AccountSheet 2, CloseSyncOverlay 1, PermissionPrompt 5, PluginsSettings 2). 2 in `options/extras/TemplateDeckOverride.tsx` (dead code: only `extras/index.ts:4` re-exports it, nothing imports that). 2 CodeMirror `fontSize: var(--text-callout)` (notetypes/TemplateCodeEditor.tsx:29, editor/HtmlSourceEditor.tsx:20). 2 in global.css. `shadow-raised` / `--shadow-1`: 0 uses.
- **Out-of-v1 reachability:** none in v1. `platform/features.json` {sync:false, plugins:false}; FrameMounts.tsx:47,50 skip the mounts (no SyncMount → no CloseSyncOverlay, AccountSheet, FullSyncDialog); SettingsWindow.tsx:56-61 hides both tabs (:158 falls back to general); Rust refuses the commands; SYNC_SECTIONS unregistered, plugins has no gallery.
- **Tests reading old tokens:** tokens.test.ts :333-340 (root 14/20 via `--type-body-base`), :378-379 (`--type-large-title-size`, `--type-numeral-xl-tracking`), :501-563 (opsz FIXED map holds the 10 old names). ~35 feature tests ban old classes with OLD_TYPE regexes (they keep working). No test asserts an old class positively. No retired-utility test; the 12 px floor (:463) covers the new TYPE map only.
- **Pictures:** no gallery section shows an old token (sync/plugins aren't in the gallery; the CodeMirror editors aren't in a baseline). The root swap is numerically equal. So part a should move **no** picture.
- **Walker:** loops MIGRATED (43 parts + SCREEN_SECTIONS) × 5 looks. 14 registered sections are in neither list: sidebar-button, insights-tiles, insights-grid, frame, frame-preview (helpers already exclude it: an iframe of `frame`), screen-skeleton, screen-error, motion-lab, type, today-none, decks-empty, deck-coming-up, study-parts, onboarding.

## Three merges (small, frequent; each its own slot and report)

### AW-CLEAN-a: the old look out (the step's Done when)
| Part | Who | Files | What |
|---|---|---|---|
| a1 | helper | design/tokens.css, theme.css, global.css, tokens.test.ts, new design/retired-utilities.test.ts, notetypes/TemplateCodeEditor.tsx, editor/HtmlSourceEditor.tsx | Delete the 10 old type token sets, their opsz lines, old `--text-*` theme vars, the 10 old `@utility` blocks, `--shadow-1` ×4, `--shadow-raised`; reword the two coexistence comments. **Root:** `--root-text-base: 14px`, `--root-leading-base: 20px`, `--root-text-size` / `--root-leading` (× `--text-scale`, as today); `html` uses them (§2.2: not a type token; same pixels). **Code size:** `--code-text-size: var(--type-fine-size)` (12 px, the same as callout today, so §5.7's "keeps its mono size" holds); both CodeMirror themes use it. Not a `--type-*` token (mono has no opsz axis). |
| a2 | helper | the six out-of-v1 files + TemplateDeckOverride.tsx | **Recommended (option A):** swap only the type classes by the §2.2 map (29 one-word edits; no box, layout or behaviour change; their tests must stay green). See the decision below. |
| a3 | me | e2e/gallery-walker.spec.ts | The walker loops `SECTION_IDS` (gallery-helpers.ts, which already drops frame-preview), not a hand list. `SCREEN_SECTIONS` stays the one-primary list, plus today-none, decks-empty, onboarding (each shows one screen); `frame` joins it only if it holds one primary. Whatever fails in the slot gets a named, small fix, or I bring it to you (no silent exclusions). The control test (:286) stays. If an overlay's exit animation trips a check, the walker waits for the section's animations (the "walker and overlays animating out" follow-up). |
| docs | me | docs/DESIGN_SYSTEM.md §2.2 | "Old tokens" paragraph: deleted in AW-CLEAN, kept out by the retired-utility test; the map stays for reading old branches. Root line names `--root-text-size`. Mono line names `--code-text-size`. |

**Tests (red first; counts per file before → after; none goes down):**
- `retired-utilities.test.ts` (new, §9 check 2): walks `app/src` like no-raw-values.test.ts (non-test .ts/.tsx/.css; nothing exempt, tokens.css and theme.css included) and fails on `text-(large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)` as a class, `var(--type-<old>-…)`, `var(--text-<old>)`, `shadow-raised`, `--shadow-1`. Red on main (33 hits), green after a1 + a2.
- tokens.test.ts, moved and not weaker: the root 14/20 test reads `--root-*` on all three platforms and checks `html` uses them; :378-379 become "no old `--type-<old>-*` token exists" for all 10 names; the opsz FIXED map loses its 10 old names and gains `it.each(OLD)` "text-%s is retired" (no `@utility`, no `--text-%s`, no `--type-%s-*`), so the case count stays the same; the 12 px floor runs over **every** `--type-*-size` in tokens.css (§9 check 1) plus `--code-text-size`.
- Each CodeMirror editor test pins `fontSize: var(--code-text-size)` (red first).

### AW-CLEAN-b: primitive follow-ups (§7)
| Part | Files | What |
|---|---|---|
| b1 | primitives/Radio.tsx (+ test, radio gallery), import/ExportSheet.tsx | RadioGroup `variant="grouped"`: the inner list drops its gap and draws inset hairlines; each Radio in a grouped group takes the row size (context, no reach-in). ExportSheet's `RADIO_LIST` and `RADIO_ROW` go. Export pictures must not change; the radio section gains a grouped example (one new picture set, intended). |
| b2 | primitives/Kbd.tsx, primitives/Progress.tsx, study/Reviewer.tsx | Kbd `variant="hint"` for the two ad-hoc key hints (Reviewer.tsx:313-318, :376-377; Study pictures must not change). `RATING_FILL` moves to features/study; Progress's `last` takes a fill class, so the primitive no longer imports `Rating`. The card host passes a ref to Reviewer instead of `querySelector("[data-card-host]")` (the attribute stays for tests). |
| b3 | notetypes/FieldsTab.tsx, i18n/locales/en/fsrs.json, profiles.json, study/Reviewer test | FieldsTab's six toggles in one grouped tile with inset hairlines (§3; a notetypes picture may move, intended). Delete the 3 orphan keys (`fsrs.rescheduling`, `fsrs.workload.loading`, `profiles.backups.showNamed`). The margin-fallback test: Reviewer's jsdom fallback (8, Reviewer.tsx:106) equals `--study-answer-margin` at scale 1. |

### AW-CLEAN-c: Study behaviour fixes (each red → green → revert-red)
- `focusAway` (Reviewer.tsx:802-818): a window blur no longer drops the section's tabindex.
- `answer()` (session.ts:324) returns a boolean; `answerFromFrame` passes it on, so a grade dropped while reverting isn't reported as taken.
- toggleMark (actions.ts:194-198): if the re-read fails after the mark was written, the toast still offers Undo. If that needs a new string, I stop and ask you first.
- ReviewerActions.test.tsx:666-678: fake timers restored in a `finally` / `afterEach`.
- **If you grant it:** v1-hide.test.tsx:222 made real (onboardingDone, wait for the palette input's focus, a positive "check database" control, as palette-v1-hide.test.tsx). That makes a test stronger and deletes nothing.

### Named, not built
- **The streak number ticking once → AW-MOTION-c (P19.06c).** It's motion the owner judges on his T480, and it needs the number split out of a translated sentence (StudyEnd.tsx:190; 40–80 lines).
- **TemplateDeckOverride is dead code** (unimported). a2 only swaps its classes. Deleting it is your call.

## Decision for you (scope)
The six out-of-v1 screens (A-V1-NO-SYNC-PLUGINS): you asked that AW-CLEAN keep them working or confirm they're unreachable. The survey confirms they're unreachable in v1.
- **A (recommended):** swap their 27 type classes by the §2.2 map (a2; no box/layout restyle, no pictures; about 10 minutes of helper time). The retired-utility test then covers all of `app/src` with no exemption, and if v2 turns sync on, the screens render at real sizes.
- **B:** leave the files untouched and exempt `features/sync/` and `features/plugins/` in the retired-utility test. Once the tokens are gone, their old classes do nothing, so that text falls back to 14/20. The guard then has a named hole.

## Rules (as plan 20; COMMON copied to .claude/tmp/aw-clean/)
Type, tokens and guards only in a; no new strings anywhere unless you OK one (c's toggleMark). No ipc/mock/base.ts, card-frame/runtime.ts, card iframe, plugin sandbox or IPC. Red → green → revert-red lines in commit bodies. Helpers never run Playwright. At most 4 helpers, `free -g` avail ≥ 6 G before each, the vitest pgrep < 2 loop. Skills ≤ 3 per helper (a1, a2, b: test-driven-development, apple-design, impeccable; c: red-green-proof, test-driven-development, diagnosing-bugs). Tests only grow; no test deleted (yours: the owner's call).

## Gates, slot, look (per merge)
- Scoped vitest (design, notetypes, editor, sync, plugins, options for a; the touched dirs for b, c), tsc, quick gate, G7 (a only shrinks CSS; stop at > 1 KB startup on any part).
- Slot (yours to grant): a → walker over every section (5 looks), a full `PW_VISUAL=1` no-update visual pass (expect 0 rewrites; any rewrite gets its cause named first, lessons 2, 11, 19), gallery.a11y, axe.screens, keyboard.flows, windows, the gate's three self-checks. b → radio/export/notetypes/study pictures (update only the intended ones, view, diff, no-update twice), walker, axe. c → e2e study (reviewer.spec rules 1–5), keyboard.flows. The last merge's slot runs the full visual pass again: those are the final baselines.
- Each report: reports/AW-CLEAN-<a|b|c>.md, contact sheet (light and dark), a later-look list for the owner (pre-approved flow), MERGE-LOCK, §12. P19.10 ticks after c (or b, if c goes elsewhere).

## Risks
- The walker over 14 new sections may surface old bugs (frame: toolbar/toast shadows; insights-grid/tiles: a tile in a tile; motion-lab: sideways scroll at Extra Large). Each gets a small fix slot or comes to you; none is silently excluded.
- Tailwind's `--text-*: initial` (theme.css:157) stays, so deleting the old theme vars can't bring Tailwind's default sizes back. a1 checks that `text-sm`, `text-base` and the like still generate nothing.
- WebKitGTK opsz (R31) is unaffected: only the old names' opsz lines go.

## PLAN-OK (master [d69ce4], 2026-12-17T23:07Z)
Parts a, b, c, each with its own slot and report; owner looks pre-approved for a and b; c reviewed as code. (1) Option A, no exemption. (2) v1-hide.test.tsx:222 strengthened (red under forced sync=true); closes QUEUE V1-HIDE-PALETTE-TEST-FIX. (3) c with me, helper plan-first, red test per fix; a new toggleMark string needs the master first. (4) TemplateDeckOverride kept, classes swapped, named for the owner. Streak tick → AW-MOTION-c.
