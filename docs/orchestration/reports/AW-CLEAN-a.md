# AW-CLEAN-a (P19.10, part a): the old look out

**Status:** built, gated, slotted; then the report goes to the master (pre-approved: no owner look before merge), MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/AW-CLEAN` from origin/main a5e152fc, with main 1ad2fff7 (P18.09 docs) merged in. **Plan:** `notes/apple-designer-plan-23-aw-clean.md` (PLAN-OK master 2026-12-17: option A, no exemption; TemplateDeckOverride kept).
**Spec:** P19.10 (prompts/phase-19-apple-web.md:43); APPLE_WEB_HANDOFF §9 checks 1–3 and 9; DESIGN_SYSTEM.md §2.2, §5.7.
**Owner:** "From now onwards, I pre approve any AW-WORK-x requirements, so continue building without asking me" (via the master, PREAPPROVED.md).

## a1: tokens deleted, guards added (7948a36c, helper)
- tokens.css: the 10 old `--type-*` sets (large-title, title-1/2/3, headline, body, callout, subheadline, footnote, numeral-xl), `--type-body-base` / `-leading-base`, the old names' opsz lines and `--shadow-1` (4 places) are deleted. The coexistence comment is reworded.
- Root: `--root-text-base` 14px, `--root-leading-base` 20px, `--root-text-size`, `--root-leading` (× `--text-scale`, as before). `html` uses them (global.css). Same pixels. §2.2 says the root "is not a type token", so it has its own name.
- Code editors: `--code-text-size: var(--type-fine-size)` (12 px, the old callout size, so §5.7's "keeps its mono size" holds). TemplateCodeEditor and HtmlSourceEditor use it. It is not a `--type-*` token because the mono font has no optical-size axis.
- theme.css: `--shadow-raised`, the old `--text-*` vars and the 10 old `@utility text-*` blocks are deleted. `--text-*: initial` stays.
- Tests (red → green → revert-red; the revert run showed 17 red):
  - `retired-utilities.test.ts` (new, §9 check 2): walks app/src (non-test .ts/.tsx/.css; tokens.css and theme.css included) for old classes, `var(--type-<old>-`, `--text-<old>`, `shadow-raised`, `--shadow-1`. Red on main: 152 hits. Control: the matcher flags `text-footnote` / `shadow-raised` and not `text-fine` / `text-body-x`; the walk covers tokens.css, theme.css and > 300 files. 0 → 3 cases.
  - tokens.test.ts 282 → 283, nothing weaker:
    - the root test reads `--root-*` on all three platforms and checks `html` uses them;
    - the large-title/numeral-xl pins became "no `--type-<old>-*` property" (no class, mac, win, linux);
    - the 10 old opsz cases became 10 "text-X is retired" cases;
    - new: every `--type-*-size` in tokens.css is a TYPE key (so the 12 px floor, §9 check 1, covers every type token), and `--code-text-size` resolves to `fine`'s size.
  - TemplateCodeEditor.test.tsx, HtmlSourceEditor.test.tsx (new, 1 case each): read the CSS CodeMirror injects. Red: `font-size: var(--text-callout)`.
- Non-test +20 / −141.

## a2: hidden screens on the new type (4a21b396, helper)
29 one-word class swaps by the §2.2 map, in FullSyncDialog (9), SyncPanel (8), AccountSheet (2), CloseSyncOverlay (1), PermissionPrompt (5), PluginsSettings (2) and TemplateDeckOverride (2). No box, layout, behaviour or string change. Calls: FullSyncDialog's comparison labels are `ui` semibold (chrome labels); PermissionPrompt's permission rows are `reading` (read to decide). Tests unchanged and green: sync 118, plugins 13, options 99. These screens can't be reached in v1 (features.json; FrameMounts.tsx:47,50; SettingsWindow.tsx:56-61), but they keep rendering at real sizes (A-V1-NO-SYNC-PLUGINS: keep the code).

## a3: the walker over every section (a1ee5550, designer)
- The walker loops `SECTION_IDS` from the registry (gallery-helpers.ts), not the old hand list. That adds 13 sections never walked before: sidebar-button, insights-tiles, insights-grid, frame, screen-skeleton, screen-error, motion-lab, type, today-none, decks-empty, deck-coming-up, study-parts, onboarding. frame-preview stays out (an iframe of frame).
- The one-primary list gains today-none, decks-empty and onboarding. study-parts stays off it (several Show answer pills, lesson 13).
- New guard: every one-primary id is a registered section.

## Docs (e265c9ff, designer)
DESIGN_SYSTEM §2.2: the old tokens are deleted and the retired test keeps them out (the map stays for reading older code); the root line names `--root-text-size` / `--root-leading`; the mono line names `--code-text-size`. §2.6: `--shadow-1` / `shadow-raised` deleted.

## Gates (step head 9ad07ae1)
- tsc 0. Scoped vitest (design, notetypes, editor, sync, plugins, options, dev-gallery): 2004/2004, 85 files. On the merged a1 + a2 tree the retired-utilities test is green (0 hits).
- Quick: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (147s)`.
- G7: PASS, total 2,455,034 B (−3,907 vs AW-REST; headroom 533,120), startup 541,671 B (−3,863; headroom 43,983).
- Built CSS (main-CWcDJSgU.css, 112,507 B): 0 retired classes, 0 Tailwind default `text-xs`…`text-3xl`, 0 old vars; `--root-text-size` and `--code-text-size` present.

## Slot (granted by the master; main 7232a50e, his Insights fixes, merged in first: 6d4dda46, clean; retired + tokens + insights vitest 421/421)
- Walker (`e2e/gallery-walker.spec.ts`): **1157/1157 passed** (4.1 min, 2 workers, first run). Before → after: 1091 → 1157 tests (the old spec's `--list`): +65 = 13 newly walked sections × 5 looks, +1 guard. All 13 pass with no fix.
- Visual, no update (`PW_VISUAL=1 e2e/gallery.visual.spec.ts`, 524 tests): **524/524 passed, 0 rewritten, tree clean**. Run 1 (1 worker) passed light and dark (359) and was killed by Claude Code at 369 (light-hc heatmap) because the whole machine ran short of memory; 0 had failed. Run 2 re-ran light-hc: 165/165 (6.7 min). No picture moved, as planned: the root is numerically the same, and no gallery section uses the deleted tokens.
- gallery.a11y + a11y/axe.screens + a11y/keyboard.flows + windows: **575/575 passed** (9.0 min, 1 worker, first run).
- Contact sheet: none. No picture moved (524/524 unchanged), and the only screens whose look changed (the hidden sync and plugin screens) have no gallery section. §9 check 10 has nothing to show.

## Docs added after the slot
- DESIGN_SYSTEM :149: Zoom scales the whole window, per window, not remembered, and multiplies with Text size (A-V1-GAPS; asked by the master). Per-note-type card zoom → FUTURE_FEATURES.md.

## For the owner (later look; not blocking)
- TemplateDeckOverride (`options/extras/`) is an unused duplicate: CardsTab wires the same feature. It has its own tests (extras.test.tsx:220). Kept; deleting it is your call.

## Named, not built
- The streak number ticking once → AW-MOTION-c (P19.06c).
- Parts b (primitive follow-ups) and c (Study fixes) are separate merges (plan 23).
