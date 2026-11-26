# Notes — ui-study

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Feature IPC via `api.ts` (`Pick<typeof commands, …>` + `defaultApi`) passed as a prop; tests and gallery inject failing/worst-case apis. Strings in `strings.ts` until i18n (P15.05).
- Screens fill their container: `flex min-h-0 w-full min-w-0 flex-1` (see `home/TodayScreen.tsx` SCREEN).
- Navigation out of a screen = optional props, defaulting to `bus.dispatch(action, "program")` (no frame nav API exists). Never register a bus action you also dispatch (recursion).
- Gallery entries live in `features/<x>/gallery.tsx`; master registers them. For screenshots: temporarily add to registry + section-ids, a temp e2e spec (`PW_PORT=14xx`, `--timeout 120000`), then `git checkout` both and delete the spec.

## Gotchas
- `tools/gates/run.sh --paths a,b` (comma-separated). It takes >2 min: run in background.
- G8 flags the word "Anki" even in code comments under app/src.
- eslint react-hooks/set-state-in-effect: in effects, `fetch().then(setX)` with a `live` flag; don't call a setState-ing async callback directly.
- Toast text appears twice (visible + live region): use `findAllByText`.
- Base mock deck ops only record the op; `scenarios/home.ts` applies them + snapshot-based undo.
- Hover row actions: use opacity (not display:none), or the ••• menu loses its anchor.

## Gotchas

## Ideas for later steps
- P11.03: tsconfig uses noPropertyAccessFromIndexSignature; untrusted-message objects are typed as Partial<Record<known keys, unknown>>. e2e tsconfig has no DOM lib, so use string page.evaluate. G8 flags the `[anki:play]` marker; an allowlist entry was requested.

## P11.02 (deck overview)
- `features/deck/`: `DeckOverview` (props deckId, onStudy, onBack, api, now). Congrats info is about the *current* deck, so opening = `decks_set_current` first.
- `markdown.tsx` renders markdown as React nodes and legacy HTML as inert plain text; never innerHTML. No markdown dependency.
- Tests: wrap `commands` and override `studyDeckTree`/`studyCongratsInfo` for done states.
- Compound commands mixing cd/git/heredocs get refused in the worktree: use Write and separate Bash calls.
- TODO when `estimatedSecs` (CCR-18) lands: update `home/model.ts` `estimateOf` and callers.

## P12.02 (filtered decks, Custom Study)
- `features/filtered/`: `FilteredDeckSheet` (deckId 0 = create, `initialSearch`, `onSaved`) and `CustomStudyDialog` (`onApplied(builtDeck)`); both mount only while `open` and keep one `<Sheet>` across loading/error/loaded (a second Sheet would re-mount the dialog and detach test refs: query with `screen`, not a stale `within(dialog)`).
- Gallery entries for modals are a button that opens them (fixed overlays can't share a page); screenshot spec clicks `/^Open:/`.
- Under load vitest/RTL needs `configure({ asyncUtilTimeout: 5000 })` for slow first renders; Stepper needs `className="w-44"` or the number truncates.
- `estimatedMinutes` is gone (CCR-18 `estimatedSecs: number | null`); home `Summary.estimatedMinutes` is now derived.
- Compound `cd && python heredoc` commands get refused: write scripts with Write to the scratchpad, then splice with head/tail.
