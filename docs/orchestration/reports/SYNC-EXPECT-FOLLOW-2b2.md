# Report SYNC-EXPECT-FOLLOW-2b2 — drain budget for lingering closes
**Agent:** sync · **Branch:** agent/sync/SYNC-EXPECT-FOLLOW-2b2 · **Commit A (red):** ae8bd543 · **Head:** see final message · **Base:** 6e255eb2 (origin/main has moved on to 8fc40daf; no overlap with these files expected)
**Status:** DONE

## Summary
- `crates/sync-server/src/linger.rs`: `DrainBudget` (std `Mutex<{total, per_ip: HashMap<IpAddr, usize>}>`, never held across `.await`), `DrainTicket` (Drop frees the place and removes an address at 0), `DrainKey {Client(IpAddr), TrustedProxy}`, `exempt_peers(&Config)`, `drain_key(&[Cidr], IpAddr)`. Constants `DRAINS_PER_IP = 8`, `DRAINS_TOTAL = 256`.
- `Lingering::poll_shutdown`: FIN first (reply complete), then `try_start`; over budget it closes at once without draining (debug log, no addresses or content). The drain loop moved unchanged into `poll_drain`; `Phase {Open, Draining, Closed}` replaces `Option<Drain>`.
- Keys: the TCP peer in the canonical per-IP form (`app::canonical`, now `pub(crate)`: mapped IPv4 to IPv4, IPv6 to its /64). Trusted-proxy rule: with `TRUST_PROXY` on and the peer inside `TRUSTED_PROXIES`, the connection counts toward the total only (the forwarded address is per request; the drain starts after the last request, so it cannot be split by client).
- `app::serve` builds `LingerListener::new(listener, &config, DrainBudget::new(8, 256))`.
- Docs: SYNC_PROTOCOL §2 lingering-close paragraph; self-hosting.md "Proxy trust and per-IP limits" (granted in the approved plan). deploy/.env.example not touched (owner-only; no new variable anyway — constants, not env).

## Tests added (all in `linger::tests`)
| Test | What it proves |
|---|---|
| `one_address_runs_at_most_its_per_ip_drains` | 8 per address, the 9th refused, another address unaffected |
| `the_server_runs_at_most_its_total_drains` | 256 in all, client and proxy refused past it, freed on drop |
| `an_ended_drain_frees_its_place` | ticket drop frees the place; no entry kept for an idle address |
| `a_refused_drain_takes_no_place` | a refusal changes no count |
| `a_trusted_proxy_counts_toward_the_total_only` | proxy key skips the per-IP cap, hits the total |
| `only_a_trusted_proxy_is_exempt_from_the_per_ip_limit` | inside CIDR + TRUST_PROXY on → proxy (mapped IPv6 too); outside or off → client |
| `drain_keys_use_the_canonical_client_address` | mapped IPv4 canonical; one IPv6 /64 is one key |
| `a_close_over_budget_ends_at_once_without_draining` | real TCP, paused time: over-budget shutdown takes 0 s and the client still reads the full reply |
| `a_drain_holds_its_place_until_the_client_closes` | real TCP: place held while draining, freed at client EOF, reused |

## Red / green / revert
- Commit A ae8bd543 (stubs): `cargo nextest run -p jade-sync-server --lib linger` → 15 run, 6 passed, **9 failed** (exactly the 9 new tests; all assertion failures, e.g. `left: 5s right: 0ns` "an over-budget close drained", `left: Client(172.18.0.2) right: TrustedProxy`). The 6 existing linger tests pass on A.
- Head: 15 run, **15 passed**.
- Revert check: removing the per-IP refusal in `try_start` → 4 failed (`one_address_runs_at_most_its_per_ip_drains`, `an_ended_drain_frees_its_place`, `a_refused_drain_takes_no_place`, `a_close_over_budget_ends_at_once_without_draining`); restored.

## Surprise (logged)
- My first commit A stub called `self.lock()` twice in one statement; the temporaries live to the statement end, so the std Mutex deadlocked and the red run hung instead of failing. Found before hand-off, amended commit A (never pushed) to a non-locking stub; the red run above is from the amended A.
- The earlier hand-back happened before any commit (early stop while clippy was compiling under load); this dispatch finished it.

