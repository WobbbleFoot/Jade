# Jade plugins

> **Not in v1.** Plugins are built but switched off in the v1 app (`features.plugins = false`; owner, A-V1-NO-SYNC-PLUGINS, 2026-12-04). The custom scheduling script is separate and stays in v1 (A-V1-HIDE-SCOPE). See `docs/FUTURE_FEATURES.md`.

Status: sandbox core (P14.01a) + install, approval, settings tab, hook points (P14.01b).
Command registration and UI call sites are pending (see the P14.01b report).

## 1. Model
A plugin is a `.jadeplugin` zip: `manifest.json` plus JS/CSS/image files. It runs in its own
`<iframe sandbox="allow-scripts">` (opaque origin, no `allow-same-origin`) loaded from
`jade-plugin://localhost/<id>/__frame.html` (`http://jade-plugin.frame.localhost/...` on WebView2).
It has **no** Tauri/IPC access, **no** network, **no** filesystem. Its only channel is a versioned
`postMessage` protocol to the host, which checks every call against the permissions the user
approved. Same principles as ADR-0006.

### Why a frame cannot call app commands (corrected 2026-11-30, SEC-S01a)
The sandbox and the CSP stop exfiltration and script injection. They are **not** the barrier to
Tauri IPC, and neither is the missing `remote` capability on its own: Tauri counts a URL of a
custom protocol the app registered as local to the app, and gives it the hosting window's
commands. What keeps a frame from IPC is, per platform:
- **Windows:** (1) the frame is served from `http://jade-plugin.frame.localhost/`, a host Tauri
  does not count as local (its host minus `.localhost` is not a registered protocol), so Tauri's
  access control refuses every command and no capability has a `remote` entry; wry still routes
  the host to our handler. This is **expected to hold**; it is pinned by unit tests on Tauri's and
  wry's rules, and is proven on a real WebView2 only once the Windows proof of SEC-S01b has run.
  (2) Keeping the invoke key out of sub-frames on Windows too is the second layer, planned in
  SEC-S01b.
- **macOS and Linux: one barrier.** Tauri counts the plugin scheme as local, so its access
  control does not refuse the frame. The only thing between a frame and the commands is that the
  engine injects Tauri's script, which holds the invoke key, into the top frame only, so a frame
  has no key.
- **Every platform:** the app windows refuse a navigation to anything but the app's own origin
  (`shell/navigation.rs`), so no document of a plugin is ever the window's own page. On macOS and
  Linux the engine's navigation hook also reports sub-frame loads, so the two frame documents the
  app embeds (the card frame and a plugin's `__frame.html`) are the only other URLs it lets
  through there. Those two do nothing as a top-level page: a plugin's frame document loads only
  the host's SDK, and the SDK adds the plugin's entry script only inside a frame.
- **Only the frame host is served.** On Windows and Android the protocols answer only on the frame
  host; the old `<scheme>.localhost` host gets a 404 for everything.

## 2. Manifest
```json
{ "id": "com.example.hello", "name": "Hello", "version": "1.0.0", "apiVersion": 1,
  "description": "", "author": "", "permissions": ["search:read", "tags:write"],
  "entry": "dist/main.js" }
```
Unknown fields and unknown permissions are rejected. `id`: 3-64 of `[a-z0-9._-]`. Paths: components
of `[A-Za-z0-9._-]`, no leading `.`, no `__` prefix (reserved for host-generated files).

## 3. Permissions (user must approve; high risk flagged in the prompt)
| Permission | Grants |
|---|---|
| `search:read` | `search.notes`, `search.cards` (ids only) |
| `cards:read` / `notes:read` | `card.get` / `note.get` |
| `tags:write` | `note.addTags`, `note.removeTags` |
| `notes:write` (high risk) | `note.setField` |
| `reviewer:hooks` | `reviewer.didShowQuestion/didShowAnswer/willAnswer` |
| `editor:toolbar` / `decklist:menu` | toolbar buttons / deck menu items (+ click hooks) |
| `cardframe:css` / `cardframe:js` (high risk) | inject CSS / JS into the card frame (inside the card sandbox, never the app) |

No network or filesystem permission exists in API v1.

## 4. API
Plugin side (`window.jade`, frozen): `jade.call(method, params) -> Promise`,
`jade.on(hook, fn)`. Mutations run through the normal ops (`col.transact`), so they are
undoable and emit `OpChanges`. Hooks time out after 2 s; a hook that errors, times out, floods
(> 50 calls/s) or sends malformed messages 3 times is disabled with a notice (crash isolation).

## 5. Lifecycle
Code: `app/src-tauri/src/protocols/plugin_store.rs` (pure, tested), adapters in `plugin_commands.rs`
(`plugins_list/inspect/install/approve/set_enabled/uninstall`), UI in `app/src/features/plugins/`.

1. **Inspect** (`plugins_inspect`): reads the file chosen in the user's own file dialog (`.jadeplugin`,
   max 25 MiB), validates it, writes nothing, returns the prompt data (permissions, which are new, which
   are high risk, installed version).
2. **Prompt**: the user sees every permission in plain language (high risk flagged). Cancel installs nothing.
3. **Install** (`plugins_install`): refuses unless the approved list covers every declared permission.
   Extraction enforces per-entry and total byte caps *while decompressing* (declared sizes can lie), into
   `.staging-<id>` and then renames to `<app data>/plugins/<id>/`. An install stamp (`.install`) is written
   (hidden names cannot be packaged or served).
