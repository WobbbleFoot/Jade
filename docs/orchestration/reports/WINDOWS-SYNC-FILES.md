# WINDOWS-SYNC-FILES

## Summary
Root cause: test-only. Both tests called `remove_dir_all` on their scratch dir while the `Store` / `FsStore` (an open SQLite connection) was still alive; Windows refuses with os error 32. Fix: `drop()` the handle before cleanup in `db::tests::migrations_are_idempotent_on_a_file` and `media::store::tests::refcounted_blobs`.

Production audit: no bug. Blob delete (`FsStore::release`) removes a file nobody holds open (`get` uses `fs::read`, `put` closes its File before rename). Full upload (`full.rs`) renames the collection only after every session is closed under the exclusive lock. Account delete takes `sessions.exclusive` before `remove_dir_all`. So no production test was added.
Not verified on Windows (CI will).

## Add-on: data_safety_server_rejects_out_of_range_ids_mtimes_and_usns flake
Root cause (second race, after SYNC-HARDEN's abort fix): a rejected chunk makes `Sessions::call` remove the session from the map as soon as the session thread replies with the error. The thread drops the per-user file lock only afterwards. The test (and any client) then POSTs `abort`, which sees an unknown session and returns at once without waiting, and the next `start` gets 409 "a sync is already running" if the thread has not yet released the lock. Load widens the gap.

Fix (`crates/sync-server/src/sync.rs`): `call` now, after removing the errored session, waits (bounded by `ABORT_WAIT`) for the file lock to be released before returning the error, via a shared `Sessions::released` helper that `abort` also uses. No retries, no sleeps in production code.

Evidence: I could not reproduce the integration flake locally (15 solo runs under 8 busy loops, 3 full-crate runs under 16 busy loops on 8 cores: all green; the box was also loaded by other agents' gates). Instead a deterministic unit test, `sync::abort_tests::errored_call_returns_only_after_the_file_lock_is_released` (a stand-in session thread releases the lock 200 ms after failing the command): RED on the old code (`panicked at sync.rs:715: lock must be free on return`), GREEN with the fix. Full crate: 107 passed with `--retries 0`; clippy and fmt clean.
