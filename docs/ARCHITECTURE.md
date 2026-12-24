# Architecture & Decisions

> Read with `ANKI_ANALYSIS.md` (behaviour), `DESIGN_SYSTEM.md` (UI/UX) and `SYNC_PROTOCOL.md` (sync).
> The app is **Jade** (product name since 2026-11-30, A-NAME-JADE and its amendments; the code, crates and repository use the same name). Every user-visible name comes from one constant (`APP_NAME = "Jade"` in `app/src/config/brand.ts` and `crates/core/src/brand.rs`), so a future rename stays a one-line change. The repository is `WobbbleFoot/Jade`. **Never use "Anki" in the product name.**

---

## 1. Goals and non-goals

**Goals**
1. Behavioural parity with Anki 26.x for scheduling (SM-2 + FSRS-6), card generation, templates, cloze, search and `.apkg`/`.colpkg` import/export.
2. The best desktop UI/UX of any spaced-repetition app: Apple-grade clarity, motion and polish on macOS, Windows and Linux.
3. Fast and dependable: instant review flow, no data loss, works fully offline.
4. Public-release quality: signed installers, auto-update, own sync server, docs, accessibility, i18n.

**Non-goals**
- Talking to AnkiWeb or running Anki's Python add-ons.
- Reusing Anki's code. (The fastest route to perfect parity would be linking Anki's AGPL `rslib` behind a new UI. This plan deliberately builds a clean core instead, so the team understands and owns every line.)

---

## 2. Stack

| Concern | Choice | Why |
|---|---|---|
| Shell | **Tauri 2** | Small binaries, native webview, Rust backend, Linux/macOS/Windows (+ iOS/Android later). |
| Core | **Rust (stable)** crate `jade-core`, no Tauri dependency | Mirrors Anki's rslib; testable headless; reusable by CLI and sync server. |
| Toolchains | **Rust stable pinned in `rust-toolchain.toml`** (edition 2024), **Node 24 LTS** (`.nvmrc`), **pnpm pinned via `packageManager`** (Corepack) | Reproducible builds; every agent and CI run uses identical toolchains. |
| Database | **SQLite** via `rusqlite` (latest, `bundled`) | Same engine as Anki; WAL mode. |
| FSRS | **`fsrs` crate pinned to `=6.6.2`** (BSD-3) | Same version Anki 26.09.4 locks → identical memory states. |
| Parsing | `nom` | Template and search grammars. |
| Packages | `zip`, `zstd`, `prost` (decode schema-18 blobs), `serde_json`, `sha1` | `.apkg` formats. |
| RNG | `rand` **`=0.9.4`**, `StdRng::seed_from_u64(seed).random_range(0.0f32..1.0)` | The exact version Anki 26.09.4's `rslib` uses (workspace `Cargo.toml`); a different `rand` major may change the stream and break fuzz parity. |
| IPC bindings | `tauri-specta` **`=2.0.0-rc.29`** + `specta` **`=2.0.0-rc.28`** (exact pins; v2 is still RC) | Typed commands *and* events from one source. Upgrade only deliberately with a bindings-drift check. Fallback if it breaks: `ts-rs` 12 (stable) + hand-written `invoke` wrappers. |
| Frontend | **React 19 + React Compiler 1.0 + TypeScript (strict) + Vite 8** (Rolldown) | Vite 8's Rust bundler gives much faster builds; `@vitejs/plugin-react` v6 (Oxc refresh) + `@rolldown/plugin-babel` with `reactCompilerPreset` gives automatic memoisation, so no hand-written `useMemo`/`memo` noise. |
| Routing / data | TanStack Router, **TanStack Query** (IPC cache + invalidation), Zustand (UI state) | |
| Styling | **Tailwind CSS v4** driven entirely by CSS-variable design tokens | Tokens live in one file (`DESIGN_SYSTEM.md` §2). |
| Primitives | **Base UI** 1.x (`@base-ui/react`, headless, accessible) | Menus, dialogs, popovers, tooltips, tabs, sliders with correct a11y. Stable since 1.0 (Dec 2025) and actively maintained; Radix releases have slowed and shadcn/ui now defaults to Base UI. |
| Motion | CSS springs from `design/motion.ts` tokens (no animation library; Motion removed in SIZE-2, owner 2026-12-01) | Interruptible spring animations on transform/opacity. |
| Lists | TanStack Table + TanStack Virtual | 100k-row browser. |
| Rich editor | **TipTap** (ProseMirror) | Field editor producing clean HTML. |
| Code editor | CodeMirror 6 | Template/CSS editing with syntax highlighting. |
| Charts | Custom SVG with `d3-scale` / `d3-shape` / `d3-array` | Full visual control. |
| Command palette | `cmdk` | ⌘K. |
| Icons | **Lucide** (ISC) | Clean, consistent line icons. SF Symbols may not be used. |
| Font | System stack first (SF on macOS), **Inter Variable** bundled for Windows/Linux | SF Pro may not be bundled. |
| Math | MathJax **3.2.2** (pinned) inside the card iframe, the single-file SVG build `tex-svg-full` | Anki 26.09.4 ships MathJax 3.2.2. Stay on 3 for identical rendering even though 4.x exists. Anki's reviewer uses the CHTML build; ours is SVG because its glyphs are in the script: no font files, no CSP change, no late font swap. Deck CSS written for CHTML internals (`mjx-c`) does not match. The frame loads the file on the first card with a formula (`card-frame/mathjax.ts`); G7 caps it on its own line. |
| i18n | `i18next` (UI) + `fluent`-style message ids in core errors | |
| Sync server | `axum` + `sqlx` (Postgres) + S3-compatible media store | Self-hostable via Docker. |
| Tests | `cargo nextest`, `proptest`, `insta` snapshots; Vitest + Testing Library; Playwright (UI against mocked IPC); `tauri-driver` WebDriver smoke tests on Linux/Windows | |
| Lint/format | `rustfmt`, `clippy -D warnings`, ESLint (typescript-eslint strict), Prettier, `cargo deny` | |
| Package manager | `pnpm` | |

