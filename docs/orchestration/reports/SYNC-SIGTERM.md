# Report SYNC-SIGTERM
**Agent:** sync · **Branch:** agent/sync/SYNC-SIGTERM (cut from origin/main @ ccd773c8) · **Status:** DONE

Owner answers applied: the "all" row, A-SHIP-FAST (quick gate only; full suites run in CI after merge).
Skills loaded this session: red-green-proof, tdd. The brief also listed m07-concurrency, m13-domain-error and senior-backend, which were not reloaded in the build session (logged as a deviation).

## Summary
- Bug (Proven): `main.rs` listened for `ctrl_c` only, so SIGTERM (`docker stop`, systemd) killed the server at once and cut off requests in flight. The revert run shows the old binary exiting by signal 15.
- Fix: `shutdown_signal()` registers SIGTERM and SIGINT with `tokio::signal::unix` when it is called, before bind, and selects whichever arrives first. Non-Unix uses `ctrl_c`. If a handler cannot be registered, it logs `error!` and stays pending. Before this, a failed `ctrl_c` (`let _ =`) shut the server down as soon as it started.
- Logs: the "listening" line now names the real bound address (`local_addr`, so `:0` shows the real port; the field is still `bind_addr`). The server logs "shutdown signal received, finishing in-flight requests" with a `signal` field, and logs "shutdown complete" before exit 0.
- Deploy kit:
  - Dockerfile: `STOPSIGNAL SIGTERM`.
  - Compose: `stop_grace_period: 40s` on `server` and `caddy`.
  - Caddyfile: a global `{ grace_period 30s }` block.
- Docs: a new "Stopping and restarting" subsection in `docs/self-hosting.md`, and one sentence in SYNC_PROTOCOL §2 (lingering-close bullet).
- No new dependency, no contract or manifest change.

## Tests (red, green, revert-red)
New `crates/sync-server/tests/it/shutdown.rs` (Unix only, behavioural, spawns the real binary).
- `sigterm_finishes_in_flight_request_then_exits_cleanly` and `sigint_…`, steps:
  1. Start the binary with `BIND_ADDR=127.0.0.1:0` and read the port from the listening log.
  2. Send POST register with `Expect: 100-continue`. The `100` reply is the sync point that shows the request is in flight.
  3. Send half the body, then `kill -TERM`/`-INT`.
  4. Wait for the "shutdown signal received" log line (second sync point), then send the rest of the body.
  5. Assert the real `400` reply, the "shutdown complete" log line and exit code 0 within 30 s.
  - The test uses no sleeps. The bad email gives a cheap 400 after the full body is read, without argon2 in the debug build.
- `deploy_kit::stop_grace_periods_cover_the_drain` is a static check of STOPSIGNAL, both grace periods and the Caddy global block.

Red on the base code: all 3 failed. The two shutdown tests failed first at `assertion left != right failed: the log must name the bound port (left: 0)`, and deploy_kit failed at `assertion failed: read("Dockerfile").contains("STOPSIGNAL SIGTERM")`. With only the log fix applied, both shutdown tests failed at `no log line containing "shutdown signal received"`.

Green: 2/2 shutdown and 10/10 deploy_kit.

Revert-red: I put main back to `ctrl_c()`-only shutdown and kept the new log lines. Result:
```
no log line containing "shutdown signal received" (channel is empty and sending half is closed, exit: Some(ExitStatus(unix_wait_status(15)))); the server logged:
test result: FAILED. 0 passed; 1 failed
```
SIGINT stayed green in the revert. The old ctrl_c path handled SIGINT once polled, so that test guards against regressions rather than revealing the bug. After the fix was restored, both tests passed.

## Gates
```
cargo fmt --check, cargo clippy -p jade-sync-server --all-targets -D warnings: clean
G0 PASS — rust rename (115s)
G1 PASS — rust 1713 (scans: in the nextest run) (171s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (287s)
```

## Requests
- ACME-EMAIL (for the master to queue): compose passes `ACME_EMAIL` to Caddy and `.env.example` names it, but the Caddyfile never reads it. Its comment says the email is in "the global options of your setup". The new global block is where `email {$ACME_EMAIL}` would go. That needs a decision on an empty value, because Caddy rejects `email` with an empty argument.
- DEPLOY-EXPECT stays a separate step (agreed): the Caddyfile `expect_continue_timeout` was left out here.

## Notes
- Decisions:
  - A second signal does not force an exit (agreed). `docker stop` still kills the server after the 40 s grace period.
  - The listening log keeps the field name `bind_addr`, so log parsers do not change.
- Assumption (Inferred, not run, because there is no Docker daemon here): on `compose down`, Caddy stops before the server because it depends on it, so its 30 s drain finishes before the server gets SIGTERM.
- The self-hosting text says an interrupted sync changes neither side. This rests on SYNC_PROTOCOL's rule that nothing is committed before `finish`, which the reliability suites test.

## Files
crates/sync-server/src/main.rs, crates/sync-server/tests/it/shutdown.rs (new), crates/sync-server/tests/it/main.rs, crates/sync-server/tests/it/deploy_kit.rs, deploy/Dockerfile, deploy/docker-compose.yml, deploy/Caddyfile, docs/self-hosting.md, docs/SYNC_PROTOCOL.md, docs/orchestration/notes/sync.md, docs/orchestration/reports/SYNC-SIGTERM.md

