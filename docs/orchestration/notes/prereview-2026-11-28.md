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
