# Phase 14 — Extensibility · Phase 15 — Hardening

---

## Phase 14 — Extensibility

### P14.01 — Plugin system
**Do:** Write `docs/PLUGINS.md` first (API surface, permissions, lifecycle), then implement: plugins are zip packages (`.athenaplugin`) with `manifest.json` (id, name, version, permissions, entry points) and JS bundles. Each plugin runs in its own sandboxed iframe/worker with **no** Tauri access; it talks to the app through a capability-checked message API: hooks (`reviewer.didShowQuestion/Answer`, `reviewer.willAnswer`, `editor.toolbarButtons`, `deckList.menuItems`, `cardFrame.injectCss/Js`), read-only queries (search, card, note) and permissioned mutations (add tags, edit fields) that go through normal ops (undoable). Install from file, enable/disable, uninstall; a Plugins settings tab; crash isolation (a throwing plugin is disabled with a notice).
**Tests:** a plugin without a permission can't mutate; a malicious plugin can't reach IPC.
**Commit:** `feat: sandboxed plugin system (P14.01)`

### P14.02 — Custom scheduling hook
**Read:** ANALYSIS §3.3 (`cd` custom data).
**Do:** Advanced option (per collection) for a user script that receives `{states, context}` before answering and may adjust intervals/steps and write `customData` (persisted in `cards.data.cd`, searchable with `has-cd:`); run in a sandboxed worker with a time limit; invalid output ignored with a warning.
**Commit:** `feat(scheduler): custom scheduling hook (P14.02)`

### P14.03 — Themes
**Do:** User themes as token overrides (JSON → CSS variables) for the app and optional default card CSS; import/export themes; two built-in extras (e.g. "Graphite" and "Paper").
**Commit:** `feat(design): themes (P14.03)`

---

## Phase 15 — Hardening

### P15.01 — Performance
**Read:** ARCHITECTURE §7.
**Do:** `athena-cli synth --notes 100000 --reviews 2000000` generating a realistic collection; criterion benchmarks (deck counts, queue build, search, browser page, answer); index tuning; frontend profiling (React Profiler, long-task observer in dev); fix every budget miss. CI runs benchmarks on Linux and fails on > 20 % regressions.
**Commit:** `perf: budgets met on large collections (P15.01)`

### P15.02 — Reliability and fuzzing
**Do:** Automatic backup before import, full sync, notetype schema changes and Check Database; startup integrity check with recovery UI (restore latest backup); `cargo-fuzz` targets for template parser, search parser, cloze parser, package reader, CSV parser (run 10 min each in a nightly CI job); kill-the-process tests during answer/import to prove no corruption.
**Commit:** `test: reliability and fuzzing (P15.02)`

### P15.03 — Security review
**Do:** Review CSPs, iframe sandboxes and Tauri capabilities window by window; prove card JS and plugins can't reach IPC (automated tests); dependency audits (`cargo audit`, `cargo deny`, `pnpm audit`) in CI; zip-bomb/zip-slip tests; markdown/HTML sanitisation for deck descriptions; secrets never logged. Write `SECURITY.md` (reporting policy).
**Commit:** `security: hardening pass (P15.03)`

### P15.04 — Accessibility audit
**Read:** DESIGN_SYSTEM §7.
**Do:** axe on every screen (Playwright), keyboard-only script for each flow, screen-reader walkthroughs (VoiceOver, NVDA, Orca) with fixes, 125 % text size check, high-contrast screenshots.
**Commit:** `a11y: audit fixes (P15.04)`

### P15.05 — Internationalisation
**Do:** All strings externalised; pseudo-locale (accented + 30 % longer) screenshot pass; RTL (Arabic/Hebrew) layout pass; locale-aware dates/numbers/plurals (ICU via `Intl`); translation workflow docs (e.g. Weblate-compatible JSON). Ship English first, structure ready for more.
**Commit:** `i18n: full externalisation and RTL (P15.05)`

### P15.06 — Design polish pass
**Read:** DESIGN_SYSTEM §9.
**Do:** For every screen, run the §9 checklist on macOS, Windows and Linux; fix spacing/typography/motion inconsistencies; tune springs in the motion lab; copy review against §8; produce `docs/screenshots/` for the website.
**Commit:** `design: polish pass (P15.06)`

### P15.07 — Parity regression sweep
**Do:** Extend parity fixtures (filtered decks, FSRS with real optimised params, every review/new order, templates and search on a large mixed fixture) and round-trip a corpus of public shared decks (the developer supplies the files in `tests/corpus/`). Fix or document every difference.
**Commit:** `test(parity): regression sweep (P15.07)`

### P14.01b — Plugin install, permissions, settings, hooks
**Read:** docs/PLUGINS.md
**Do:** Split from P14.01: .athenaplugin install with byte caps, permission prompt, Plugins settings tab, hook wiring, real method handlers.
**Tests:** Threat-model tests incl. extraction caps.
**Commit:** `feat(plugins): install and permissions (P14.01b)`

### P14.02b — Custom scheduling script runner
**Read:** notes/anki-load-balancer-source.md (scheduler.proto, answering.ts)
**Do:** Frontend half of P14.02: sandboxed worker runner with Anki's script contract; A-P11.04 grading guard.
**Tests:** Security spec + golden proto-JSON tests.
**Commit:** `feat(study): custom scheduling runner (P14.02b)`
