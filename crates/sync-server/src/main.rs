//! `athena-sync-server` binary: reads configuration from the environment and serves.

use std::process::ExitCode;

use athena_sync_server::{AppState, Config, serve};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> ExitCode {
    // Structured JSON logs (SYNC_PROTOCOL §1). `RUST_LOG` overrides the level.
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(err) => {
            tracing::error!(%err, "bad configuration");
            return ExitCode::FAILURE;
        }
    };
    let bind_addr = config.bind_addr;
    let state = match AppState::with_system_clock(config).await {
        Ok(state) => state,
        Err(err) => {
            tracing::error!(%err, "startup failed");
            return ExitCode::FAILURE;
        }
    };
    let listener = match tokio::net::TcpListener::bind(bind_addr).await {
        Ok(listener) => listener,
        Err(err) => {
            tracing::error!(%err, %bind_addr, "cannot bind");
            return ExitCode::FAILURE;
        }
    };
    tracing::info!(%bind_addr, "athena-sync-server listening");
    let shutdown = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    match serve(state, listener, shutdown).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(%err, "server error");
            ExitCode::FAILURE
        }
    }
}
