# AW-WORK-b (P19.08 part b): Browse + Settings + WIRE-IGNORE-ACCENTS

**Status:** built, gated, slotted; LOOK-NEEDED sent; then the master's MERGE-LOCK and §12 (after AW-WORK-a, merged 94f10d72; expect only the walker SCREEN_SECTIONS conflict, keep both blocks).
**Branch:** `agent/apple-designer/AW-WORK-b`, from origin/main 51300dce, with AW-WORK-a0 (the FormSection surface prop, identical commit to a's) merged in. **Plan:** plan 20 PLAN-OK; master 2026-12-16 asked to run b in parallel with a's look.
**Spec:** DESIGN_SYSTEM.md §2.2, §3, §4, §5.5, §5.9.

## b1: Browse chrome (c178d2bb)
- 6 old tokens in Browser/Inspector: footer count and sidebar hint `fine`, invalid-search alert `ui`, Inspector `dt` `ui` / `dd` `reading` / note `fine`. The toolbar and status bands were already single hairlines, and the Sidebar headers already `fine` semibold (guard test). ResultsTable untouched (paged.test green).
- No h1 added: the frame gives Browse an sr-only SrH1, and e2e/a11y/helpers.ts allows "a toolbar or visually hidden h1".
- Red ×3 → green → revert-red; browser 96 → 100.

## b2: bulk dialogs (9e0def44)
- 8 dialogs (Deck, Tags, Due, Forget, Reposition, Replace, Notetype, Duplicates): old tokens 0; grouped content on a local `SheetGroup` (`FORM_SECTION_BODY_SHEET` + `data-tile`; FormSection would need a header that repeats the dialog title); labels above fields `ui`, grouped-row labels `reading` (§3 / FIELD_LABEL.row), hints `fine`, alerts `ui`; one primary each.
- **Design call for the owner:** Find Duplicates had no primary; Search is now its primary (Tag stays secondary).
- 8 red → green → revert-red; bulk 13 → 21.

## b3: Settings leftovers + WIRE-IGNORE-ACCENTS (feb57bc4, b8fa9273, 0e2fa154)
- Leftovers: one **full-width** hairline under the tab band (TabList's own line off with `border-b-0!`; my design call from the picture); AppearancePanel warnings box → Tile; InsightsSection list → a plain divide-y group inside its tile.
- **Switch:** Settings › Editing › "Browsing" group, "Ignore accents in search (slower)", `configGetBool` / `configSetBool("ignoreAccentsInSearch")`, optimistic with rollback + saveFailed alert, Try again on a failed read. i18n en: `settings.editing.sectionBrowsing`, `settings.editing.ignoreAccents`. The reference ftl isn't vendored, so the wording comes from the queue item.
- **Re-search:** `features/browser/useSearchConfigRefresh.ts` (a QueryObserver on the config bool key) re-runs the Browser's search once when the value changes, never for unrelated config writes, and can't loop. Browser.tsx +2 lines. Red: `expected +0 to be 1` → green → revert-red.
- **Capability (master decision, least privilege):** `app/src-tauri/capabilities/commands-settings.json` gains the bare `"allow-config-get-bool"` (not the 10-command `cmds-catalog-read` set). The reason is in the file's description.
- **Security test change:** App.test.tsx l.172 also reads bare `allow-` entries, like capability_lock.rs:98. Proofs: (1) entry removed → red "settings may call … configGetBool"; (2) an unrelated bare entry → still red; (3) a command in no cmds-* set → green. capability_lock 6/6.
- The dev mock shares `store.bools` for configGet/SetBool (base.ts:587-590), so the switch persists in mock mode too.
- settings 73 → 81 (plus moved tests listed in the commits), browser +2.

## Gates (step head)
- quick PASS G0 G1 G8; vitest browser + settings + primitives + i18n + App.test 659/659 (101/101 after r3 for settings + App).
- G7 PASS: total 2,460,198 B, startup 546,245 B.
- Old-token grep over the touched sources: 0. Non-test app +277/−69.
- Walker: browser ×4 in SCREEN_SECTIONS (the bulk dialogs have no gallery entry).

## Slot (2026-12-17, master's grant)
- The Playwright browser (chromium 1255) was pruned mid-run by another tool's Playwright 1259 install (gstack); everything after 21:41 ET was void; the master restored it, and the steps were rerun.
- browser* 12 and settings* 21 rewritten and viewed; IO review `io-answer` light/dark re-baselined: only the "Toggle Masks" button text in the frame changed, the intended effect of CARD-FRAME-DEFAULT-FONT (5e461bfa) on a host whose fallback face changed (ttf-liberation); no-update 2/2.
- e2e walker + gallery.a11y + axe.screens + keyboard.flows + windows + nav/sidebar-settings + gallery-focus: **1438/1438**.
- Slip (mine): the settings rewrite started at load 5.79.

## Named, not built
- The bulk dialogs have no gallery entries (behaviour is covered by bulk.test).
- insights-card on this branch carries main's old baselines; a's fixture fix and pictures are on main (94f10d72) and arrive at b's merge.
