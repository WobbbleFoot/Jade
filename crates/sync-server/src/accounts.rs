//! Account endpoints (SYNC_PROTOCOL §3).

use std::sync::Arc;

use athena_sync_types::account::{
    ACCESS_TOKEN_TTL_SECS, AccountInfo, AccountUsage, DeleteAccountRequest, LoginRequest,
    LogoutRequest, REFRESH_TOKEN_TTL_SECS, RefreshRequest, RegisterRequest, TokenResponse,
    password_meets_policy,
};
use athena_sync_types::{Empty, ErrorKind};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};

use crate::app::{AppState, AuthUser, client_ip};
use crate::db::TokenHashes;
use crate::metrics::Metrics;
use crate::password;
use crate::wire::{ServerError, Wire, decode_body};

/// Longest accepted email (RFC 5321 path limit).
pub const MAX_EMAIL_LEN: usize = 254;
/// Longest accepted password, in bytes, so hashing cost stays bounded.
pub const MAX_PASSWORD_BYTES: usize = 1024;

/// The collection file inside a user's directory (SYNC_PROTOCOL §1).
pub const COLLECTION_FILE: &str = "collection.db";

type Result<T> = std::result::Result<T, ServerError>;

/// Trims and lowercases an email and checks its basic shape: one `@`, both sides non-empty,
/// no whitespace or control characters.
pub fn normalize_email(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    let (local, domain) = email.split_once('@')?;
    let ok = !local.is_empty()
        && !domain.is_empty()
        && !domain.contains('@')
        && email.len() <= MAX_EMAIL_LEN
        && !email.chars().any(|c| c.is_whitespace() || c.is_control());
    ok.then_some(email)
}

fn check_password_shape(password: &str) -> Result<()> {
    if !password_meets_policy(password) {
        return Err(ServerError::invalid(
            "password must be at least 10 characters",
        ));
    }
    if password.len() > MAX_PASSWORD_BYTES {
        return Err(ServerError::invalid("password too long"));
    }
    Ok(())
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> std::result::Result<T, crate::db::DbError> + Send + 'static,
) -> Result<T> {
    Ok(tokio::task::spawn_blocking(f).await??)
}

/// A fresh token pair: the response for the client and the hashes to store.
fn new_pair(state: &AppState) -> (TokenResponse, TokenHashes) {
    let now = state.now();
    let access = password::new_token();
    let refresh = password::new_token();
    let hashes = TokenHashes {
        access_hash: password::token_hash(&access),
        access_expires_at: now.saturating_add_unsigned(ACCESS_TOKEN_TTL_SECS),
        refresh_hash: password::token_hash(&refresh),
        refresh_expires_at: now.saturating_add_unsigned(REFRESH_TOKEN_TTL_SECS),
    };
    let response = TokenResponse {
        access_token: access,
        refresh_token: refresh,
        access_expires_in: ACCESS_TOKEN_TTL_SECS,
        refresh_expires_in: REFRESH_TOKEN_TTL_SECS,
    };
    (response, hashes)
}

async fn start_session(state: &Arc<AppState>, user_id: i64) -> Result<TokenResponse> {
    let (response, hashes) = new_pair(state);
    let session_id = password::new_token();
    let store = state.store.clone();
    let now = state.now();
    blocking(move || store.create_session(user_id, &session_id, &hashes, now)).await?;
    Ok(response)
}

