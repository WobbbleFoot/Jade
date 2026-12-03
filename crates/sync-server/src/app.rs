//! Application state, router and middleware.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use axum::Router;
use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequestParts, Request, State};
use axum::http::StatusCode;
use axum::http::header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE};
use axum::http::request::Parts;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::serve::ListenerExt;
use jade_sync_types::codec::CONTENT_TYPE_JSON;
use jade_sync_types::endpoints as ep;
use jade_sync_types::{AUTH_SCHEME, ErrorKind, VERSION_HEADER, is_supported_version};

use crate::clock::{Clock, SystemClock};
use crate::config::Config;
use crate::db::{DbError, Store};
use crate::limiter::{
    GLOBAL_LOCKOUT_FACTOR, IP_LOCKOUT_FACTOR, KnownClients, Lockout, RateLimiter,
};
use crate::linger::{DRAINS_PER_IP, DRAINS_TOTAL, DrainBudget, LingerListener, Lingering};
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
    /// Keyed by (email, client IP): an attacker's failures lock only the attacker.
    pub account_lockout: Lockout<(String, IpAddr)>,
    pub ip_lockout: Lockout<IpAddr>,
    /// Failures per email across all IPs; once tripped only `known_clients` may still try.
    pub email_lockout: Lockout<String>,
    /// (email, IP) pairs that logged in successfully before.
    pub known_clients: KnownClients<(String, IpAddr)>,
    /// Verified against when a login names an unknown email (equal timing).
    pub dummy_hash: String,
    /// Media blob store and per-user media locks.
    pub media: Arc<crate::media::Media>,
    /// Open collection sync sessions (one per user).
    pub sessions: Arc<crate::sync::Sessions>,
    /// Media upload slots: one per user, `max_concurrent_media_uploads` in all.
    pub uploads: crate::admission::UploadAdmission,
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
        let media_root = config.data_dir.join("media");
        let media_store: Arc<dyn crate::media::MediaStore> = match &config.media_store {
            crate::config::MediaStoreConfig::Fs => {
                Arc::new(crate::media::FsStore::open(&media_root)?)
            }
            crate::config::MediaStoreConfig::S3(s3) => {
                Arc::new(crate::media::S3Store::open(s3.clone(), &media_root)?)
            }
        };
        let dummy_hash = password::dummy_hash(config.hash_cost)?;
        Ok(Arc::new(Self {
            auth_rate: RateLimiter::new(config.auth_rate_per_minute),
            account_lockout: Lockout::new(config.lockout_threshold),
            ip_lockout: Lockout::new(config.lockout_threshold.saturating_mul(IP_LOCKOUT_FACTOR)),
            email_lockout: Lockout::new(
                config
                    .lockout_threshold
                    .saturating_mul(GLOBAL_LOCKOUT_FACTOR),
            ),
            known_clients: KnownClients::new(),
            metrics: Metrics::default(),
            store,
            clock,
            dummy_hash,
            sessions: Arc::default(),
            media: Arc::new(crate::media::Media::new(media_store)),
            uploads: crate::admission::UploadAdmission::new(config.max_concurrent_media_uploads),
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
    let auth_cap = u64::try_from(state.config.max_auth_body_bytes).unwrap_or(u64::MAX);
    let auth_routes = body_limit(auth_routes, auth_cap);
    let account_routes = body_limit(
        Router::new()
            .route(
                ep::ACCOUNT,
                get(accounts::account_info).delete(accounts::delete_account),
            )
            .route(ep::ACCOUNT_EXPORT, get(accounts::export)),
        auth_cap,
    );
    let sync_routes = Router::new()
        .route(ep::SYNC_META, post(sync::meta))
        .route(ep::SYNC_START, post(sync::start))
        .route(ep::SYNC_GRAVES, post(sync::graves))
        .route(ep::SYNC_SMALL, post(sync::small))
        .route(ep::SYNC_CHUNK, get(sync::get_chunk).post(sync::put_chunk))
        .route(ep::SYNC_SANITY, post(sync::sanity))
        .route(ep::SYNC_FINISH, post(sync::finish))
        .route(ep::SYNC_ABORT, post(sync::abort))
        .route(ep::SYNC_DOWNLOAD, get(full::download));
    // Chunks are far bigger than account requests.
    let sync_routes = body_limit(
        sync_routes,
        u64::try_from(state.config.max_sync_body_bytes).unwrap_or(u64::MAX),
    );
    // Uploads are streamed and capped by `max_collection_bytes` after decompression; the
    // compressed body gets the same cap.
    let upload_route = body_limit(
        Router::new().route(ep::SYNC_UPLOAD, post(full::upload)),
        state.config.max_collection_bytes,
    );
    // The media JSON requests are small (at most 25 names); their handlers decode at most
    // `max_auth_body_bytes`, so the router reads no more than that either.
    let media_routes = body_limit(
        Router::new()
            .route(ep::MEDIA_BEGIN, post(media::begin))
            .route(ep::MEDIA_CHANGES, get(media::changes))
            .route(ep::MEDIA_DOWNLOAD, post(media::download))
            .route(ep::MEDIA_SANITY, post(media::sanity)),
        auth_cap,
    );
    // A batch holds up to 100 MiB of files plus zip overhead.
    let media_upload_route = body_limit(
        Router::new().route(ep::MEDIA_UPLOAD, post(media::upload)),
        jade_sync_types::MAX_MEDIA_ZIP_BYTES + 1024 * 1024,
    );
    let v1 = Router::new()
        .merge(auth_routes)
        .merge(account_routes)
        .merge(sync_routes)
        .merge(upload_route)
        .merge(media_routes)
        .merge(media_upload_route)
        .route_layer(middleware::from_fn(require_version));
    Router::new()
        .merge(v1)
        .route(ep::HEALTHZ, get(|| async { "ok" }))
        .route(ep::METRICS, get(metrics))
        .fallback(|| async { ServerError::not_found() })
        .layer(DefaultBodyLimit::max(state.config.max_auth_body_bytes))
        // Must wrap every route and every `DefaultBodyLimit` (here and in `body_limit`): it
        // rewrites the plain-text 413 the body reader returns. axum marks that rejection only
        // by its text body (axum-core 0.5.6 `macros.rs:122-131`), so the check is "a 413
        // that isn't JSON" (every 413 of ours is).
        .layer(middleware::map_response(quota_envelope))
        .layer(middleware::from_fn_with_state(state.clone(), access_log))
        .with_state(state)
}

/// Caps the request bodies of `routes` at `limit` bytes: a declared `Content-Length` over it is
/// refused from the headers (before the body is polled, so hyper never sends `100 Continue` and
/// an `Expect` client never uploads it), and `DefaultBodyLimit` stops bodies without one
/// (SYNC_PROTOCOL §2).
fn body_limit(routes: Router<Arc<AppState>>, limit: u64) -> Router<Arc<AppState>> {
    routes
        .layer(DefaultBodyLimit::max(
            usize::try_from(limit).unwrap_or(usize::MAX),
        ))
        .route_layer(middleware::from_fn_with_state(limit, declared_length_limit))
}

/// `413` when the request declares a body longer than the route's limit.
async fn declared_length_limit(State(limit): State<u64>, request: Request, next: Next) -> Response {
    let declared = request
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|length| length > limit) {
        return too_large();
    }
    next.run(request).await
}

/// The message of every over-cap `413`.
const TOO_LARGE: &str = "request body is larger than allowed";

/// The `413` `quota` error for a body over the route's cap.
fn too_large() -> Response {
    ServerError::new(ErrorKind::Quota, TOO_LARGE)
        .with_status(StatusCode::PAYLOAD_TOO_LARGE)
        .into_response()
}

/// A chunked body over the cap is cut off by the body reader, whose `413` is axum's plain-text
/// rejection. Clients parse the JSON error, so any `413` that isn't JSON becomes the `quota`
/// error our header check sends (SYNC_PROTOCOL §2).
async fn quota_envelope(response: Response) -> Response {
    let is_json = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with(CONTENT_TYPE_JSON));
    if response.status() == StatusCode::PAYLOAD_TOO_LARGE && !is_json {
        return too_large();
    }
    response
}

