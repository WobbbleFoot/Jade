# Report WIN-SYNC-ABORT — refusals sent before the body was read reach the client
**Agent:** sync · **Branch:** agent/sync/WIN-SYNC-ABORT · **Head:** fix 0b8c278e + this report commit · **Base:** main@5cdf81ec
**Status:** DONE

## Summary
- Root cause confirmed by a red test on Linux. The server refuses some requests before it has read the body (401 from the headers alone, 400 on a non-zstd upload). hyper sends the reply and closes the socket while unread input is still queued. The kernel answers with RST and the client, still writing its body, gets `broken pipe` / `connection reset` instead of the reply. On Windows this happens on every such refusal (10053/10054); on Linux it happens once the body is larger than the socket buffers (32 MiB here).
- Fix: new `crates/sync-server/src/linger.rs`. `LingerListener` wraps the `TcpListener`. Each accepted `Lingering` stream's `poll_shutdown` sends FIN after the complete reply, then reads and discards what the client still sends until EOF, a read error, 5 s (`LINGER_TIME`) or 64 MiB (`LINGER_BYTES`). `serve()` uses `LingerListener(listener).tap_io(|_| {})`. The no-op `tap_io` is needed because axum implements `ConnectInfo<SocketAddr>` only for `TcpListener` and `TapIo`, and the orphan rule stops us implementing it ourselves. `serve()`'s signature is unchanged and every caller (main.rs, all test harnesses) goes through it.
- "Done when" (approved plan):
  - ✔ Red first on Linux, before any server change: `client::refused_requests_still_get_their_reply` failed 3/3 with `the 401 reply was lost: AppError { kind: Io, message: "sync connection failed: broken pipe" }`.
  - ✔ Fix in: green 3/3. Fix reverted (serve on the plain listener): red 3/3 with the same message. The 400 arm was also checked on its own (temporarily run first, fix out): red 3/3, `broken pipe`. The probe line was then removed.
  - ✔ linger.rs unit tests (loopback pair): a client that never closes is released at the deadline and still reads the whole reply plus a clean FIN; a client that keeps sending is released at the byte cap. Both run under a 10 s timeout.
  - ✔ `read_to_end` kept in tests/it/sync.rs (master's decision); `first_sync_and_auth_rules` passes.
- Quick gates: PASS.
  - `just check-fast` (final tree): `124 tests run: 124 passed (1 slow), 0 skipped` · `check-fast: OK (7 changed files)` (the count included a stray local log file, since deleted and not committed)
  - `G0 PASS — rust app rename (432s)`
  - `G1 PASS — rust 249 vitest 551 (69s)`
  - `G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)`
  - `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (502s)`

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `sync-server/tests/it/client.rs` `refused_requests_still_get_their_reply` | Real `HttpTransport`, 32 MiB upload body: without a token the client gets `Ok(401)`; with a token and a non-zstd body it gets `Ok(400)`. Neither is lost as a connection error. | SYNC_PROTOCOL §3 (errors are replies); RFC 9112 §9.6 |
| `sync-server/src/linger.rs` `a_client_that_never_closes_is_dropped_at_the_deadline` | Shutdown returns at the time limit, not never; the reply and FIN arrive intact | WIN-SYNC-ABORT plan |
| `sync-server/src/linger.rs` `a_client_that_keeps_sending_is_dropped_at_the_byte_cap` | Shutdown returns at the byte cap even if the client never stops sending | WIN-SYNC-ABORT plan |

## Decisions & assumptions
Owner answers applied: the "all" rows. A-ANKI-REF (refused commands): Bash heredocs were refused by the worktree guard, so I used the Edit tool as the refusal instructed. A-NAME-JADE: no new names. A-P16.01, A-Q6: not touched by this step.
Skills loaded: diagnosing-bugs, m07-concurrency, tdd, ponytail, verification-before-completion.

1. Limits are constants (5 s / 64 MiB), not config, as approved. The constructor takes them as arguments only so the unit tests can use small values.
2. Drain errors and EOF both end the linger with `Ok(())`: the reply has already been flushed, so nothing else matters at that point. An error from the FIN itself is returned to hyper (it logs it at debug level).
3. Changed one existing test without weakening it: `accounts::serves_on_loopback` now drops its client socket before stopping the server. Its client held the socket open after reading the reply, so graceful shutdown waited out the 5 s linger (measured: 5.5–7.5 s with the fix vs 0.3–0.9 s without). With the drop it runs 1.6–3.4 s with the fix vs 0.5–2.8 s without on the same load (load average 12–18): the gap is noise. The assertions are unchanged.
4. `mod linger;` in sync-server's lib.rs: the plan approved this module-list line.
5. Timing check (A/B, same machine): `first_sync_and_auth_rules` 1.4–5.6 s with the fix vs 2.3–3.3 s without. The ranges overlap under load average 18; no consistent cost found.

## Requests to master
- Dependencies: none. Manifests untouched (tokio `time` and axum `serve::Listener` were already available).
- CCRs: none.
- Cross-path edits needed: none. SYNC_PROTOCOL line is the master's, as agreed ("the server closes lingering, ≤5 s / 64 MiB, so refusals reach the client").
- Follow-ups: SYNC-EXPECT-CONTINUE (sync), as in the plan: `Expect: 100-continue` in `HttpTransport` so bodies over 64 MiB or slow uplinks don't upload a body the server has already refused.

## Risks noticed
- Graceful shutdown (SIGTERM, `docker stop`) can now take up to 5 s longer: a connection that is closing waits for its client to close, up to the linger limit. This includes idle keep-alive connections that hyper closes on shutdown. The default 10 s Docker stop grace still covers it.
- A client can make the server read and discard up to 64 MiB / 5 s per closing connection. Nothing is stored and the client spends the same bandwidth. The master accepted this.
- Bodies over 64 MiB that are refused early can still lose the reply. The follow-up above covers that.
- Machine note: `tools/agent-target.sh` took about 10 minutes this run (its `du -sk` over `~/.cache/jade-target` was stuck in disk wait). The first test build after that took 3.5 minutes.

## Screenshots (UI steps)
None (server only).