Use the latest stable versions at build time, except where pinned above, and commit lockfiles.

---

## 3. Repository layout

```
/
├─ CLAUDE.md                     # rules for Claude Code (copy from kit)
├─ Cargo.toml                    # workspace
├─ crates/
│  ├─ core/                      # jade-core: ALL domain logic
│  │  └─ src/{brand, error, ids, time, storage/, collection/, notetype/, template/,
│  │          cloze/, cardgen/, notes/, cards/, decks/, deckconfig/, tags/, revlog/,
│  │          scheduler/{states, fuzz, steps, answering, queue/, fsrs/, filtered/},
│  │          search/, browser/, media/, import_export/{apkg, colpkg, csv}, undo/,
│  │          stats/, dbcheck/, backup/, sync_client/, image_occlusion/}
│  ├─ testkit/                   # builders, fixtures, golden vectors, parity harness
│  ├─ sync-types/                # serde types shared by client & server
│  ├─ sync-server/               # axum server + Dockerfile
│  └─ cli/                       # jade-cli: import/export/inspect/simulate (dev tool)
├─ app/
│  ├─ src-tauri/                 # Tauri: commands, events, menus, windows, protocols, plugins
│  └─ src/
│     ├─ config/brand.ts
│     ├─ design/                 # tokens.css, primitives/, motion.ts, icons.ts
│     ├─ ipc/                    # generated bindings + query hooks
│     ├─ features/{home, deck, study, editor, browser, stats, options,
│     │            notetypes, settings, onboarding, sync, palette, import}
│     └─ card-frame/             # sandboxed card renderer page (separate Vite entry)
├─ docs/                         # the kit's docs + ADRs (docs/adr/NNNN-*.md)
├─ e2e/
├─ tools/parity/                 # Python harness comparing against the `anki` PyPI package
├─ tools/gates/                  # merge gates G0-G8 (run.sh), their self-tests, CI lane helpers
├─ tools/impact/                 # Playwright test-impact map and selector: SHADOW-ONLY (below)
└─ .github/workflows/
```

