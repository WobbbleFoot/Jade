# Report SYNC-EXPECT-CONTINUE — refusals of big or slow uploads reach the client
**Agent:** sync · **Branch:** agent/sync/SYNC-EXPECT-CONTINUE · **Head:** 87def21b (code) + report commit · **Base:** main@de3a45b6
**Status:** DONE

## Summary
- **Lingering close in progress windows** (`crates/sync-server/src/linger.rs`): after FIN the drain runs in 5 s windows. A window that discards at least 16 KiB earns another, so a slow uplink keeps its reply, and an idle or trickling client is dropped after one window. The drain also ends at the client's EOF, after 30 s in total, or after 64 MiB. It uses one `Sleep`, reset to `min(now + window, cap_end)`. The module cite now points to §2 instead of §3.
- **No Drop fallback** (decision rule): `hyper_error_replies_still_reach_an_uploading_client` shows that the 431 hyper writes itself already goes through `poll_shutdown`. The test is red when the server runs without the lingering listener (client write fails with `BrokenPipe`) and green with it, so the Drop path isn't needed for these replies and was not added.
- **Content-Length precheck** (`app.rs::body_limit`): it covers each body-limited route group: auth, account (DELETE takes a body), sync, upload and media. A declared length over the cap gets a JSON `413` with kind `quota` before the body is polled, so hyper never sends `100 Continue`. `/v1/sync/upload` over its cap now answers 413 instead of 400 "upload interrupted". The check runs before auth, so an anonymous oversized upload also gets 413.
- **Client `Expect: 100-continue`** (`transport.rs`): bodies of 1 MiB or more send it. Over `http://`, the hand-rolled client waits up to 1 s: `100` means send the body, a final status means don't (it returns that reply), silence means send anyway. Over `https://`, ureq's Await100 does the same. `read_response` skips 1xx responses and stops after 16 of them (hardening from the scoped security review).
- **SYNC_PROTOCOL**: the lingering-close paragraph moved from §7 into §2 and was updated. §2 also gained body limits, `Expect`, and the known limit (master decision 2).
- "Done when" (QUEUE SYNC-EXPECT-CONTINUE + WIN-SYNC-ABORT review Shoulds):
  - ✔ A refusal on a slow uplink (>5 s on the wire) still arrives: `a_slow_sender_keeps_the_drain_open_until_it_closes`. It is red under the old fixed deadline.
  - ✔ Refusals of bodies over 64 MiB arrive: `refusals_of_80_mib_bodies_reach_the_client` (401 and 413, 14–57 ms each). Red before the change (`the 401 reply was lost`).
  - ✔ hyper-written errors linger: `hyper_error_replies_still_reach_an_uploading_client` (431). Proven load-bearing, see above.
  - ✔ The plain EOF path is tested: `a_client_that_reads_the_reply_and_closes_ends_the_drain_at_once`.
  - ✔ The §3→§2 cite and the SYNC_PROTOCOL paragraph moved to §2.
- Quick gates: see "Gate output" below (pasted from this run, `target/gate-quick.log`).