/// Serves on `config.bind_addr` until `shutdown` resolves.
pub async fn serve(
    state: Arc<AppState>,
    listener: tokio::net::TcpListener,
    shutdown: impl std::future::Future<Output = ()> + Send + 'static,
) -> std::io::Result<()> {
    // Refusals often go out before the body is read; lingering keeps them deliverable
    // (WIN-SYNC-ABORT). The no-op tap_io is there because axum implements
    // ConnectInfo<SocketAddr> only for TcpListener and TapIo, and the orphan rule stops us
    // implementing it for LingerListener.
    axum::serve(
        LingerListener::new(
            listener,
            &state.config,
            DrainBudget::new(DRAINS_PER_IP, DRAINS_TOTAL),
        )
        .tap_io(|_: &mut Lingering| {}),
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown)
    .await
}

/// Canonical form for limits: IPv4-mapped IPv6 becomes IPv4 (so it matches IPv4 CIDRs) and an
/// IPv6 client is reduced to its /64, so rotating addresses inside one prefix share a bucket.
pub(crate) fn canonical(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => IpAddr::V6((u128::from(v6) & !(u128::MAX >> 64)).into()),
        v4 => v4,
    }
}

/// The client address used for per-IP limits (see `canonical`). This is the TCP peer, or (0.0.0.0 for in-process
/// requests without connection info). With `TRUST_PROXY` on and the peer inside
/// `TRUSTED_PROXIES`, `X-Forwarded-For` is walked right to left past trusted proxies and the
/// first untrusted hop is the client. From any other peer the header is ignored.
pub fn client_ip(
    config: &Config,
    ext: &axum::http::Extensions,
    headers: &axum::http::HeaderMap,
) -> IpAddr {
    canonical(raw_client_ip(config, ext, headers))
}

