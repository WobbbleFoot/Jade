# Wave 2 dispatch briefs (2026-12-01)

Sent when TEST-CMD-NOTES2 merges (merge-priority rule). Base: `main` at that merge. Every dispatch is to a **fresh** agent, using the ORCHESTRATION §3 template. Every brief carries this common preamble:

> PLAN FIRST (owner, 2026-11-29): your first turn is read-only and ends with the PLAN message (SUBAGENT_PROTOCOL §0); build only in a later `PHASE: BUILD` dispatch that carries the approved plan. Log everything in your notes and report as it happens.
> Your first tool calls are Skill(...) for each listed skill, before any other tool. The master greps your transcript for them; a report that claims skills it didn't load is rejected unreviewed.
> Run the quick gate only (`tools/gates/run.sh --level quick --paths <changed>`); the master runs merge level.
> Commit early and often. Every commit ends with a blank line and `Co-Authored-By: Claude <noreply@anthropic.com>`.
> Never `cd` into the main checkout (`/home/wobbblefoot/Projects/project-hercules`), and never `pkill`/`kill` processes you didn't start.
> Read `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (your step's entries plus "all").
> Anki's source is in `tools/parity/anki-ref/` (26.09.4): read it there, never fetch it. No network from your worktree.
> Scratch files stay inside your own worktree under `.claude/tmp/`, named with your step id (the session scratch folder is shared by all agents).
> Edit files with Edit/Write, one plain command per Bash call. If a command is refused and the refusal says how to proceed, do that; otherwise stop and report. Never disguise a command to get it past a check.
> Report with `docs/orchestration/reports/<STEP>.md` plus the final message format (SUBAGENT_PROTOCOL).

## 1. design-system: SIZE-2 (medium) — SUPERSEDED 2026-12-01: the owner's research session implements SIZE-2; design-system starts with FRAME-H1 + PALETTE-BROWSE instead
- **Skills:** vite-v8, react-best-practices.
- **Plan:** `notes/bundle-size-plan.md` (round 2), and the research report in `notes/` if the owner has dropped one there (`startup-research-*`).
- **Goal (speed first):** startup ≤ 330 KB, total ≤ 1.85 MB. It is 688,373 / 2,114,105 B after the UI batch. SHELL-WIRE-1 r1 already moved the frame mounts to lazy loading.
- **Work items:**
  - Drop the CodeMirror JS grammar. The owner approved the direct deps `@lezer/html`, `@codemirror/lang-css` and `@codemirror/language`, which are already in the lockfile.
  - Lazy-load AppFrame.
  - Remove the static `webviewWindow` import in `ipc/queries.ts`.
  - Move per-screen styles out of the startup CSS.
  - Fix why `@base-ui/react` is ~188 KB in `main.js` and ~64 KB in the statically loaded `bindings.js`: barrel imports, the primitives index, Rolldown chunk grouping. Confirm with `vite build --sourcemap` plus `tools/gates/bundle_attrib.py`.
  - Make `metrics.py` write `startup_bytes`.
- **Done when:**
  - G7 passes at the new numbers.
  - No a11y, visual or focus regressions (axe and visual suites pass; any Suspense fallbacks don't flash).
  - The tab/segmented fade is kept (owner) and is checked in design review.
  - The master locks the G7 baseline after merge (owner: "SIZE-2 then lock").

## 2. queues-search: P18.02 (medium)
- **Skills:** tdd, m10-performance.
- **Plan:** `prompts/phase-18-insights.md` P18.02, sections 5 (M9, M10) and 6.
- **Work:** `deck_map`, `trouble_spots` and `card_insights` in `crates/core/src/stats/{deck_map,trouble,card_insights}.rs`. Search strings go through the search builder/escaping helper (VERIFY-3), and every one must parse with the real parser.
- **Constraints:**
  - Columnar vectors have equal lengths.
  - The map payload stays under D16.
  - Deck stats lifecycle (owner): stats exist from deck creation, and revlog rows are deleted with the cards or deck. Insights must tolerate decks with zero revlog.

## 3. platform: P15.03 security review (medium)
- **Skills:** security-audit, tauri-capabilities, tauri-csp.
- **Owner answers:**
  - **A-P11.04:** the host ignores grading keys from the card iframe until the answer has been shown for ≥ 250 ms, and accepts at most 1 grade per card shown. The schema stays a strict allowlist.
  - **A-P13.02:** read it.
  - **A-P13.08:** `TRUST_PROXY` is off by default. `X-Forwarded-For` is honoured only from `TRUSTED_PROXIES` CIDRs; verify it.
- **Scope:**
  - CSP (including `blob:` for the mic);
  - capabilities per window;
  - iframe sandbox (ADR-0006);
  - IPC input validation;
  - plugin runtime isolation;
  - sync auth and lockout;
  - the keychain (SYNC-KEYCHAIN is in flight with sync, so coordinate through the master);
  - secrets in logs.
- Fix what's in your lane. File findings in other lanes in the report as numbered items, each with an owner.

## 4. sync: SYNC-KEYCHAIN + FUZZ-TARGETS (medium)
- **Skills:** m06-error-handling, tdd.
- **SYNC-KEYCHAIN:**
  - `keyring` 3.x, exact pin, approved.
  - Store sync credentials in the OS keychain, keeping FileAuthStore as the fallback where there's no keychain (headless Linux, CI).
  - Migrate an existing file token on first run, then delete the file copy.
  - Never log tokens.
- **FUZZ-TARGETS:**
  - Approved: `libfuzzer-sys` 0.4.x in a separate `crates/core/fuzz` crate, excluded from the workspace and built nightly-only.
  - Targets: the sync chunk decoder, the .apkg/.colpkg reader and the search parser.
  - Add a short README on how to run them; don't run them in the gates.

## 5. ui-study: PLAIN-LANG audit (medium)
- **Skills:** writing-guidelines, copy-editing.
- **Rules:** DESIGN_SYSTEM §1 rules 9–10. Plain language for laypeople, technical detail on demand.
- **Audit scope:**
  - Card Info;
  - Stats (including Difficulty/Ease, retention and stability wording);
  - FSRS options and optimiser results;
  - deck options;
  - error toasts;
  - the Insights spec labels (for example, the "Memory (FSRS)" row shows "Chance you remember it" first).
- **Deliver:**
  - a term table in DESIGN_SYSTEM (proposed as a doc patch in the report; the master applies it);
  - string fixes in ui-study's own screens;
  - a numbered list of fixes for other owners' screens.
- Don't touch i18n plumbing (P15.05 follows).

## 6. ui-authoring: P12.03b Image Occlusion editor + rendering (low)
- **Skills:** impeccable, accessibility-compliance.
- **Plan:** `prompts/` P12.03b. The core is P12.03a; it needs P11.06b and P11.03, both merged.
- **Rules:**
  - Card HTML only in the sandboxed iframe.
  - Tokens only.
  - Keyboard-operable mask editing.
  - Gallery entries for every state.
  - Anki-compatible IO notetype, so .apkg import/export round-trips (owner: always both ways).

## Held for later
- **P15.05 i18n (ui-authoring):** after PLAIN-LANG merges, so the strings change only once.
- **design-system, after SIZE-2:** FRAME-H1 (each screen owns its h1; the frame title becomes a non-heading label; update the e2e heading lookups), PALETTE-BROWSE, then P15.04.
- **queues-search, after P18.02:** P18.03, then P15.01b (CCR-25 + NOCASE index, measured).
- **Master:**
  - register `plugin_commands` (CCR-26), plus bindings and `ipc.md`;
  - seed `onboardingDone` in the mock;
  - give SyncButton its default shortcut prop;
  - make `import_colpkg` call `announce_switched`.
- **Idle for now:** scheduler, core-storage, templates and interop-parity. No ready plan steps remain in their lanes.

## Added 2026-12-01 (owner answers A-HOOK-FSRS, A-FIX-IMPORT-1/2, A-P18)
- **core-storage:** FSRS-RECOMPUTE-JOB (OWNER ANSWERS: A-HOOK-FSRS). Enabling FSRS recomputes memory states as a P09.03 job with progress and cancel, not inside the config op. It must not freeze the app on large collections, and undo stays intact.
- **interop-parity:** RESTORE-BACKUP-GUARD + USN-RANGE-UNIFY.
  - OWNER ANSWERS: A-FIX-IMPORT-1, A-FIX-IMPORT-2, A-Q6.
  - Before the colpkg restore's raw DELETE, verify that a backup of the current collection exists, and refuse otherwise (with a test).
  - A usn in (i32::MAX, 2^53−1] reports idOutOfRange, naming the object; remove the `corrupt` path.
  - .apkg import/export compatibility must stay intact (G2).
- **ui-authoring, later:** P18.11 Insights on/off toggle (A-P18). It needs P18.06 and P18.07.
- **ui-study, next:** SM2-BAND (owner, 2026-12-01). SM-2 cards show an Easy/Medium/Hard band in Card Info, from the ease factor, for display only. The default 250% reads Medium. Document the thresholds in DESIGN_SYSTEM. Then IO-FRAME-CHECK.