## Diff
6e255eb2..head: 4 files, +444 / -48 (linger.rs most of it, ~300 of that tests).

## Gates
See final message (check-fast, quick gate).

## Follow-ups
- DRAIN-BUDGET-METRIC (small): a `jade_linger_refused_total` counter / `jade_linger_active` gauge, so operators can see the budget bite. Not in the approved plan; not done.
- Known limit (documented): behind a proxy without `TRUST_PROXY`, all clients share one address's 8 drains.

## Round 1 (SYNC-EXPECT-FOLLOW-2b2-r1, 2026-12-03)
**Branch:** agent/sync/SYNC-EXPECT-FOLLOW-2b2-r1 from 74dfe8d4 · **Red:** 194da021 · **Head:** see final message · **Status:** DONE

Review findings (helper, LOG 2026-12-03) and what was done:
1. **Default deploy known limit** (docs only, behaviour unchanged): SYNC_PROTOCOL §2 lingering-close paragraph and self-hosting.md "Proxy trust and per-IP limits": `TRUST_PROXY=true` in the compose file means no per-client drain cap behind Caddy; one client can hold all 256 drains for up to 30 s each, and other users' early `401`/`413`/`409` are lost meanwhile. Points to DRAIN-PROXY-CLIENT-KEY (risk R43).
2. **The bound**: 32 IPv4 addresses (or 32 IPv6 /64s) fill the 256 places and turn lingering off for everyone for up to 30 s; one NAT/CGNAT address shares 8 drains. In §2 and self-hosting.md.
3. **Stale notes**: the Windows known limit (§2 "No `Expect` on Windows") and the after-`100 Continue` known limit now say "or when the drain budget is full". §2 notes that the §5 admission refusals (`409` with `Retry-After: 30`, and `503` with `Retry-After: 5`) go out before the body is read and can be lost while the budget is full, `Retry-After` with them. I added the `503` because it is sent the same way.
4. **`try_start` leak** (linger.rs): it read the count through `entry(ip).or_insert(0)` before the limit check, so with `per_ip == 0` every refused address left an entry behind. Now it reads with `get` and inserts only on success. Proven by test (below).
5. **Tests**: `a_drain_holds_its_place_until_the_client_closes` now asserts that paused time never moved. New guard `dropping_a_connection_mid_drain_frees_its_place`.
6. **Cleanup**: new private module `crates/sync-server/src/peer.rs` with `canonical` (moved from app.rs) and `is_trusted_proxy(&Config, IpAddr)`. `app::raw_client_ip` and `linger::drain_key(&Config, IpAddr)` both use it; `exempt_peers` is gone and `LingerListener` keeps one `Config` clone, made at start. linger.rs no longer imports from app. The lock-poison difference is named in `DrainBudget::lock`: the limiter fails closed, and the budget recovers because refusing would only stop lingering and a ticket's Drop must still free its place.

### Red / green / revert (round 1)
| Test | Kind | Evidence |
|---|---|---|
| `a_refusal_by_the_per_ip_cap_tracks_no_address` | behavioural, red first | on 194da021: `left: 100 right: 0` "refused addresses kept"; green at head; reverting the fix makes it red again with the same failure |
| `a_drain_holds_its_place_until_the_client_closes` (tightened) | behavioural | the mutation "EOF returns Pending" (the drain then ends only when its window does) → `left: 5s right: 0ns`; before this round the test passed under that mutation, because `running()` reaches 0 after the window |
| `dropping_a_connection_mid_drain_frees_its_place` | **guard** (green on arrival) | the mutation "`DrainTicket::drop` returns at once" → `left: 1 right: 0` at the `running() == 0` assert after `drop(server)` |
All mutations were undone with a file copy, and the restored file matches the fixed file.

Full suite at head: `cargo nextest run -p jade-sync-server` → 162 run, 162 passed.

### Assumptions (logged)
- Behind Caddy, a refusal lost on the upstream connection is assumed to show up as a connection error or a proxy error at the client. Caddy's behaviour is not tested here, so the docs say "connection or proxy error" and don't name a status code.
- The listener keeps a `Config` clone rather than a separate proxy-trust struct. That gives one rule in one place, and the cost is a single clone at start.