## Gate output
`tools/gates/run.sh --level quick --paths "crates/sync-server/src/linger.rs crates/sync-server/src/app.rs crates/sync-server/tests/it/client.rs crates/core/src/sync_client/transport.rs docs/SYNC_PROTOCOL.md"` on 87def21b, verbatim (`target/gate-quick.log`):
```
G0 PASS — rust rename (696s)
G1 PASS — rust 0 (217s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (915s)
exit=0
```
G1 nextest summary (`target/gates/g1-nextest.log`): `Summary [ 273.278s] 1602 tests run: 1602 passed (4 slow), 4 skipped`.
Also run directly: `cargo clippy -p jade-sync-server -p jade-core --all-targets -- -D warnings` clean; `cargo test -p jade-core --lib sync_client::transport` 12 passed; `cargo test -p jade-sync-server --lib linger` 6 passed; `cargo test -p jade-sync-server --test it -- client::` gave 13 passed, 1 failed (the 80 MiB test, which expected 401 where the size precheck answers first). I split it into two servers and re-ran it alone: ok, 2.65 s. The whole `it` binary then passed inside the gate's G1 run above.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `linger::tests::a_slow_sender_keeps_the_drain_open_until_it_closes` | a client still sending (4 KiB / 20 ms) after the first window keeps the drain open until it closes; **red** under the old fixed deadline | SYNC_PROTOCOL §2 |
| `linger::tests::a_fast_sender_is_dropped_at_the_total_cap` | drain ends at the total cap whatever the progress; **red** both under the old deadline (too early) and with the cap removed (too late) | §2, master decision 1 |
| `linger::tests::a_trickling_client_is_dropped_after_one_window` | ~100 B per window does not earn another window | §2 (DoS bound) |
| `linger::tests::a_client_that_never_closes_is_dropped_after_one_idle_window` | idle client: reply + FIN delivered, dropped after one window (renamed from the deadline test) | §2 |
| `linger::tests::a_client_that_keeps_sending_is_dropped_at_the_byte_cap` | byte cap still holds (kept, adapted to `LingerLimits`) | §2 |
| `linger::tests::a_client_that_reads_the_reply_and_closes_ends_the_drain_at_once` | plain EOF path ends the drain immediately | §2 |
| `it client::oversized_content_length_is_refused_before_100_continue` | auth/sync/upload/media: oversized `Content-Length` + `Expect` gets `413 quota` first (no `100`), and the server closes (ureq needs that); **red** before the precheck | §2 |
| `it client::hyper_error_replies_still_reach_an_uploading_client` | 431 written by hyper reaches a client that keeps uploading, upload not reset; **red** without the lingering listener | §2 |
| `it client::refusals_of_80_mib_bodies_reach_the_client` | 80 MiB upload: 401 (auth) and 413 (size) both arrive via `HttpTransport`; **red** before the client sent `Expect` | §2 |
| `transport::tests::interim_responses_are_skipped` | 100 and 103 (with headers) skipped before the final response; 17 interim responses → error | §2 |
| `transport::tests::a_big_body_refused_from_the_headers_is_never_sent` | http: `Expect` sent, 401 returned, server received 0 body bytes | §2 |
| `transport::tests::a_big_body_is_sent_after_100_continue` | http: body sent at once after `100` (well under the 1 s wait) | §2 |
| `transport::tests::a_server_that_ignores_expect_still_gets_the_body` | http: silence → body sent after 1 s | §2 |
| `transport::tests::small_bodies_are_sent_without_expect` | bodies under 1 MiB carry no `Expect` | §2 |
| `transport::tests::https_big_body_refused_from_the_headers_is_never_sent` | https (ureq + rustls test CA): `Expect` sent, 413 returned, 0 body bytes | §2, §7 |

Red checks were done by temporarily reverting the code under test (old fixed deadline, cap removed, plain `TcpListener`, `EXPECT_CONTINUE_MIN_BYTES = usize::MAX`) and then restoring it. None of those reversions was committed.

## Decisions & assumptions
Owner answers applied: the "all" row. A-P16.01 and A-Q6: no effect on this step. A-ANKI-REF: not applicable, because Anki has no counterpart to this transport behaviour. A-NAME-JADE: no new user-visible strings; the 413 message is a protocol error text.
Skills loaded: tdd, m07-concurrency, security-audit (guidance mode, scoped to this diff), m13-domain-error, senior-backend. diagnosing-bugs not loaded: nothing flaked.

