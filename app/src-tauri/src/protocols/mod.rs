//! Secure custom protocols (P09.04, ADR-0006): `athena-media://` (open profile's media folder,
//! read-only) and `athena-card://` (the sandboxed card-frame bundle). URL forms and CSPs come
//! from [`csp`]; request handling is pure and unit-tested in [`media`] and [`card`].

pub mod card;
pub mod csp;
pub mod http_util;
pub mod media;

use tauri::{Manager, Runtime};

use crate::profile::AppState;

/// Registers both schemes on the builder. Work runs off the main thread.
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .register_asynchronous_uri_scheme_protocol(csp::MEDIA_SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let res = media::serve(&request, |name| {
                    let state = app.try_state::<AppState>()?;
                    state
                        .with_col_blocking(|col| col.media_file_path(name))
                        .ok()
                });
                responder.respond(res);
            });
        })
        .register_asynchronous_uri_scheme_protocol(csp::CARD_SCHEME, |ctx, request, responder| {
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
        })
}
