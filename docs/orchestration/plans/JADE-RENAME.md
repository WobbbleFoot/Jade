# JADE-RENAME: plan (platform acc712f79d80229e9 phase 1, 2026-11-30)

Owner (A-NAME-JADE amendment 2, verbatim): "change everything inside the codebase and everything henceforth from now to name the app and refer to it as Jade". The planner's worktree is gone; this file is the plan. The master's answers are at the end. Status: reviewed by the master (session project-hercules-25); PLAN-OK is logged once apple-designer has read the parts in its paths (see LOG).

## Facts the plan found (they correct the master's survey)
1. `athena_users` is a Prometheus gauge (`crates/sync-server/src/metrics.rs:48-49`), not a table. The table is `users`. There is no server table migration.
2. `.athena-backup-` and `.athena-import-` are prefixes of in-progress temporary files only (`backup/job.rs:79,255-266`; `import_export/package/tempfile.rs:23`). Real backups are `backup-<stamp>.colpkg`. Only the stale-file sweepers need both prefixes. The media `.athena-tmp` suffix (`media/files.rs:151`, `media/check.rs:44`) is the same kind.
3. `data-athena-*`, `athena-reveal` and `data-athena-play` exist only at render time (`editor/engine/schema.ts:180-264`, `card-frame/runtime.ts:92`). They never reach stored note HTML, so they are a plain rename.
4. More persisted names exist than the survey listed (see "Persisted names").
5. No workflow reads `secrets.ATHENA_*`, and the repo has no secrets at all (master checked with `gh secret list`, 2026-11-30).
6. G8 scans only for `\banki`. It never looked for the old name.

## Inventory (case-insensitive occurrences in tracked files: 7,062)
- **Preserved as history: 5,194.** `LOG.md`, `reports/`, `plans/`, `checkpoints/` (3,226); `notes/ci-speed/*` recorded tool output (1,926); `docs/history/` (39); `tools/parity/anki-ref/` (3).
- **Renamed: about 1,868.**
  - `crates/*` Rust 458 and non-Rust 29;
  - `app/src-tauri` Rust 445 and non-Rust 28;
  - `app/src` TS 156; `app` other 9;
  - `tools/` 111;
  - CI, deploy, packaging, justfile, Cargo 83;
  - `.claude/agents/*` 18;
  - living orchestration docs, notes and handoffs 133;
  - `prompts/` 33; other docs 172;
  - `docs/contracts/public-api.txt` 186 (generated).
- **Kinds:**
  - crate, package and binary names (about 990: `athena_core`, `athena-core`, `athena_sync_types`, `athena-app`, `athena_sync_server`, `athena-cli`, `athena-testkit`, `athena_app_lib`);
  - protocols `athena-media/card/plugin` in `scheme://` and `http://<scheme>.localhost` forms (about 100; `protocols/csp.rs`, `tauri.conf.json`, `platform/protocols.ts`);
  - the deep-link scheme `athena://` (about 35);
  - env vars `ATHENA_*` (about 125; nothing outside the repo sets them);
  - file and wire names:
    - `.athenaplugin`;
    - `window.athena`, `athena.call` and `athena.on`;
    - `athena-theme`;
    - `X-Athena-Sync-Version`;
    - the user agent `athena/0.1.0`;
    - the sync schema title;
    - drag MIME types `application/x-athena-*`;
    - postMessage types `athena-sched-*`;
    - style id `athena-notetype-css`;
    - the ESLint plugin namespace `athena/…`;
  - metrics `athena_*`;
  - Docker and deploy names (image `athena-sync-server`, volume `athena-data`, user `athena`, `/srv/athena`);
  - two icon files (`packaging/icon/athena-icon.svg`, `athena-icon-1024.png`, moved with `git mv`);
  - prose (149 `Athena`, 115 bare `athena`).
- **Machine-local, not in the repo, untouched:** `~/.local/lib/athena/sccache`, `~/.local/bin/athena-rustc-wrapper`, and the untracked root `.cargo/config.toml`.

