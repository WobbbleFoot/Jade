# Athena plugins

Status: design + sandbox core (P14.01a). Install/UI/hook wiring is P14.01b.

## 1. Model
A plugin is a `.athenaplugin` zip: `manifest.json` plus JS/CSS/image files. It runs in its own
`<iframe sandbox="allow-scripts">` (opaque origin, no `allow-same-origin`) loaded from
`athena-plugin://localhost/<id>/__frame.html` (`http://athena-plugin.localhost/...` on WebView2).
It has **no** Tauri/IPC access, **no** network, **no** filesystem. Its only channel is a versioned
`postMessage` protocol to the host, which checks every call against the permissions the user
approved. Same principles as ADR-0006.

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
Plugin side (`window.athena`, frozen): `athena.call(method, params) -> Promise`,
`athena.on(hook, fn)`. Mutations run through the normal ops (`col.transact`), so they are
undoable and emit `OpChanges`. Hooks time out after 2 s; a hook that errors, times out, floods
(> 50 calls/s) or sends malformed messages 3 times is disabled with a notice (crash isolation).

## 5. Lifecycle
Install from file (validate manifest + zip limits, extract to `<app data>/plugins/<id>/`, show the
permission prompt) -> enable/disable (state in app config) -> uninstall (delete folder). Updates
re-prompt if permissions grow.

## 6. Threat model (each row has a test; see the P14.01 report)
| Threat | Mitigation |
|---|---|
| Plugin calls Tauri IPC / plugins | sandbox without same-origin; CSP has no `ipc:`; SDK exposes only `athena`; method-name charset + allowlist |
| Plugin phones home / exfiltrates | CSP `connect-src 'none'`, `default-src 'none'`, no `frame-src` |
| Plugin eval / inline script | `script-src` limited to the plugin scheme, no `unsafe-inline/eval` |
| Mutation without permission | `PluginSession` denies before the handler runs |
| Hook registered without permission | ignored |
| Path traversal via protocol (incl. `%2e%2e`, `%5c`, WebView2 host form) | id + path charset validation after decode, canonicalise inside plugin folder, symlinks refused |
| Zip-slip / symlink / duplicate-case entries | `PackageLimits::check` (names, symlinks, duplicates) |
| Zip bomb | file count, per-file, total, ratio limits; extractor must cap bytes read |
| Manifest injection into the frame document | charset-restricted id/entry only interpolated |
| Message spoofing from another frame | host accepts only `event.source === this iframe` |
| Memory/CPU abuse via messages | 256 KiB message cap, rate limit, hook timeout, strikes |
| Hostile plugin changes the UI to phish | UI contributions are data (labels/ids) rendered by host (P14.01b) |
| Plugin reads another plugin's bundle | accepted: bundles are not secret; user data is never served over the protocol |

Residual risk: `cardframe:js` runs plugin script beside card content in the card sandbox, so it
can read card content (not IPC). It is high risk and requires explicit approval.
