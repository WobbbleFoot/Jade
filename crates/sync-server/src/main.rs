//! `jade-sync-server` binary: reads configuration from the environment and serves.

use std::process::ExitCode;

use jade_sync_server::{AppState, Config, serve};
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

/// Resolves when the process is asked to stop: SIGTERM (what `docker stop` and systemd send) or
/// SIGINT (Ctrl-C). On Unix the handlers are registered when this is called, not when the future
/// is first polled. Elsewhere (Windows) only Ctrl-C is handled, and `tokio::signal::ctrl_c`
/// registers on the first poll, once `serve` is running. The server then stops accepting
/// connections and answers the HTTP requests in flight (SYNC_PROTOCOL §2); a sync spanning the
/// stop is cut off and retried. A handler that cannot be registered is logged and never fires:
/// it must not stop the server the moment it starts.
fn shutdown_signal() -> impl std::future::Future<Output = ()> + Send + 'static {
    #[cfg(unix)]
    let (term, int) = {
        use tokio::signal::unix::SignalKind;
        (
            unix_signal(SignalKind::terminate(), "SIGTERM"),
            unix_signal(SignalKind::interrupt(), "SIGINT"),
        )
    };
    #[cfg(not(unix))]
    let (term, int) = (std::future::pending::<&'static str>(), async {
        match tokio::signal::ctrl_c().await {
            Ok(()) => "SIGINT",
            Err(err) => {
                tracing::error!(%err, "cannot listen for Ctrl-C");
                std::future::pending().await
            }
        }
    });
    async move {
        let signal = tokio::select! {
            name = term => name,
            name = int => name,
        };
        tracing::info!(
            signal,
            "shutdown signal received, finishing in-flight requests"
        );
    }
}

/// Registers a handler for `kind` now; the future resolves to `name` when the signal arrives.
#[cfg(unix)]
fn unix_signal(
    kind: tokio::signal::unix::SignalKind,
    name: &'static str,
) -> impl std::future::Future<Output = &'static str> + Send + 'static {
    let stream = match tokio::signal::unix::signal(kind) {
        Ok(stream) => Some(stream),
        Err(err) => {
            tracing::error!(%err, signal = name, "cannot listen for signal");
            None
        }
    };
    async move {
        if let Some(mut stream) = stream
            && stream.recv().await.is_some()
        {
            return name;
        }
        std::future::pending().await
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
    // Before bind: once the server is listening, SIGTERM and SIGINT must never fall back to
    // their default action (instant death, in-flight requests cut off).
    let shutdown = shutdown_signal();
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
    // The bound address, so `BIND_ADDR=…:0` logs the port the OS picked.
    let bind_addr = listener.local_addr().unwrap_or(bind_addr);
    tracing::info!(%bind_addr, "jade-sync-server listening");
    match serve(state, listener, shutdown).await {
        Ok(()) => {
            tracing::info!("shutdown complete");
            ExitCode::SUCCESS
        }
        Err(err) => {
            tracing::error!(%err, "server error");
            ExitCode::FAILURE
        }
    }
}