/// `POST /v1/auth/register`.
pub async fn register(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<TokenResponse>> {
    if !state.config.allow_registration {
        return Err(ServerError::auth("registration is disabled on this server")
            .with_status(StatusCode::FORBIDDEN));
    }
    let req: RegisterRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    let email = normalize_email(&req.email).ok_or_else(|| ServerError::invalid("invalid email"))?;
    check_password_shape(&req.password)?;
    let cost = state.config.hash_cost;
    let password = req.password;
    let hash = tokio::task::spawn_blocking(move || password::hash_password(&password, cost))
        .await?
        .map_err(ServerError::internal)?;
    let store = state.store.clone();
    let now = state.now();
    let user_id = blocking(move || store.create_user(&email, &hash, now))
        .await?
        .ok_or_else(|| ServerError::new(ErrorKind::Conflict, "email already registered"))?;
    Metrics::inc(&state.metrics.registrations);
    tracing::info!(user_id, "account registered");
    Ok(Wire(start_session(&state, user_id).await?))
}

/// Checks `password` for `email` with lockout bookkeeping. Returns the user id.
async fn authenticate(
    state: &Arc<AppState>,
    ip: std::net::IpAddr,
    email: String,
    password: String,
) -> Result<i64> {
    let now = state.now();
    let key = (email.clone(), ip);
    state
        .ip_lockout
        .check(&ip, now)
        .and_then(|()| state.account_lockout.check(&key, now))
        .map_err(|retry| {
            Metrics::inc(&state.metrics.rate_limited);
            ServerError::rate_limited(retry)
        })?;
    // A botnet guessing one account trips the per-email limit; only clients that logged in to
    // this account before may still try (checked before the password, so a right guess from a
    // fresh IP is refused too).
    if let Err(retry) = state.email_lockout.check(&email, now)
        && !state.known_clients.contains(&key, now)
    {
        Metrics::inc(&state.metrics.rate_limited);
        return Err(ServerError::rate_limited(retry));
    }
    let store = state.store.clone();
    let lookup = email.clone();
    let user = blocking(move || store.user_by_email(&lookup)).await?;
    let (user_id, phc) = match user {
        Some(u) => (Some(u.id), u.password_hash),
        None => (None, state.dummy_hash.clone()),
    };
    let verified =
        tokio::task::spawn_blocking(move || password::verify_password(&password, &phc)).await?;
    match user_id {
        Some(id) if verified => {
            state.account_lockout.record_success(&key);
            state.known_clients.record(&key, now);
            Ok(id)
        }
        _ => {
            Metrics::inc(&state.metrics.login_failures);
            state.account_lockout.record_failure(&key, now);
            state.email_lockout.record_failure(&email, now);
            state.ip_lockout.record_failure(&ip, now);
            tracing::info!(%ip, "failed login");
            Err(ServerError::auth("invalid email or password"))
        }
    }
}

/// `POST /v1/auth/login`.
pub async fn login(
    State(state): State<Arc<AppState>>,
    request_parts: axum::http::Extensions,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<TokenResponse>> {
    let ip = client_ip(&state.config, &request_parts, &headers);
    let req: LoginRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    // A malformed email can't belong to an account; treat it like a wrong password.
    let email = normalize_email(&req.email).unwrap_or_else(|| req.email.trim().to_lowercase());
    if req.password.len() > MAX_PASSWORD_BYTES {
        return Err(ServerError::auth("invalid email or password"));
    }
    let user_id = authenticate(&state, ip, email, req.password).await?;
    Metrics::inc(&state.metrics.logins);
    tracing::info!(user_id, "login");
    Ok(Wire(start_session(&state, user_id).await?))
}

/// `POST /v1/auth/refresh`: rotation; the old refresh token stops working.
pub async fn refresh(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<TokenResponse>> {
    let req: RefreshRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    let old = password::token_hash(&req.refresh_token);
    let (response, hashes) = new_pair(&state);
    let store = state.store.clone();
    let now = state.now();
    blocking(move || store.rotate_refresh(&old, &hashes, now))
        .await?
        .ok_or_else(|| ServerError::auth("invalid or expired refresh token"))?;
    Ok(Wire(response))
}

/// `POST /v1/auth/logout`: revokes the session. Idempotent.
pub async fn logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<Empty>> {
    let req: LogoutRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    let hash = password::token_hash(&req.refresh_token);
    let store = state.store.clone();
    blocking(move || store.delete_session_by_refresh(&hash)).await?;
    Ok(Wire(Empty {}))
}

/// `POST /v1/auth/password-reset/*`: only offered when SMTP is configured (SYNC_PROTOCOL §3).
/// This server has no mail support yet, so the endpoints don't exist.
pub async fn password_reset() -> ServerError {
    ServerError::not_found()
}

fn file_len(path: &std::path::Path) -> u64 {
    std::fs::metadata(path).map_or(0, |m| m.len())
}

/// `GET /v1/account`.
pub async fn account_info(
    State(state): State<Arc<AppState>>,
    AuthUser(user_id): AuthUser,
) -> Result<Wire<AccountInfo>> {
    let store = state.store.clone();
    let user = blocking(move || store.user_by_id(user_id))
        .await?
        .ok_or_else(|| ServerError::auth("account no longer exists"))?;
    let collection = state.user_dir(user_id).join(COLLECTION_FILE);
    let user_dir = state.user_dir(user_id);
    let (media_files, media_bytes) =
        tokio::task::spawn_blocking(move || crate::media::usage(&user_dir)).await?;
    Ok(Wire(AccountInfo {
        email: user.email,
        created_at: user.created_at,
        usage: AccountUsage {
            collection_bytes: file_len(&collection),
            media_bytes,
            media_files,
            quota_bytes: state.config.quota_bytes,
        },
    }))
}

/// `DELETE /v1/account`: needs the password again; removes the user's files, then the account
/// with all sessions and tokens.
pub async fn delete_account(
    State(state): State<Arc<AppState>>,
    request_parts: axum::http::Extensions,
    AuthUser(user_id): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<Empty>> {
    let req: DeleteAccountRequest = decode_body(&headers, &body, state.config.max_auth_body_bytes)?;
    let store = state.store.clone();
    let user = blocking(move || store.user_by_id(user_id))
        .await?
        .ok_or_else(|| ServerError::auth("account no longer exists"))?;
    let ip = client_ip(&state.config, &request_parts, &headers);
    authenticate(&state, ip, user.email, req.password).await?;
    // A running sync is rolled back and its collection closed before the files go.
    let _files = state.sessions.exclusive(user_id).await;
    let dir = state.user_dir(user_id);
    let media = state.media.clone();
    let media_dir = dir.clone();
    // Blobs only this account referenced are deleted; shared ones stay for their other owners.
    tokio::task::spawn_blocking(move || crate::media::release_user(&media, user_id, &media_dir))
        .await??;
    tokio::task::spawn_blocking(move || match std::fs::remove_dir_all(&dir) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err),
        _ => Ok(()),
    })
    .await?
    .map_err(ServerError::internal)?;
    let store = state.store.clone();
    blocking(move || store.delete_user(user_id)).await?;
    tracing::info!(user_id, "account deleted");
    Ok(Wire(Empty {}))
}

/// `GET /v1/account/export`. The server holds no collection until the first sync (P13.03);
/// `.colpkg` packaging of a stored collection arrives with full sync (P13.04).
pub async fn export(
    State(state): State<Arc<AppState>>,
    AuthUser(user_id): AuthUser,
) -> Result<Wire<Empty>> {
    let collection = state.user_dir(user_id).join(COLLECTION_FILE);
    if collection.exists() {
        return Err(
            ServerError::new(ErrorKind::Server, "export is not available yet")
                .with_status(StatusCode::NOT_IMPLEMENTED),
        );
    }
    Err(ServerError::invalid("no collection on the server yet").with_status(StatusCode::NOT_FOUND))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emails_are_normalized_and_validated() {
        assert_eq!(
            normalize_email("  Ann@Example.COM ").as_deref(),
            Some("ann@example.com")
        );
        for bad in ["", "ann", "@x", "ann@", "a@b@c", "a b@c", "a\u{0}@c"] {
            assert_eq!(normalize_email(bad), None, "{bad:?}");
        }
        assert_eq!(normalize_email(&format!("{}@x", "a".repeat(260))), None);
    }
}