fn raw_client_ip(
    config: &Config,
    ext: &axum::http::Extensions,
    headers: &axum::http::HeaderMap,
) -> IpAddr {
    let peer = ext
        .get::<ConnectInfo<SocketAddr>>()
        .map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |info| info.0.ip());
    let peer = peer.to_canonical();
    let trusted = |ip: IpAddr| {
        let ip = ip.to_canonical();
        config.trusted_proxies.iter().any(|c| c.contains(ip))
    };
    if !config.trust_proxy || !trusted(peer) {
        return peer;
    }
    let mut hop = peer;
    for value in headers.get_all("x-forwarded-for").iter().rev() {
        let Ok(text) = value.to_str() else {
            return hop;
        };
        for part in text.rsplit(',') {
            let Ok(ip) = part.trim().parse::<IpAddr>() else {
                return hop;
            };
            hop = ip;
            if !trusted(ip) {
                return ip;
            }
        }
    }
    hop
}

/// `426` unless the request names our protocol version (SYNC_PROTOCOL §2).
async fn require_version(request: Request, next: Next) -> Response {
    let header = request
        .headers()
        .get(VERSION_HEADER)
        .and_then(|v| v.to_str().ok());
    if !is_supported_version(header) {
        return ServerError::new(
            ErrorKind::Invalid,
            format!("Please update {}", jade_core::brand::APP_NAME),
        )
        .with_status(StatusCode::UPGRADE_REQUIRED)
        .into_response();
    }
    next.run(request).await
}