**Test-impact selection (`tools/impact/`, TEST-OPT B, owner A-TEST-OPT 3).** With `PW_IMPACT=1` the e2e recorder (`app/e2e/impact.ts`) notes which app files and functions each Playwright test ran; CI turns that into a map per main commit. `select.mjs` reads a map and the change since its commit and names the tests the change can affect, failing closed (whole-run files, files the map never saw, specs that read `app/src` through `node:fs`). It is **shadow-only**: CI runs every test and only reports what the selection would have picked and whether it missed a failing test (`shadow.sh`). Local use (`e2e-affected.sh`) waits for zero misses; shortening PR runs needs the owner's decision with that data.
Global setup (`app/e2e/global-setup.ts`) imports every lazy module and walks the gallery before any test; with `PW_IMPACT=1` it is recorded too (`map.setup`: on 2026-12-03 it loaded all 440 app files and ran code in 264). It hands the tests no state: no `storageState`, no files or environment, its own non-persistent browser, closed; the only shared thing is the dev server's compile cache, keyed on file contents. A change to something setup loaded or ran therefore adds one smoke test to the pick (so the pick is never empty and setup runs), not every test; an app source change that picks nothing gets the smoke test too. What setup reaches in Node (lazy-modules, gallery-helpers) still picks every test. `map.setup` keeps its own file list, apart from the tests' `map.files`, so the "never seen by a test" fallback (a non-script file picks every test) still covers files no recorded test loaded, such as stylesheets reached only by `@import`, and files added after the map. An incomplete setup record (`map.setupBroken`) adds the smoke test to every app change.
Known narrow residual: Tailwind (`design/global.css`, `source("..")`) generates utilities from class names in every non-test file under `app/src`, loaded or not, comments included. A class added anywhere only styles elements that use it, and a class removed from one file stays generated while any loaded file still names it, so the selection ignores this. What it cannot see is a class name built at run time (`"p-" + n`), which Tailwind cannot see either.
A second residual: a function turned into text by string concatenation (`"(" + fn + ")"`) is not detected; `fn.toString()`, `String(fn)` and `` `${fn}` `` are, in the same file or through an import (aliases and default imports included).

---

## 4. Architecture decisions (ADRs)

Create each as `docs/adr/NNNN-title.md` in Phase 0.

**ADR-0001 Core/UI split.** All logic in `jade-core`. Tauri commands are thin adapters; React holds no business rules (it may format, never compute schedules).

**ADR-0002 Native schema.** Our database mirrors **Anki schema 18**: same tables, columns, enums and `due`/`left`/`data` semantics, so import/export is mechanical and parity bugs are easy to diff. Differences: (a) config blobs (`notetypes.config`, `fields.config`, `templates.config`, `decks.common/kind`, `deck_config.config`, `config.val`) are stored as **JSON** with camelCase keys, not protobuf, for debuggability; (b) an extra `app_meta` table (key/value) holds our schema version and migration history; (c) deck names use `\x1f` as in Anki. Protobuf decoding lives only in `import_export`.

**ADR-0003 Operations & change sets.** Every mutating core function is an *operation* that (1) runs inside one SQLite transaction, (2) records an undo entry, (3) returns `OpChanges { cards, notes, decks, tags, notetypes, config, deck_config, study_queues, browser_table, note_text, mtime }`. The UI maps `OpChanges` to TanStack Query invalidations. No other side channel for "something changed".

**ADR-0004 Time is injected.** Core never calls `now()` directly; it takes a `Clock` trait (system clock in production, fixed clock in tests). This makes scheduling tests deterministic. Offsets use Anki's convention: minutes **west** of UTC (`local_offset_mins()`, `local_offset_mins_at(stamp)` for DST).

