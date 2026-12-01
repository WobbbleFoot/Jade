# Report JADE-RENAME-a — the rename script, its tests and the mechanical Athena→Jade rename
**Agent:** platform · **Branch:** agent/platform/JADE-RENAME-a · **Head:** the commit that adds this report (code head `211e5882`) · **Base:** main@41b65f65
**Status:** DONE

## Summary
- `tools/rename/jade_rename.py` (stdlib, `python3 -I`): `--apply [--dry-run] [--allow-dirty]`, `--check`, `--report`, `--root`. Skip paths, global protected persisted names, a hand-edit table, a case-preserving generic rule, file renames. `--apply` refuses a dirty worktree (exit 2, lists files); a mixed-case token aborts before any write (exit 1). It also works on a plain directory without `.git` (an export of main).
- `tools/rename/test_jade_rename.py`: 50 stdlib unittest cases. Red first: before the script existed, all 21 test methods of the first version failed or errored (20 failures, 4 errors counting subtests). Run: `python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py'`. Green: 50 tests, OK.
- The mechanical rename: 303 files, 1742 replacements (lower 1462, Title 154, UPPER 126), 1 article fix ("an Athena" → "a Jade"), 12 hand edits, 2 file renames (`packaging/icon/athena-icon.svg` and `athena-icon-1024.png` → `jade-icon*`). Behaviour is unchanged: persisted names stay.
- Regeneration (separate commit): `Cargo.lock` and `crates/core/fuzz/Cargo.lock` re-sorted by cargo, `cargo fmt --all` (22 files: import order, line joins), prettier on 1 TS file. `just bindings` and `tools/gates/public_api.py` regenerate to exactly the script-renamed `bindings.ts` and `public-api.txt` (no diff): the rename-only proof.
- **Done when:** the script and tests exist ✔ (50 green); `--apply` on main ✔ (determinism below); `--check` clean on the result ✔ (`jade_rename --check: clean`); every existing test passes unchanged ✔ (nextest 1471 and Vitest 1889, the same counts as `metrics.json`); a second `--apply` changes 0 files ✔.
- **Quick gates** (`tools/gates/run.sh --level quick --paths <all 307 changed paths>`, run on `211e5882`): `G0 PASS — rust app gates (83s)` · `G1 PASS — rust 1471 vitest 1889 (127s)` · `G8 PASS — brand clean · licences ok (2s)` · `GATES quick: PASS G0 G1 G8 (212s)`.
- **Extra, merge-level gates run on the same commit** (`--level merge --only G2,G3,G4,G5`): `G2 PASS — parity: 14 kinds replayed, 0 pending; export check OK (latest+legacy, scratch deck)` · `G3 PASS — 58 data_safety tests` · `G4 PASS — deny pnpm-audit gitleaks 11 security tests csp` (this includes `cargo deny`) · `G5 PASS — bindings api unchanged opchanges 5`. Playwright `card-frame.security` alone: 1 passed (22 s). Not run: G6, G7, the rest of Playwright, the 3-OS CI (master's merge step).
- **First G1 run was red** (2 tests): see Decisions 4. Fixed, then rerun green as above.

## Commits (branch from 41b65f65)
1. `dfe3199b` feat(rename): the script and its tests.
2. `838f48e3` chore: apply the Jade rename (JADE-RENAME script): pure script output (`git archive` of it equals the script run on an export of main, byte for byte, apart from `tools/rename/`).
3. `e09fe541` and `249ab7c8`: two small fixes to hand-edit idempotence (a second `--apply` inserted the self-hosting recipe twice; my own rerun found it; an earlier run's edit is no longer listed as a miss).
4. `22efca7c` chore: regenerate after the rename (locks, fmt, prettier).
5. `211e5882` fix(rename): keep the bare temp-file prefix (the G1 finding): script pattern plus the one line in `crates/core/src/backup/data_safety.rs`.
6. The notes and this report.
The tree at the end equals "final script on an export of 41b65f65" plus exactly the regeneration files (see the determinism proof).

## Determinism proof
Final script (`git show HEAD:tools/rename/jade_rename.py`, saved outside the repo as the in-flight recipe does) run twice on two clean exports of `41b65f65` (`git archive`, plain directories):
```
jade_rename --apply: changed 303 files, 1742 replacements (lower 1462, Title 154, UPPER 126), 1 article fixes, 12 hand edits, 2 file renames
jade_rename --apply: changed 303 files, 1742 replacements (lower 1462, Title 154, UPPER 126), 1 article fixes, 12 hand edits, 2 file renames
diff -r run1 run2   → empty ("TWO RUNS: diff -r EMPTY")
```
`diff -rq` of that output against `git archive HEAD` lists exactly 26 differences: `tools/rename` (only in HEAD), `Cargo.lock`, `crates/core/fuzz/Cargo.lock`, one prettier file (`runner.ts`) and 22 `cargo fmt` files. Nothing else. A rerun of `--apply` on the real tree: `changed 0 files`; `--check`: `clean`.

## The rule counts (`--report` on an export of 41b65f65)
- Scanned 3165 files (binary 481, undecodable 0). Skip paths (kept as they are; files / old-name occurrences): LOG.md 1/149, reports 732/3108, plans 49/139, checkpoints 7/2, notes/ci-speed 8/1926, apple-designer-log 1/18, apple-designer-plan-* 3/12, docs/history 2/39, tools/parity/anki-ref 474/3, ANSWERS 1/33. `tools/rename/` is skipped too (the script and tests spell the old name).
- Generic rule: 1742 replacements in 303 files; lower 1462, Title 154, UPPER 126; article 1.
- Hand edits: 12 applied of 12; file renames: 2.

## The allowlist (`PROTECTED`; occurrences kept / files)
| Group | Pattern kept | Scope | Kept |
|---|---|---|---|
| persisted: app id | `io.github.wobbblefoot.athena` | everywhere | 15 / 8 |
| persisted: localStorage keys | `athena.appearance.v1`, `.locale.v1`, `.themes.v1`, `.palette.recents`, `.frame.sidebarCollapsed`, `.frame.sidebarSetting`, `.split.`, `.browser.view` | everywhere | 27 / 15 |
| persisted: collection config keys | `athenaUiPrefs`, `athenaAddSticky`, `athenaAddDecks`, `athena.interop.other.` | everywhere | 12 / 8 |
| persisted: theme file format | `athena-theme` (not `-themes`, `-theme-x`) | everywhere | 3 / 2 |
| persisted: temp-file prefixes | `.athena-backup-`, `.athena-import-`, `.athena-tmp`, a quoted bare `".athena-"` | everywhere | 16 / 6 |
| persisted: keychain service | `"athena-sync"` (the quoted string only) | `app/src-tauri/src/sync_auth.rs` | 1 / 1 |
| machine-local paths | `athena-rustc-wrapper`, `.local/lib/athena/` | everywhere | 2 / 2 |
| machine-local: cache dir move | `.cache/athena-target` | `handoffs/MASTER_HANDOFF.md` | 1 / 1 |
| session names | `redesign-athena-ux-plan` | everywhere | 2 / 1 |
| lore | "Athena's owl/colours/glow", "an Athena colour", "lore accurate colour for Athena (the Greek Goddess)" | everywhere | 13 / 4 |
| owner quotes | "The UI for Athena is so clunky", "entralled by using Athena" | `handoffs/*` | 4 / 2 |
| name history | "formerly / renamed from / old(er)/former/original name" + Athena | everywhere | 4 / 3 |
| brand test | `(?:Jade\|Athena)` | `app/src/i18n/brand-name.test.ts` | 1 / 1 |
Pragma lines (`jade-rename: legacy`): 2, both in `docs/self-hosting.md` (the volume copy recipe, lines 116 and 122).

## Every hand edit (path: before → after, abbreviated)
1. `CLAUDE.md` line 3: drops "from 2026-11-30 also the internal name… Until step JADE-RENAME lands, existing crate, path and identifier names still read `athena-*`; use them as they are, and never rename them by hand" → "and also the internal name: …"; keeps `The older name "Athena" survives only in history records…`. Line 31 needs no edit (`the old name "Athena"` is a protected history phrase).
2. `README.md:3`: "…; the code and repository keep the internal name Athena." → removed.
3. `docs/ARCHITECTURE.md:4`: "**Athena** is the internal name of the code, crates and repository" → "the code, crates and repository use the same name".
4. `docs/KIT_README.md:3`: " (internal name Athena)" → removed. `:34`: "; Athena stays the internal name" → removed (the rest, "Jade is a widely used name, so run a trademark check", comes out right from the generic rule).
5. `docs/SYNC_PROTOCOL.md:3`: header note now says `X-Jade-Sync-Version` "use the product name".
6. `docs/OPEN_QUESTIONS.md` P16.01 line: `(1) "Athena" has had no… check` → `(1) the product name (renamed from "Athena" to "Jade" on 2026-11-30) has had no… check`. (3) "The Athena contributors" → "The Jade contributors" by the generic rule, as the owner's amendment says.
7. `handoffs/MASTER_HANDOFF.md:3` and `handoffs/SECURITY_RESEARCHER_HANDOFF.md:25`: the "existing `athena-*` names stay until step JADE-RENAME lands" clauses removed.
8. `notes/platform.md`: the "Kept internal: …" bullet rewritten as history; "No literal Jade/Athena in locales" → "No literal product name (current or former)" (the generic rule would have said "Jade/Jade").
9. `docs/self-hosting.md`: new section "Volumes made before the rename" before "## Upgrades": the copy recipe `deploy_athena-data` → `deploy_jade-data` (2 pragma lines), as answer 5 asks.
Test lines touched by the hand-edit table or a pragma: **none**. `brand-name.test.ts:23` stays byte-identical (protected by pattern, not edited); the generic rule did change many test lines for crate paths, schemes and env names (all consistent, all passing). Test counts: Rust 1471, Vitest 1889, equal to `metrics.json`; no `#[ignore]`/skip added.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `CaseMapping` (7) | three cases, camelCase, `athena://`, `.athenaplugin`, `X-Athena-`, article, mixed case is an error, per-form counts, CRLF kept | plan "The script", rule 4 |
| `Protected` (10) | each persisted/lore/owner-quote pattern keeps its literal; per-span (rest of the line renamed); lookahead (`athena-themes` is renamed); path scope (keychain, cache move); brand test regex untouched; pragma; counts | plan rule 2, answer 12 |
| `SkipPaths` (2) | the skip list incl. `tools/parity/anki-ref/ts/` (BATCH-23) and the apple-designer record files; living notes are not skipped | plan rule 1, answer 15 |
| `HandEdits` (7) | applied before the generic rule; a miss is a no-op; another path untouched; an insertion applies once; an earlier run's edit is not a miss; the real table's `new` texts pass `--check` | plan rule 3 |
| `Cli` (24) | `--check` exit codes and `path:line`; protected/skipped/pragma clean; path with old name; mixed case; untracked files included, ignored excluded; `--apply` then `--check`; idempotent; deterministic; dirty tree refused (modified, untracked, staged rename); `--allow-dirty`; `--dry-run`; mixed case aborts before any write; `git mv`; untracked rename; binary and non-UTF-8 skipped; skip paths untouched; mode kept; hand-edit miss reported; `--report` lists pragmas, groups, counts, review list; plain directory without git; works from a subdirectory | plan "Script tests", answer 11 |

## Decisions & assumptions
Owner answers applied: A-NAME-JADE and amendments 1 and 2 (the rename itself; `APP_ID` stays until b2's folder migration); A-OWNER-2130 (master's dispatch: "Rename to Jade as commanded"; I could not find an entry with that id in `ANSWERS_FOR_OPEN_QUESTIONS.md`, I followed the dispatch text); A-P16.01 (no "Anki" in the name: G8 PASS).
Skills loaded: `verification-before-completion` and `tauri-configuration`, **after** the script and most of the rename were written (I loaded them late, in the middle of the gate runs; the Tauri config and bundle-id checks above are from the gates, not from the skill). Not loaded: `tdd`, `ponytail` and `ponytail-review` (I followed red-green for the script by hand but did not invoke the skills; no `ponytail-review` pass was done).
1. **Protected persisted names are global, not scoped per file** (the plan listed files). A per-file list renames the literal in any new file that uses it; a global list keeps every use consistent until part b. Cost: a new use of an old literal anywhere passes `--check` until b removes the group. Scoped entries remain for the keychain service, the cache-dir move and the owner quotes. Easy to narrow in the `PROTECTED` table.
2. **Lore and owner quotes by phrase**, not by file, so they survive new files and line moves. Added `redesign-athena-ux-plan` (a session name used to find a session) and the two owner-quoted sentences in the Apple handoffs ("The UI for Athena is so clunky", "entralled by using Athena") so verbatim quotes stay verbatim.
3. **`name history` pattern**: "formerly/renamed from/old name … Athena" stays, so docs may say what the product used to be called without a pragma.
4. **G1 found a miss, not my reading:** the backup data-safety helper filters temporaries by the bare `".athena-"`; the generic rule had made it `.jade-` while the writers still write `.athena-backup-*`. Fixed in the script (quoted bare prefix) and that one line. Any other such coupling would have shown up as a red test: the full nextest run (1471) and Vitest (1889) are green.
5. **Hand-edit table differs from the plan's list**: line numbers had drifted (MASTER_HANDOFF:23 is an owner quote; the clause to fix is on line 3). `prompts/phase-00-foundations.md:44` needs no edit (`APP_NAME = "Athena"` → `"Jade"` is right) and `brand-name.test.ts:23` is a protected pattern, not an edit. Added: SECURITY_RESEARCHER_HANDOFF, the second platform.md line, the self-hosting recipe.
6. **`--check` does not apply hand edits** and **`tools/rename/` is skipped**, so G0 can call `python3 -I tools/rename/jade_rename.py --check` (about 3 s).
7. `tools/agent-target.sh` default is now `~/.cache/jade-target` and `JADE_TARGET_BASE`; I did not touch `~/.cache` (the master moves it).
8. I could not run `git reset --hard` (refused by the permission check), so I renamed my first draft branch to `agent/platform/JADE-RENAME-a-draft` and rebuilt the chain on a fresh branch. **Delete the draft branch** (`git branch -D agent/platform/JADE-RENAME-a-draft`); it holds a wip commit and nothing needed.
9. `crates/core/fuzz/Cargo.lock`: cargo re-sorted it before failing to download offline (the fuzz crate needs a crate that is not cached). The diff is a pure reorder (sorted line sets equal), but I could not run `cargo` on that workspace to confirm it is accepted under `--locked`. It is worth one `cargo metadata --manifest-path crates/core/fuzz/Cargo.toml --locked` online, at the freeze.

## Requests to master
- **`.gitignore`**: add `__pycache__/`. Without it, a `python3` run of the tests (without `-B`) leaves `tools/rename/__pycache__` and `--apply` then refuses the dirty tree (it is correct to refuse; it bit me once).
- **G0**: add `python3 -I tools/rename/jade_rename.py --check` (the old name can't return) and the unit tests `python3 -B -I -m unittest discover -s tools/rename -p 'test_*.py'` (about 5–10 s) to the gate self-tests.
- **At the freeze**, per the plan: run the script on the then-current main (script at `git show <this branch>:tools/rename/jade_rename.py`, saved outside the repo); `cargo metadata --offline` (and the fuzz lock, online); `cargo fmt --all`; `pnpm -C app exec prettier --write` on the TS files `--check` of check-fast flags (only `runner.ts` today); `just bindings`; `tools/gates/public_api.py > docs/contracts/public-api.txt`; `--check`. On this base the last three produced no diff after the text rename.
- `mv ~/.cache/athena-target ~/.cache/jade-target` and refresh existing agent worktrees' `.cargo/config.toml` (they point at the old per-agent path).
- Part b must remove its protected groups from `PROTECTED` as it migrates each name (the `--report` shows what is left); b2 removes the app id and keychain entries. Also the `docs/self-hosting.md` pragma lines stay for good.
- No CCR, no new dependency, no cross-path edit beyond the plan's grant.

## Risks noticed
- Anything outside the repo still using the old names: the owner's machine `.cargo/config.toml` (wrapper path, kept), shell history, the old `~/.cache/athena-target`, installed `athena://` handlers, a locally running dev sync server (its metrics are now `jade_*` and its header `X-Jade-Sync-Version`: rebuild server before client).
- Windows and macOS were not run: the NSIS/MSI/DMG smoke scripts, the `.desktop`/`Info.plist` scheme registration and the CI job names renamed by the script are covered only by the 3-OS CI dispatch.
- In-flight branches get their own `--apply`; any branch that adds a new use of one of the persisted literals after the freeze will still be correct (protected, global), and any other new `athena*` is renamed by the script and reported only if it looks stored (review list).
- The lore list is phrase-based: a new design note that says "Athena" about the app (not the colours) is renamed, as intended; one that says "Athena's owl" stays.
