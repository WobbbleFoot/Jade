# Notes — ui-study

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- Feature IPC via `api.ts` (`Pick<typeof commands, …>` + `defaultApi`) passed as a prop; tests/gallery inject failing/worst-case apis. Strings in `strings.ts` until i18n (P15.05).
- Screens fill their container: `flex min-h-0 w-full min-w-0 flex-1` (+ overflow-y-auto).
- Navigation out of a screen = optional props defaulting to `bus.dispatch(action, "program")` (no frame nav API). Never register a bus action you also dispatch.
- Gallery entries in `features/<x>/gallery.tsx`; master registers them. Screenshots: temporarily add to registry + section-ids, temp e2e spec (`PW_PORT=14xx`, `--timeout 150000`, `--workers 3`), then `git checkout` both and delete the spec.
- Display-only unit conversions live in a `format.ts` with tests; never scheduling maths.

## Gotchas
- `tools/gates/run.sh --paths a,b` (comma-separated), >2 min: run in background.
- G8 flags the word "Anki" even in comments under app/src.
- eslint react-hooks/set-state-in-effect: in effects, `fetch().then(setX)` with a `live` flag.
- Toast text appears twice (visible + live region): use `findAllByText`. Charts render their own `<table>`: query tables by name.
- jsdom accessible names drop whitespace at element boundaries: put `{" "}` text nodes between spans.
- axe label-content-name-mismatch: no aria-label on buttons with visible text; use sr-only text + `order-first` for visual order.
- Async retry flows: `findByRole` with a timeout, not a fixed microtask flush (gate machine is loaded).
- Bash tool refuses multi-line heredoc/python chains in the worktree: write scripts to the scratchpad, or use Edit.
- If a branch is checked out in another worktree, commit on `<branch>-r1` and tell the master.
- Base mock deck ops only record the op; `scenarios/home.ts` (P11.01) applies them with snapshot undo.

## Ideas for later steps
- P11.03: tsconfig uses noPropertyAccessFromIndexSignature; untrusted-message objects are typed as Partial<Record<known keys, unknown>>. e2e tsconfig has no DOM lib, so use string page.evaluate. G8 flags the `[anki:play]` marker; an allowlist entry was requested.
- Card Info window needs a card-id hand-off (P09.05 window params).
