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

- P11.09 Browser: nested SplitView needs `h-full` or the virtual Table grows to content height and
  renders every row (jsdom can't catch it; only a real-browser run does). Keep row cache columns
  memoised. FPS measured in dev server here is ~5 (primitive baseline ~12); real check = G7 prod.

- P11.10: bulk ops in `browser/BulkActions.tsx` + `bulk.ts` (`useBulkOp` → swap for P09.02b
  `useMutationOp`). Selection conversion via core `cid:`/`nid:` searches. Toasts need a
  `<ToastViewport>` in tests. Row cache lives in `ResultsTable` (`useRowCache`). Protocol §2a:
  handoff file + wip commit every ~40 calls; delete handoff in the final commit.
- P11.06b: `FieldEditor`/`NoteEditor` in features/editor; ProseMirror in jsdom needs Range/Element
  getClientRects stubs (see editor-ui.test.tsx). PM adds `img.ProseMirror-separator` (alt="").
  Empty-field placeholder = `data-empty` attr toggled on transactions.

- P11.07: Add window in features/add; type into TipTap fields in tests via `(box as any).editor`
  (jsdom can't drive contenteditable). Card frame can't load in the dev gallery (CORS, origin null)
  until P09.04. Under gate load, first `findBy` after lazy chunks/initial loads needs ~10 s.

## Ideas for later steps
- Progress events (`events.progress`) not yet consumed: Check Database / Check Media show an
  indeterminate bar. Wire per-phase labels via `phaseMessage()` in the WIRE- step.
- P11.06a done: engine API in `features/editor/engine/index.ts` (`createFieldEditor`, get/setFieldHtml,
  pasteHtml/pastePlainText, insertMediaFile, wrapCloze). Headless editor without `element` has NO view
  (`editor.view` throws) — mount on a detached div in tests. Grow `__fixtures__/round-trip-snippets.json`
  on every editor bug. Field data with rgb()/px must live in JSON (token guard scans TS strings).
- G8 scans source comments too: don't write "Anki" in .ts comments (use "reference editor"/"collections").

## UI-ANS-1
- `MenuItem` takes `onSelect` (not `onClick`). Browser cells: always go through `browser/cells.ts`.
- Add window sticky memory: config key `athenaAddSticky`, see `add/api.ts`.
- Screenshots: temporarily register gallery sections + a spec in `app/e2e`, run with `--workers=1 --timeout=90000` (parallel runs time out), then revert.
