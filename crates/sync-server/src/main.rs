//! `athena-sync-server` binary: reads configuration from the environment and serves.

use std::process::ExitCode;

use athena_sync_server::{AppState, Config, serve};
use tracing_subscriber::EnvFilter;

/// `--healthcheck`: GET /healthz on the configured port, exit 0 if it answers 200. The image has
/// no shell or curl, so Docker's HEALTHCHECK runs this.
fn healthcheck() -> ExitCode {
    use std::io::{Read, Write};
    let port = std::env::var("BIND_ADDR")
        .ok()
        .and_then(|a| a.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()))
        .unwrap_or(8080);
    let timeout = std::time::Duration::from_secs(3);
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = std::net::TcpStream::connect_timeout(&addr, timeout) else {
        return ExitCode::FAILURE;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let request = b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n";
    let mut reply = String::new();
    if stream.write_all(request).is_err() || stream.read_to_string(&mut reply).is_err() {
        return ExitCode::FAILURE;
    }
    if reply.starts_with("HTTP/1.1 200") {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    if std::env::args().nth(1).as_deref() == Some("--healthcheck") {
        return healthcheck();
    }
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
    let state = match AppState::with_system_clock(config) {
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
