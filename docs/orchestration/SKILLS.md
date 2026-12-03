# Team skills guide

Owned by the master. Skills are installed globally (`~/.claude/skills/`); every one named here was checked to exist on 2026-11-29. Load the **Always** set on every dispatch, the **When** set when the step matches, plus anything in the dispatch's `SKILLS:` line. **Project rules always win** over skill advice (see Conflicts).

## Every sub-agent
- **Always:** `ponytail` (least code that fully solves the step: no new dependency or abstraction unless the step needs it), `verification-before-completion`.
- **Rust/TS logic:** `tdd` (red-green-refactor); backups `test-driven-development`, `tdd-guide`.
- **Any Rust:** `coding-guidelines`, `m06-error-handling`.
- **Red gate or flaky test:** `diagnosing-bugs`, then `systematic-debugging`.
- **Before reporting:** `ponytail-review` on your own diff.

## Per agent
| Agent | Always | When |
|---|---|---|
| core-storage | `m05-type-driven`, `m13-domain-error`, `codebase-design`, `domain-modeling` | `sql-queries`, `m10-performance` (schema, collation, migrations, undo); `unsafe-checker` if FFI appears |
| templates | `m05-type-driven`, `codebase-design`, `domain-modeling` | `m10-performance` (renderer, cloze); `tauri-csp` for rendering/card-iframe steps (ADR-0006) |
| scheduler | `m05-type-driven`, `codebase-design`, `domain-modeling` | `m10-performance` (FSRS optimizer/simulator); `red-green-proof` for parity bugs |
| queues-search | `m10-performance`, `codebase-design`, `domain-modeling` | `sql-queries` (SQL writer, browser table, stats, Insights P18.01–02); `m05-type-driven` (search parser) |
| interop-parity | `m13-domain-error`, `codebase-design`, `domain-modeling` | `test-scenarios` (parity harness); `m10-performance` (package reader, large imports) |
| platform | `tauri-v2`, `tauri-ipc`, `tauri-calling-rust` | security / custom protocols / CSP / capabilities: `tauri-capabilities`, `tauri-permissions`, `tauri-scope`, `tauri-runtime-authority`, `tauri-csp`, `tauri-http-headers`, plus `security-audit` scoped to the step's paths; menus/windows: `tauri-window-customization` (see Q17); background jobs: `tauri-frontend-events`, `m07-concurrency`; tests: `tauri-testing`, `tauri-debugging`; P16: `tauri-code-signing`, `tauri-macos-distribution`, `tauri-windows-distribution`, `tauri-linux-packaging`, `tauri-pipeline-github`, `tauri-binary-size`, `tauri-updating-dependencies` |
| design-system | `impeccable`, `design-system`, `accessibility-compliance`, `accessible-animation`, `apple-design`, `emil-design-eng` | `visual-design-foundations`, `design-system-patterns`, `web-component-design`; motion: `page-transition-animation`, `choreograph`, `animation-performance`; tooling: `typescript-v6`, `vitest-v4`, `vite-v8`; `react-best-practices`, `composition-patterns` |
| ui-study | `impeccable`, `frontend-design`, `accessibility-compliance`, `accessible-animation`, `break-ui`, `apple-design` | `impeccable layout`, `typeset`, `distill`; `interaction-design`, `micro-interaction`, `animate` (review flow); `react-best-practices`, `vitest-v4`, `webapp-testing`; WIRE- steps: `tauri-frontend-events` |
| ui-authoring | `impeccable`, `frontend-design`, `accessibility-compliance`, `break-ui`, `apple-design` | `impeccable layout`, `typeset`, `quieter`; `responsive-design`, `web-component-design`, `interaction-design`; `react-best-practices`, `composition-patterns`, `vitest-v4`, `webapp-testing`; WIRE- steps: `tauri-frontend-events` |
| apple-designer (own session; AW steps, A-APPLE-WEB) | `apple-design`, `impeccable`, `emil-design-eng`, `accessibility-compliance`, `accessible-animation` | tokens and type: `impeccable typeset`; primitives and frame: `impeccable`; screens that open with a title: `impeccable layout`, `typeset`, `distill`, `break-ui`; tool screens: `impeccable layout`, `typeset`, `quieter`; motion: `page-transition-animation`, `choreograph`, `animation-performance`, `60fps-animation`, and before planning it `improve-animations`, `find-animation-opportunities` (read-only planners); before reporting a step: `impeccable critique`, `design-review`, `apple-hig:review` (app chrome: sidebar, toolbar, sheets, settings) |
| sync | `m07-concurrency`, `m13-domain-error`, `codebase-design`, `domain-modeling` | `senior-backend`, `sql-queries` (account DB; P13.02b only after 1.0); auth, rate limits, proxy trust, TLS: `security-audit` (scoped), `senior-security`, `security-pen-testing`, `threat-detection` |

Apple Designer's own sub-agents (Opus, high effort; owner, 2026-11-29) get the two or three skills of the matching step kind from its row as their first tool calls, plus the "Every sub-agent" set.

UI agents also run `/impeccable audit` and `polish` on every UI step before reporting, paired with `frontend-design` and `apple-design`.