---

# Round 1 (SYNC-SIGTERM-r1)
**Branch:** agent/sync/SYNC-SIGTERM-r1 (cut from agent/sync/SYNC-SIGTERM @ 95756b4f) · **Status:** DONE
Skills loaded: tdd, m07-concurrency. Review verdict: code sound, docs over-promised. The findings were the plan.

## Summary r1
- MUST 1 (docs say what really happens). Rewrote `docs/self-hosting.md` "Stopping and restarting", the compose comments (server and caddy), the `deploy/Dockerfile` STOPSIGNAL comment, the Caddyfile global-block comment, the `deploy_kit` doc comment and the SYNC_PROTOCOL §2 sentence:
  - (a) Only the HTTP request in flight completes. A sync is several requests, so a sync spanning the stop is cut off, changes neither side (nothing commits before `finish`) and the client retries it.
  - (b) A request needing more than Caddy's 30 s grace period (a large full upload on a slow link) is cut off at 30 s. "A slow upload completes instead of failing" is gone.
  - (c) `docker compose stop`/`down` stop caddy first (depends_on). Caddy lets each proxied request finish for up to 30 s, then the server gets SIGTERM with no proxied clients left. "Caddy must keep proxying while it drains" and "drains the same way" are gone. The 40 s server grace period is now explained by the server being stopped on its own (`docker compose stop server`, systemd, `docker run`), where the lingering close can take 30 s.
- SHOULD 2: `packaging/sync-server/Dockerfile` gains `STOPSIGNAL SIGTERM` with a comment (40 s advice, request-not-sync wording). `stop_grace_periods_cover_the_drain` now checks it (red first: "packaging/sync-server/Dockerfile needs STOPSIGNAL SIGTERM too").
- SHOULD 3: the Caddyfile comment tells operators to add `email you@example.com` inside the existing global block, never a second block (Caddy allows one global block and it must come first). The site block's comment points there too. The real ACME fix stays with DEPLOY-ACME-EMAIL.
- NIT compose parsing: new `compose_service(compose, name)` in `deploy_kit.rs` finds the line `\n  name:\n` and takes the following blank or 4-space-indented lines. New test `compose_service_matches_the_top_level_service_not_a_depends_on_key` uses a fixture with caddy (depends_on → server:) before server, a blank line inside the server block and a `  # comment` between services, plus a nested-only case that must return `None`.
- NIT Windows: narrowed the `shutdown_signal` doc comment. Eager registration is claimed for Unix only; on Windows only Ctrl-C is handled and `tokio::signal::ctrl_c` registers on first poll, once `serve` runs. I did not switch to `tokio::signal::windows::ctrl_c()` (eager) because I cannot compile or run a Windows target here, and untested platform code is worse than an exact comment.
- NIT test helper: `finishes_in_flight_request_then_exits_cleanly(signal)` derives the expected log value as `format!("SIG{signal}")`.

## Tests r1
- Red: `stop_grace_periods_cover_the_drain` failed on the packaging Dockerfile before the STOPSIGNAL line was added. Green after.
- Revert-red for the compose helper: I put the old `split("  server:").nth(1)` + `split("\n\n")` logic back into `compose_service` temporarily. The new test failed with `left: "\n        condition: service_healthy"`, `right: "    image: x\n\n    restart: always\n"` (it matched caddy's depends_on key). Restored, green.
- `cargo nextest run -p jade-sync-server --test it -E 'test(/deploy_kit|shutdown/)'`: 13 passed.
- `cargo fmt --check` and `cargo clippy -p jade-sync-server --all-targets -D warnings`: clean.

## Gates r1
On 457a41cc (all nine changed files):
```
G0 PASS — rust rename (178s)
G1 PASS — rust 1714 (scans: in the nextest run) (305s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (4s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (487s)
```
A one-word fix to `docs/self-hosting.md` followed during that run ("the client retries the sync", not "retries it", in commit 2). Re-gated on that file alone:
```
G0 PASS — rename (3s)
G1 PASS — rust 135 (scans: skipped (GATES_SCANS unset)) (17s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (4s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (24s)
```

## Notes r1
- Assumption (Inferred, not run, no Docker daemon here): `docker compose stop` and `down` stop dependents first, so caddy is stopped before the server. The docs say this for `stop` and `down` only; I did not claim an order for `restart`.
- Assumption (Inferred from Caddy docs, not run): a second `{ }` global block is a Caddyfile error because the global block must be first, hence "do not add a second block".
- NOT in this round, as briefed: the server-side drain deadline (SYNC-DRAIN-DEADLINE, the master queues it).
- No new dependency, no contract or manifest change.

## Files r1
crates/sync-server/src/main.rs, crates/sync-server/tests/it/deploy_kit.rs, crates/sync-server/tests/it/shutdown.rs, deploy/Caddyfile, deploy/Dockerfile, deploy/docker-compose.yml, docs/SYNC_PROTOCOL.md, docs/self-hosting.md, packaging/sync-server/Dockerfile, docs/orchestration/notes/sync.md, docs/orchestration/reports/SYNC-SIGTERM.md
