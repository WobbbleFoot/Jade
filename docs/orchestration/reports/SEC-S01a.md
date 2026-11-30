# Report SEC-S01a — frame hosts that Tauri refuses, navigation guard, documents only on the frame host
**Agent:** platform · **Branch:** agent/platform/SEC-S01a (local, not pushed) · **Head:** see `git log` · **Base:** main@9058bc99
**Status:** DONE (design C and the Windows proof are SEC-S01b; S-02 is SEC-S02)

Confidential until the master says otherwise. This report says what the code guarantees and why; it holds no step-by-step attack.

## Summary
- **Design A.** On Windows and Android the card, plugin and media origins are now `http://<scheme>.frame.localhost/` (was `http://<scheme>.localhost/`). Tauri counts a URL as local only when its host minus `.localhost` is a registered protocol, so these hosts are remote to it and its access control refuses every command from them (no capability has `remote`). wry routes by the prefix `http://<scheme>.`, so our handlers still answer. All hosts come from `csp::origin_host` / `FRAME_HOST_LABEL` (one place; a rename step cannot leave a literal behind); the frontend mirror (`protocols.ts`) and `tauri.conf.json` follow. Media moved too (the brief's "media origin" refuses every command).
- **Navigation guard** (`shell/navigation.rs`, a Tauri plugin whose `on_navigation` hook runs for every webview, the config-made main window included): a window may navigate only to the app's own origin, the dev server in debug builds, `about:blank` / `about:srcdoc`. Tauri allows every navigation when the app registers no handler (tauri-2.12.7 `manager/webview.rs` ~l.614: handler is optional, then the plugins' hook, default `true`), so before this nothing refused one.
- **Documents only on the frame host** (`http_util::gate_documents`, used by the card, plugin and media handlers through new `serve_on(form, ..)`): HTML, XHTML/`+xml`, XML, SVG and PDF answer 404 on the old host; sub-resources are untouched.
- **Wording** corrected in `docs/PLUGINS.md`, code comments, the header of `no-ipc.test.ts`, `capability_lock`'s comment, plus one dated correction line in each of PER-COMMAND-CAPS, P15.03, P09.04, P14.01. "Expected to hold" for design A until SEC-S01b's Windows proof; "one barrier" stated for macOS and Linux.
- Quick gates: `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (113s)` (G0 PASS rust app 76s; G1 PASS rust 234 vitest 418; G8 PASS brand clean, Rust licences ok). `just check-fast`: OK. `cargo deny check`: advisories ok, bans ok, licenses ok, sources ok (manifest commit 7c61a7f7; Cargo.lock unchanged, the `test` feature adds no crate).
- Diff is about 1150 changed lines (about 800 are tests), over the 600 hint: it landed in three clean commits (manifest, red tests, code). Nothing from the SEC-S01a scope is absent from the diff; the two items I could not do as written are under "Deviations".

