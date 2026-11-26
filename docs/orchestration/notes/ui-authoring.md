# Notes — ui-authoring

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- No `app/src/i18n/` yet (P15.05). Each feature keeps a `strings.ts` (`STRINGS` + resolvers for core
  i18n keys), same pattern as `app-frame/strings.ts`. Core keys (`dbcheck.*`) are resolved there and
  fall back to a generic sentence, never the raw key.
- Feature panels take an `api` prop (a `Pick<typeof commands, …>`, default `commands`) so tests and
  gallery can inject failing / worst-case backends. `useAsync` in `features/maintenance/api.ts`
  is a lint-clean loading/ok/error hook (React Compiler lint rules forbid sync setState in effects
  and ref writes during render).
- Gallery: `dev-gallery/registry.ts` is master-owned; export `<FEATURE>_SECTIONS` from the feature
  and ask the master to register. `GallerySection.group` is a closed union (no "Features" group yet).
- Tests: `installMockIpc("?dataset=typical|empty")` + `renderThemed`, `clearMocks()` in afterEach.

## Gotchas
- `tools/gates/run.sh --paths` takes ONE comma-separated argument; it is slow (minutes) — run in background.
- jsx-a11y: `role="tree"/"treeitem"` must be on a non-list element and focusable.
- eslint `no-confusing-void-expression`: no `onX={() => setY(...)}` shorthand returning void; use braces.
- Compound git commands are refused in the worktree; run `git` as plain separate commands.

- P11.11: options in `features/options/` (drafts until Save, `TodaySource` prop for today-only limits;
  CCR `scheduler_today` pending). Screenshots/axe of unregistered gallery sections: temp-add to
  registry + temp spec, run `PW_PORT=<free> pnpm exec playwright test <spec> --workers=2
  --timeout=120000` (port 1430 is often taken), then revert. Big forms need describe timeout 20s.

## Ideas for later steps
- Progress events (`events.progress`) not yet consumed: Check Database / Check Media show an
  indeterminate bar. Wire per-phase labels via `phaseMessage()` in the WIRE- step.
- P11.06a WIP lives on its own branch — paused.

- P11.12: FSRS in `features/options/FsrsOptions.tsx` (+ `fsrsJob.ts` useJob: id, progress listener, cancel;
  `fsrsLogic.ts`). Base UI Slider adds an empty `role=status` live region: query statuses by text.
  Accessible name of a control inside `OptionRow` is the row label, not an aria-label on the control.
  Type-heavy option tests need `{ timeout: 20_000 }` on the describe. `git`/`cd` combined in one
  command is refused in the worktree: split commands. Edits by file hooks reformat long files.
