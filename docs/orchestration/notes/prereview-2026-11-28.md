# Pre-review findings (read-only temp agents, 2026-11-28) — inputs to §7 reviews at merge

## Scheduler/queues
Merge order: P06.04 (independent) → agent/core-storage/HOOK-FSRS → WIRE-R-QS → P05.03 → P05.04 → P04.05 (rebase after HOOK-FSRS; `just bindings` + full gates: answer_card → OpOutput<AnswerResult{leeched}> = CCR-12).
- HOOK-FSRS: whole-collection recompute in config_op with JobContext::none() → OPEN_QUESTIONS (slow on big collections); verify whether ignore_revlogs_before change should trigger recompute (Anki).
- WIRE-R-QS range contains P04.02–P04.04/P05.02/P06.05 — already on main; confirm no unreviewed extras.
- P05.03 carries P05.05 — confirm A-P05.05 on main.
- P04.05: A-Q14 applied; fixtures moved to testkit — verify byte-identical/regenerated; >600 lines (rounds documented).
- P06.04: 640 lines (half tests), ok.

## Templates/interop
Merge order: FIX-TTS → FIX-NT-LOOKUP (⊃P02.10) → P12.03a (⊃P02.06) → P12.04 → FIX-IMPORT-ANS (⊃P08.03–P08.07). Close P08.03–P08.06 as superseded; P08.07 lives only in FIX-IMPORT-ANS.
- P08.03/P08.06 alone violate A-Q6/A-Q20/A-P08.02 — never merge alone.
- P12.03a: check deleted line in cloze/image.rs.
- P12.04: new process-spawning surface (latex, no shell, -no-shell-escape) → security sign-off; P15.03 item.
- FIX-IMPORT-ANS: A-Q6/A-Q20/A-P08.02/A-P08.04 applied with tests. Needs: `just bindings` (CCR-17 export_note_csv); ANKI_ANALYSIS note for fix_field_count (append extra fields); OPEN_QUESTIONS: usn in (i32::MAX, 2^53) reports `corrupt` not idOutOfRange; confirm colpkg full-restore exception (transact_no_undo + raw DELETE into fresh collection).

## P11.05b (master check)
- A-Q18 finding: on macOS the View menu's PredefinedMenuItem::fullscreen already owns ⌃⌘F (shell/menu.rs:163,312). Reviewer full screen must reuse the menu item / window fullscreen rather than bind ⌃⌘F window-locally. CHANGES_REQUESTED at merge.

## UI chain
Merge order: P11.04 via master/P11.04-integ → P11.04-r1 → P12.05 → P11.05 → P11.05b → P11.01 → P11.02 → P12.02 → P11.17 → P11.11 → (P04.04 on main) → P11.12; independent: P11.09, P11.14, P11.15, P11.18 (P11.15 + P11.01 before FRAME-WIRE-1).
- P11.04-r1: perf samples 40→20 + 15 s timeout — loosened; restore 40 samples or accept explicitly (decide at merge).
- master/P11.04-integ: confirm vite cors limited to dev server.
- P11.05: contains P12.05 merge + 3 wip commits — merge P12.05 first.
- P11.05b: 2 raw <button> need accessible names; ⌃⌘F clash (A-Q18).
- P11.01: "about N min" casing vs owner "About N min"; hover transition reduced-motion check; step stays partial until P06.06 (A-P11.01).
- P11.17: raw choice buttons labels/focus; setTimeout(50) in test → waitFor.
- P11.09: CHANGES_REQUESTED — A-Q24 "Open in New Window" missing (needs platform detached-window + Window menu).
- P11.11: retention warning computed in UI (consider core).
- P11.14: CHANGES_REQUESTED — model.ts:37-45 strings outside strings module; confirm binDays is display-only.
- P11.18: squash wip.
- Outstanding: A-Q25 P11.07 sticky pin toggle.
WIRE list: P11.04/05 (+200k perf), P11.01/02/P12.02/P11.17, P11.09 (+A-Q24 window), P11.11/12, P11.14/18, P11.15, FRAME-WIRE-1 — all after P09.02.
