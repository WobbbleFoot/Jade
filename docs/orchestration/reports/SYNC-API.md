# Report SYNC-API (CCR-27) — sync contract gaps from P13.07
**Agent:** sync · **Branch:** agent/sync/SYNC-API (from agent/sync/P13.07) · **Status:** DONE (needs master: register commands, regenerate bindings, doc edits)

Owner answers applied: A-P16.01 (no built-in account; the server address is always user-entered, "Create account" targets that server), A-Q6 (UI shows only core data; counts and times come from core; no ids/usn in the UI), A-P13.02 (server storage choice; the summary is read through the existing collection API, so Postgres is unaffected)

## Summary
- **Typed reasons.** Every error the sync client returns now carries `AppError.details.reason` (module `athena_core::sync_client::reason`). The server's full-sync reason moved to `details.fullSyncReason` (was `details.reason`, which collided). The UI's message regex is gone; `classifyError` reads the reason, falls back to the error kind, and never reads the message.
- **`sync_register`, `sync_whoami`, `sync_full_sync_summary`:** core functions plus Tauri command stubs (not registered), UI wired, tests for each.
- **Server/protocol (additive, no version bump):** `MetaRequest.want_counts` (default false) and `MetaResponse.counts: Option<SanityCounts>`. The summary uses one read-only `meta` call. Schema snapshot regenerated.

## CCR block (for `docs/contracts/ipc.md`, `sync_*` table; register in `commands/mod.rs`)
| Command | Args | Returns | Notes |
|---|---|---|---|
| `sync_register` | server_url: String, username: String, password: String | `()` | Creates the account, stores tokens, signed in on success. |
| `sync_whoami` | — | `Option<SyncIdentity>` | From stored auth; never a secret. `None` = signed out. |
| `sync_full_sync_summary` | — | `FullSyncSummary` | Local vs server counts for the full-sync dialog; read-only. |

Rust signatures (stubs are in `app/src-tauri/src/commands/sync.rs`; I did not edit `mod.rs`):
```rust
pub async fn sync_register(server_url: String, username: String, password: String) -> Result<(), AppError>;
pub async fn sync_whoami() -> Result<Option<athena_core::sync_client::SyncIdentity>, AppError>;
pub async fn sync_full_sync_summary() -> Result<athena_core::sync_client::FullSyncSummary, AppError>;
```
New specta types in `athena_core::sync_client` (camelCase, re-exported):
```rust
pub struct SyncIdentity { pub server_url: String, pub username: String }
pub struct SideCounts { pub notes: u64, pub cards: u64, pub revlog: u64 }
pub struct FullSyncSummary {
    pub local: SideCounts, pub server: SideCounts,
    pub local_last_sync: Option<i64>,  // Unix ms, None = never synced
    pub local_modified: i64,           // Unix ms
    pub server_modified: i64,          // Unix ms
}
```
`AppError.details.reason` (string) is set on every sync error. Values: `serverTooOld`, `authFailed`, `network`, `conflictFullSyncRequired`, `busy`, `clockSkew`, `quota`, `registrationClosed`, `rateLimited`, `cancelled`, `invalidServerUrl`, `weakPassword`, `server`, `other`. Error `kind` values are unchanged. `details.fullSyncReason` (snake_case wire reason) is set with `conflictFullSyncRequired`.

Core API to wire the commands (the owner of the shell must supply the keychain): new trait `athena_core::sync_client::SyncAuthStore { load, save, clear }` over `StoredSyncAuth { auth: SyncAuth, username }`; `account::{sync_login, sync_register, sync_whoami}(store, ...)`, `Collection::full_sync_summary(&auth)`. `sync_login`/`sync_logout` bodies should use the same store (`logout` = `store.clear()`).

Also for master (SYNC_PROTOCOL.md §4.1, not my path): document `want_counts` in the request and `counts` in the response.

## What changed
- `crates/core/src/sync_client/reason.rs` (new), `account.rs` (new), `client.rs` (status 426, 429, 403, kinds mapped to reasons; transport errors get `network`), `session.rs` (clock skew, sanity), `mod.rs` (store trait, public entry points apply `ensure_reason`), `engine.rs` (`SyncMeta.last_sync` from `col.ls`).
- `crates/sync-types`: `want_counts`, `counts`; schema snapshot regenerated.
- `crates/sync-server/src/sync.rs`: meta computes counts only on request.
- `app/src/features/sync/`: `api.ts` (the three commands by name via `invoke`, types local until bindings land: replace the marked block), `logic.ts`, `useSync.ts` (whoami on mount, `register`, `loadSummary`), `AccountSheet.tsx` (Sign in / Create account control), `FullSyncDialog.tsx` (what each side holds; if unavailable it says so and still lets the user choose), `strings.ts` (new error kinds: clock, rate limit, registration closed, weak password), gallery fakes.

## Tests added
| Test | Proves |
|---|---|
| `register_signs_in_and_whoami_never_returns_secrets` (server e2e) | register then sync with stored tokens, whoami has no token, duplicate fails, login works |
| `typed_reasons_for_auth_weak_password_and_network` | authFailed, weakPassword (client side), network (refused connection), bad token on sync |
| `server_too_old_busy_and_full_sync_are_typed` | 426 with and without body, 409 conflict, full_sync_required |
| `full_sync_summary_shows_both_sides` | local/server counts, last-sync None then Some, server unchanged |
| vitest: classify by reason, no regex, kind fallback | no message parsing |
| vitest: whoami shows account; null skips status; create account; weak password message; summary shown; summary failure still allows choosing | UI paths |
| Updated error table tests to typed reasons | |

## Decisions and assumptions
1. Tauri command bodies stay stubs (like the other `sync_*` ones): wiring needs the P09.02 collection helper and an OS-keychain store, neither exists; the core API above is what they call. New commands are not registered (`mod.rs` is master's).
2. The server calls the account name "email"; the client sends the username there unchanged.
3. Server "last sync" time is not tracked, so the dialog shows the server's last-changed time.
4. Reading counts costs a few `COUNT(*)` queries on the server, only when asked.
5. Reasons from the server's `426` response work with or without a JSON body.

## Risks
- `details.reason` no longer holds the wire full-sync reason: anything outside core that read it (none found in the repo) must use `fullSyncReason`.
- The Tauri crate was only checked through the gate; its stubs compile against the new types behind the `specta` feature.

## Gates
See the result line below.

Result: GATES quick: PASS G0 G1 G8 (rust 776, vitest 431). An earlier G1 run failed only on a full disk (ENOSPC) and was rerun.