## Content types by host (frame host = the host the handler sees as `frame.localhost` on Windows/Android, `localhost` on WebKit)
| Host | Served |
|---|---|
| Frame host (every platform's only host on WebKit) | everything the handler serves today: the card frame document, plugin `__frame.html`, plugin files, media files of any type, `/assets/*` |
| Old host (`localhost` on Windows/Android, after wry's rewrite of `http://<scheme>.localhost/`) | sub-resources as before (JS, CSS, JSON, images, audio, video, fonts, octet-stream); **404** for `text/html`, `application/xhtml+xml` and any `+xml`, `text/xml`, `application/xml`, `image/svg+xml`, `application/pdf` |
Tests: `http_util::tests::document_types_and_hosts`, `card::tests::the_frame_document_is_served_on_the_frame_host_only`, `plugin::tests::documents_are_served_on_the_frame_host_only` (frame doc, `.html`, `.htm`, `.svg`, `.pdf` vs `.js .css .json .png .woff2`), `media::tests::documents_are_served_on_the_frame_host_only`. WebKit has one host, so nothing is gated there (a document there is covered by the navigation guard).

## Tests added
| Test | What it proves |
|---|---|
| `shell::frame_ipc::frame_origins_refuse_every_command` | every registered app command and plugin command (derived from the capability files) from every frame URL form (3 protocols x both forms x 5 paths, media included), via the real `Webview::on_message` and the real compiled ACL; plus, for the Windows form, that Tauri's model says remote |
| `shell::frame_ipc::app_origin_still_allowed_per_window` | for each of the 9 window labels, the app origin reaches exactly the commands its capability grants and no more |
| `shell::frame_ipc::every_registered_protocol_has_a_frame_host` | reads `protocols/mod.rs`: every registered scheme constant must be in `csp::PROTOCOL_SCHEMES` and have a non-local frame host; a registration of any other shape fails |
| `shell::frame_ipc::frame_hosts_are_not_local_to_tauri` | Tauri's side: the model of `is_local_url` says the frame hosts are remote and the old host local (the control), and the model equals the real Tauri verdict on the running platform for 30+ URLs, so the model is re-validated wherever CI runs |
| `shell::frame_ipc::frame_hosts_still_route_to_our_handlers` | wry's side (condition 2): each frame host matches wry's `http://<scheme>.` prefix and only its own; one request per handler through the host as the handler sees it (`frame.localhost`) is answered |
| `shell::navigation::tests::*` (5) | app origin allowed and look-alikes refused (ports, userinfo, suffix tricks); dev server exact; each protocol's frame document refused (Windows form); WebKit lets exactly the two embedded frame documents through; the real plugin hook gives the same answer for all 9 window labels (https, plugin page/file, card asset, media, `file:`, `data:`, `blob:`, `javascript:` all refused) |
| `media::tests::a_media_document_cannot_run_script` | the researcher's header pin, both forms: response CSP is exactly `MEDIA_RESPONSE_CSP`, has `default-src 'none'`, a bare `sandbox`, no `script-src`, `allow-scripts`, `allow-same-origin` or `unsafe-eval`, for html, htm, svg, xml, js, pdf and extension-less files |
| `csp::tests::no_policy_names_the_plain_localhost_host`, `hosts_per_url_form` | no policy lists `http://<scheme>.localhost`; hosts per form; `handler_host` equals `FRAME_HOST_LABEL` + `.localhost` |
| `protocols.test.ts`, `media-url.test.ts` | the Windows URL form in the frontend |
Red first (commit 4629f3c8, "red on purpose"): 20 Rust tests and 3 vitest tests failed with the old behaviour behind the new names; `app_origin_still_allowed_per_window` passed (a regression guard).
Revert-red check of design A (old host put back locally, then restored): `frame_origins_refuse_every_command`, `frame_hosts_are_not_local_to_tauri` and `every_registered_protocol_has_a_frame_host` all failed ("http://athena-media.localhost/frame.html would be local to Tauri on Windows").

### What only the Windows CI job (or a Windows machine) can assert
- `frame_hosts_are_not_local_to_tauri`, real half: on Windows the model must equal Tauri's real `is_local_url` for the old host (local) and the frame hosts (remote). On Linux the real half only validates the WebKit branch.
- `frame_origins_refuse_every_command`: on Windows the scheme-form URLs are refused by the real ACL too; on Linux the scheme form is local (documented, not asserted as refused).
- `app_origin_still_allowed_per_window` with `http://tauri.localhost`.
- Everything about WebView2 itself: that the request reaches our handler with host `frame.localhost` after wry's rewrite (wry source read, `webview2/mod.rs` `prepare_request` + `revert_uri_work_around`), that `Source` of a message is the frame URL, that WebView2 reports top-level navigations only. SEC-S01b's proof run.

## Findings while reading card.rs, plugin.rs, media.rs (condition 2)
None of the three compared the host before this step (they use `req.uri().path()` only). The new check is `gate_documents`, which compares the host the handler sees. wry rewrites `http://athena-card.frame.localhost/x` to `athena-card://frame.localhost/x` before the handler runs, so the handler sees `frame.localhost` (new) and plain `localhost` (old host and WebKit): that is how it tells the hosts apart.

## Deviations from the brief, with reasons
1. **Navigation guard, WebKit exception.** The master's test list says the main window refuses the card frame document. On Windows it does. On macOS and Linux the engine's navigation hook is also called for sub-frame loads (WebKitGTK `decide-policy` and WKWebView `decidePolicyForNavigationAction` fire for every frame) and carries no frame information (wry `navigation_handler: Fn(String) -> bool`). Refusing the card frame document there would blank every card, and the plugin `__frame.html` every plugin. So on WebKit exactly two URLs pass: `athena-card://localhost/frame.html` and `athena-plugin://localhost/<id>/__frame.html` (no query, fragment, port, user). Every other document of ours, a plugin's own packaged page, assets, media and https are refused on every platform. **Not verified in a real WebKit webview** (read from source and Apple/WebKit semantics). If WebKit does not report sub-frames, delete the exception (`embeds_frame_documents`, one function and one test) and the guard becomes exact everywhere. This needs the researcher's slot C or the smoke harness.
   Residual that follows, named plainly: on macOS and Linux a top-level navigation to a plugin's `__frame.html` (or the card frame document) is not refused by the guard. The card frame document has no content without its host. The plugin frame document loads the plugin's own entry script, so a plugin could still get itself loaded as a top-level page there. Closing it needs either the hook to tell top level from sub-frame (not available) or the frame document not running the entry script at top level (a top-frame check in the SDK-driven loading of the entry: touches `plugin.rs` `frame_document`, so it belongs with SEC-S02/S01b). Recommend the master dispatches that.
2. **Media origin moved to the frame host** (not only card and plugin), because the brief lists the media origin in the refusal test and the media handler would otherwise answer on a host Tauri counts as local. Cost: the main window's `<img>`/`<audio>` URLs on Windows change host (`mediaBase()` in `protocols.ts`); CSP sources follow. Only a Windows run can show the images load.
3. **`app_context()`** added to `lib.rs` (one `generate_context!` expansion shared by `run()` and the tests) and `capability_lock::tests` made `pub(crate)` so the new tests reuse `registry()` / `per_window()`. No behaviour change.

## Reworded tests and comments (before -> after; every assertion as strict as before)
- `capability_lock::frames_get_no_capability_and_no_ipc_source`: comment only. Before: "Card and plugin frames are iframes with opaque origins: no capability may name a remote origin (the only way a non-app origin gets IPC) and their CSPs carry no IPC source." After: "No capability may ever have a `remote` entry ... on Windows the frames are kept from commands because Tauri counts their origin (`http://<scheme>.frame.localhost`) as remote ... A `remote` entry matching those hosts would give every card and plugin frame commands, so this assertion is a security barrier ... a CSP is not the IPC barrier." Assertions untouched (no `remote`, no `webviews`, no frame labels, no `ipc:` in either CSP).
- `no-ipc.test.ts` header: before "The sandbox, the CSP (connect-src 'none') and the missing remote capability are the runtime barriers". After: they are not the IPC barriers; Windows frame host (expected to hold until SEC-S01b's proof), macOS/Linux engine top-frame injection (one barrier). Test body untouched.
- `csp.rs`: module comment (new), `plugin_frame_csp` doc ("No IPC" -> "no `ipc:` source ... not what keeps the frame from Tauri's commands"). Tests `sources_cover_both_webview_forms`, `card_csp_matches_adr_0006`, `plugin_csp_blocks_network_ipc_eval_and_nesting`, `app_csp_has_no_eval_and_frames_only_cards`: string expectations changed from `http://<scheme>.localhost` to `http://<scheme>.frame.localhost`, nothing loosened.
- `plugin.rs` header comment: "so even a hostile bundle can neither reach Tauri IPC nor the network" -> CSP keeps it off the network, not off IPC; the real barriers named.
- `card.rs` / `plugin.rs` / `media.rs` existing tests: the Windows-form URIs now use what the handler sees (`athena-card://frame.localhost`, etc.) and `serve_on(form, ..)`, so they stay valid on a Windows runner where `serve` uses the Windows form.
- `docs/PLUGINS.md` §1 (new subsection), §6 row "Plugin calls Tauri IPC": corrected as above. The row "Plugin phones home" is S-02's and untouched.

## Decisions & assumptions
Owner answers applied: A-P11.04 (frame message schema untouched; wording of the card-frame barriers corrected in `no-ipc.test.ts`), A-P16.01 and A-NAME-JADE (no product name literal added; hosts and scheme names come from the existing constants, the `frame` label is one constant), A-ANKI-REF (not needed, nothing read from Anki), A-Q6 (not touched).
Skills loaded: tauri-runtime-authority, tauri-csp, tauri-testing (all three through the Skill tool at the start).
1. Windows frame host label `frame` on every protocol; the handler recognises it as `frame.localhost` (post-rewrite). Assumption from wry source, unrun on Windows.
2. The old host is not refused outright: sub-resources answer as before (lower breakage risk; the brief allowed either), documents 404.
3. The guard is a plugin (`shell::navigation::guard`), not per-window builders: one place covers the config-made main window and every `WebviewWindowBuilder` window. Plugin name `navigation-guard`.
4. `target="_blank"` links (About window) go through WebKit's new-window path, not this hook; unaffected. A plain in-window `<a href>` to a web page is now refused (intended).
5. Tauri exempts one command from the remote-origin ACL check (`plugin:__TAURI_CHANNEL__|fetch`, `FETCH_CHANNEL_DATA_COMMAND`); it needs a channel id and is not an app command, so `frame_origins_refuse_every_command` does not list it.

## Requests to master
- Dependencies: none new. Manifest grant used (tauri `test` feature, dev only).
- CCRs: none. Public handler `serve` signatures are unchanged (`serve_on` added).
- Follow-ups: (a) probe on real WebKitGTK whether sub-frame loads reach the navigation hook (slot C), then keep or delete the WebKit exception; (b) the plugin frame document should not run the entry script at top level (SEC-S02 / S01b, `plugin.rs`); (c) SEC-S01b: design C and the Windows proof with the positive control; its first check should also load an image from the media frame host in the main window; (d) S-02 lower item: `sources()` still emits both URL forms; `csp::base_url_for(form, ..)` now makes "only the running platform's form" a one-line change; (e) smoke tooling and `docs/orchestration/reports/REAL-WEBVIEW-SMOKE.md` mention `http://athena-card.localhost` (the smoke harness is Linux only, unaffected).
- For the owner's question about the unsigned Windows artifacts: nothing in this diff changes that; the old artifacts carry the old host.

## Risks noticed
- Windows is unproven end to end until SEC-S01b: if wry's rewritten host were not `frame.localhost`, documents would 404 (fails closed: cards and plugin frames would not show on Windows). The unit tests cannot see this.
- Message from S-02 untouched: `plugin::respond` still sets the CSP only on the generated frame; `serve_on` wraps `serve_any_host` without touching the header code, so SEC-S02 can extend it.
- Dev mode: dev card frames come from the Vite origin (app-local), allowed by the guard's dev rule; they stay local to Tauri (design A does not cover them, C will).
- Tests that read `tauri.conf.json` strings pin the new hosts; a later JADE-RENAME must change the constants and the two conf strings together (the existing `tauri_conf_uses_the_generated_app_csp` test fails if they drift).

## Process notes
Slips: one no-op `python3` heredoc run (nothing executed, protocol says use Edit/Write); one heredoc append and two compound `cd ..` commands refused by the worktree guard and redone as plain commands; `sed -i` was used for literal renames in tests and `tauri.conf.json`.