4. **State** lives in the *profile* folder (`plugins.json`): `{enabled, approved, stamp}` per plugin. Files are
   shared, approvals are not. A plugin runs only if enabled AND its approval covers every declared permission
   AND the stamp matches the files on disk. Uninstalling then reinstalling gives a new stamp, so a stale
   approval in another profile never carries over to a different package with the same id.
5. **Update**: same flow; the prompt shows new permissions separately. If the declared permissions are not all
   approved (e.g. files changed on disk), the plugin does not run until the user approves again.
6. **Uninstall**: deletes the folder and this profile's entry (UI confirms first).

## 5a. Running plugins and hook points
`PluginRuntime` (features/plugins) starts one sandbox per running plugin and registers it with the
`pluginHost` (`app/src/plugins/host.ts`). UI owners call these small functions (all exported from host.ts):

| Where | Call | Notes |
|---|---|---|
| Reviewer | `reviewerDidShowQuestion(cardId)`, `reviewerDidShowAnswer(cardId)` | fire and forget; ids only |
| Reviewer | `reviewerWillAnswer(cardId, ease)` | observe-only: cannot veto or change the grade (A-P11.04); do not await |
| Editor | `editorToolbarButtons()`, `editorToolbarClick(button, noteId)` | host renders `{label}` itself |
| Deck list | `deckListMenuItems()`, `deckListMenuClick(item, deckId)` | host renders `{label}` itself |
| Card frame | `cardFrameInjections()` -> `{css[], js[]}` | applied only inside the card sandbox |
| Any UI | `subscribeToPlugins` / `pluginsVersion` | re-render when contributions change |

Handlers (`handlers.ts`) call the existing commands (`searchNotes`, `statsCard`, `notesGet`, `notesUpdate`,
`browserAddTags`, `browserRemoveTags`), so mutations are normal undoable ops. There is no method that answers,
buries or suspends a card. All ids must be positive safe integers (A-Q6); strings and lists are size-capped.

## 6. Threat model (each row has a test; see the P14.01 report)
| Threat | Mitigation |
|---|---|
| Plugin calls Tauri IPC / plugins | Windows: a frame host Tauri refuses (expected to hold, see §1); macOS/Linux: engine top-frame-only injection, one barrier (§1); navigation guard; SDK exposes only `jade`; method-name charset + allowlist. The sandbox and the CSP (no `ipc:`) are not the barrier |
| Plugin phones home / exfiltrates | CSP `connect-src 'none'`, `default-src 'none'`, no `frame-src` |
| Plugin eval / inline script | `script-src` limited to the plugin scheme, no `unsafe-inline/eval` |
| Mutation without permission | `PluginSession` denies before the handler runs |
| Hook registered without permission | ignored |
| Path traversal via protocol (incl. `%2e%2e`, `%5c`, WebView2 host form) | id + path charset validation after decode, canonicalise inside plugin folder, symlinks refused |
| Zip-slip / symlink / duplicate-case entries | `PackageLimits::check` (names, symlinks, duplicates) |
| Zip bomb | file count, per-file, total, ratio limits; extractor caps bytes actually read (P14.01b) |
| Manifest injection into the frame document | charset-restricted id/entry only interpolated |
| Message spoofing from another frame | host accepts only `event.source === this iframe` |
| Memory/CPU abuse via messages | 256 KiB message cap, rate limit, hook timeout, strikes |
| Hostile plugin changes the UI to phish | UI contributions are validated `{id,label}` data (<= 8 items, 40 chars, no control chars) rendered by the host |
| Plugin reads another plugin's bundle | accepted: bundles are not secret; user data is never served over the protocol |
| Install without approval / with partial approval | `install_requires_every_permission_to_be_approved` (nothing written), prompt test "nothing is installed until the user allows" |
| Update silently adds a permission | `update_that_adds_a_permission_reprompts_and_does_not_run`, `manifest_changed_on_disk_without_approval_does_not_run`, UI "update re-prompts" |
| Approval in one profile leaks to another / to a reinstalled plugin | `enable_state_is_per_profile`, `stale_approval_does_not_apply_to_a_reinstalled_plugin` |
| Corrupt state file grants access | `corrupt_state_means_nothing_runs` |
| Zip-slip entries at extraction (`../`, absolute, `..\`, drive letters, `%2f`, hidden, reserved `__`) | `zip_slip_entries_write_nothing`, `zip_slip_does_not_escape_even_when_extracting` |
| Symlink entry / symlinked plugin folder | `symlink_entries_are_rejected`, `a_symlinked_plugin_folder_is_never_written_through` |
| Zip bomb (ratio, per-file, total, count) | `highly_compressible_bomb_is_rejected_by_ratio`, `oversized_and_too_many_files_are_rejected`, `total_size_cap_is_enforced_across_entries` |
| Zip bomb with a lying declared size | `declared_size_that_lies_is_caught_while_reading`, `read_capped_stops_an_endless_stream` |
| Plugin supplies hostile params / out-of-range ids | handlers.test.ts "rejects ids outside the safe range", tag/ui/size validation tests |
| Plugin grades or changes the answer | "no method that can grade, bury or suspend", "willAnswer is observe-only" |
| Plugin spoofs a click or keeps contributions after removal | host.test.ts "a click is delivered only for an item the plugin really contributed", "removes them on unregister" |
| Plugin sandbox starts without approval | PluginRuntime tests: only `running` plugins get a frame, `sandbox="allow-scripts"` |

Residual risk: `cardframe:js` runs plugin script beside card content in the card sandbox, so it
can read card content (not IPC). It is high risk and requires explicit approval.
