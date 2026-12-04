# Future features

Features that are not in Jade v1. Their code stays in the repository, switched off by the build-time flags in `app/src/platform/features.json`. Users cannot reach them (owner, A-V1-NO-SYNC-PLUGINS, 2026-12-04).

Owner, verbatim: "Can we keep sync server a future feature for now? v1 wont have it. Keep the code for it (as long as its safe to do so) But hide it from the UI and shortcuts so users have no access for it. Make a Future Featues MD and add sync server and custom plugins in that."

## Sync server

**State at v1.** Jade's own sync protocol and server are built: `docs/SYNC_PROTOCOL.md`, `crates/sync-server/`, `crates/core/src/sync_client/` and `app/src/features/sync/`. They work with server accounts (email and password, tokens, lockout, rate limits) and sync on open and on close. The server keeps its CI tests. The app has `features.sync = false`, so it shows no sync UI, runs no sync, does not read the keychain and refuses the sync commands.

**Direction the owner proposed (2026-12-04), not yet decided:**
- No server accounts. The local profiles that already exist, with no passwords, are the only "accounts".
- The user syncs the whole app, with all its profiles, to their own server by entering its address.
- Reason, the owner: "removing this Anki feature and making it a little of our own for ease of management and maintenance". Dropping accounts removes register, login, token refresh, password reset, lockout, rate limits and keychain storage: about 1,400 lines and most of the server's security work.

**Open before building it:**
1. Access without accounts. With only an address, anyone who can reach the server can read or wipe every profile. The researcher recommends one server key: printed when the server is set up, and entered once per device. The alternative is a home network only.
2. Who shares one server: one person's devices, or a family. Asked on 2026-12-04, skipped.
3. How the profiles travel: each profile as its own collection behind one sync button, or the whole app as one bundle. Asked on 2026-12-04, skipped. Recommended: each profile on its own, so a conflict in one profile never forces a full overwrite of the others.
4. Moving existing data: server-side collections are stored per user (`/data/users/<user_id>/`), and the keychain items use the old name `athena-sync`.
5. Close-time behaviour is built and verified against Anki (`SYNC-CLOSE-BG`, research `ANKI-CLOSE-SYNC-VERIFIED.md`). It returns with the flag.

**To turn it on:** set `features.sync = true`, update the flag tests, decide items 1–3, and run the real-app checks on each OS.

## Custom plugins

**State at v1.** A plugin system exists: `.jadeplugin` packages installed from Settings › Plugins, a permission prompt, sandboxed frames served by `jade-plugin://`, and a plugin store per profile (`docs/PLUGINS.md`, `app/src/plugins/`, `app/src/features/plugins/`, `app/src-tauri/src/protocols/plugin_*.rs`). Its hooks (reviewer, editor toolbar, deck menu, card styling) have no callers in the app yet. The app has `features.plugins = false`: no Plugins tab, no runtime at launch, no `jade-plugin://` protocol, and the commands refuse.

**Open before building it:** the app has to call the hooks, and the plugin sandbox needs a security review before release.

**Not part of this:** the custom scheduling script (deck options, `cardStateCustomizer`, a separate sandbox that shares no code with plugins) stays in v1 (owner, A-V1-HIDE-SCOPE, 2026-12-04).

**To turn it on:** set `features.plugins = true` and update the flag tests.
