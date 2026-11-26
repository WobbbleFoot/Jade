//! Sync accounts on the client (CCR-27): sign in, register, who-am-I, and the numbers the
//! full-sync dialog shows. Tokens are never returned to the UI; only [`SyncIdentity`] is.

use athena_sync_types::{
    LoginRequest, MetaRequest, MetaResponse, RegisterRequest, TokenResponse, endpoints as ep,
    password_meets_policy,
};
use serde::{Deserialize, Serialize};

use super::client::Client;
use super::reason;
use super::transport::{HttpTransport, SyncTransport};
use super::{StoredSyncAuth, SyncAuth, SyncAuthStore};
use crate::collection::Collection;
use crate::error::{AppError, Result};

/// Who is signed in (never contains a secret).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SyncIdentity {
    pub server_url: String,
    pub username: String,
}

/// What one side of a sync holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SideCounts {
    pub notes: u64,
    pub cards: u64,
    pub revlog: u64,
}

/// Local versus server contents, for the "choose upload or download" dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FullSyncSummary {
    pub local: SideCounts,
    pub server: SideCounts,
    /// When this device last synced successfully, Unix ms; `None` = never.
    pub local_last_sync: Option<i64>,
    /// When this device's collection last changed, Unix ms.
    pub local_modified: i64,
    /// When the server's collection last changed, Unix ms.
    pub server_modified: i64,
}

fn token_auth(endpoint: &str, tokens: TokenResponse) -> SyncAuth {
    SyncAuth {
        endpoint: endpoint.to_owned(),
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
    }
}

/// Signs in through `transport`. The server calls the account name "email"; the client treats
/// it as an opaque username.
pub fn login_with(
    transport: &dyn SyncTransport,
    endpoint: &str,
    username: &str,
    password: &str,
) -> Result<SyncAuth> {
    let client = Client::new(transport, None);
    let tokens: TokenResponse = client.post(
        ep::AUTH_LOGIN,
        &LoginRequest {
            email: username.to_owned(),
            password: password.to_owned(),
        },
    )?;
    Ok(token_auth(endpoint, tokens))
}

/// Creates an account through `transport`; the new account is signed in.
pub fn register_with(
    transport: &dyn SyncTransport,
    endpoint: &str,
    username: &str,
    password: &str,
) -> Result<SyncAuth> {
    if !password_meets_policy(password) {
        return Err(reason::with_reason(
            AppError::invalid_input("the password is too short"),
            reason::WEAK_PASSWORD,
        ));
    }
    let client = Client::new(transport, None);
    let tokens: TokenResponse = client.post(
        ep::AUTH_REGISTER,
        &RegisterRequest {
            email: username.to_owned(),
            password: password.to_owned(),
        },
    )?;
    Ok(token_auth(endpoint, tokens))
}

fn save(store: &dyn SyncAuthStore, auth: SyncAuth, username: &str) -> Result<()> {
    store.save(&StoredSyncAuth {
        auth,
        username: username.to_owned(),
    })
}

/// `sync_login`: signs in over HTTP(S) and stores the tokens.
pub fn sync_login(
    store: &dyn SyncAuthStore,
    endpoint: &str,
    username: &str,
    password: &str,
) -> Result<()> {
    let transport = HttpTransport::new(endpoint).map_err(reason::ensure_reason)?;
    let auth =
        login_with(&transport, endpoint, username, password).map_err(reason::ensure_reason)?;
    save(store, auth, username)
}

/// `sync_register`: creates the account, then keeps the session (signed in on success).
pub fn sync_register(
    store: &dyn SyncAuthStore,
    endpoint: &str,
    username: &str,
    password: &str,
) -> Result<()> {
    let transport = HttpTransport::new(endpoint).map_err(reason::ensure_reason)?;
    let auth =
        register_with(&transport, endpoint, username, password).map_err(reason::ensure_reason)?;
    save(store, auth, username)
}

/// `sync_whoami`: the stored server and username, or `None` when signed out.
pub fn sync_whoami(store: &dyn SyncAuthStore) -> Result<Option<SyncIdentity>> {
    Ok(store.load()?.map(|stored| SyncIdentity {
        server_url: stored.auth.endpoint,
        username: stored.username,
    }))
}

fn side(counts: &athena_sync_types::SanityCounts) -> SideCounts {
    SideCounts {
        notes: counts.notes,
        cards: counts.cards,
        revlog: counts.revlog,
    }
}

impl Collection {
    /// Local and server totals (one read-only `meta` request).
    pub fn full_sync_summary_with(
        &self,
        transport: &dyn SyncTransport,
        auth: &SyncAuth,
    ) -> Result<FullSyncSummary> {
        let client = Client::new(transport, Some(&auth.access_token));
        let local = self.sync_meta()?;
        let meta: MetaResponse = client.post(
            ep::SYNC_META,
            &MetaRequest {
                client_version: super::session::client_version(),
                scm: local.schema_modified,
                modified: local.modified,
                last_sync_usn: local.usn,
                empty: local.empty,
                pending_changes: false,
                want_counts: true,
            },
        )?;
        let server = meta.counts.ok_or_else(|| {
            reason::with_reason(
                AppError::io("the server did not send its counts"),
                reason::SERVER,
            )
        })?;
        Ok(FullSyncSummary {
            local: side(&self.sync_sanity_counts()?),
            server: side(&server),
            local_last_sync: (local.last_sync > 0).then_some(local.last_sync),
            local_modified: local.modified,
            server_modified: meta.modified,
        })
    }

    /// `sync_full_sync_summary` over HTTP(S).
    pub fn full_sync_summary(&self, auth: &SyncAuth) -> Result<FullSyncSummary> {
        let transport = HttpTransport::new(&auth.endpoint).map_err(reason::ensure_reason)?;
        self.full_sync_summary_with(&transport, auth)
            .map_err(reason::ensure_reason)
    }
}
