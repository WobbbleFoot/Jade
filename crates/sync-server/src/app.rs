//! Application state, router and middleware.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use athena_sync_types::endpoints as ep;
use athena_sync_types::{AUTH_SCHEME, ErrorKind, VERSION_HEADER, is_supported_version};
use axum::Router;
use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequestParts, Request, State};
use axum::http::StatusCode;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::request::Parts;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};

use crate::clock::{Clock, SystemClock};
use crate::config::Config;
use crate::db::{DbError, Store};
use crate::limiter::{IP_LOCKOUT_FACTOR, Lockout, RateLimiter};
use crate::metrics::Metrics;
use crate::password::{self, HashError};
use crate::wire::ServerError;
use crate::{accounts, full, media, sync};

/// Shared state of every handler.
#[derive(Debug)]
pub struct AppState {
    pub config: Config,
    pub store: Arc<Store>,
    pub clock: Arc<dyn Clock>,
    pub metrics: Metrics,
    pub auth_rate: RateLimiter,
    pub account_lockout: Lockout<String>,
    pub ip_lockout: Lockout<IpAddr>,
    /// Verified against when a login names an unknown email (equal timing).
    pub dummy_hash: String,
    /// Media blob store and per-user media locks.
    pub media: Arc<crate::media::Media>,
    /// Open collection sync sessions (one per user).
    pub sessions: Arc<crate::sync::Sessions>,
}