**ADR-0005 Determinism.** Fuzz uses `StdRng::seed_from_u64(card_id + reps)` (rand `=0.9.4`, see ADR-0011) → `random_range(0.0f32..1.0)`. A `FuzzMode::{On, Off}` switch (Off in tests and in the parity harness, mirroring Anki's `ANKI_TEST_MODE`).

**ADR-0006 Card sandbox.** Card HTML/CSS/JS runs only inside an `<iframe sandbox="allow-scripts">` (**no** `allow-same-origin`) loaded from the `jade-card://` custom protocol with a strict CSP. Media is served from `jade-media://` (read-only, collection media folder only, path-traversal checked). One answer carries at most 100 MiB; a larger file gets a 206. Small answers, large ones and jumps in large files wait in separate bounded lanes, and one pace keeps what is sent below what the webview takes (`protocols/media.rs` `Lanes`, `Pace`). It sends `Access-Control-Allow-Origin: *` for fonts, scripts, stylesheets and images (CSS masks need it), on macOS for SVG images only until card frames are shown unable to send over WebRTC there, and never for audio or video (owner, 2026-12-22; `protocols/media.rs` `cors_readable`). On Windows a card can send nothing over WebRTC or `preconnect`: 0 bytes on all 15 channels measured in real WebView2, where the same page without the shell sends on all of them (SEC-WIN-STUN, 2026-12-23). WebRTC is not the only way out of the frame: on Linux, `dns-prefetch` links in card HTML are not stopped yet (SEC-CARD-PRECONNECT). On macOS a script that runs first in every frame takes the WebRTC interfaces away; it relies on the card frame's sandbox having no `allow-same-origin`. Every window also sends its web traffic to internet addresses to a proxy that nothing answers (`http://127.0.0.1:9`), as on Linux and Windows; on macOS, addresses in the user's own network don't use the proxy (known limit). This goes through Tauri's `proxy_url` and Cargo feature `macos-proxy`. The proxy needs macOS 14, the oldest version the app supports (owner, 2026-12-23), and is off in dev builds, whose page comes from the dev server. The pages, cards and media use custom protocols and don't need the network (MAC-PROXY). Every card gets a frame page of its own (Add: one per note type), so a card's script never meets another card. The frame talks to the app only through a versioned `postMessage` protocol (`ready`, `resize`, `typeAnswer`, `audio:*`, `link:open`), validated with a schema. The main app window has its own strict CSP and minimal Tauri capabilities.

**ADR-0007 Concurrency.** One open `Collection` per profile, held in Tauri state behind one mutex, in a slot that is the open profile, or the name of the one that failed to open (DAMAGED-WAY-OUT). A switch opens the new profile before it closes the old one, so a refused one changes nothing. Long jobs (import, export, FSRS optimise, check DB, check media, sync) run on `spawn_blocking` with progress events and cooperative cancellation.

**ADR-0008 Durability.** SQLite WAL, `foreign_keys=ON` where applicable, `synchronous=NORMAL` during sessions and a `FULL` checkpoint on close/backup. Automatic backups follow Anki's policy (min 30 min, keep today's and yesterday's, then 12 daily / 10 weekly / 9 monthly; the numbers are the user's, Settings › Backups) as `.colpkg`. A crash must never lose more than the last answered card. A collection file that is missing, damaged, in use or from a newer Jade is refused and never written to, and only a profile the user has just created gets a new, empty collection (DAMAGED-WAY-OUT; `storage/open_data_safety.rs`). Automatic backups (PERF-BACKUP, 2026-11-30) take a `wal_checkpoint(TRUNCATE)` and copy the open database through SQLite's online backup API under the collection lock (~65 ms at 200k cards), then build, verify and publish the `.colpkg` off the lock from that copy (dot-file temporaries, no-clobber hard link, folder fsync, then thinning). Anki copies the main file with std::fs (`rslib/src/storage/sqlite.rs:561-575`, `collection/backup.rs:28-48`, `rslib/io/src/lib.rs:185-207`); Jade deliberately doesn't, because opening and closing the live file outside SQLite drops this process's POSIX locks on it (STORAGE-FD-LOCKS, ANKI_ANALYSIS §21). A full sync upload copies the same way, so it needs free disk equal to the collection's size. On-close and pre-restore backups stay synchronous (A-FIX-IMPORT-1).

**The app's folders and the move to the new id (BRAND-JADE-b2, A-NAME-JADE).** Everything is in the folders the OS gives the app id `io.github.wobbblefoot.jade`:

| | Profiles, backups, `profiles.json` | Window sizes | Web view store (appearance, sidebar, columns, imported themes) |
|---|---|---|---|
| Linux | `~/.local/share/<id>` | `~/.config/<id>` | in the first folder |
| macOS | `~/Library/Application Support/<id>` | in the first folder | `~/Library/WebKit/<id>/WebsiteData` |
| Windows | `%APPDATA%\<id>` | in the first folder | `%LOCALAPPDATA%\<id>` |

