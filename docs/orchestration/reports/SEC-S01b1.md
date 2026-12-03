# Report SEC-S01b1 — Top-frame-only command bootstrap (F-01 round b, first half)
**Agent:** platform · **Branch:** agent/platform/SEC-S01b1 · **Head:** see final commit · **Base:** main@de3a45b6
**Status:** DONE

## Summary
- New `app/src-tauri/src/shell/ipc_bootstrap.js`: Tauri 2.12.7's own `scripts/ipc-protocol.js` with `scripts/process-ipc-message-fn.js` inlined where Tauri inlines it, byte for byte, inside one top-frame guard, upstream Apache-2.0/MIT notice kept. Slots: `__INVOKE_KEY__` (filled by Tauri), OS name and channel-fetch command (filled by us).
- New `shell/ipc_bootstrap.rs`: `pub(crate) fn script()` fills our two slots; `lib.rs` `shell_builder` installs it with `.invoke_system(shell::ipc_bootstrap::script())`, so every build path that registers the navigation guard and protocols also installs the bootstrap.
- Result: a card or plugin frame never gets `__TAURI_INTERNALS__.postMessage` or the invoke key. Frames now face two barriers on every OS; the real-WebView2 proof follows in SEC-S01b2 (not claimed here).
- Wording in my paths updated from "expected to hold until SEC-S01b" to "two barriers on every OS; the real-WebView2 proof follows in SEC-S01b2": `protocols/csp.rs`, `protocols/plugin.rs`, `shell/capability_lock.rs`, `shell/frame_ipc.rs` (module doc and the comment in `frame_origins_refuse_every_command`), `app/src/platform/protocols.ts`.
- F-21 was closed in round a (SEC-S01a): `protocols::csp::tests::csp_lists_only_the_url_form_this_target_serves` (green in this branch's run).
- Red-green-red: commit c7f0e45a ("red on purpose") had the unguarded copy and no wiring; 2 Rust + 2 vitest cases red. Fix commit a73ed6b8 green. Revert-red re-run by regenerating the unguarded copy: the two frame cases red again, guard restored.
- Quick gates: PASS (`GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`, rust 267, vitest 421); first run failed G0 on one eslint rule in the new test, fixed.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `shell::ipc_bootstrap::tests::the_shell_installs_the_top_frame_bootstrap` | Structural: `shell_builder` calls `.invoke_system(shell::ipc_bootstrap::script())` and `run()` goes through `shell_builder` (a mock app does not expose its init script) | ADR-0006 |
| `…::the_bootstrap_carries_one_key_slot_and_no_open_placeholders` | Exactly one key slot, left for Tauri; no `__JADE_`/`__TEMPLATE_`/`__RAW_` token left after `script()`; OS name and channel command filled as Tauri fills them | ARCHITECTURE security |
| `…::the_bootstrap_body_is_tauris_own` | Drift pin: the file is a comment-only header + guard + the vendored `ipc-protocol.js` rendered with the vendored `process-ipc-message-fn.js`, unchanged. A Tauri update that changes either script fails here | ADR-0006 |
| `…::the_channel_command_is_tauris` | Our copy of the crate-private `FETCH_CHANNEL_DATA_COMMAND` equals the vendored `src/ipc/channel.rs` | — |
| `app/src/platform/ipc-bootstrap.test.ts` (4 cases, node:vm) | Top level: `postMessage` defined, the key is sent on the fetch path and on the message-transport fallback. In a frame: no `postMessage`, the key in no reachable string (function sources included), nothing sent by either transport | ADR-0006 |

Red evidence (commit c7f0e45a):
- Rust: `the_shell_installs_the_top_frame_bootstrap ... FAILED`, `the_bootstrap_body_is_tauris_own ... FAILED` (`test result: FAILED. 2 passed; 2 failed`).
- vitest: `× defines no postMessage and leaves the key nowhere` (`expected true to be false`), `× sends nothing by either transport` (`expected [ { …(2) } ] to deeply equal []`).
Revert-red (guard removed after the fix, then restored): the same two vitest lines and messages; restored → `Tests 4 passed (4)`.

## Decisions & assumptions
Owner answers applied: "all" row (no product-name literal, Co-Authored-By trailer, plan-first), A-SHIP-FAST (quick gate only; WebView2 proof left to SEC-S01b2/CI), A-FIXTURE-SCAN (no fixture folders added).
Skills loaded: red-green-proof, tauri-ipc. The other skills on the SKILLS line (tauri-v2, tauri-calling-rust, tauri-capabilities, tauri-permissions, tauri-runtime-authority, tauri-csp, security-audit, tdd) were not loaded: the work was one script plus tests, read directly against the vendored Tauri source.
1. Guard is `if (window.top === window) { … }` around the whole upstream body. `window.top` is unforgeable and the bootstrap runs before page script.
2. Our slot names are `__JADE_OS_NAME__` and `__JADE_FETCH_CHANNEL_DATA_COMMAND__`; values are JSON string literals (`serde_json::Value::to_string`, infallible), as Tauri's template renders them.
3. `FETCH_CHANNEL_DATA_COMMAND` is crate-private in tauri, so it is copied and pinned by a test rather than imported.
4. `frame_ipc::vendored` became `pub(crate)` (still test-only module) so the new tests reuse it.
5. The vitest fills the slots itself (it cannot call Rust); the Rust test pins the slot set, so the two cannot drift silently.
6. `lib.rs` was edited (shell_builder, 2 lines + doc) as the approved plan grants.
7. No local WebKitGTK run of the bootstrap was done in b1 (no evidence to report).

## Requests to master
- Dependencies: none. CCRs: none.
- Cross-path wording still saying "expected to hold until SEC-S01b" / "one barrier" (not my paths, untouched): `docs/PLUGINS.md` lines 22-26 and 107; `app/src/card-frame/no-ipc.test.ts` lines 4-5; check `tools/smoke` for the same phrase. Suggested text: "two barriers on every OS (frame origins refused by Tauri's access control on Windows / top-frame-only injection on macOS and Linux, plus the top-frame-only command bootstrap); the real-WebView2 proof follows in SEC-S01b2".
- Follow-up: SEC-S01b2 (Windows harness, the two `#[cfg(windows)]` tests) builds on this branch.

## Risks noticed
- A Tauri bump fails `the_bootstrap_body_is_tauris_own` until `ipc_bootstrap.js` is re-rendered from the new vendored scripts (intended). Re-render recipe: replace `__RAW_process_ipc_message_fn__` with the file content, `__TEMPLATE_invoke_key__` with `__INVOKE_KEY__`, the other two `__TEMPLATE_*__` with our `__JADE_*__` names, wrap in the guard.
- If a plugin ever calls `append_invoke_initialization_script`, it would append to our script; none does today.

## Gate output
Run 1 (on a73ed6b8): `GATES quick: PASS G1 G8 · SKIP — · FAIL G0 (757s)`. G0 eslint: `no-confusing-void-expression` in `ipc-bootstrap.test.ts:80` (a `vi.waitFor` arrow). Fixed in e0c4bad6 (braces, prettier).
Run 2 (on e0c4bad6):
```
G0 PASS — rust app rename (195s)
G1 PASS — rust 267 vitest 421 (177s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (232s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (604s)
```
