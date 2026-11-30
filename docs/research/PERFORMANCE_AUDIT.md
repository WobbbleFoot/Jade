# Speed and size audit (PERF-AUDIT)

_Research session `athena-speed-size-audit`, 2026-11-29, on `main` at `2411bc8`._

**Brief (owner):** make Athena as fast as possible first, then smaller (less source and a smaller shipped app), ranked by payoff. **Scope:** `crates/core`, `app/src-tauri` and the IPC layer, `crates/sync-server`, `crates/sync-types`, dependencies, build and the Rust tests. **Out of scope:** the frontend (`app/src`; it was read only to see which commands it calls) and the CI pipeline itself (master's CI-SPEED owns it; overlaps are marked **[CI-SPEED]**).

No product code was changed. Every number below comes from builds and throwaway probes in a separate worktree (Appendix A). Each prototype was switched by an environment flag inside one release binary, so "before" and "after" ran on the same build, data and machine minutes. The machine is the §7 reference class: an i5-8350U (ThinkPad T480), 8 threads, 15 GB, NVMe. The probe matrix ran in a quiet slot from master (load 2–3). The probe collection has 200k cards, 100k notes, 51 decks and 560k revlog rows.

**One-line verdict:** day-to-day study is already fast in core (about 1.8 ms of core work per answer against a 50 ms budget). The time users actually lose is in **long operations that hold the collection lock** (a 17 s automatic backup, a 52 s import of 30k notes) and in **SQLite checkpoints that land inside an answer** (about one answer in 65 takes ~60 ms, and up to 1.9 s right after a big write). In the binary, a quarter of the code is per-command IPC glue. The Rust source is not bloated: production code is 41k lines, against 45.7k for Anki's `rslib`, so there is little to gain by deleting code.

---

## 1. Ranked summary

Speed first, then size. "Measured" means before/after on the same binary; "est." is labelled.

| # | Finding | Area → owner | Measured effect | Effort | Parity risk | Proposed step |
|---|---|---|---|---|---|---|
| 1 | Automatic backup re-exports the whole collection **while holding the collection lock** | core backup + app periodic → core-storage, platform | **17.3 s** lock and 515 MB peak RSS on 200k cards. Anki-style snapshot: lock < 1 s (est. from a raw copy, §2.1) | M | none (backup format unchanged) | PERF-BACKUP |
| 2 | `.apkg` import looks up every note's guid with an **unindexed** query | core import → interop-parity | 30k notes: **52.2 s → 9.4 s** (guid map) **→ 4.6 s** (plus #4). Budget is 20 s | S | **improves** parity (Anki loads the map once) | PERF-IMPORT-GUID |
| 3 | SQLite's WAL **auto-checkpoint runs inside an answer's COMMIT** | core storage → core-storage | every ~65 answers one takes **56–67 ms** (0.5–1.9 s right after a large write); with checkpoints moved off the path, max answer **4.8 ms** | S–M | none (Anki stalls too, and fsyncs every commit) | PERF-CHECKPOINT |
| 4 | No cache for note types, decks, presets, config or `col`, and SQL text is rebuilt on every row access | core storage → core-storage | queue fetch 1.04 → 0.64 ms; render 132 → 66 µs; browser 50 rows 7.5 → 2.9 ms; Check Database 8.8 → 6.6 s; tag 10k notes 1.35 → 0.97 s | M | none if invalidation is complete (§2.4) | PERF-ROWCACHE, PERF-ROWSQL |
| 5 | Export reads the revlog **once per card**, and cards and notes one by one (N+1) | core export → interop-parity | backup: 320k revlog + 300k card/note queries. Export of 30k notes: 4.0 s | S | none | PERF-EXPORT-BULK |
| 6 | Media requests take the collection lock, and open-ended Range requests read the whole file | app protocols → platform | images and audio freeze for the length of any long job (17 s backup); a 100 MB video is read in full per request | S | none | PERF-MEDIA |
| 7 | Linux launch runs `update-desktop-database` and `xdg-mime` synchronously before the event loop; release builds also build the full specta type map at launch | app startup → platform | `xdg-mime` alone: 48–136 ms per launch. specta builder: 37.5 ms on the first (cold) call, debug build; release not measured, expected lower | S | none | PERF-STARTUP |
| 8 | Browser: OFFSET paging walks every skipped row, every page re-runs COUNT, and field-wildcard search is over budget | core search/browser → queues-search | page at offset 100k: 130–566 ms; `back:*x*` first page 306 ms (budget 150) | M | keep Anki's order (sfld NOCASE, ord, id) | PERF-BROWSE-PAGING |
| 9 | Per-command IPC monomorphisation and specta type metadata in the release binary | app IPC → platform (+ master for the bindings flow) | 4.8 of 18.2 MiB of code: tauri::ipc 2.56, specta 1.22, tokio tasks 1.02. Erasure prototype (measured): stripped **24.50 → 24.02 MB**, dev rlib 133 → 101 MB. specta out of release: est. −1.2 MiB | M | none | SIZE-IPC |
| 10 | `crate-type = ["staticlib","cdylib","rlib"]` on desktop | app manifest → platform (queued by master) | outputs per dev build of the app lib: **658 MB → 133 MB**. On this machine that's **8.6 GB `.a` + 0.9 GB `.so`** across 19 targets | S | none (re-add for mobile) | SIZE-CRATETYPE **[CI-SPEED]** |
| 11 | zip's `deflate` feature pulls `zopfli`, which is never used | workspace deps → master | `zopfli` 127 KiB + two 148 KiB `switch_to` copies in `.text` | XS | none (same deflate output at the default level) | SIZE-ZIP |
| 12 | `schemars` is a normal dependency of `sync-types`, but only a snapshot test uses it | sync-types → sync | `schemars`, `schemars_derive` and `serde_derive_internals` 0.30 (used only by `schemars_derive`) leave every core, app and server build | XS | none | SIZE-SCHEMARS |
| — | Raise the statement cache (16 → 64–128, as Anki's 50) | core storage | **no measurable effect** in these probes | XS | none | fold into PERF-ROWSQL |
| — | Stream queue gathering with early stop (as Anki's `for_each_*`) | core scheduler | **no measurable effect** (gather is ~4 ms of a 33 ms queue build) | — | — | not recommended now |

---

## 2. Speed findings

### 2.1 Automatic backup holds the lock for 17 s (#1)

**Evidence.** `app/src-tauri/src/profile/periodic.rs:57-85` calls `col.maybe_backup` inside `with_profile_blocking`, which holds the one collection mutex. `crates/core/src/backup/mod.rs:65-97` → `export_colpkg` → `crates/core/src/import_export/export/mod.rs:109-143` gathers every card, note and revlog row into memory, builds a fresh schema-18 database and compresses it.

**Measured** on 200k cards (`maybe_backup(force)`): **17.3 s**, 620,097 SQL statements (320k `revlog WHERE cid = ?`, 200k card reads, 100k note reads), RSS 9 MB → 515 MB peak. Output 14.0 MB. While it runs, every IPC command and every media request waits (ADR-0007: one mutex). The 30-minute policy means a user who studies for an hour meets this freeze about twice.

**Anki** (`tools/parity/anki-ref/rslib/src/collection/backup.rs:28-48`) only checkpoints and reads the database file under the lock (`read_locked_db_file`), then compresses and writes on a separate thread.

**Recommendation.** Under the lock, do only `PRAGMA wal_checkpoint(FULL)` plus a snapshot: copy the file bytes, or `VACUUM INTO` a temp file. Then release the lock and build the `.colpkg` from the snapshot on a background thread. Estimate on this machine, measured under build load: copying the 100 MB file into tmpfs took 0.09 s (reading it cold took 0.8 s), and zstd level 3 of it takes 2.4 s, off-lock. If the backup must stay a clean schema-18 export, build it from the snapshot rather than the live collection: same output, no lock. #5 removes most of the 3.5 s of SQL inside today's backup (620k statements down to a handful). The remaining ~14 s is building and compressing the new database, which belongs off-lock either way.

### 2.2 Import: one unindexed guid query per note (#2)

**Evidence.** `crates/core/src/import_export/apkg/mod.rs:427` calls `note_id_by_guid` (`:572-581`, `SELECT id FROM notes WHERE guid = ?1`) for every incoming note. There is no index on `notes.guid` (`crates/core/src/storage/migrations/0001_initial.sql:138-153`), so each lookup scans the notes table: O(incoming × existing). CSV import does the same (`crates/core/src/import_export/text/mod.rs:618`).

**Measured** (30k notes, 60k cards, 144k revlog, no media):

| Target collection | Baseline | Guid map | Guid map + #4 |
|---|---|---|---|
| empty | **52.2 s** (41.3 s in guid queries) | **9.4 s** | **4.6 s** |
| 100k notes (re-import) | **47.9 s** (43.2 s in guid queries) | **3.5 s** | — |

**Anki** loads `note_guid_map()` once per import (`rslib/src/import_export/package/apkg/import/notes.rs:338-351`) and does not add notes created during the import to it. **Parity note:** today Athena finds a note added earlier in the same package, so a package with duplicate guids imports differently from Anki. The map fixes speed and parity at once. **interop-parity** should add a test with two notes sharing one guid.

**Also:** peak RSS is 410 MB for a 4 MB package (undo recording plus the in-memory `ImportSet`). Worth a follow-up once the time is fixed.

### 2.3 WAL auto-checkpoints stall an answer every ~65 answers (#3)

**Measured.** In every study run, single `answer_card` calls took 56–67 ms while the median was 0.65 ms. They came at answers #65, #129 and #199, i.e. every time the WAL reached SQLite's default auto-checkpoint of 1,000 pages (about 15 pages are written per answer). The checkpoint runs inside the answer's `COMMIT`. It copies the WAL into the database file and fsyncs it (`synchronous=NORMAL`, `crates/core/src/storage/sqlite.rs:51`). The first checkpoint after a large write also flushes every dirty page of the file: 0.5–1.9 s in my probes, which wrote a fresh 100 MB copy first. Real apps hit the same right after an import, a full-sync download or a restore.

| Variant (realistic dataset, 240 answers) | answer p50 | answer max | close |
|---|---|---|---|
| default (auto-checkpoint 1000) | 0.67 ms | 56–67 ms per checkpoint (835 ms the first time after a large write) | 48 ms |
| auto-checkpoint off | 0.67 ms | **4.8 ms** | 893 ms (the whole WAL at once) |

That's about one answer in 65 over the 50 ms budget on a fast NVMe. On eMMC, a spinning disk, or Windows with an antivirus scanner it will be much worse.

**Anki** sets no `synchronous` pragma, so it uses SQLite's default FULL: one fsync per commit (per answer) plus the same checkpoint stall (`rslib/src/storage/sqlite.rs:52-73`). Athena's NORMAL is already better on average, so this is not a parity question.

**Recommendation.** Take checkpoints off the answer path:
- Set `wal_autocheckpoint=0` on the collection connection.
- Run `PRAGMA wal_checkpoint(PASSIVE)` from a background thread on its own read-write connection. The collection is not opened in exclusive mode, so a second connection is allowed, and a PASSIVE checkpoint never blocks the writer. Trigger it when the WAL passes ~1,000 pages, or after ~2 s without a commit, whichever comes first, so the power-loss window stays as today's.
- Keep the FULL checkpoint at close and before backups (ADR-0008).
- G3 must keep passing (kill-during-write).

An alternative that avoids a second connection: checkpoint in the periodic thread when no command has run for 2 s. That is simpler, but a long session without pauses would let the WAL grow.

### 2.4 Missing read caches and per-call SQL text (#4)

**Evidence.**
- No caches: `crates/core/src/collection/mod.rs:142-152` (`CollectionState`).
- Every `get_notetype` runs 3 queries and decodes again: `notetype/mod.rs:158` → `storage/notetype.rs:32-48`.
- `render_card` re-reads the card, note, note type and deck: `template/mod.rs:147-168`.
- `fill_derived_note_columns` re-reads the note type on every add or update: `notes/mod.rs:198-206`.
- `timing_today` runs 3 config/col queries per call, several times per answer: `scheduler/timing.rs:36-49`.
- The row layer builds its SQL with about 20 `format!` calls per access: `storage/rows.rs:118-177`, `storage/notetype.rs:139-160`.

Anki caches note types and decks (`rslib/src/collection/mod.rs:129-130`, `rslib/src/notetype/mod.rs:207-218`) and the day timing (`rslib/src/scheduler/mod.rs:35-48`).

**Prototypes.**
- `rowsql`: SQL text built once per table (`LazyLock`).
- `rowcache`: a read-through cache of `get_row` for `col`, `config`, `deck_config`, `decks` and `notetypes`, plus `fields`/`templates` child rows. It's invalidated in `put_row`/`delete_row` (so undo, redo and sync are covered), on rollback, and in `set_sync_client_state`.

Realistic dataset, median of 240–300 calls:

| Operation | Baseline | rowsql | rowcache | all |
|---|---|---|---|---|
| `get_queued_cards(3)` | 1.04 ms, 111 stmts | 0.90 ms | 0.70 ms, 34 stmts | **0.64 ms** |
| `answer_card` | 0.64 ms | 0.47 ms | 0.59 ms | **0.44 ms** |
| `render_card` | 132 µs, 6 stmts | 128 µs | 67 µs, 2 stmts | **66 µs** |
| `get_scheduling_states` | 244 µs, 22.6 stmts | 222 µs | 154 µs, 2.8 stmts | **154 µs** |
| `get_notetype` | 58 µs, 3 stmts | — | 13 µs, 0 stmts | 13 µs |
| `timing_today` | 14 µs, 3 stmts | — | 0.46 µs | 0.46 µs |
| browser `rows(50)` | 7.5 ms, 416 stmts | — | — | **2.9 ms**, 201 stmts |
| Check Database | 8.8 s | — | — | **6.6 s** |
| tag 10k notes | 1.35 s | — | — | **0.97 s** |

The `answer_card` timings above include 121 revlog-id lookups per answer caused by the probe's fixed clock (§2.10). A real answer runs about 34 statements, so its real cost is somewhat below the numbers shown.

With a large intraday-learning queue (stress dataset, ~4,000 due learning cards in the deck), `get_queued_cards` costs **15.1 ms and 2,093 statements per answer**. `sync_answered_entries` (`crates/core/src/scheduler/queue/session.rs:183-229`) re-reads every due learning entry with `get_card` on every fetch, which is O(learning queue). Static SQL text alone brings this to 10.3 ms. The real fix is to update only the answered entry, as Anki's `update_queues_after_answering_card` does (`rslib/src/scheduler/queue/mod.rs:216`).

**Design for the real step.** Cache at the storage layer (one place), keyed by table and primary key. Invalidate on every write through `put_row`/`delete_row`, on `rollback_trx`, and in the raw-SQL paths that touch these tables: `storage/col.rs:229` sync state, colpkg restore, `inspect_query`/CLI sql, Check Database. An SQLite update hook can't do it alone: `config`, `fields` and `templates` are `WITHOUT ROWID` tables (`0001_initial.sql:88-118`) and fire no hook. Tests that write these tables with raw SQL (`decks/tests.rs`, `deckconfig/tests.rs`, `dbcheck/tests.rs` and others) need a `clear_caches()` call. That is a test-harness change, not a weakened test. A struct-level `Arc<Notetype>` cache (Anki's design) would also save the decode, but the row cache already captures most of the gain with less risk.

### 2.5 Export is N+1 (#5)

**Evidence.** `crates/core/src/import_export/export/mod.rs:162-176` (`all_revlog`) runs `get_revlog_for_card` per card. `gather_export` (`:304-330`) reads each card, note and note type separately. A whole-collection export therefore runs about 620k statements (§2.1). **Recommendation:** three streaming queries instead: `SELECT … FROM cards WHERE …`, `SELECT … FROM notes WHERE id IN (SELECT nid …)` and `SELECT … FROM revlog WHERE cid IN (…) ORDER BY cid, id`, or a temp table of the exported card ids. This speeds up export, backup (#1) and the sync server's full download, which opens the collection through core.

### 2.6 Media protocol (#6)

- `app/src-tauri/src/protocols/mod.rs:21-31` resolves each `athena-media://` request through `with_col_blocking`, i.e. the collection mutex. Core only needs the media folder path (`crates/core/src/media/mod.rs:52-55`, validate plus join). **Recommendation:** keep the open profile's media folder in `AppState` outside the mutex, so media never waits for a job.
- `protocols/http_util.rs:63-64` turns `bytes=N-` into "until end of file", and `media.rs:94-97` reads the whole range into a `Vec`. Browsers open audio and video with `Range: bytes=0-`, so a 100 MB video is read and copied whole on first play. **Recommendation:** cap open-ended ranges, e.g. to 4 MiB, and answer 206 with the real end (RFC 9110 allows this).
- `media.rs:105` sends `Cache-Control: no-cache` with no `ETag` or `Last-Modified`, so revalidation can never return 304. Add `ETag` = mtime+size and honour `If-None-Match`. Whether WebKitGTK and WebView2 cache custom-scheme responses at all should be checked in the real app; this is the one item here I could not measure.

### 2.7 Startup (#7)

The `setup` hook runs on the main thread before the event loop serves the window (`app/src-tauri/src/lib.rs:84-116`):
- **Collection open:** 0.8 ms on 200k cards (measured), not a problem.
- **Linux `register_all()`** (`lib.rs:98-105` → `tauri-plugin-deep-link-2.6.3/src/lib.rs:292-350`) rewrites the `.desktop` file when needed, then always runs `update-desktop-database` and `xdg-mime default` as child processes. `xdg-mime` alone took 48–136 ms here. **Recommendation:** run it on a background thread (it is fire-and-forget), and skip it when the handler file already has the right `Exec` and MIME type.
- **specta:** `specta_builder()` runs in `run()` (`lib.rs:46`), and tauri-specta's `Builder::commands` builds the whole TypeCollection eagerly (`tauri-specta-2.0.0-rc.29/src/builder.rs:226-241`). Only `just bindings` needs it. Measured with a probe in a debug build of the app: 37.5 ms for the first `specta_builder()` call, 6.0 ms warm. A release build will be faster; I could not take that measurement before the machine was needed for another quiet window. See #9 for the fix.

### 2.8 Browser paging and search (#8)

200k cards, paged first page plus 50 rows, median of 5:

| Search | First page | Page at offset 100k |
|---|---|---|
| `""` | 14 ms | 129 ms |
| `deck:Top3` | 19 ms | 206 ms |
| `is:due` | 20 ms | 195 ms |
| `tag:tag7` | 87 ms | 98 ms |
| `word*` | 115 ms | 365 ms |
| `example sentence 42` | 135 ms | 154 ms |
| `back:*explanation*` | **306 ms** | 566 ms |
| `prop:ivl>100` | 19 ms | 212 ms |
| `rated:7` | 7 ms | 6 ms |

- `search_ids_page` builds the query twice and runs `LIMIT/OFFSET` plus `SELECT COUNT(*) FROM (…)` on every call (`crates/core/src/search/mod.rs:141-163`), so deep pages cost O(offset), and every page pays the full COUNT. Text and field searches are full scans by nature, as in Anki.
- **Recommendations:**
  - Keyset paging on Anki's order `(sfld COLLATE NOCASE, ord, id)`, so the order is unchanged and any page costs as much as the first.
  - Compute the total once per search and reuse it for later pages until the next `OpChanges`.
  - For `field:*x*`, port Anki's SQL. Anki writes one positional `n.flds LIKE '%\x1f…\x1f%'` per note type (`rslib/src/search/sqlwriter.rs:690-725`), so SQLite runs one native LIKE per row. Athena calls the Rust function `field_at_index(n.flds, ord)` on every row and then runs LIKE on its result (`crates/core/src/search/sqlwriter.rs:324-331`), which allocates a string per row. Porting Anki's form also aligns the SQL with Anki's; the search parity fixtures must stay green.
- The UI still calls the unpaged `browser_search` (200k ids, about 2.8 MB of JSON, est.); WIRE-P15.01b is already queued.

### 2.9 Measured and not worth doing now

- **Statement cache 16 → 128:** no measurable change in any probe. It's harmless and matches Anki, so fold it into PERF-ROWSQL rather than making it a step.
- **Streaming gather with early stop:** no measurable change. Queue gathering is about 4 ms of a 33 ms build; most of the rest is the load-balancer scan (§2.10).
- **Deck list counts:** 23 ms for 51 decks / 200k cards in one Anki-identical `GROUP BY did, queue` over the covering index `ix_cards_sched`. Within budget.

### 2.10 Looks slow, but stays (parity-bound)

- **Load balancer:** `SELECT id, nid, did, due FROM cards WHERE due >= ?1 AND due < ?2` scans all cards once per study session (25 ms of the 33 ms queue build). The query is Anki's exactly, quirks included (`scheduler/load_balancer.rs:285-301`). An index on `due` would help, but it changes the schema and write cost for 25 ms once per session. Not recommended.
- **Templates are parsed on every render,** as in Anki. 66 µs per render with caches.
- **Revlog id on collision (parity note, not a speed item):** when an explicit id (the answer time in ms) is taken, Athena bumps it by 1 ms and checks again until free (`crates/core/src/revlog/mod.rs:89-93`; its comment says this matches Anki). Anki instead takes `max(id) + 1` inside the same INSERT (`rslib/src/storage/revlog/add.sql:14-25`). Collisions need two answers in the same millisecond, so this almost never happens in real use, but the chosen ids differ when it does. My fixed-clock probe hit it: 151 lookups per answer, which is why §2.4's answer counts include revlog-id lookups. interop-parity should record this in OPEN_QUESTIONS.

---

## 3. Size and build findings

### 3.1 Shipped binary

Release `athena-app` (Linux, LTO fat, `codegen-units=1`, built with a placeholder frontend): **24.5 MB stripped**, of which `.text` is 19.2 MB. The real frontend adds its brotli-compressed bundle on top; G7 tracks that. The sync server is **8.3 MB** stripped.

Where the code goes (`cargo bloat --crates`, then exclusive symbol categories via `nm`):

| Bucket | MiB | Note |
|---|---|---|
| tauri::ipc per-command glue (`respond_async_serialized_inner::<closure>`) | 2.56 | ~10–16 KiB per command, 150 commands |
| athena_core (logic) | 2.11 | excluding specta impls |
| specta type metadata | 1.22 | 867 `<T as specta::Type>::definition` impls in core alone = 1.06 MB |
| athena_app_lib other | 1.12 | the invoke-handler closure alone is 570 KiB |
| tokio `BlockingTask<closure>` per command | 1.02 | 956 instantiations; each inlines its command body |
| serde (other) | 0.79 | |
| sqlite (C) | 0.76 | |
| zbus/zvariant | 0.73 | Linux, via tauri-plugin-opener (reveal in folder) and single-instance |

### 3.2 IPC monomorphisation (#9)

Every command goes through one funnel, `AppState::run_blocking` (`app/src-tauri/src/profile/state.rs:52-62`). Each command's closure instantiates its own tokio blocking task and its own async responder.
- **(a) Erase the blocking bridge:** one `spawn_blocking(Box<dyn FnOnce() + Send>)` plus a `tokio::sync::oneshot` for the result (`docs/research/perf-audit/proto_app.py`, about 15 lines).
  - **Measured:** the stripped release binary drops from 24.50 MB to 24.02 MB (−2 %). `.text` drops from 18.18 to 17.76 MiB: the tokio task copies go from 1.02 to 0.04 MiB, and the command bodies move into the boxed closures (+0.53 MiB). The app lib's dev rlib drops from 133 to 101 MB.
  - **Compile time:** CPU time for an incremental core edit was inside the noise at load 9–26. Re-measure quietly in the step.
  - **Semantics:** a panic inside the job drops the sender, so the caller gets the same "blocking task failed" `AppError` as today (the release profile aborts on panic anyway).
- **(b) Keep specta out of the release binary:** list the commands once in a `macro_rules!`. Release builds use `tauri::generate_handler!`; only `export_bindings` (dev-tools) and a small event-only builder use tauri-specta. That removes about 1.2 MiB of type metadata and the launch-time type build (§2.7). Master owns `commands/mod.rs` and the bindings drift check, so this is a master/platform step.

### 3.3 Build products and dependencies

- **#10 crate-type:** `app/src-tauri/Cargo.toml:14`. Desktop needs only `rlib` (plus the bin). The staticlib is ~500 MB per debug build; across this machine's 19 targets that's 8.6 GB of `.a` and 867 MB of `.so`. Measured on a clean worktree: the app lib's dev outputs drop from 658 MB to 133 MB per build (`.a` + `.so` + `.rlib`). CPU time for an incremental core edit was 30.4 s vs 27.5 s (mean of two each, user+sys). That run was at load 9–26 from other agents, so the time effect is within noise: re-measure on a quiet machine as part of the step. Master has queued a platform step.
- **#11 zopfli:** `Cargo.toml:43` uses `zip` with `features = ["deflate"]`, which is `deflate-zopfli` plus `deflate-flate2-zlib-rs` (`zip-9.7.2/Cargo.toml:109-112`). Zopfli is only used for compression levels above 9; Athena uses the default (`export/mod.rs:234-235`). Use `features = ["deflate-flate2-zlib-rs"]`.
- **#12 schemars:** `crates/sync-types/Cargo.toml:14` is a normal dependency, but only `src/schema.rs` and `tests/schema_snapshot.rs` use it. Put the derives behind a `schema` feature (`#[cfg_attr(feature = "schema", derive(JsonSchema))]`) and enable it for that test only.
- **Dependencies:**
  - **Counts:** 402 crates for the app on Linux, 164 for the sync server, 118 for core; 474 for the whole workspace and 656 in the lockfile.
  - **Duplicates:** 67 duplicate versions, mostly pulled in by tauri/wry (syn 1/2/3, rand 0.9 for parity plus 0.10 for fsrs, sha2/digest generations).
  - **Unused:** `cargo machete` finds none.
  - **Heavy but needed:** rustls + ring (sync TLS), zstd, sqlite.
- Build and test timings are in §5.1.

### 3.4 Source size: where it does not shrink

| Crate | Production code lines | Test code lines |
|---|---|---|
| core | 31,500 | 27,849 |
| src-tauri | 5,571 | 3,827 |
| sync-server | 3,041 | 4,100 |
| sync-types | 1,039 | 899 |

Anki's `rslib` (same counting) has 45,657 production lines. Exact duplicated production code across `crates/` and `app/src-tauri` is about 61 lines (8-line window scan); there are no unused dependencies. 11 IPC commands have no non-test caller in the UI yet, but each is planned wiring (plugins UI, `browser_search_page` via WIRE-P15.01b, the note type preview, LaTeX generation, tag collapse, the custom-script editor), not dead code. **Conclusion:** cutting code is not where the size is; binary size is (§3.2), and so are build products (§3.3).

---

## 4. Proposed backlog (for master to dispatch)

Ordered by payoff. Every step keeps the hard rules (core owns the logic, `transact`, no `unwrap`, tests first) and must show its effect with the probe method in Appendix A.

1. **PERF-BACKUP** (core-storage + platform, high): snapshot under the lock, build the colpkg off-lock; keep the backup format. Target: < 1 s lock on 200k cards. Test: a study command completes while a backup runs.
2. **PERF-IMPORT-GUID** (interop-parity): `note_guid_map` once per import, as Anki does; CSV too. Add a parity test for duplicate guids in one package. Target: 30k-note import < 20 s with media.
3. **PERF-CHECKPOINT** (core-storage): `wal_autocheckpoint=0` plus a background PASSIVE checkpoint on a second connection (size or idle trigger); FULL checkpoint at close and backup unchanged. Test: no answer above 10 ms across 500 answers on the probe collection; G3 stays green.
4. **PERF-ROWCACHE + PERF-ROWSQL** (core-storage): storage-level read cache with complete invalidation (§2.4), static SQL text, statement cache 128. Gate it with a query-count test (§5).
5. **PERF-EXPORT-BULK** (interop-parity): replace the per-card and per-note reads in `gather_export`/`all_revlog` with three streaming queries.
6. **PERF-LEARN-QUEUE** (scheduler): update only the answered entry instead of re-reading every due learning card on each fetch (as Anki's `update_queues_after_answering_card`).
7. **PERF-MEDIA** (platform): media folder outside the mutex, capped open-ended ranges, ETag/304.
8. **PERF-STARTUP** (platform): deep-link registration off the main thread and only when it changed; with SIZE-IPC (b), no specta type build at launch.
9. **PERF-BROWSE-PAGING** (queues-search): keyset paging on Anki's order, total computed once per search, Anki's positional `n.flds LIKE` for field searches.
10. **SIZE-IPC** (platform, master for bindings): erase `run_blocking`; specta only in `export_bindings`.
11. **SIZE-CRATETYPE** (platform; already queued by master).
12. **SIZE-ZIP + SIZE-SCHEMARS** (master: workspace manifests): two one-line manifest changes, with a one-line justification each.

---

## 5. Measuring so regressions show up on a loaded machine

G7 skips the core benches above load 16 (`tools/gates/g07-performance.sh:25-37`), and this machine often runs at 10–15 with agents. Two checks don't depend on load:

- **Query budgets:** a test enables rusqlite's `trace` feature (dev-dependency only) and asserts the SQL statement count for fixed scenarios: one answer→next cycle, one `render_card`, one 50-row browser page, a 1k-note import. Use a clock that advances between answers. Measured today on the realistic dataset: answer ≈ 34, queue fetch 111, render 6, 50-row browser page 416. After PERF-ROWCACHE the budget locks at the new numbers. Counts are deterministic, so they can run in G1.
- **Rust binary budget:** add the stripped `athena-app` size to G7 next to the JS budgets (today 24.5 MB with a placeholder frontend), +5 %.

### 5.1 CI-SPEED local half (sent to master, 2026-11-29)

These ran on a clean detached worktree at `2411bc8` with a fresh target dir, no sccache and `-j8`. This machine's `.cargo/config.toml` still applied (mold, `debug = "line-tables-only"`, no debuginfo for dependencies), so the numbers describe an agent build here, not hosted CI.

| Run | Wall | Note |
|---|---|---|
| `cargo build --workspace --all-targets` (clean) | **188 s** | 743 units, 1177 s CPU |
| `cargo nextest run --workspace` | 89 s (47.9 s of tests) | 1322/1322 passed; 254.5 s of test time summed (corrected 2026-11-30: 164 s was a parse error that dropped tests 1–999) |
| incremental: one line added to `crates/core/src/time.rs`, rebuild all targets | **28 s** | `athena-app` lib 20.4 s + its tests 11.1 s; core only 3.9 s + 8.9 s |

- **Slowest units (clean):** athena-core 56.1 s, athena-core tests 46.6 s, gtk 43.3 s, athena-app 33.6 s, athena-app tests 29.5 s, gio 23.9 s, zbus 21.6 s, zstd-sys build script 20.1 s.
- **Slowest tests:**
  - sync-server `data_safety_client_survives_corrupt_server_replies`: 28.1 s
  - core `data_safety_fuzz_import_apkg_never_panics_and_rejects_atomically`: 23.5 s
  - `…_with_corrupt_inner_collection`: 16.3 s

  Those three set the wall time. The two import fuzz tests should get faster with PERF-IMPORT-GUID.
- **What a core edit costs a developer:** the app crate, not the core. Each change pays about 30 s rebuilding per-command IPC glue (#9) and staticlib/cdylib outputs (#10).

---

## 6. Not measured, and why

- **The real app end to end:** IPC round trips on WebKitGTK/WebView2, webview paint, and the answer→next paint time in §7. These need a release app with the real frontend and a driver; the frontend is out of scope here. `tools/smoke` or `tauri-driver` would be the place.
- **How many IPC calls the UI makes per answer:** reading the code, the session makes answer + queue (3) + render. Each `OpChanges` broadcast also invalidates the `study`, `scheduler`, `stats` and `browser` query prefixes (`app/src/ipc/invalidation.ts`), so mounted views refetch. Counting the real refetches needs the running app.
- **Media caching in the webviews:** whether custom-scheme responses are cached at all (§2.6).
- **Sync throughput:** normal sync applies rows through `put_row` (same per-row costs as §2.4). The server's full download builds the whole zstd body in memory (`crates/sync-server/src/full.rs:225-245`) and should stream it. Neither was benchmarked.
- **macOS and Windows:** every number here is Linux.

---

## Appendix A — Method

**Worktrees.**
- `.claude/worktrees/research-perf` (branch `agent/research/PERF-AUDIT`, from `2411bc8`) held the probes and prototypes. None of them are committed: the branch contains only this file.
- `.claude/worktrees/research-ci` (detached, unmodified `2411bc8`) held the build and test timings.

**Probe harness.** A throwaway `#[cfg(test)]` module in `crates/core` was built with `cargo test --release -p athena-core --lib --features rusqlite/trace --no-run`. It uses the release profile: fat LTO, `codegen-units=1`. Each probe counts every SQL statement and its duration through `Connection::trace_v2(SQLITE_TRACE_PROFILE)`, and times each call with `Instant`. Tables show the median (p50) unless noted.

**Data.**
- **Realistic** (used for §2 unless noted): 100k "Basic (and reversed)" notes with stock note type and CSS, so 200k cards. 51 decks (10 top-level × 4 subdecks), 560k revlog rows, 30 % new, 70 % review spread from 30 days overdue to a year ahead, ~1 % intraday learning. The study deck `Top0` covers about 40k cards.
- **Stress:** the same, but with 10 % intraday learning (~4k due learning cards in the study deck).
- **Import:** a 30k-note package exported from the same generator (4.1 MB, no media).

**Prototypes.** These are runtime switches inside one binary (`ATHENA_PROTO=stmtcache,rowsql,rowcache,gatherstream,guidmap`):
- `stmtcache`: `set_prepared_statement_cache_capacity(128)`.
- `rowsql`: SQL text per table built once in a `LazyLock`.
- `rowcache`: read-through `get_row` and child-row cache with write, rollback and sync invalidation.
- `gatherstream`: Anki-style early-stop gathering.
- `guidmap`: Anki's `note_guid_map` in `.apkg` import.

Probe-only switches:
- `ATHENA_PROBE_SYNC_COPY` fsyncs the copied database before a run.
- `ATHENA_PROBE_NOCKPT` sets `wal_autocheckpoint=0`.
- `ATHENA_PROBE_INTO_BIG` imports into the 200k-card collection.

**Machine and load.**
- **Machine:** Intel i5-8350U (T480 class), 8 threads, 15 GB, NVMe, Arch Linux 7.3.4, Rust 1.100.0.
- **Quiet slot:** probes and the CI-SPEED runs used master's quiet slot (from 21:38Z; load 2–3 during the probes, up to 9 during my own clean build).
- **Under load:** the binary-size builds and the `xdg-mime` timing ran under load 10–15. Sizes do not depend on load; `xdg-mime` is given as a range.

**Size.**
- **Release:** built with `cargo bloat --release -p athena-app --bin athena-app --crates` and `CARGO_PROFILE_RELEASE_STRIP=false`, with a placeholder `app/dist/index.html`. The real bundle is tracked by G7.
- **Attribution:** exclusive symbol categories from `nm -C --size-sort -S`, then `strip -o` for the shipped size.
- **Source:** production vs test lines exclude blank lines and `//` comments. Test code is files named `*test*`, `tests/`, `benches/` and inline `#[cfg(test)] mod … {}` blocks.
- **Duplication:** an 8-line normalised window scan.
- **Unused dependencies:** `cargo machete`.

**Reproduce.** The harness is in `docs/research/perf-audit/`. It's reference material, not product code, and is never to be merged into `crates/`. The Rust sources are stored as `.rs.txt` so that cargo and the gates ignore them; the scripts copy them into place.

```sh
git worktree add --detach ../perf-repro 2411bc8 && cd ../perf-repro
python3 -I docs/research/perf-audit/protos.py crates/core/src harness flags stmtcache rowsql rowcache guidmap gatherstream
cargo test --release -p athena-core --lib --features rusqlite/trace --no-run   # prints the test binary path
W=$PWD BIN=<that path> docs/research/perf-audit/run_probes.sh real study search jobs import
```

The first run generates the collections under `target/probe/` (`big.db`, the stress dataset). For the realistic dataset, keep about 1 % of the learning cards, as in §A:

```sh
sqlite3 target/probe/big.db "UPDATE cards SET type=2, queue=2, due=(id % 300)+30, ivl=10, factor=2500, left=0 WHERE queue=1 AND id % 97 != 0"
```

For the app measurements (§3.2, §5.1), run `python3 -I docs/research/perf-audit/proto_app.py app/src-tauri/src`, which erases `run_blocking` and adds the specta timing probe.