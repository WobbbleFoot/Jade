# FIX-P02.09-TTS — cloze blank in TTS text

## Summary
- Step: FIX-P02.09-TTS, agent `templates`, branch `agent/templates/FIX-TTS` from main @ 32fb928.
- Status: done. Quick gates: see target/fixtts-gates.log.
- Commit: `fix(core): speak cloze blanks in tts tags (FIX-P02.09-TTS)`.
- No CCR and no out-of-path edits.

## What changed
- `template/av.rs`:
  - A TTS tag accepts a `cloze_blank=<text>` argument.
  - After the HTML is stripped, every literal `[...]` (the question-side blank of a cloze with no hint) is replaced with that text. The default is `"blank"`, Anki's English `card-templates-blank`. An empty `cloze_blank=` removes the blank.
  - A cloze hint renders as `[hint]` and is spoken as written, as in Anki: only the exact `[...]` is replaced.
- Tests in `template/card_tests.rs`:
  - the default and custom blank on a real cloze card
  - the answer side, which has nothing to replace
  - a hint spoken as written
  - parsing an empty `cloze_blank=` together with other arguments

## Notes
- The core has no locale, so the default is English. A localised default needs the UI or locale to pass a string. The cheapest option is for the card frame to substitute it, which needs a separate decision.
- Argument values are split on whitespace, so a `cloze_blank` value cannot contain spaces. This is the same tokenising as the existing tts arguments.
- I could not fetch Anki's source in this environment, so the behaviour is ported from memory of `rslib/src/card_rendering`. Please verify it.