Until this step the id was `io.github.wobbblefoot.athena`. The first start copies those folders to the new ones, before Tauri, a plugin or the web view can create any (`shell/moving.rs`, then `profile/migrate.rs`): locks on the old profiles, a check of the free space, a copy in `<new>.migrating`, a comparison with the original, core's integrity check, a flush, one atomic rename. The old folders are only ever read, and nothing removes them later: once, after the move, the user is told where the old copy is and that it can be deleted by hand. A media or backup folder that is a link stays a link to the same place, so both versions share it from then on: what the new one adds, thins or deletes there, the old one sees too, and the old folder is no full copy. A linked profile is copied, because two versions must never write in one collection. If the profiles can't be moved, a native dialog says why and where they are, and the app ends without creating a folder. If only the window sizes or the web view store can't, the app starts without them. A new folder that was never in use and has no profile while the old one has some is renamed to `<new>.set-aside`. One that was in use is never replaced, whatever it looks like: `.migrated-from.json` in it, a used profile in its `profiles.json`, anything under `profiles`, or the file `<new>.moved` next to it says so, and if its disk is away the app says that and ends. The old copy comes in a second time only when the user removes or renames the new folder, and the user is told that these are the older cards. A move that brings neither a collection nor a backup is none: with no profile in the old folder nothing is written, so a later start can still move, and with used profiles but neither of the two (their disk is away) the app says so and ends. When both have profiles, the new ones are used and the user is told once where the older ones are. The lock file `<new>.moving.lock` lets one start move the data while others wait.

**Planner statistics (SQLITE-ANALYZE, 2026-12-04).** On open and after an import Jade runs `ANALYZE cards; ANALYZE notes` when the collection has at least 10,000 cards and the stats are missing or stale (row count outside 0.5–2x), then marks `ix_cards_sched` `noskipscan`, all in one short transaction. Check Database runs a full ANALYZE as Anki does (rslib storage/sqlite.rs:642-645, dbcheck.rs:122-124). This is planner metadata outside `transact`: no undo, no mod/usn, and a failure never fails open. `PRAGMA optimize` is not used: its sampled re-analysis misestimates the low-cardinality `did` column. Measured at 200k cards in one deck: deck search first page 341 → 38 ms (cards), 500 → 100 ms (notes); the refresh costs ~150 ms once.

