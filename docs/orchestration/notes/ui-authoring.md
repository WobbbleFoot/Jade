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

- FormRow (Base UI Field) relabels SegmentedControl radios with the row label: use `GroupRow`
  from `features/settings/panels.tsx` for radio-group controls.
- Settings (P11.15): UI-only prefs in config JSON key `athenaUiPrefs` (`features/settings/model.ts`);
  `useSettings` does optimistic save + rollback. Custom themes via `themes.ts` adapter (P14.03).

## Ideas for later steps
- Progress events (`events.progress`) not yet consumed: Check Database / Check Media show an
  indeterminate bar. Wire per-phase labels via `phaseMessage()` in the WIRE- step.
- P11.06a WIP lives on its own branch — paused.

## P12.09 (profiles and backups)
- Screenshots: no registry commit is allowed, so temporarily add `...X_SECTIONS` to `dev-gallery/registry.ts`,
  run `VITE_IPC=mock pnpm exec vite --port N` in the background (first load takes ~60s for dep optimisation),
  script `@playwright/test` (chromium is in ~/.cache/ms-playwright), then `git checkout` the registry.
- Run commands as simple, separate Bash calls: `cd … && a; b` chains with `&` or `pkill` get refused in the worktree.
- `eslint --fix` turns `x as T` into `x!`, which the config then forbids; write a throwing helper instead.
- opener plugin exports function is `revealItemInDir`. `profiles/api.ts` has the injectable `Reveal`.
