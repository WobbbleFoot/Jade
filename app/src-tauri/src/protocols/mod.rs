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

use std::sync::Arc;
use std::time::Instant;

use tauri::{Manager, Runtime};

use crate::profile::AppState;

/// Registers every scheme on the builder (tests and proofs that need all of them; the shell
/// registers `features::shipped().schemes()` through [`register_only`]).
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    register_only(builder, &csp::PROTOCOL_SCHEMES)
}

/// Gives `slot` back once the webview has taken the answer just sent (MEDIA-RESPONSE-CAP), so
/// answers can't pile up in this process while it is still reading earlier ones.
///
/// WebKitGTK reads an answer in 8 KB pieces from the main loop (about 120 MiB/s measured), each at
/// a higher priority than this idle source: the source runs once nothing is left to read.
#[cfg(target_os = "linux")]
fn drop_when_taken<R: Runtime>(_app: &tauri::AppHandle<R>, slot: impl Send + 'static) {
    use webkit2gtk::glib::{ControlFlow, Priority, idle_source_new};
    let mut slot = Some(slot);
    idle_source_new(None, Priority::LOW, move || {
        drop(slot.take());
        ControlFlow::Break
    })
    .attach(None);
}

/// The webview takes the whole answer in one task on the main thread, queued before this one.
#[cfg(not(target_os = "linux"))]
fn drop_when_taken<R: Runtime>(app: &tauri::AppHandle<R>, slot: impl Send + 'static) {
    let _ = app.run_on_main_thread(move || drop(slot));
}

/// Registers the schemes listed in `schemes` (V1-HIDE-a: `jade-plugin` only while plugins are
/// on). Work runs off the main thread.
pub fn register_only<R: Runtime>(
    mut builder: tauri::Builder<R>,
    schemes: &[&str],
) -> tauri::Builder<R> {
    if schemes.contains(&csp::MEDIA_SCHEME) {
        let slots = media::ReadSlots::default();
        let pace = Arc::new(media::Pace::default());
        builder = builder.register_asynchronous_uri_scheme_protocol(
            csp::MEDIA_SCHEME,
            move |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                let slot = slots.take();
                let pace = Arc::clone(&pace);
                tauri::async_runtime::spawn(async move {
                    let slot = slot.await;
                    tauri::async_runtime::spawn_blocking(move || {
                        let res = media::serve(&request, |name| {
                            let state = app.try_state::<AppState>()?;
                            state
                                .with_col_blocking(|col| col.media_file_path(name))
                                .ok()
                        });
                        let sent = res.body().len();
                        responder.respond(res);
                        std::thread::sleep(pace.charge(sent, Instant::now()));
                        drop_when_taken(&app, slot);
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
