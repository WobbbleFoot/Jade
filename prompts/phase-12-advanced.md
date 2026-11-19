# Phase 12 — Advanced features

**Outcome:** the remaining power features Anki users rely on.

---

### P12.01 — Filtered decks (backend)
**Read:** ANALYSIS §18 (RULE).
**Do:** Create/update filtered deck (1–2 terms: search, limit, order — all 11 orders), `rebuild` (empty then fill: excludes suspended, buried, cards in other filtered decks; sets `odid/odue`, `did`; positions), `empty` (restore `did/due`, clear `odid/odue`), reschedule on → Rescheduling states (early-review aware); off → Preview states with `preview_again/hard/good_secs` (0 = return home) using queue 4. Deleting a filtered deck empties it first. Undoable.
**Tests:** rebuild/empty round-trip restores cards byte-for-byte; preview answers don't touch scheduling; parity fixtures for filtered scenarios.
**Commit:** `feat(scheduler): filtered decks (P12.01)`

### P12.02 — Filtered decks UI and Custom Study
**Do:** Create/Edit Filtered Deck sheet (search with autocomplete + live "N cards match", limit, order, second filter, reschedule toggle, preview delays), Rebuild/Empty actions; Custom Study wizard (increase today's new/review limit, review forgotten cards, review ahead, preview new cards, study by state or tag with tag picker) producing the right limit bumps or filtered decks.
**Commit:** `feat(ui): filtered decks and custom study (P12.02)`

### P12.03a — Image Occlusion (core)
**Read:** ANALYSIS §19, §13.
**Do:** Create/update IO notes from `{image, shapes[], header, back_extra, occlude_inactive}` → occlusion cloze text (normalised 0–1 coordinates, shape props, `oi=1`); parse back for editing; rendering data attributes for the card frame; IPC commands.
**Tests:** shapes ↔ text round-trip; rendering snapshots.
**Commit:** `feat(core): image occlusion (P12.03a)`

### P12.03b — Image Occlusion (editor and card rendering)
**Do:** Editor UI (DESIGN_SYSTEM §5.11): canvas tools Select/Rect/Ellipse/Polygon/Text, zoom & pan, grouping (= same ordinal), mode toggle, undo, paste/drag image. Card-frame script: draw masks on a canvas over the image, highlight the active shape on the question, reveal on the answer, toggle-masks button. (Card-frame changes are a declared cross-path edit coordinated with `ui-study`.)
**Commit:** `feat(ui): image occlusion editor (P12.03b)`

### P12.04 — LaTeX
**Do:** `[latex]…[/latex]`, `[$]…[/$]`, `[$$]…[/$$]` in fields: if a `latex` + `dvisvgm`/`dvipng` toolchain is found, render to SVG/PNG media named by content hash using the notetype's header/footer; otherwise show a clear hint in the editor preview. Generation is explicit ("Generate LaTeX images") and on add/edit; never runs arbitrary shell beyond the fixed toolchain, with no shell-escape and a timeout.
**Commit:** `feat: LaTeX rendering (P12.04)`

### P12.05 — Text-to-speech
**Do:** `{{tts lang voices speed:Field}}` and `[anki:tts]` AV tags played via the Web Speech API in the card frame; voice list per language in Settings; fall back gracefully when no voice exists.
**Commit:** `feat: text-to-speech (P12.05)`

### P12.06 — Audio recording
**Do:** Record audio in the editor (insert `[sound:rec-<ts>.webm|ogg]`) and "record own voice" in the reviewer (V) with playback comparison; permissions handled per OS; level meter UI.
**Commit:** `feat: audio recording (P12.06)`

### P12.07a — Maintenance (core)
**Read:** ANALYSIS §21, §15.
**Do:** `check_database()` (fix: cards without notes, notes without cards → regenerate, invalid due/ivl/odid, missing decks/presets/notetypes, duplicate ords, field count mismatch, tag registry rebuild, `nextPos` repair, `PRAGMA integrity_check`, `VACUUM`/`ANALYZE`) returning a structured report; empty-cards deletion op; IPC commands.
**Tests:** corrupt fixtures get repaired with an accurate report.
**Commit:** `feat(core): check database (P12.07a)`

### P12.07b — Maintenance tools (UI)
**Do:** Windows for Check Database (progress + report), Empty Cards (list + delete), Check Media (P07.02), Find Duplicates, Tag Manager (rename, drag-reparent, delete, clear unused).
**Commit:** `feat(ui): maintenance tools (P12.07b)`

### P12.08 — Deck-level extras
**Do:** Deck description editor (markdown toggle), per-deck limit overrides UI (already in options — verify), template deck override UI, deck export from the context menu, deck statistics shortcut, "study this deck's subdecks" ordering.
**Commit:** `feat: deck-level extras (P12.08)`

### P12.09 — Profiles and backups UI
**Do:** Profiles window (create, rename, delete with confirmation, switch, open at launch), backups list (date, size) with Restore (creates a backup of the current state first) and "Back up now"; open-folder actions.
**Commit:** `feat(ui): profiles and backups (P12.09)`
