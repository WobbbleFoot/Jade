# WIRE-VOICE report

## Summary
- Branch `agent/ui-study/WIRE-VOICE` (from `agent/ui-authoring/P12.06`, merged `agent/ui-study/WIRE-EDIT`, no conflicts).
- `useReviewerActions` now calls `useRecordOwnVoice({ onPlayCard: () => o.frame.current?.replayAudio() })`; `recordVoice` handler calls `voice.start()` (replaces the "not yet" toast). The hook's returned runner carries `voiceDialog`, rendered once in `Reviewer.tsx`.
- Test (ReviewerActions.test.tsx): recordVoice opens the dialog, record then Stop, "Play Card Audio" posts `audio:replay` to the card frame, no backend calls (nothing stored).
- Gates quick: G0, G1 (623 tests), G8 PASS.
- Owner answers applied: A-Q18, A-P11.04, A-P16.01 (no conflicting requirement; recording stays in-memory/compare only).
