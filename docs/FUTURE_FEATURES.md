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

## Anki features to build after v1

These are in Anki but not in Jade v1. The owner chose to ship v1 without them (A-V1-GAPS, 2026-12-18: "Essentials only"; Browse note editing, the custom scheduling script screen and Zoom are built for v1). Each one is planned before it is built, matched against Anki 26.09.4 in `tools/parity/anki-ref/`, and tracked under its step name in `docs/orchestration/plans/QUEUE.md`.

| Step | What Anki has | What Jade v1 does | Where to start |
|---|---|---|---|
| SAVED-SEARCH-EDIT | The Browse sidebar's "Save Current Search", plus rename and delete for saved searches. | Lists saved searches from an imported collection and runs them; you can't create, rename or delete one. | `app/src/features/browser/api.ts`; the sidebar's saved-search section. |
| REVIEW-ACTIONS | In Study: Card Info for the previous card, pause audio and seek ±5 s, Set Due Date and Forget on the current card, Create Copy. | Study has none of these. Set Due Date and Forget are in Browse. | `app/src/features/study/` (designer-owned paths); the commands already exist for Set Due Date and Forget. |
| BROWSE-PREVIEW-NOTES | Browse's preview in notes mode shows the note's first card. | Preview works in cards mode only. | `app/src/features/browser/Inspector.tsx`. |
| EDITOR-COLOR-ALIGN | The editor's text colour and alignment buttons. | Bold, italic, underline and the other formatting, but no colour or alignment. | The editor toolbar in `app/src/features/editor/`. |
| TAG-COLLAPSE | The tag tree remembers which tags are collapsed. | Collapsed tags open again next time. `tagsSetCollapsed` exists in core but has no caller. | The Browse sidebar's tag tree. |
| EXPORT-CARDS-TEXT | Export › "Cards in Plain Text". | Exports .apkg, .colpkg and "Notes in Plain Text". | `crates/core` export plus the export sheet. |
| FIND-REPLACE-WHOLE | Find and Replace with "Selected notes only" switched off runs over the whole collection. | Find and Replace works on the selected notes only. | `app/src/features/browser/BulkDialogs.tsx`; core find-replace already takes note ids. |
| HELP-AND-SHORTCUTS | Help opens the manual; Anki has no shortcuts sheet. | Help and Keyboard Shortcuts are hidden in v1 (they had no handler). | `app/src/platform/actions.json`; menu in `app/src-tauri/src/shell/menu.rs`. Help could open `docs/MANUAL.md`. |
| CARD-ZOOM-PER-NOTETYPE | Not in Anki: Anki's zoom is window-wide and not remembered, as Jade's v1 Zoom is. Proposed in an earlier DESIGN_SYSTEM draft: card content zooms on its own, remembered per note type. | Zoom scales the whole window (MENU-ZOOM, A-V1-GAPS). | A per-note-type store, plus the card frame in Study and the Browse preview. |

## Translations

**State at v1.** English only. The language picker, plural rules and right-to-left layout are built, and every string goes through i18n.

**Plan.** The owner chose 15 interface languages (A-I18N-LANGS, 2026-11-30), then chose to ship v1 in English and translate once the strings settle (A-V1-GAPS, 2026-12-18). Step I18N-LANGS-b translates the 14 other languages from the list in `docs/orchestration/notes/i18n-language-research.md`. Each translation needs a check by someone who reads that language.

## Security hardening after v1

From the pre-v1 security audit (2026-12-18). The v1 fixes, steps SEC-CARD-NET and SEC-IMPORT-HARDEN, ship in v1. These follow:
- CARD-FRAME-FRESH: give each card a fresh card frame in Study. Today the frames are reused for the whole session, so one card's script can see later cards. With the v1 fix it can't send anything out.
- MEDIA-STREAM: stream media files to the card instead of reading each one into memory.
- Plugin protocol CSP (S-02): needed before plugins are switched on.
- MIC-PER-FRAME-TEST: prove that the card frame can't use the microphone grant on Linux.
- PARSER-FUZZ: fuzz the template, cloze and CSV parsers.
