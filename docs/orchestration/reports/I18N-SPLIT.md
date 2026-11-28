# I18N-SPLIT — English catalogue split by feature (startup bundle budget)

**Status:** DONE
**Branch:** `agent/ui-authoring/I18N-SPLIT` (base `0a8e74a`)

## Summary
- Cause: `i18n/index.ts` imported the whole `en.json` (2,033 keys, 121 KB) statically, so every screen's messages loaded at startup.
- Fix: `locales/en.json` is now 24 flat files, `locales/en/<namespace>.json` (the first key segment: `browser.json`, `insights.json`, `cardInfo.json`, ...). Key names unchanged (2,033 keys in, 2,033 out). `insights.json` is the `insights.*` block as it was on `0a8e74a`, untouched (the merge with ui-study is a rename of that block).
- Shape chosen, and why it differs slightly from the dispatch's sketch: instead of each `strings.ts` calling a registration function after its imports, each namespace has a tiny module `i18n/ns/<name>.ts` that imports its JSON and registers it as a side effect; feature code does `import { t } from "../../i18n/ns/browser"` in place of `import { t } from "../../i18n"`.
  - Registration cannot be forgotten or run late: it is the import itself, so it happens before the importer's body and `STRINGS` constants still work at import time.
  - `t` is now typed to its own namespace's keys (`keyof` that JSON), stronger than the old global `MessageKey`; a file using another feature's key is a type error.
  - The messages land in the chunk of whoever imports the `ns` module, so they travel with the feature's lazy chunk.
- `i18n/index.ts` keeps the store (`registerMessages`, `translate`, `setLocale`, `currentLocale`); `i18n/scoped.ts` builds each namespace's `t`. A key found in no registered file shows as the key itself (visible, never throws).
- Mechanical change in 30 importers (29 feature `strings`/`format`/`api` files plus `i18n/ErrorDetails.tsx` and `i18n/errors.ts`): one import line each. `MessageKey` is gone; the two casts use `Parameters<typeof t>[0]`.

## Measure (`pnpm -C app build`, then `tools/gates/run.sh --level merge --only G7 --paths app`)
| | Startup | Total JS |
|---|---|---|
| Before (hosted CI, `0a8e74a`) | 598,280 B (gate FAIL) | not measured here |
| Pre-batch startup | 479,821 B | baseline 1,904,972 B |
| After | **487,637 B** (`G7 PASS`) | 2,023,659 B |

Target was 479,821 B +2 % = 489,417 B: met (+1.6 %). Gate limit 523,059 B. The total grows slightly, as expected: the messages still ship, now in lazy chunks. The startup entry imports only `frame` and `plugins` (the plugin host the frame mounts).

Largest modules in the startup chunk (`tools/gates/bundle_attrib.py` on a `--sourcemap` build, main chunk 395,825 B; the script lists four): `pkg:react-dom` 207k, `app:design/primitives` 33k, `pkg:@tanstack/query-core` 31k, `pkg:@base-ui/react` 24k.

```
G7 PASS — bundle total 2023659B (baseline 1904972) bundle startup 487637B (baseline 475509) (9s)
GATES merge: PASS G7 · SKIP — · FAIL — (9s)
```

## Guards kept or added
| Test | Proves |
|---|---|
| `i18n/startup.test.ts` (new, 4) | walks the static imports from `main.tsx` (dynamic `import()` not followed): no namespace module except `frame` and `plugins` is reachable, the list has no stale name, one `ns` module per JSON file |
| `i18n/i18n.test.ts` | every file flat string-to-string and parseable, every key in its file's namespace, no key in two files, a key missing from every registered file shows as the key |
| `i18n/hardcoded.test.ts` | "every strings module imports the catalogue" adapted to the `ns/` modules; the other ratchets unchanged |
| `computed.test.ts`, formatter tests | unchanged and green |

## Decisions & assumptions
Owner answers applied: A-P06.03, A-P12.01 (messages move verbatim), A-P16.01, A-Q6 (no effect here), A-ANKI-REF (no network).
Skills loaded: impeccable, webapp-testing, responsive-design (first three tool calls of this session), plus the Always set where it applied.
1. Translations (other locales) are still one flat file per locale in `locales/<code>.json` loaded whole; none exist yet. When they do, load them per namespace the same way (`locales/<code>/<ns>.json`) to avoid the same startup cost. Noted in P15.05b's `locales.ts` plan.
2. `ALLOWED = {frame, plugins}` in the startup test: `home` (Today) is a lazy screen, so it is not in startup.

## Requests to master
- ui-study: `insights.*` now lives in `app/src/i18n/locales/en/insights.json`; their branch's edits to the old `en.json` block need to be applied there (a rename), and `features/insights/strings.ts` now imports `t` from `../../i18n/ns/insights`.
- CCR: none. Dependencies: none.

## Risks noticed
- Anything outside a feature that needs a message from a lazy feature must import that feature's `ns` module, which pulls the messages into its own chunk (by design, and the startup test catches it if it reaches the entry).

## Quick gate
```
G0 PASS — app (163s)
G1 PASS — vitest 1523 (128s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (292s)
```