## The script: `tools/rename/jade_rename.py`
`python3 -I`, stdlib only, over `git ls-files -co --exclude-standard`. It skips binary files. Modes: `--apply`, `--check` (exit 1 and list `path:line` for any non-allowlisted match), `--report`, `--dry-run`. Rules per file, in order:
1. **Skip paths:** `docs/orchestration/LOG.md`, `reports/`, `plans/`, `checkpoints/`, `docs/history/`, `docs/orchestration/notes/ci-speed/`, `tools/parity/anki-ref/`, `docs/ANSWERS_FOR_OPEN_QUESTIONS.md` (the owner's record), `tools/rename/`.
2. **Protected legacy literals,** each scoped to named path globs (a use outside its scope is renamed, and `--check` fails on it):
   - `io.github.wobbblefoot.athena`: `tauri.conf.json`, `brand.rs`, `brand.ts`, `bindings.ts`, `public-api.txt`, OPEN_QUESTIONS Q5, b1's `migrate.rs` (b2 owns the flip);
   - `athena.appearance.v1`: `design/theme/storage.ts`, its tests, `e2e/a11y/helpers.ts`, h2's files (apple-designer's h2 owns that migration);
   - the persisted legacy names below, in the files that hold their `LEGACY_*` constants and tests;
   - `.athena-backup-`, `.athena-import-`, `.athena-tmp`: only `job.rs`, `tempfile.rs`, `media/*`;
   - keychain `SERVICE = "athena-sync"`: only `sync_auth.rs` (b2 re-keys it);
   - `athena-theme`: only `design/theme/themes.ts` and its test;
   - machine-local wrapper paths: only `ORCHESTRATION.md` and `MASTER_HANDOFF.md`;
   - the goddess and design-lore phrases ("Athena's owl", "Athena glow", the owner's quoted words about the colours) in `DESIGN_SYSTEM.md`, `BOARD.md` and apple-designer's notes;
   - a line pragma `jade-rename: legacy`, listed by `--report`.
3. **Hand-edit table** of exact `(path, old, new)` for sentences the generic rule would turn into nonsense. A miss is a no-op, so the script reruns on diverged branches. Entries:
   - `CLAUDE.md` lines 3 and 31; `README.md:3`; `ARCHITECTURE.md:4`; `KIT_README.md:3,34`;
   - `SYNC_PROTOCOL.md:3`; `MASTER_HANDOFF.md:23`; `notes/platform.md:126`;
   - `app/src/i18n/brand-name.test.ts:23`;
   - the OPEN_QUESTIONS P16.01 line;
   - `prompts/phase-00-foundations.md:44`.
4. **Generic rule,** case-preserving, in order: `ATHENA_`→`JADE_`; `X-Athena-`→`X-Jade-`; `athena://`→`jade://`; `.athenaplugin`→`.jadeplugin`; then `athena`→`jade`, `Athena`→`Jade`, `ATHENA`→`JADE`. camelCase `athenaFoo`→`jadeFoo`. A mixed-case token is an error, not a guess.
5. **File renames:** the two icon files.
6. **Generated files:** `Cargo.lock` is text-renamed, then `cargo metadata --offline` re-sorts it. `bindings.ts` and `public-api.txt` are text-renamed, then regenerated. Proof of rename-only: the script applied to the old snapshot equals the regenerated one, byte for byte.

**Script tests** (`tools/rename/test_jade_rename.py`, stdlib `unittest`, red first): case mapping; the path-scoped allowlist; idempotence; `--check` exit codes; the pragma; skip paths; binary skip; a hand-edit miss is a no-op; a mixed-case token errors.

## Persisted names and their migrations (never lose data)
**A. Collection config keys** (they travel with sync, backups and undo):

| Old | Where | New |
|---|---|---|
| `athenaUiPrefs` | `features/settings/model.ts:8` | `jadeUiPrefs` |
| `athenaAddSticky` | `features/add/api.ts:45` | `jadeAddSticky` |
| `athenaAddDecks` | `features/add/api.ts:43` | `jadeAddDecks` |
| `athena.interop.other.<kind>.<id>` | `import_export/other_store.rs:16` | `jade.interop.other.<kind>.<id>` |

- **Mechanism:** a core schema migration `0003_jade_config_keys.sql`: `UPDATE config SET key = new, usn = -1 WHERE key = old AND NOT EXISTS (new)`, then delete the old key only if the new one already exists (the new one wins). The `other.*` prefix is swapped with `substr`. It runs inside the migration runner's single transaction, so a failure rolls back with the old key intact. It also fires when an old backup is restored.
- **Cost:** `APP_SCHEMA_VERSION` 2 → 3 (a contract constant: CCR, snapshot regeneration).
- **Known limit:** a sync pull from a device on an old build can re-introduce an old row. Acceptable before release; noted.
- **Tests, red first:**
  - a v2 collection with each legacy key opens as v3 with byte-equal values;
  - both keys present: the new wins;
  - reopening is idempotent;
  - an injected failure rolls back and keeps the old key;
  - restoring a pre-rename backup yields `jadeUiPrefs`;
  - `export_other` round-trips blobs written under the old prefix.

**B. Webview `localStorage`:** one helper `app/src/platform/legacy-storage.ts`, `readWithLegacy(storage, key, legacyKey)`. It uses the new key if set; otherwise it reads the old one, writes the new and reads it back. **The old key is never removed.** All of it is in try/catch.

| Old | File | New |
|---|---|---|
| `athena.locale.v1` | `i18n/locales.ts:47` (read before React mounts) | `jade.locale.v1` |
| `athena.themes.v1` | `design/theme/themes.ts:258` | `jade.themes.v1` |
| `athena.palette.recents` | `app-frame/palette-model.ts:101` | `jade.palette.recents` |
| `athena.frame.sidebarCollapsed`, `athena.frame.sidebarSetting` | `app-frame/AppFrame.tsx:72,74` | `jade.frame.*` |
| `athena.split.<persistKey>` | `design/primitives/SplitView.tsx:114,155` | `jade.split.*` |
| `athena.browser.view` | `features/browser/view-prefs.ts:11` | `jade.browser.view` |

- `athena.appearance.v1` is NOT here: apple-designer's h2 moves it to `jade.appearance.v2`.
- **Tests:** new wins; only old present (new written, old stays); `setItem` throws (value still returned); corrupt JSON; the dynamic split key; the locale case.

**C. Theme file format `"athena-theme"`** (`themes.ts:21,148`; files users export and share): accept both on read, write `"jade-theme"`. Tests: a legacy file imports; an export carries `jade-theme`; a round trip.

**D. Temporary-file prefixes:** the sweepers (`job.rs:266`, `media/check.rs`) accept both the old and the new prefix; writers produce `.jade-*`. Tests: a stale legacy file is swept; a young one is untouched; Check Media treats neither `.athena-tmp` nor `.jade-tmp` as media.

**E. Keychain service `athena-sync`** (`sync_auth.rs:16,43`): left allowlisted; BRAND-JADE-b2 re-keys the service and the path together.

## Clean breaks (pre-release, no users)
- Sync header → `X-Jade-Sync-Version` (rebuild any dev server before its client).
- Plugin extension → `.jadeplugin`, SDK global → `window.jade`, with no alias (it would widen the P14.01 security surface).
- Custom protocols → `jade-media/card/plugin` (runtime only; the CSP strings are test-locked and move together).
- Deep-link scheme → `jade://`. Env vars → `JADE_*`. Metrics → `jade_*`.
- Docker: image, user and example bucket renamed; the volume per the master's answer 5.

## Gate impact
- **G5:** regenerate `docs/contracts/public-api.txt` (186 renamed lines, plus the schema constant in part b), with the rename-only proof.
- **`just bindings`:** `bindings.ts` must equal the regenerated output; `APP_ID` stays.
- **G2:** `g02-parity.sh` matches `binary_id(athena-testkit::parity)` → `jade-testkit::parity`; the scratch exports `athena-scratch-*.apkg` and `check_export.py` change together; `junit_check.sh` fixtures follow.
- **G8:** unchanged scan. The master adds a `jade_rename.py --check` call to G0 at integration, so the old name can't return.
- **Cargo.lock:** text rename, then `cargo metadata --offline`. `cargo deny check` is run as proof.
- **CI:** job names are unchanged; artifact names, the docker tag and `-p` flags change.
- **Build caches:** six workspace crates rebuild once. `agent-target.sh`'s default base becomes `~/.cache/jade-target`; the master runs `mv ~/.cache/athena-target ~/.cache/jade-target` at the freeze.

## Execution
- **JADE-RENAME-a** (platform, high): the script, its tests, and the mechanical rename (about 1,900 changed lines by the script). Persisted literals stay allowlisted, so behaviour is unchanged and every existing test passes as it is. A reviewer checks it by rerunning the script on main.
- **JADE-RENAME-b** (platform with grants, high; about 400 lines): migration `0003`, `legacy-storage.ts` and its call sites, the theme-format read, the sweepers, the CCR for the schema version, docs.
- **Order:** a, then b, then BRAND-JADE-b2.
- **Freeze, for a:**
  1. QUEUE items 1–5 are merged.
  2. The master announces the freeze; merges stop.
  3. On a fresh branch from main: `--apply`, refresh `Cargo.lock`, `just bindings`, regenerate the G5 snapshot, `cargo fmt`, the script's tests, `--check`.
  4. Determinism proof: run the script on a clean copy of main twice and diff.
  5. Merge-level gates and a 3-OS CI dispatch.
  6. Merge; unfreeze.
- **In-flight branches** (AW-PRIM, h1, h2 and any agent branch), run inside the branch's own worktree. Merge, don't rebase:
  1. Save `git show main:tools/rename/jade_rename.py` to a path outside the repo, then `python3 -I <that path> --apply`.
  2. `git commit -am "chore: apply the Jade rename (JADE-RENAME script)"`.
  3. `git merge main`. Both sides now carry the same rename, so only real overlaps conflict.
  4. For generated files, take main's version and regenerate (`cargo metadata --offline`, `just bindings`, the G5 snapshot).
  5. `python3 -I tools/rename/jade_rename.py --check`, then the quick gate.

## Master's answers (2026-11-30)
Answers 1–10 were drafted by the previous master and are adopted by the current one after its own review (counts re-measured: 7,101 total and 5,222 history on main 013ba10f; the difference from the plan is new log text). Answers 11–14 are added by the current master.
1. **Schema bump: approved.** CCR granted for `APP_SCHEMA_VERSION` 2 → 3 with migration `0003_jade_config_keys.sql`; grant on `crates/core/src/storage/` for part b. Not the open-time hook: the migration also covers restored backups.
2. **Grants for part a:** every tracked path the script touches, including `Cargo.toml`, `Cargo.lock`, `app/package.json`, `justfile`, `.github/workflows/ci.yml`, `.claude/agents/*`, `tools/gates/*`, `docs/contracts/*`. Hand edits only through the script's hand-edit table. The master re-runs bindings and the snapshot at integration.
3. **Keychain:** b2 owns it. `SERVICE` stays allowlisted here.
4. **Plugin:** clean break (`.jadeplugin`, `window.jade`, no alias).
5. **Docker volume:** rename to `jade-data`, with a copy recipe in `docs/self-hosting.md` under the legacy pragma. No public deployment exists (the master never deployed one).
6. **Goddess lore stays as it is** (allowlisted). The owner renamed the app, not the design motif. Recorded in OPEN_QUESTIONS for the owner to overrule.
7. **History scope: as proposed.** `plans/`, reports, LOG, checkpoints, history docs and the ci-speed dumps are preserved. Living notes, handoffs and `docs/research/` are renamed.
8. **Secrets:** the repo has none, so nothing to map. P16.05 creates `JADE_*` names.
9. The master wires `--check` into G0 and moves `~/.cache/athena-target` at the freeze.
10. The build runs in a fresh worktree (`isolation: worktree`), effort high, split a then b as above.
11. **`--apply` refuses a dirty worktree** (exit 2, listing the modified files) unless `--allow-dirty` is given, and the recipe never gives it. So the recipe's `git commit -am` can only contain the rename. This keeps the owner's "named-file staging only" rule meaningful for a change this wide.
12. **No test is weakened by the rename.** `app/src/i18n/brand-name.test.ts:23` keeps `/\b(?:Jade|Athena)\b/` exactly (protected by the pragma): the generic rule would turn it into `Jade|Jade` and drop the check for the old name. The report lists, before and after, every test line that the hand-edit table or a pragma touches. Test counts are unchanged in part a.
13. **Migration `0003` deletes nothing.** It renames a legacy config key only where the new key is absent. Where both exist it leaves both rows untouched (the new one is the one read). A stale legacy row is harmless; a delete buys nothing, because a sync pull from an old build can bring the row back anyway. The "both present" test asserts the new value is read and the old row is still there, byte-equal.
14. **apple-designer's paths.** Part b edits `design/theme/themes.ts`, `app-frame/palette-model.ts`, `app-frame/AppFrame.tsx`, `design/primitives/SplitView.tsx`, `features/browser/view-prefs.ts` and `i18n/locales.ts`. apple-designer reads this plan before PLAN-OK and agrees the freeze time for part a; part b is dispatched only after it has seen the file list, and it runs the in-flight recipe on AW-PRIM and its helper branches itself.
15. **apple-designer's read (2026-11-30, accepted).** Skip paths gain `docs/orchestration/notes/apple-designer-log.md` and `docs/orchestration/notes/apple-designer-plan-*.md`: they are records that quote the owner and past commands verbatim. `notes/apple-designer.md` (the living summary) is renamed. Helper branches h1 and h2 no longer exist (both merged into `agent/apple-designer/AW-PRIM`), so AW-PRIM is its only in-flight branch. `athena.appearance.v1` now lives in exactly one place, `app/src/design/theme/storage.ts` (`LEGACY_APPEARANCE_STORAGE_KEY`); the test file and `e2e/a11y/helpers.ts` no longer hold the literal and need no allowlist entry. Scope the protected literal to that one file.
16. **Part b in apple-designer's folders: the platform agent makes the edits** (behaviour with no UI; one helper, one author). The part-b diff for `AppFrame.tsx`, `SplitView.tsx`, `palette-model.ts` and `themes.ts` goes to apple-designer before merge; whoever merges second merges `main` in. `DESIGN_SYSTEM.md` §2.1's colour story is rewritten by apple-designer by hand in AW-PRIM, so the script leaves that file's goddess phrases alone (answer 6). The freeze for part a can be at any time that apple-designer holds no MERGE-LOCK; the master tells it when part a is on `main`, and it runs the in-flight recipe on AW-PRIM itself.

**PLAN-OK logged 2026-11-30 (see LOG).** Build: JADE-RENAME-a at the freeze (after BATCH-20b is on main), then JADE-RENAME-b, then BRAND-JADE-b2.
