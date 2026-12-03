//! In-process integration tests for the account endpoints (P13.02, SYNC_PROTOCOL §1–§3, §7).
//! Requests go straight into the router (no sockets), except one test that binds 127.0.0.1.

// Test binary: helpers outside `#[test]` fns may unwrap (clippy.toml only exempts test fns).
#![allow(clippy::unwrap_used)]

use std::io::Write as _;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use jade_sync_server::app::AppState;
use jade_sync_server::clock::ManualClock;
use jade_sync_server::{Config, router};
use jade_sync_types::account::{AccountInfo, TokenResponse};
use jade_sync_types::codec::compress;
use jade_sync_types::endpoints as ep;
use jade_sync_types::{ErrorResponse, VERSION_HEADER};
use serde_json::{Value, json};
use tower::ServiceExt;

const PASSWORD: &str = "correct horse battery";
const T0: i64 = 1_800_000_000;

struct Harness {
    app: Router,
    clock: Arc<ManualClock>,
    data_dir: PathBuf,
}

fn scratch_dir() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "sync-accounts-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn harness_with(tweak: impl FnOnce(&mut Config)) -> Harness {
    let data_dir = scratch_dir();
    let mut config = Config::for_tests(data_dir.clone());
    tweak(&mut config);
    let clock = Arc::new(ManualClock::new(T0));
    let state = AppState::new(config, clock.clone()).unwrap();
    Harness {
        app: router(state),
        clock,
        data_dir,
    }
}

fn harness() -> Harness {
    harness_with(|_| {})
}

struct Reply {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    body: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
    fn tokens(&self) -> TokenResponse {
        assert_eq!(
            self.status,
            StatusCode::OK,
            "{}",
            String::from_utf8_lossy(&self.body)
        );
        serde_json::from_slice(&self.body).unwrap()
    }
    fn error_kind(&self) -> String {
        let err: ErrorResponse = serde_json::from_slice(&self.body).unwrap();
        err.error.kind.as_str().to_owned()
    }
}

impl Harness {
    async fn send(&self, request: Request<Body>) -> Reply {
        self.send_from(request, [10, 0, 0, 1]).await
    }

    async fn send_from(&self, mut request: Request<Body>, ip: [u8; 4]) -> Reply {
        request
            .extensions_mut()
            .insert(ConnectInfo(SocketAddr::from((ip, 40000))));
        let response = self.app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec();
        Reply {
            status,
            headers,
            body,
        }
    }

    async fn post(&self, path: &str, body: Value) -> Reply {
        self.send(post(path, &body, None)).await
    }

    async fn register(&self, email: &str) -> TokenResponse {
        self.post(
            ep::AUTH_REGISTER,
            json!({"email": email, "password": PASSWORD}),
        )
        .await
        .tokens()
    }

    async fn login_from(&self, email: &str, password: &str, ip: [u8; 4]) -> Reply {
        self.send_from(
            post(
                ep::AUTH_LOGIN,
                &json!({"email": email, "password": password}),
                None,
            ),
            ip,
        )
        .await
    }

    async fn login(&self, email: &str, password: &str) -> Reply {
        self.login_from(email, password, [10, 0, 0, 1]).await
    }

    async fn account(&self, access: &str) -> Reply {
        self.send(request("GET", ep::ACCOUNT, Body::empty(), Some(access)))
            .await
    }
}

