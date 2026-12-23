//! Secure custom protocols (P09.04, ADR-0006): `jade-media://` (open profile's media folder,
//! read-only), `jade-card://` (the sandboxed card-frame bundle) and `jade-plugin://` (only while
//! plugins are on, V1-HIDE-a). URL forms and CSPs come from [`csp`]; request handling is pure
//! and unit-tested in [`media`] and [`card`].

pub mod card;
pub mod csp;
pub mod http_util;
pub mod media;
pub mod plugin;
pub mod plugin_commands;
pub mod plugin_manifest;
pub mod plugin_store;

use tauri::{Manager, Runtime};

use crate::profile::AppState;

/// Registers every scheme on the builder (tests and proofs that need all of them; the shell
/// registers `features::shipped().schemes()` through [`register_only`]).
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    register_only(builder, &csp::PROTOCOL_SCHEMES)
}

/// Registers the schemes listed in `schemes` (V1-HIDE-a: `jade-plugin` only while plugins are
/// on). Work runs off the main thread.
pub fn register_only<R: Runtime>(
    mut builder: tauri::Builder<R>,
    schemes: &[&str],
) -> tauri::Builder<R> {
    if schemes.contains(&csp::MEDIA_SCHEME) {
        let slots = media::ReadSlots::default();
        builder = builder.register_asynchronous_uri_scheme_protocol(
            csp::MEDIA_SCHEME,
            move |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                let slot = slots.take();
                tauri::async_runtime::spawn(async move {
                    let slot = slot.await;
                    tauri::async_runtime::spawn_blocking(move || {
                        let res = media::serve(&request, |name| {
                            let state = app.try_state::<AppState>()?;
                            state
                                .with_col_blocking(|col| col.media_file_path(name))
                                .ok()
                        });
                        responder.respond(res);
                        // The webview takes the answer on the main thread, so the slot is given
                        // back there: answers can't pile up in front of a busy event loop.
                        let _ = app.run_on_main_thread(move || drop(slot));
                    });
                });
            },
        );
    }
    if schemes.contains(&csp::CARD_SCHEME) {
        builder = builder.register_asynchronous_uri_scheme_protocol(
            csp::CARD_SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let res = card::serve(&request, |path| {
                        let asset = app.asset_resolver().get(path.to_owned())?;
                        Some(card::Asset {
                            mime: asset.mime_type().to_owned(),
                            bytes: asset.bytes().to_vec(),
                        })
                    });
                    responder.respond(res);
                });
            },
        );
    }
    if schemes.contains(&csp::PLUGIN_SCHEME) {
        builder = builder.register_asynchronous_uri_scheme_protocol(
            csp::PLUGIN_SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let res = plugin::serve(&request, |id| {
                        let root = app.path().app_data_dir().ok()?.join("plugins");
                        plugin::open_from_disk(&root, id)
                    });
                    responder.respond(res);
                });
            },
        );
    }
    builder
}