1. **No Drop fallback** (approved decision rule). hyper's parse-error path (`hyper-1.12.0/src/proto/h1/dispatch.rs:152-158`, `conn.rs:836-855`) writes the 4xx and then reaches `poll_shutdown` before `take_error`. The integration test confirms that end to end.
2. **How the Linux symptom shows up.** On Linux a RST does not discard data the client already received, so a lost reply shows up as the client's write failing (`BrokenPipe`), which is how `HttpTransport` fails. The hyper-error test therefore asserts that the upload completes without a reset, not only that the reply bytes arrive. My first version (which read concurrently) was green without the linger and so not load-bearing; I fixed it before relying on it.
3. **Precheck runs before auth.** An anonymous oversized upload gets 413, not 401. Either way no body is read; I chose this order because it never polls the body and is cheapest. The in-process `oneshot` harness sends no `Content-Length` header, so those tests still hit `DefaultBodyLimit` (plain-text 413 from axum). The JSON shape applies to real clients, which always send `Content-Length`.
4. **Graceful shutdown and linger (master decision 1).** `axum::serve(..).with_graceful_shutdown` waits for every open connection. A lingering connection is one whose reply is already sent, so shutdown can take at most 30 s (`LINGER.total`) longer than the last reply. Lingering connections drain in parallel, so the 30 s is the bound overall, not per connection. Usually it is ~0: our client reads the reply and closes, which is EOF for the drain. I did not add a "cut linger short on shutdown" signal. The cap satisfies the decision, and an early cut would bring back the RST for a client still uploading during a restart.
5. **Known limit (master decision 2), written in SYNC_PROTOCOL §2.** Refusals decided after the handler has started reading (invalid zstd, over quota after decompression) come after `100 Continue` and depend on the drain alone (30 s / 64 MiB).
6. **ureq 3.4.2 behaviour (found here).** A final status received during Await100 is noticed only once more bytes arrive, i.e. when the server closes (`ureq-3.4.2/src/unversioned/transport/buf.rs:143-150`: `can_use_input` requires `progress`, and Await100 consumes nothing on a non-100 status). hyper closes after refusing an unread body: `oversized_content_length_is_refused_before_100_continue` asserts the close with no `Connection: close` in the request, as ureq sends it. The https fake server in the unit test closes the same way.
7. **Thresholds.** `EXPECT_CONTINUE_MIN_BYTES` = 1 MiB and the 1 s wait (same as ureq's default) follow the plan. `MAX_INTERIM` = 16 was added after the scoped security review.
8. **80 MiB tests: normal suite (master decision 4).** In debug locally the test takes 2.65 s, almost all of it starting two servers (0.8–1.8 s each); each refusal takes 14–57 ms. No body is sent, so it is not marked heavy.
9. **Size.** The diff is about 700 changed lines, over the 500-line guide. About 60% is tests; production changes are about 250 lines across three files. I did not split it, because the parts only prove each other end to end.

## Requests to master
- Dependencies: none.
- CCRs: none. No public signatures changed (`read_response` stays `pub(crate)`; new items are private).
- Cross-path edits needed: none.
- Follow-ups:
  - Deploy-kit check (decision 3): Caddy's `reverse_proxy` handling of `Expect: 100-continue`. Does it pass `Expect` upstream, or answer `100` itself and buffer the body, and does it close the client connection after an upstream refusal of an unread body (ureq needs that, see decision 6)? Also check the compose `stop_grace_period` against the 30 s linger cap (Docker's default is 10 s, then SIGKILL).
  - Optional: cut lingering short on graceful shutdown if the deploy check finds the 30 s too long for restarts.

## Risks noticed
- **Caddy not verified** (decision 3). If Caddy answers `100 Continue` itself and streams the body, refusals of big bodies behind Caddy depend on Caddy's own close behaviour, not on ours. If Caddy keeps the client connection open after relaying a refusal without the body, ureq waits until its 120 s global timeout and then reports a connection error instead of the 401/413.
- **Linger and connection slots.** An abusive client can now hold a connection for 30 s (was 5 s) by sending at least 16 KiB every 5 s, about 3.3 KB/s. The server has no global connection limit, and a slow request body already ties up a connection for longer than this, so the class isn't new; the time and byte caps bound it.
- **Shutdown time.** Up to 30 s extra in the worst case (decision 4). This matters if the deploy kit's stop grace is shorter.
- STORAGE-FD-LOCKS is touching `sync_client/session.rs`; this step touches only `transport.rs` in that directory, so I expect no conflict.