**Master only (owner, 2026-11-30: binding on every master session; when to load each is in `master.md`, Skills):**
- **Every review:** `mp-code-review` (with the step text as the spec) and the built-in `code-review`.
- **Review, when it applies:** `m15-anti-pattern`, `security-review`, `adversarial-reviewer`, `red-green-proof`, `ponytail-review`.
- **Flakes and red `main`:** `diagnosing-bugs`, `systematic-debugging`.
- **Checkpoints:** `ponytail-debt`, `ponytail-audit`, `codebase-design`, `test-audit` (report only).
- **Planning and writing:** `domain-modeling`, `writing-for-agents`, `writing-plans`.
- **Text the owner reads:** `humanizer`.
- **Final checkpoint before P16.06:** `pre-mortem` (P16.07 is dropped, A-SCOPE-NONCOMMERCIAL).

All were checked on 2026-11-30 to exist and to be loadable by an agent.

## Conflicts (project rules win)
- **Tauri skill examples** use `.unwrap()` and `webview.eval(...)`. Hard rules: no `unwrap()`/`expect()` in non-test code; card HTML/JS runs only in the sandboxed iframe (ADR-0006).
- **`apple-design`** is assigned to Apple Designer and the UI agents since A-APPLE-WEB. Its JavaScript spring examples translate to the CSS spring tokens (no animation library), and its gesture sections apply only where Jade has a gesture. `apple-hig` is a review reference. A-Q17 still rules out macOS private API, SF Pro and SF Symbols.
- **`page-transition-animation`:** use its View Transitions API sections; its Framer Motion sections conflict with the no-library rule.
- **`taste-skill`** is scoped by its own description to company websites: it served the P16.06 website, which is dropped (P16.06 is now a README and local manual, A-SCOPE-NONCOMMERCIAL), so no step uses it.
- **`liquid-glass`** (SwiftUI only), **`glassmorphism`** (large blurred surfaces on integrated graphics), **`epic-design`** and **`gsap-*`** (animation libraries) stay out of AW steps and app UI. **`react-view-transitions`** is a React component that Preact rules out: screen changes call the DOM API (`DESIGN_SYSTEM.md` §2.5).
- **`impeccable`** reads/writes its own `PRODUCT.md`/`DESIGN.md` and can install a hook. Our design source is `docs/DESIGN_SYSTEM.md` (tokens only). On app screens it runs in its Operate mode with `DESIGN_SYSTEM.md` as the brief. Never create a second DESIGN.md, run `/impeccable hooks on` or `doctor` repairs, or edit `.claude/settings*`; the owner decides on hooks.
- **`security-audit`** and `impeccable` live-browser commands are authorised only on this repo. Audit reports stay outside the repo; copy findings into reports and RISKS.md without secrets.
- **`improve-codebase-architecture`, `grill-with-docs`, `triage`, `implement`** assume a human answering or GitHub issues. They are also set to `disable-model-invocation: true`, so no agent can load them (checked 2026-11-30). The master uses `codebase-design` and `domain-modeling` instead, answers from the docs, and turns findings into steps or CCRs.
- **`humanizer`** is for text the owner reads. LOG entries keep the §8 format and exact numbers, and owner quotes stay verbatim.
- **`test-audit`** is report-only. Tests may only grow, so removing a test is an owner decision.
- **The built-in `code-review`** runs at `medium` or `high`. `max` and `ultra` are only for when the owner asks.
- **`mp-code-review`** looks for its spec in issues, `docs/` and `specs/`, and doesn't find our steps. Always hand it the step's `prompts/phase-*.md` section, `plans/<STEP>.md` and the owner answers.
- **`ponytail` vs parity:** "minimal code" never means dropping an Anki RULE behaviour, a test, i18n or accessibility.
- **`codebase-design` / `domain-modeling`:** keep names from `docs/contracts` and ANALYSIS; never rename a contract type to suit a skill.
- **Global new-project protocol** (`office-hours`, `design-consultation`, `autoplan`) does not apply: the plan and design docs exist.
- **`rand` version:** fuzz uses `rand =0.9.4` (CLAUDE.md, workspace `Cargo.toml`); `rand 0.10.4` in `Cargo.lock` is only transitive. `scheduler.md` said 0.10 and was corrected (2026-11-29).

## Installed skill batches (2026-11-26)
- **Tauri v2** (dchuk/claude-code-tauri-skills, MIT): the 27 `tauri-*` skills.
- **Tauri/TS toolchain** (nodnarbnitram/claude-code-extensions, MIT): `tauri-v2`, `typescript-v6`, `vitest-v4`, `vite-v8`.
- **Rust** (zhanghandong/rust-skills, MIT): `coding-guidelines`, `m05-type-driven`, `m06-error-handling`, `m07-concurrency`, `m10-performance`, `m13-domain-error`, `m15-anti-pattern`, `unsafe-checker`.
- **Second batch:** `impeccable` (Apache-2.0); `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt` (MIT); `security-audit` (MIT); `tdd`, `diagnosing-bugs`, `codebase-design`, `domain-modeling`, `improve-codebase-architecture`, `grill-with-docs`, `triage`, `implement`, `writing-for-agents`, `mp-code-review` (MIT).
