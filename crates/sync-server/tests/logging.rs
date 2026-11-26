//! Logs are JSON and never contain passwords, tokens or request bodies (SYNC_PROTOCOL §1, §7).
//!
//! Its own test binary with a single test, so the global subscriber sees every callsite
//! (tracing caches callsite interest process-wide).

// Test binary: helpers outside `#[test]` fns may unwrap (clippy.toml only exempts test fns).
#![allow(clippy::unwrap_used)]

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use athena_sync_server::app::AppState;
use athena_sync_server::{Config, router};
use athena_sync_types::VERSION_HEADER;
use athena_sync_types::account::TokenResponse;
use athena_sync_types::endpoints as ep;
use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::Request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const PASSWORD: &str = "correct horse battery";

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

async fn send(
    app: &Router,
    method: &str,
    path: &str,
    body: String,
    bearer: Option<&str>,
) -> (u16, String) {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header(VERSION_HEADER, "1")
        .header("content-type", "application/json");
    if let Some(token) = bearer {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    let mut request = builder.body(Body::from(body)).unwrap();
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([10, 0, 0, 1], 4000))));
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

#[tokio::test]
async fn logs_are_json_and_never_contain_secrets() {
    let captured = Captured::default();
    let sink = captured.clone();
    tracing_subscriber::fmt()
        .json()
        .with_writer(move || sink.clone())
        .init();

    let data_dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("sync-logging");
    let _ = std::fs::remove_dir_all(&data_dir);
    let state = AppState::with_system_clock(Config::for_tests(data_dir))
        .await
        .unwrap();
    let app = router(state);

    let (status, body) = send(
        &app,
        "POST",
        ep::AUTH_REGISTER,
        json!({"email": "owner@b.c", "password": PASSWORD}).to_string(),
        None,
    )
    .await;
    assert_eq!(status, 200, "{body}");
    let tokens: TokenResponse = serde_json::from_str(&body).unwrap();
    send(
        &app,
        "POST",
        ep::AUTH_LOGIN,
        json!({"email": "owner@b.c", "password": "wrong-but-secret-pw"}).to_string(),
        None,
    )
    .await;
    let (status, bad_body) = send(
        &app,
        "POST",
        ep::AUTH_REGISTER,
        json!({"email": "q@b.c", "password": 12345, "card": "SECRET CARD TEXT"}).to_string(),
        None,
    )
    .await;
    assert_eq!(status, 400);
    // serde's message would quote the offending value; the response must not.
    assert!(!bad_body.contains("12345"), "{bad_body}");
    send(
        &app,
        "GET",
        ep::ACCOUNT,
        String::new(),
        Some(&tokens.access_token),
    )
    .await;
    send(
        &app,
        "POST",
        ep::AUTH_REFRESH,
        json!({"refresh_token": tokens.refresh_token}).to_string(),
        None,
    )
    .await;

    let logs = String::from_utf8(captured.0.lock().unwrap().clone()).unwrap();
    assert!(logs.lines().count() >= 5, "{logs}");
    for line in logs.lines() {
        let parsed: Value = serde_json::from_str(line).unwrap();
        assert!(parsed.get("level").is_some(), "{line}");
    }
    assert!(logs.contains("\"path\":\"/v1/auth/login\""), "{logs}");
    for secret in [
        PASSWORD,
        "wrong-but-secret-pw",
        tokens.access_token.as_str(),
        tokens.refresh_token.as_str(),
        "SECRET CARD TEXT",
        "12345",
    ] {
        assert!(!logs.contains(secret), "leaked {secret:?} in logs:\n{logs}");
    }
}