**ADR-0009 Licensing.** Project license **AGPL-3.0-or-later** (Anki-compatible; allows consulting Anki's `.proto` definitions for interop). Dependencies must be AGPL-compatible (`cargo deny` + `license-checker` in CI). No SF Pro / SF Symbols in the bundle.

**ADR-0010 Privacy.** No telemetry by default. Crash reports are opt-in and scrubbed of card content. Sync is optional and self-hostable.

**ADR-0011 Stack review (2026-11-18).** Versions were checked against crates.io, npm and Anki 26.09.4's lockfiles. (1) `rand` is `=0.9.4`, not 0.10, matching Anki's actual dependency (fuzz parity). (2) `fsrs` stays `=6.6.2` (confirmed in Anki's `Cargo.lock`), even though 7.0.0 exists. Upgrade only when Anki does. (3) `tauri-specta`/`specta` are pinned to exact RCs. (4) Vite 8 + React Compiler 1.0 for build speed and runtime performance. (5) Base UI replaces Radix for primitives. (6) MathJax stays on 3. (7) Toolchains are pinned. (8) **Linux risk:** Tauri renders with WebKitGTK on Linux, which is slower and less stable than WebView2/WKWebView, so the performance budgets in §7 must be measured on Linux too. Animate only transform/opacity, and document the `WEBKIT_DISABLE_DMABUF_RENDERER=1` workaround for NVIDIA. Re-evaluate Tauri's CEF runtime when it is stable.

---

## 5. IPC contract

- Commands are grouped by feature: `collection_*`, `decks_*`, `study_*`, `notes_*`, `notetypes_*`, `browser_*`, `search_*`, `media_*`, `import_*`, `export_*`, `stats_*`, `config_*`, `sync_*`, `undo_*`.
- Every command returns `Result<T, AppError>`; `AppError { kind: AppErrorKind, message: String, details?: Json }`. Kinds: `NotFound, InvalidInput, Conflict, Db, Io, ImportFailed, TemplateError, SearchError, SyncAuth, SyncConflict, Interrupted, NotImplemented, Internal` (`NotImplemented` marks contract stubs whose step has not merged; `details.step` names it). Serialised as `{ kind, message, details? }` with the kind as its variant name. TS receives command results as `{ status: "ok", data } | { status: "error", error: AppError }` (OPEN_QUESTIONS Q7).
- Mutations return `OpOutput<T> { output: T, changes: OpChanges }`.
- Events (Rust → UI): `progress {job_id, label, current, total}`, `op_changes`, `day_rolled_over`, `sync_state`, `deep_link`, `media_changed`.
- Bindings generated at build time into `app/src/ipc/bindings.ts`; CI fails if regenerating changes the file.
- **Per-window command permissions (P15.03 F5).** `build.rs` declares all commands from the `collect_commands!` registry, so Tauri denies app commands by default. Commands are granted by `cmds-*` permission sets (`permissions/command-groups.toml`) listed in `capabilities/`: `default.json` (main, all sets) and `commands-<label>.json` (one per secondary window, only the sets its screens call). Adding a command: add it to `commands/mod.rs` **and** to a set, or the build's lock test (`shell/capability_lock.rs`) fails. Adding a window: add a `commands-<label>.json`. Card and plugin frames get no capability.

---

## 6. Rendering pipeline (reviewer & previews)

1. UI asks `study_next_card(deck_id)` → core returns `{card_id, question_html, answer_html, css, av_tags, states (4 outcomes + labels), counts, context}`. The answer side is pre-rendered so reveal is instant.
2. UI posts `{html, css, theme, platform classes, fontScale}` into the card iframe.
3. The frame applies `<div id="qa" class="card cardN nightMode? platform">`, runs MathJax, wires `[sound:]` replay buttons, reports its height.
4. While the user looks at the question, the UI **prefetches the next card** (render + states) so answering → next card stays well under 50 ms.

---

## 7. Performance budgets (CI-checked where possible)

| Metric | Budget |
|---|---|
| Cold start → deck list interactive | < 1.2 s on a 2018 laptop (e.g. ThinkPad T480) |
| Answer → next card painted | < 50 ms p95 |
| Deck list with 500 decks / 200k cards | < 100 ms to compute counts |
| Browser search over 200k cards | < 150 ms first page. PERF-CORE (2026-12-24, core in release on a copy of the `tools/perf` collection, 200k cards, page plus its 50 rows): `is:due` by Due 183 → 44 ms, since a search that filters by cards alone now reads the cards first instead of walking every note, for the page and for the count. Measured 2026-12-04 (bench browser_first_page, after NOTES-FIRSTPAGE-BUDGET): cards paged by sort field 15.2 ms, by Due 50.1 ms; notes by Due 91.2 ms, by sort field 90.0, by created 78.9; notes with a note-side filter over every note (mid:) 161.7 ms (R53); deck:X over a whole-collection deck 190–290 ms without ANALYZE (R54). CARD-NAME-ORD-REWRITE (2026-12-05, bench browser_two_card_notes, 200k cards on 2-card notes, load 3.7–5): when every notetype in use agrees, `card:<name>` is written as `c.ord` on cards alone, and notes by Due DESC went from 282 to 141 ms, with index_of going from 286 to 141 ms; notes by Due ASC stayed 281 ms (over budget, left to NOTES-TOTAL-REUSE); the pair form (two notetypes in use) is 264–307 ms. NOTES-TOTAL-REUSE (2026-12-05, ABBA quiet slot, load < 4; every fixture checkpointed and synced, the two-card cases also primed by one untimed pass): the 281 ms ASC figure was a first-case bench artifact, since `card:<name>` notes by Due measure 131.6–131.7 ms ASC and 131.4–134.8 ms DESC, and `deck:` over every card 106.6–137.7 ms; a one-statement `COUNT(*) OVER ()` total was 3–12 ms slower on these pages (and 12–46 ms on the dense 200k notes pages), so the page keeps its separate count. |
| Study streak (`stats_study_streak`, end screen) | ≤ 5 ms median at 2M revlog rows / 200k cards for a 365- or 1,234-day streak; ≤ 50 ms when the newest 500k rows belong to deleted cards (orphan-only days). Orphans mixed into studied days cost about one card lookup each and are not yet budgeted (STREAK-JOIN-FOLLOW). Measured 2026-12-02: 0.94 / 3.3 / 1.0 ms; CP-07 bench 2026-12-04 (main fa4e526c): 1.97 / 6.60 / 1.09 ms (1,234 d over budget, R49); after STREAK-BUDGET (one recursive CTE): 0.43 / 1.22 / ≈1.1 ms |
| Statistics (`stats_graphs`; Today asks for 84 days) | Aim: Today < 250 ms, 1 Year < 600 ms in core at 200k cards / 500k revlog rows. PERF-STATS (2026-12-24, core in release with the JSON, on a copy of the `tools/perf` collection), whole collection: 84 days 804 → 203 ms, 1 Year 1,705 → 310 ms, since one pass over `cards` and one over `revlog` fill every series instead of a query per series. |
| Insights dashboard (`stats_insights_tree`) | < 150 ms on 200k cards / 500k revlog rows (D16, phase 18). Measured 2026-12-17 (master, release, quiet machine; bench `insights` in `crates/core/benches/pending/insights.rs`, Week, 500 decks): 102.0 ms. Under more load after DECK-INSIGHTS-PERF it read 122.0 ms; that change left this path alone. Earlier: 98.7 ms (2026-12-05, load ~1); 1.4–1.9 s cold at load 15–30 (P18.01, 2026-11-28). If it misses: cache aggregates keyed by (deck, period, max revlog id, collection mtime) first (A-P05.05 style); only then a rollup table or index (P18.01b), justified in the commit. |
| Insights card map (`stats_deck_map`) | < 200 ms for a 50k-card deck, raw payload < 24 B per card (D16). PERF-CORE (2026-12-24, core in release on a copy of the `tools/perf` collection, 50k of 200k cards, 125k of 500k revlog rows): 182 → 108 ms, plus 3 ms to write the JSON (2.0 MB). A deck whose cards hold a fifth of all answers or more now reads the whole revlog once instead of looking up each card. Measured 2026-12-17 (master, release, quiet machine; bench `deck_map` in `crates/core/benches/pending/deck_map.rs`, 50k cards / 150k revlog rows): 97.3 ms. Earlier: 97.9 ms (2026-12-05); 1.2–1.8 s under load (P18.02). Payload: the unit test `map_payload_stays_under_the_d16_byte_budget` (`crates/core/src/stats/insights_core_tests.rs:330-337`) asserts that one card's entries in the six map columns take under 24 B (22 B: id 8, right 4, wrong 4, last result 1, state 1, due day 4). That is the size in Rust; the JSON the command returns is larger. |
| Insights deck screen (`stats_insights_deck`, `stats_trouble_spots`, `stats_card_insights`) | No D16 budget. Measured 2026-12-17 (master, release, quiet machine): `deck_insights` for the first top-level deck of the `insights` fixture (10 of 500 decks, about 4,000 cards; Month, streak on) 226.7 ms after DECK-INSIGHTS-PERF, down from 737.5 ms (223.8 ms with the streak off). On the `deck_map` fixture: `trouble_spots` 155.9 ms for the 50k-card deck, `card_insights` 31 µs for one card. |
| Import 30k-note `.apkg` with media | < 20 s, with progress, cancellable |
| Frame rate during animations | 60 fps (120 on ProMotion) |
| Idle CPU | ~0 %. Insights adds no polling or timers (D16). No bench covers this: it is checked by hand in the running app (P18.09 acceptance). |

---

## 8. Parity testing strategy

1. **Golden vectors** — hand-derived tables from `ANKI_ANALYSIS.md` (learning steps, review intervals, fuzz bounds, FSRS outputs) as `insta` snapshots.
2. **Property tests** — e.g. `hard ≤ good ≤ easy`, intervals within `[1, max_ivl]`, fuzz within bounds, card generation idempotent.
3. **Differential harness** (`tools/parity/`) — Python script using the official `anki` package from PyPI (which embeds Anki's Rust backend), run with `ANKI_TEST_MODE=1` to disable fuzz. It builds collections, sets card states, records Anki's computed next states / queue order / rendered templates / search results as JSON fixtures. Our core replays the same scenarios and must match. Fixtures are committed so CI doesn't need Python.
4. **Real-deck corpus** — round-trip a set of public `.apkg` files the developer supplies (`tests/corpus/`, git-ignored if large).
