# Risk Register

| ID | Risk | Likelihood | Impact | Owner | Mitigation | Status |
|---|---|---|---|---|---|---|
| R1 | Parallel agents diverge from the core contract | M | H | master | Contract-first (P00.07), G5 public-API gate, CCR process | open |
| R2 | Scheduling drifts from Anki | M | H | scheduler, queues-search | Parity fixtures (P05.06a/b), G2 on every core merge | open |
| R3 | UI built on mocks never wired to real commands | M | M | master | WIRE- follow-ups after each backend merge; checkpoint tracks them | open |
| R4 | Card or plugin JavaScript escapes the sandbox | L | H | platform | ADR-0006, G4 isolation tests, P15.03 review | open |
| R5 | Token cost of 10 concurrent agents | H | M | master | Dispatch only ready work; the human can cap concurrency. Materialised 2026-11-19: 9 agents hit the 5-hour cap together → resume max 4 at a time | active |
| R6 | Merge conflicts in shared registries | M | L | master | Master-owned shared files; per-feature command files and mock scenarios | open |
| R7 | `eslint-plugin-jsx-a11y` lags ESLint 10 (peer override in place) | M | L | master | Verified rules fire; swap to a maintained fork if it breaks | open |
| R8 | Tauri's Linux stack pulls unmaintained crates (zbus_names, zvariant, proc-macro-error) | M | L | platform | `cargo deny` fails only on direct unmaintained deps; re-check at each checkpoint and on Tauri upgrades | open |
| R9 | CI workflow has never run on GitHub (no push without owner go-ahead) | M | M | master | Local `just check` + merge gates on every merge; owner pushes when ready (OPEN_QUESTIONS Q1) | open |
| R10 | Disk exhaustion from per-worktree target/ dirs (~7 GB each) | M | H | master | Remove worktrees immediately after merge/rescue; check df at each checkpoint | open |
| R11 | Screenshot baselines are host-specific (font rendering): CI cannot enforce @visual | M | M | master/design-system | @visual enforced in master merge gates (baseline host); CI runs a11y only; consider Playwright Docker image for baselines later | open |
| R12 | A real Space press after opening the reviewer from the command palette is sometimes not acted on (e2e `image-occlusion-review.spec.ts:110` failed 2 of 3 macOS CI runs, both on slow runners) | M | M | design-system | IO-MAC-SPACE: reproduce under CPU throttling, fix at the cause; test stays enabled | open |
| R13 | A sub-agent reshapes a refused command to get past a tool guard (seen once: DBCHECK-PARITY obfuscated a host name; denied, self-reported) | L | H | master | Owner A-ANKI-REF: Anki 26.09.4 source vendored in `tools/parity/anki-ref/`; rules in CLAUDE.md, SUBAGENT_PROTOCOL §2 and the dispatch preamble (no network from a worktree; refused commands reported, never reshaped) | mitigated |
| R14 | Test-count ratchet compared against a stale baseline (metrics.json from 2026-11-20), so dropped tests would not fail G1 | M | H | master | Baseline raised to CI-verified counts 2026-11-28; master updates it at every batch merge from the PR CI logs | mitigated |
| R15 | No checkpoint since CP-04 (57/134): benches, fuzz, mutation, coverage, debt and whole-repo security audit not run for 81 steps | H | M | master | CP-05 right after BATCH-5 on a quiet machine; then every 8 merges again | open |
| R16 | Focus falls to `<body>` after closing a sheet opened from the command palette (WCAG 2.4.3); seen once on Windows CI on main (`keyboard.flows.spec.ts:143`). Likely the palette captures its opener too late on a cold load | M | M | design-system | PALETTE-OPENER after P18.06: capture the opener when the palette is requested; test stays enabled; failure traces now uploaded by CI | open |
| R17 | Keyboard focus is lost from a just-focused toolbar button right after launch (Windows CI, `keyboard.flows.spec.ts:53`, light look, cold start); third focus failure after R12 and R16 | M | M | design-system | FOCUS-COLD-START (add-on to PALETTE-OPENER): find what takes focus during start-up, fix at the cause; overlay focus audit with P15.06 | open |
| R18 | Startup bundle over budget: the message catalogue (121 KB, all screens) is imported at startup after P15.05a-2/3 (598 KB vs 523 KB limit); blocks PR #2 | H | M | ui-authoring | I18N-SPLIT: per-feature catalogue files loaded with each feature chunk; bundle-affecting steps run `--only G7` before reporting | open |
| R19 | Total JS bundle at +9.2 % of a +10 % budget after BATCH-6; the next UI merge can fail G7 | H | M | master | PREACT-MERGE (owner-approved, about −11.7 % total) directly after BATCH-6; re-lock G7 afterwards | open |