fn request(method: &str, path: &str, body: Body, bearer: Option<&str>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header(VERSION_HEADER, "1")
        .header("content-type", "application/json");
    if let Some(token) = bearer {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    builder.body(body).unwrap()
}

fn post(path: &str, body: &Value, bearer: Option<&str>) -> Request<Body> {
    request("POST", path, Body::from(body.to_string()), bearer)
}

#[tokio::test]
async fn healthz_and_metrics_need_no_version_or_auth() {
    let h = harness();
    let r = h
        .send(Request::get(ep::HEALTHZ).body(Body::empty()).unwrap())
        .await;
    assert_eq!((r.status, r.body.as_slice()), (StatusCode::OK, &b"ok"[..]));
    h.register("a@b.c").await;
    let r = h
        .send(Request::get(ep::METRICS).body(Body::empty()).unwrap())
        .await;
    assert_eq!(r.status, StatusCode::OK);
    let text = String::from_utf8(r.body).unwrap();
    assert!(text.contains("jade_registrations_total 1"), "{text}");
    assert!(text.contains("jade_users 1"), "{text}");
}

#[tokio::test]
async fn protocol_routes_require_the_version_header() {
    let h = harness();
    for version in [None, Some("0"), Some("2"), Some("x")] {
        let mut b = Request::post(ep::AUTH_LOGIN).header("content-type", "application/json");
        if let Some(v) = version {
            b = b.header(VERSION_HEADER, v);
        }
        let r = h.send(b.body(Body::from("{}")).unwrap()).await;
        assert_eq!(r.status, StatusCode::UPGRADE_REQUIRED, "{version:?}");
        assert_eq!(r.error_kind(), "invalid");
    }
}

#[tokio::test]
async fn unknown_routes_are_json_404() {
    let h = harness();
    let r = h
        .send(request("GET", "/v1/nope", Body::empty(), None))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    assert_eq!(r.error_kind(), "invalid");
}

#[tokio::test]
async fn register_validates_and_signs_in() {
    let h = harness();
    let tokens = h.register("  Ann@Example.com ").await;
    assert_eq!(tokens.access_token.len(), 64);
    assert_eq!(tokens.access_expires_in, 3600);
    assert_eq!(tokens.refresh_expires_in, 90 * 24 * 3600);
    let info: AccountInfo =
        serde_json::from_slice(&h.account(&tokens.access_token).await.body).unwrap();
    assert_eq!(info.email, "ann@example.com");
    assert_eq!(info.created_at, T0);
    assert_eq!(info.usage.collection_bytes, 0);

    let dup = h
        .post(
            ep::AUTH_REGISTER,
            json!({"email": "ANN@example.com", "password": PASSWORD}),
        )
        .await;
    assert_eq!(
        (dup.status, dup.error_kind().as_str()),
        (StatusCode::CONFLICT, "conflict")
    );

    let short = h
        .post(
            ep::AUTH_REGISTER,
            json!({"email": "b@b.c", "password": "123456789"}),
        )
        .await;
    assert_eq!(
        (short.status, short.error_kind().as_str()),
        (StatusCode::BAD_REQUEST, "invalid")
    );

    let bad_email = h
        .post(
            ep::AUTH_REGISTER,
            json!({"email": "nope", "password": PASSWORD}),
        )
        .await;
    assert_eq!(bad_email.status, StatusCode::BAD_REQUEST);

    let malformed = h
        .send(request("POST", ep::AUTH_REGISTER, Body::from("{"), None))
        .await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn registration_can_be_disabled() {
    let h = harness_with(|c| c.allow_registration = false);
    let r = h
        .post(
            ep::AUTH_REGISTER,
            json!({"email": "a@b.c", "password": PASSWORD}),
        )
        .await;
    assert_eq!(
        (r.status, r.error_kind().as_str()),
        (StatusCode::FORBIDDEN, "auth")
    );
}

#[tokio::test]
async fn login_checks_the_password() {
    let h = harness();
    h.register("a@b.c").await;
    let wrong = h.login("a@b.c", "wrong password!").await;
    assert_eq!(
        (wrong.status, wrong.error_kind().as_str()),
        (StatusCode::UNAUTHORIZED, "auth")
    );
    let unknown = h.login("x@b.c", PASSWORD).await;
    assert_eq!(unknown.status, StatusCode::UNAUTHORIZED);
    assert_eq!(unknown.json(), wrong.json(), "no account enumeration");
    let ok = h.login("A@B.C", PASSWORD).await.tokens();
    assert_eq!(h.account(&ok.access_token).await.status, StatusCode::OK);
}

#[tokio::test]
async fn brute_force_locks_the_account_with_backoff() {
    let h = harness();
    h.register("a@b.c").await;
    for _ in 0..5 {
        assert_eq!(
            h.login("a@b.c", "guess guess guess").await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    // Locked for this client: even the right password is refused.
    let locked = h.login("a@b.c", PASSWORD).await;
    assert_eq!(
        (locked.status, locked.error_kind().as_str()),
        (StatusCode::TOO_MANY_REQUESTS, "auth")
    );
    assert_eq!(locked.headers["retry-after"], "60");
    // Another account is unaffected.
    h.register("other@b.c").await;
    assert_eq!(
        h.login_from("other@b.c", PASSWORD, [10, 9, 9, 9])
            .await
            .status,
        StatusCode::OK
    );

    h.clock.advance(60);
    // One more failure doubles the lockout.
    assert_eq!(
        h.login("a@b.c", "guess guess guess").await.status,
        StatusCode::UNAUTHORIZED
    );
    let locked = h.login("a@b.c", PASSWORD).await;
    assert_eq!(locked.headers["retry-after"], "120");
    h.clock.advance(120);
    h.login("a@b.c", PASSWORD).await.tokens();
    // Success resets the counter.
    assert_eq!(
        h.login("a@b.c", "guess guess guess").await.status,
        StatusCode::UNAUTHORIZED
    );
    h.login("a@b.c", PASSWORD).await.tokens();
}

#[tokio::test]
async fn an_attacker_cannot_lock_the_victim_out_from_another_ip() {
    let h = harness();
    h.register("a@b.c").await;
    for _ in 0..5 {
        let r = h
            .login_from("a@b.c", "guess guess guess", [10, 6, 6, 6])
            .await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    }
    let attacker = h.login_from("a@b.c", PASSWORD, [10, 6, 6, 6]).await;
    assert_eq!(
        attacker.status,
        StatusCode::TOO_MANY_REQUESTS,
        "attacker locks itself"
    );
    h.login_from("a@b.c", PASSWORD, [10, 1, 1, 1])
        .await
        .tokens();
}

/// Per-client threshold 2, so the per-email limit across all IPs is 40.
async fn trip_the_email_limit(h: &Harness) {
    for i in 0..20u8 {
        for _ in 0..2 {
            let r = h
                .login_from("a@b.c", "guess guess guess", [10, 7, 0, i + 1])
                .await;
            assert_eq!(r.status, StatusCode::UNAUTHORIZED);
        }
    }
}

#[tokio::test]
async fn a_botnet_guessing_one_account_trips_the_email_limit() {
    let h = harness_with(|c| c.lockout_threshold = 2);
    h.register("a@b.c").await;
    trip_the_email_limit(&h).await;
    let fresh = h.login_from("a@b.c", PASSWORD, [10, 8, 8, 8]).await;
    assert_eq!(
        fresh.status,
        StatusCode::TOO_MANY_REQUESTS,
        "fresh IP, right password"
    );
    // Other accounts are unaffected.
    h.register("other@b.c").await;
    h.login_from("other@b.c", PASSWORD, [10, 8, 8, 8])
        .await
        .tokens();
}

#[tokio::test]
async fn the_real_user_still_logs_in_from_a_known_ip_while_the_email_limit_is_tripped() {
    let h = harness_with(|c| c.lockout_threshold = 2);
    h.register("a@b.c").await;
    h.login_from("a@b.c", PASSWORD, [10, 1, 1, 1])
        .await
        .tokens();
    trip_the_email_limit(&h).await;
    h.login_from("a@b.c", PASSWORD, [10, 1, 1, 1])
        .await
        .tokens();
    // The limit lapses after a quiet hour or so.
    h.clock.advance(3 * 60 * 60);
    h.login_from("a@b.c", PASSWORD, [10, 8, 8, 8])
        .await
        .tokens();
}

#[tokio::test]
async fn brute_force_across_accounts_locks_the_ip() {
    let h = harness();
    h.register("victim@b.c").await;
    for i in 0..20 {
        let r = h.login(&format!("user{i}@b.c"), "guess guess guess").await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED, "attempt {i}");
    }
    let r = h.login("victim@b.c", PASSWORD).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        h.login_from("victim@b.c", PASSWORD, [10, 0, 0, 2])
            .await
            .status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn auth_endpoints_are_rate_limited_per_ip() {
    let h = harness_with(|c| c.auth_rate_per_minute = 3);
    for _ in 0..3 {
        assert_eq!(
            h.login("a@b.c", PASSWORD).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    let r = h.login("a@b.c", PASSWORD).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(r.headers.contains_key("retry-after"));
    assert_eq!(
        h.login_from("a@b.c", PASSWORD, [10, 0, 0, 7]).await.status,
        StatusCode::UNAUTHORIZED
    );
    h.clock.advance(60);
    assert_eq!(
        h.login("a@b.c", PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn refresh_rotates_and_logout_revokes() {
    let h = harness();
    let first = h.register("a@b.c").await;
    let second = h
        .post(
            ep::AUTH_REFRESH,
            json!({"refresh_token": first.refresh_token}),
        )
        .await
        .tokens();
    assert_ne!(second.access_token, first.access_token);
    assert_eq!(
        h.account(&first.access_token).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(h.account(&second.access_token).await.status, StatusCode::OK);
    let reuse = h
        .post(
            ep::AUTH_REFRESH,
            json!({"refresh_token": first.refresh_token}),
        )
        .await;
    assert_eq!(reuse.status, StatusCode::UNAUTHORIZED);

    // A second device keeps working when the first logs out.
    let other = h.login("a@b.c", PASSWORD).await.tokens();
    let out = h
        .post(
            ep::AUTH_LOGOUT,
            json!({"refresh_token": second.refresh_token}),
        )
        .await;
    assert_eq!(out.status, StatusCode::OK);
    assert_eq!(
        h.account(&second.access_token).await.status,
        StatusCode::UNAUTHORIZED
    );
    let r = h
        .post(
            ep::AUTH_REFRESH,
            json!({"refresh_token": second.refresh_token}),
        )
        .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert_eq!(h.account(&other.access_token).await.status, StatusCode::OK);
    // Logout is idempotent.
    let again = h
        .post(
            ep::AUTH_LOGOUT,
            json!({"refresh_token": second.refresh_token}),
        )
        .await;
    assert_eq!(again.status, StatusCode::OK);
}

#[tokio::test]
async fn tokens_expire() {
    let h = harness();
    let t = h.register("a@b.c").await;
    h.clock.advance(3599);
    assert_eq!(h.account(&t.access_token).await.status, StatusCode::OK);
    h.clock.advance(1);
    assert_eq!(
        h.account(&t.access_token).await.status,
        StatusCode::UNAUTHORIZED
    );
    let t = h
        .post(ep::AUTH_REFRESH, json!({"refresh_token": t.refresh_token}))
        .await
        .tokens();
    h.clock.advance(90 * 24 * 3600);
    let r = h
        .post(ep::AUTH_REFRESH, json!({"refresh_token": t.refresh_token}))
        .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn bad_bearer_tokens_are_rejected() {
    let h = harness();
    let t = h.register("a@b.c").await;
    for auth in [
        String::new(),
        "Bearer".into(),
        "Bearer ".into(),
        format!("Basic {}", t.access_token),
        format!("Bearer {}", t.refresh_token),
        "Bearer 00".into(),
    ] {
        let mut req = request("GET", ep::ACCOUNT, Body::empty(), None);
        if !auth.is_empty() {
            req.headers_mut()
                .insert("authorization", auth.parse().unwrap());
        }
        let r = h.send(req).await;
        assert_eq!(
            (r.status, r.error_kind().as_str()),
            (StatusCode::UNAUTHORIZED, "auth"),
            "{auth}"
        );
    }
}

#[tokio::test]
async fn delete_account_needs_the_password_and_removes_everything() {
    let h = harness();
    let t = h.register("a@b.c").await;
    let user_dir = h.data_dir.join("users/1");
    std::fs::create_dir_all(&user_dir).unwrap();
    std::fs::File::create(user_dir.join("collection.db"))
        .unwrap()
        .write_all(b"0123456789")
        .unwrap();
    let info: AccountInfo = serde_json::from_slice(&h.account(&t.access_token).await.body).unwrap();
    assert_eq!(info.usage.collection_bytes, 10);

    let del = |password: &str| {
        request(
            "DELETE",
            ep::ACCOUNT,
            Body::from(json!({"password": password}).to_string()),
            Some(&t.access_token),
        )
    };
    let wrong = h.send(del("not the password")).await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
    assert!(user_dir.exists());

    let ok = h.send(del(PASSWORD)).await;
    assert_eq!(ok.status, StatusCode::OK);
    assert!(!user_dir.exists());
    assert_eq!(
        h.account(&t.access_token).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        h.login("a@b.c", PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    // The email can be registered again.
    h.register("a@b.c").await;
}

#[tokio::test]
async fn export_without_a_collection_is_404_and_reset_is_off() {
    let h = harness();
    let t = h.register("a@b.c").await;
    let r = h
        .send(request(
            "GET",
            ep::ACCOUNT_EXPORT,
            Body::empty(),
            Some(&t.access_token),
        ))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = h
        .send(request("GET", ep::ACCOUNT_EXPORT, Body::empty(), None))
        .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    for path in [
        ep::AUTH_PASSWORD_RESET_REQUEST,
        ep::AUTH_PASSWORD_RESET_CONFIRM,
    ] {
        let r = h.post(path, json!({"email": "a@b.c"})).await;
        assert_eq!(r.status, StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn bodies_are_size_limited_and_zstd_is_accepted() {
    let h = harness();
    let huge = json!({"email": "a@b.c", "password": "x".repeat(100 * 1024)});
    let r = h.post(ep::AUTH_REGISTER, huge).await;
    assert_eq!(r.status, StatusCode::PAYLOAD_TOO_LARGE);

    // A small zstd body that inflates past the limit (decompression bomb).
    let bomb = compress(
        json!({"email": "a@b.c", "password": "x".repeat(1 << 20)})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    assert!(bomb.len() < 64 * 1024);
    let mut req = request("POST", ep::AUTH_REGISTER, Body::from(bomb), None);
    req.headers_mut()
        .insert("content-encoding", "zstd".parse().unwrap());
    let r = h.send(req).await;
    assert_eq!(
        (r.status, r.error_kind().as_str()),
        (StatusCode::PAYLOAD_TOO_LARGE, "quota")
    );

    let body = compress(
        json!({"email": "z@b.c", "password": PASSWORD})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    let mut req = request("POST", ep::AUTH_REGISTER, Body::from(body), None);
    req.headers_mut()
        .insert("content-encoding", "zstd".parse().unwrap());
    h.send(req).await.tokens();

    let mut req = request("POST", ep::AUTH_LOGIN, Body::from("{}"), None);
    req.headers_mut()
        .insert("content-encoding", "br".parse().unwrap());
    assert_eq!(h.send(req).await.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn serves_on_loopback() {
    let data_dir = scratch_dir();
    let state = AppState::with_system_clock(Config::for_tests(data_dir)).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    assert!(addr.ip().is_loopback());
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let server = tokio::spawn(jade_sync_server::serve(state, listener, async {
        let _ = stop_rx.await;
    }));
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    stream
        .write_all(b"GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        .await
        .unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    assert!(response.ends_with("ok"), "{response}");
    // Close like a real client; graceful shutdown would otherwise wait out the linger.
    drop(stream);
    stop_tx.send(()).unwrap();
    server.await.unwrap().unwrap();
}

fn login_with_xff(xff: &str) -> Request<Body> {
    let mut req = post(
        ep::AUTH_LOGIN,
        &serde_json::json!({"email": "a@b.c", "password": PASSWORD}),
        None,
    );
    req.headers_mut()
        .insert("x-forwarded-for", xff.parse().unwrap());
    req
}

#[tokio::test]
async fn spoofed_forwarded_for_cannot_dodge_the_ip_limit() {
    // Default config: TRUST_PROXY off, so rotating X-Forwarded-For changes nothing.
    let h = harness_with(|c| c.auth_rate_per_minute = 2);
    for i in 0..4 {
        let r = h.send(login_with_xff(&format!("1.2.3.{i}"))).await;
        let want = if i < 2 {
            StatusCode::UNAUTHORIZED
        } else {
            StatusCode::TOO_MANY_REQUESTS
        };
        assert_eq!(r.status, want, "attempt {i}");
    }
}

#[tokio::test]
async fn trusted_proxy_gives_each_client_its_own_budget() {
    let h = harness_with(|c| {
        c.auth_rate_per_minute = 2;
        c.trust_proxy = true;
        c.trusted_proxies = vec![jade_sync_server::config::Cidr::parse("10.0.0.0/8").unwrap()];
    });
    for _ in 0..2 {
        let r = h.send(login_with_xff("1.1.1.1")).await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    }
    let r = h.send(login_with_xff("1.1.1.1")).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
    let r = h.send(login_with_xff("2.2.2.2")).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}