/// Per-IP request budget for the auth endpoints.
async fn rate_limit(State(state): State<Arc<AppState>>, request: Request, next: Next) -> Response {
    let ip = client_ip(&state.config, request.extensions(), request.headers());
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
        state.metrics.render(users, &state.uploads),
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

#[cfg(test)]
mod client_ip_tests {
    use axum::http::{Extensions, HeaderMap, HeaderValue};

    use super::*;
    use crate::config::Cidr;

    fn ext(peer: &str) -> Extensions {
        let mut e = Extensions::new();
        e.insert(ConnectInfo(SocketAddr::new(peer.parse().unwrap(), 1)));
        e
    }

    fn xff(v: &[&str]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for x in v {
            h.append("x-forwarded-for", HeaderValue::from_str(x).unwrap());
        }
        h
    }

    fn cfg(trust: bool) -> Config {
        let mut c = Config::for_tests(std::path::PathBuf::new());
        c.trust_proxy = trust;
        c.trusted_proxies = vec![Cidr::parse("172.16.0.0/12").unwrap()];
        c
    }

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn header_ignored_when_trust_proxy_is_off() {
        let got = client_ip(&cfg(false), &ext("172.18.0.2"), &xff(&["1.2.3.4"]));
        assert_eq!(got, ip("172.18.0.2"));
    }

    #[test]
    fn header_ignored_from_untrusted_peer() {
        let got = client_ip(&cfg(true), &ext("203.0.113.9"), &xff(&["1.2.3.4"]));
        assert_eq!(got, ip("203.0.113.9"));
    }

    #[test]
    fn header_honoured_from_trusted_peer() {
        let got = client_ip(&cfg(true), &ext("172.18.0.2"), &xff(&["198.51.100.7"]));
        assert_eq!(got, ip("198.51.100.7"));
    }

    #[test]
    fn spoofed_leftmost_entries_are_skipped() {
        let got = client_ip(
            &cfg(true),
            &ext("172.18.0.2"),
            &xff(&["9.9.9.9, 198.51.100.7"]),
        );
        assert_eq!(got, ip("198.51.100.7"));
        let got = client_ip(
            &cfg(true),
            &ext("172.18.0.2"),
            &xff(&["9.9.9.9", "198.51.100.7, 172.20.0.5"]),
        );
        assert_eq!(got, ip("198.51.100.7"));
    }

    #[test]
    fn mapped_ipv6_peer_matches_ipv4_trusted_proxies() {
        let got = client_ip(
            &cfg(true),
            &ext("::ffff:172.18.0.2"),
            &xff(&["198.51.100.7"]),
        );
        assert_eq!(got, ip("198.51.100.7"));
        let got = client_ip(&cfg(true), &ext("::ffff:203.0.113.9"), &xff(&["1.2.3.4"]));
        assert_eq!(
            got,
            ip("203.0.113.9"),
            "untrusted mapped peer: header ignored"
        );
    }

    #[test]
    fn ipv6_clients_share_a_bucket_per_64() {
        let a = client_ip(&cfg(false), &ext("2001:db8:1:2::1"), &HeaderMap::new());
        let b = client_ip(&cfg(false), &ext("2001:db8:1:2:ffff::9"), &HeaderMap::new());
        let c = client_ip(&cfg(false), &ext("2001:db8:1:3::1"), &HeaderMap::new());
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a, ip("2001:db8:1:2::"));
    }

    #[test]
    fn garbage_header_falls_back_to_the_proxy() {
        let got = client_ip(&cfg(true), &ext("172.18.0.2"), &xff(&["nonsense"]));
        assert_eq!(got, ip("172.18.0.2"));
        let got = client_ip(&cfg(true), &ext("172.18.0.2"), &HeaderMap::new());
        assert_eq!(got, ip("172.18.0.2"));
    }
}

#[cfg(test)]
mod version_message_tests {
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;

    use super::*;

    /// The 426 body is shown to users, so it names the product through `APP_NAME` (A-NAME-JADE).
    #[tokio::test]
    async fn upgrade_required_names_the_product() {
        let app = Router::new()
            .route("/", get(|| async { "ok" }))
            .layer(middleware::from_fn(require_version));
        let reply = app
            .oneshot(Request::get("/").body(axum::body::Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(reply.status(), StatusCode::UPGRADE_REQUIRED);
        let body = reply.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(
            json["error"]["message"],
            format!("Please update {}", jade_core::brand::APP_NAME)
        );
    }
}