/// Why the server couldn't start.
#[derive(Debug, thiserror::Error)]
pub enum StartError {
    #[error(transparent)]
    Db(#[from] DbError),
    #[error(transparent)]
    Hash(#[from] HashError),
    #[error(transparent)]
    Media(#[from] crate::media::StoreError),
}

impl AppState {
    pub fn new(config: Config, clock: Arc<dyn Clock>) -> Result<Arc<Self>, StartError> {
        let store = Arc::new(Store::open(&config.database)?);
        let media_store = crate::media::FsStore::open(&config.data_dir.join("media"))?;
        let dummy_hash = password::dummy_hash(config.hash_cost)?;
        Ok(Arc::new(Self {
            auth_rate: RateLimiter::new(config.auth_rate_per_minute),
            account_lockout: Lockout::new(config.lockout_threshold),
            ip_lockout: Lockout::new(config.lockout_threshold.saturating_mul(IP_LOCKOUT_FACTOR)),
            metrics: Metrics::default(),
            store,
            clock,
            dummy_hash,
            sessions: Arc::default(),
            media: Arc::new(crate::media::Media::new(Arc::new(media_store))),
            config,
        }))
    }

    /// State with the real clock.
    pub fn with_system_clock(config: Config) -> Result<Arc<Self>, StartError> {
        Self::new(config, Arc::new(SystemClock))
    }

    pub fn now(&self) -> i64 {
        self.clock.now_secs()
    }

    /// A user's private directory. Built from the numeric id only: no user-controlled paths
    /// (SYNC_PROTOCOL §7).
    pub fn user_dir(&self, user_id: i64) -> PathBuf {
        self.config.data_dir.join("users").join(user_id.to_string())
    }
}

/// Builds the router.
pub fn router(state: Arc<AppState>) -> Router {
    let auth_routes = Router::new()
        .route(ep::AUTH_REGISTER, post(accounts::register))
        .route(ep::AUTH_LOGIN, post(accounts::login))
        .route(ep::AUTH_REFRESH, post(accounts::refresh))
        .route(ep::AUTH_LOGOUT, post(accounts::logout))
        .route(
            ep::AUTH_PASSWORD_RESET_REQUEST,
            post(accounts::password_reset),
        )
        .route(
            ep::AUTH_PASSWORD_RESET_CONFIRM,
            post(accounts::password_reset),
        )
        .route_layer(middleware::from_fn_with_state(state.clone(), rate_limit));
    let sync_routes = Router::new()
        .route(ep::SYNC_META, post(sync::meta))
        .route(ep::SYNC_START, post(sync::start))
        .route(ep::SYNC_GRAVES, post(sync::graves))
        .route(ep::SYNC_SMALL, post(sync::small))
        .route(ep::SYNC_CHUNK, get(sync::get_chunk).post(sync::put_chunk))
        .route(ep::SYNC_SANITY, post(sync::sanity))
        .route(ep::SYNC_FINISH, post(sync::finish))
        .route(ep::SYNC_ABORT, post(sync::abort))
        .route(ep::SYNC_DOWNLOAD, get(full::download))
        // Chunks are far bigger than account requests.
        .layer(DefaultBodyLimit::max(state.config.max_sync_body_bytes));
    // Uploads are streamed and capped by `max_collection_bytes` after decompression; the
    // compressed body gets the same cap.
    let upload_route = Router::new()
        .route(ep::SYNC_UPLOAD, post(full::upload))
        .layer(DefaultBodyLimit::max(
            usize::try_from(state.config.max_collection_bytes).unwrap_or(usize::MAX),
        ));
    let media_routes = Router::new()
        .route(ep::MEDIA_BEGIN, post(media::begin))
        .route(ep::MEDIA_CHANGES, get(media::changes))
        .route(ep::MEDIA_DOWNLOAD, post(media::download))
        .route(ep::MEDIA_UPLOAD, post(media::upload))
        .route(ep::MEDIA_SANITY, post(media::sanity))
        // A batch holds up to 100 MiB of files plus zip overhead.
        .layer(DefaultBodyLimit::max(
            usize::try_from(athena_sync_types::MAX_MEDIA_ZIP_BYTES).unwrap_or(usize::MAX)
                + 1024 * 1024,
        ));
    let v1 = Router::new()
        .merge(auth_routes)
        .route(
            ep::ACCOUNT,
            get(accounts::account_info).delete(accounts::delete_account),
        )
        .route(ep::ACCOUNT_EXPORT, get(accounts::export))
        .merge(sync_routes)
        .merge(upload_route)
        .merge(media_routes)
        .route_layer(middleware::from_fn(require_version));
    Router::new()
        .merge(v1)
        .route(ep::HEALTHZ, get(|| async { "ok" }))
        .route(ep::METRICS, get(metrics))
        .fallback(|| async { ServerError::not_found() })
        .layer(DefaultBodyLimit::max(state.config.max_auth_body_bytes))
        .layer(middleware::from_fn_with_state(state.clone(), access_log))
        .with_state(state)
}

/// Serves on `config.bind_addr` until `shutdown` resolves.
pub async fn serve(
    state: Arc<AppState>,
    listener: tokio::net::TcpListener,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> std::io::Result<()> {
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await
}

/// The peer address, or 0.0.0.0 for in-process requests without connection info.
pub fn client_ip(parts_ext: &axum::http::Extensions) -> IpAddr {
    parts_ext
        .get::<ConnectInfo<SocketAddr>>()
        .map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |info| info.0.ip())
}

/// `426` unless the request names our protocol version (SYNC_PROTOCOL §2).
async fn require_version(request: Request, next: Next) -> Response {
    let header = request
        .headers()
        .get(VERSION_HEADER)
        .and_then(|v| v.to_str().ok());
    if !is_supported_version(header) {
        return ServerError::new(ErrorKind::Invalid, "Please update Athena")
            .with_status(StatusCode::UPGRADE_REQUIRED)
            .into_response();
    }
    next.run(request).await
}

/// Per-IP request budget for the auth endpoints.
async fn rate_limit(State(state): State<Arc<AppState>>, request: Request, next: Next) -> Response {
    let ip = client_ip(request.extensions());
    if let Err(retry) = state.auth_rate.check(ip, state.now()) {
        Metrics::inc(&state.metrics.rate_limited);
        return ServerError::rate_limited(retry).into_response();
    }
    next.run(request).await
}

/// One JSON log line per request: method, path (no query string, no bodies), status, latency.
async fn access_log(State(state): State<Arc<AppState>>, request: Request, next: Next) -> Response {
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let started = Instant::now();
    let response = next.run(request).await;
    let status = response.status().as_u16();
    state.metrics.record_status(status);
    tracing::info!(
        %method,
        path,
        status,
        latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        "request"
    );
    response
}

async fn metrics(State(state): State<Arc<AppState>>) -> Response {
    let store = state.store.clone();
    let users = tokio::task::spawn_blocking(move || store.user_count())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(-1);
    (
        [(CONTENT_TYPE, "text/plain; version=0.0.4")],
        state.metrics.render(users),
    )
        .into_response()
}

/// The user behind a valid `Authorization: Bearer <access_token>`.
#[derive(Debug, Clone, Copy)]
pub struct AuthUser(pub i64);

impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = ServerError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix(AUTH_SCHEME))
            .and_then(|v| v.strip_prefix(' '))
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or_else(|| ServerError::auth("missing bearer token"))?;
        let hash = password::token_hash(token);
        let store = state.store.clone();
        let now = state.now();
        let user =
            tokio::task::spawn_blocking(move || store.user_for_access_token(&hash, now)).await??;
        user.map(AuthUser)
            .ok_or_else(|| ServerError::auth("invalid or expired token"))
    }
}
