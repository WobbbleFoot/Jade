# Wave 2b dispatch (2026-12-01, base main @ a3365ca)

Eight fresh agents, sent together. Every brief starts with the common preamble from `notes/wave2-dispatch.md` (Skill calls first, quick gate only, Co-Authored-By trailer, never cd into the main checkout, never pkill, read ANSWERS, write `reports/<STEP>.md`).

## Lane split for PLAIN-LANG's 32 fixes (`reports/PLAIN-LANG.md`)
- Items 7–23, 27, 29–32 → **P15.05** (ui-authoring). i18n externalisation touches every screen's strings anyway, so the plain wording lands once, with a cross-path grant on `*/strings.ts` files and string literals only.
- Items 24–26 → **design-system** (with PALETTE-BROWSE).
- Items 1–6 → **P18.05** (later).

## Briefs
1. **queues-search · P18.03** (medium). Five `stats_*` command bodies in `commands/stats.rs` via the P09.02 collection helper. Cross-path grant: `app/src/ipc/mock/scenarios/stats.ts` (realistic plus worst-case mocks; ui-study is busy with SM2-BAND). The master registers the commands and regenerates bindings at merge (S3m). Skills: sql-queries, tdd.
2. **ui-authoring · P15.05** (medium). i18n: all strings externalised, pseudo-locale (accented, +30%), RTL pass, `Intl` dates, numbers and plurals, Weblate-compatible JSON, workflow doc. It also applies the plain-language items above. OWNER ANSWERS: A-P06.03, A-P12.01, all. Split into P15.05a/b if the diff is over ~600 lines (a = plumbing + extraction, b = pseudo/RTL + docs). Skills: impeccable, accessibility-compliance, react-best-practices.
3. **ui-study · SM2-BAND** (medium), then IO-FRAME-CHECK as a separate branch. SM2-BAND: ease→band, display only, in `card-info/format.ts`. 250% = Medium, lower = Hard, higher = Easy. Thresholds go in the DESIGN_SYSTEM term table (proposed as a doc patch). Boundary unit tests plus a Card Info test for both SM-2 and FSRS. Skills: tdd, impeccable, accessibility-compliance.
4. **platform · FRAME-NO-REVEAL + SECURITY-MD** (medium). Owner F4: key messages from card scripts can't reveal the answer; real key presses still work; a card button may call reveal only after a real user click (`isTrusted` / user activation). SECURITY.md: report through GitHub private security advisories, no email. Then PER-COMMAND-CAPS (F5) as the next step, not this one. Skills: security-audit, tauri-csp, tdd.
5. **sync · SYNC-HARDEN + F11 + SYNC-FLAKE** (medium).
   - F8: lockout keyed on (email, IP).
   - F9: prune the lockout map; IPv4-mapped IPv6 matches IPv4 CIDRs; IPv6 limited per /64.
   - F10: manual redacting `Debug` for `UserRow`/`TokenHashes`.
   - F11: verify the file token is deleted after keychain migration and that no token appears in Debug or logs.
   - SYNC-FLAKE: reproduce `data_safety_server_rejects_out_of_range_ids_mtimes_and_usns` under load and fix the root cause; `run_logged` prints the failing test's output (gate script edit granted: `tools/gates/lib` run_logged only).
   - Skills: security-audit, m07-concurrency, tdd.
6. **interop-parity · IO-ROUNDTRIP** (medium). IO note → .apkg export → re-import → identical `get_image_occlusion_note`, plus a G2 fixture if missing. OWNER ANSWERS: A-Q6, A-Q22, all. Skills: tdd, test-scenarios.
7. **core-storage · FSRS-RESUME-ON-OPEN** (medium). On profile/collection open, if `fsrsRecomputePending` is set, start the recompute job (P09.03) once. Test: crash mid-job, reopen, finished; no double-run. OWNER ANSWERS: A-HOOK-FSRS. Skills: tdd, m07-concurrency.
8. **design-system · PALETTE-BROWSE + PREACT-RO + PLAIN-LANG 24–26** (medium). The palette's "Open Browse in New Window" dispatches `openBrowseWindow` (A-Q24): fix the code and the test expectation together. PREACT-RO: check setState-in-ResizeObserver in charts, table and split view; fix on React too if the pattern is wrong (rAF-deferred), with a test. Gallery strings 24–26 with snapshots regenerated (`PW_VISUAL=1`). P15.04 comes next. Skills: react-best-practices, accessibility-compliance, vitest-v4.

## Parallel-work notes given to all agents
- P15.05 touches strings everywhere; SM2-BAND (card-info), PALETTE-BROWSE (palette, gallery) and P18.03 (stats mock) are neighbours. Keep string edits minimal outside your step, and the master resolves conflicts.
