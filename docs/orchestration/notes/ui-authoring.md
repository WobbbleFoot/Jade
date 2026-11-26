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

- Tauri event unlisten can reject after `clearMocks()`; wrap it (see `safeUnlisten` in
  `features/import/api.ts`) or tests log unhandled rejections.
- Shell commands with `cd x && ... > file` get refused; write scripts with the Write tool, run plain.

## Shared pieces from P11.16 (features/import)
- `useJob(cancelJob)` in `import/api.ts`: one background job, `events.progress` filtered by job id,
  cancel via `jobsCancel`, `Interrupted` → cancelled state. Reuse for FSRS optimise, Check Media.
- `FileBridge` (pickImport/pickSave/reveal) wraps plugin-dialog/opener; inject fakes in tests.
- `useLoad(key, fn)` in `import/shared.tsx`: keyed loader, lint-clean, no stale overwrite.
- `ExportFlow target={{kind:"notes", noteIds}}` is what Browser "Export Selection" should open.

## Ideas for later steps
- Progress events (`events.progress`) not yet consumed: Check Database / Check Media show an
  indeterminate bar. Wire per-phase labels via `phaseMessage()` in the WIRE- step.
- P11.06a WIP lives on its own branch — paused.
