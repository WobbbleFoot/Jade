//! Every endpoint of the protocol: method, path, auth and body types (SYNC_PROTOCOL §3–§5).
//!
//! [`ENDPOINTS`] is the single list; the server routes and the client calls must match it, and it
//! is part of the schema snapshot (`schema/sync-v1.schema.json`).

use schemars::{JsonSchema, Schema, SchemaGenerator};

use crate::Empty;
use crate::account::*;
use crate::codec::{CONTENT_TYPE_ZIP, CONTENT_TYPE_ZSTD};
use crate::collection::*;
use crate::media::*;

pub const AUTH_REGISTER: &str = "/v1/auth/register";
pub const AUTH_LOGIN: &str = "/v1/auth/login";
pub const AUTH_REFRESH: &str = "/v1/auth/refresh";
pub const AUTH_LOGOUT: &str = "/v1/auth/logout";
pub const AUTH_PASSWORD_RESET_REQUEST: &str = "/v1/auth/password-reset/request";
pub const AUTH_PASSWORD_RESET_CONFIRM: &str = "/v1/auth/password-reset/confirm";
pub const ACCOUNT: &str = "/v1/account";
pub const ACCOUNT_EXPORT: &str = "/v1/account/export";
pub const SYNC_META: &str = "/v1/sync/meta";
pub const SYNC_START: &str = "/v1/sync/start";
pub const SYNC_GRAVES: &str = "/v1/sync/graves";
pub const SYNC_SMALL: &str = "/v1/sync/small";
pub const SYNC_CHUNK: &str = "/v1/sync/chunk";
pub const SYNC_SANITY: &str = "/v1/sync/sanity";
pub const SYNC_FINISH: &str = "/v1/sync/finish";
pub const SYNC_ABORT: &str = "/v1/sync/abort";
pub const SYNC_UPLOAD: &str = "/v1/sync/upload";
pub const SYNC_DOWNLOAD: &str = "/v1/sync/download";
pub const MEDIA_BEGIN: &str = "/v1/media/begin";
pub const MEDIA_CHANGES: &str = "/v1/media/changes";
pub const MEDIA_DOWNLOAD: &str = "/v1/media/download";
pub const MEDIA_UPLOAD: &str = "/v1/media/upload";
pub const MEDIA_SANITY: &str = "/v1/media/sanity";

/// Liveness probe (plain text `ok`, no auth, no version header). Not part of the protocol.
pub const HEALTHZ: &str = "/healthz";
/// Prometheus metrics. Not part of the protocol.
pub const METRICS: &str = "/metrics";

/// HTTP method.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Method {
    Get,
    Post,
    Delete,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Method::Get => "GET",
            Method::Post => "POST",
            Method::Delete => "DELETE",
        }
    }
}

/// Produces the schema (or `$ref`) of a body type.
pub type SchemaFn = fn(&mut SchemaGenerator) -> Schema;

/// What a request or response carries.
#[derive(Debug, Clone, Copy)]
pub enum Body {
    /// No body.
    None,
    /// A JSON body (zstd when > 1 KB).
    Json(SchemaFn),
    /// URL query parameters (GET requests).
    Query(SchemaFn),
    /// A raw binary stream with this `Content-Type`.
    Binary(&'static str),
}

/// One endpoint.
#[derive(Debug, Clone, Copy)]
pub struct Endpoint {
    pub method: Method,
    pub path: &'static str,
    /// Requires `Authorization: Bearer <access_token>`.
    pub auth: bool,
    pub request: Body,
    pub response: Body,
}

fn json<T: JsonSchema>() -> Body {
    Body::Json(SchemaGenerator::subschema_for::<T>)
}

fn query<T: JsonSchema>() -> Body {
    Body::Query(SchemaGenerator::subschema_for::<T>)
}

const fn endpoint(
    method: Method,
    path: &'static str,
    auth: bool,
    request: Body,
    response: Body,
) -> Endpoint {
    Endpoint {
        method,
        path,
        auth,
        request,
        response,
    }
}

/// Every protocol endpoint, in SYNC_PROTOCOL order. Errors on any endpoint use
/// [`crate::ErrorResponse`].
pub fn endpoints() -> Vec<Endpoint> {
    use Method::{Delete, Get, Post};
    vec![
        // §3 Accounts
        endpoint(
            Post,
            AUTH_REGISTER,
            false,
            json::<RegisterRequest>(),
            json::<TokenResponse>(),
        ),
        endpoint(
            Post,
            AUTH_LOGIN,
            false,
            json::<LoginRequest>(),
            json::<TokenResponse>(),
        ),
        endpoint(
            Post,
            AUTH_REFRESH,
            false,
            json::<RefreshRequest>(),
            json::<TokenResponse>(),
        ),
        endpoint(
            Post,
            AUTH_LOGOUT,
            false,
            json::<LogoutRequest>(),
            json::<Empty>(),
        ),
        endpoint(
            Post,
            AUTH_PASSWORD_RESET_REQUEST,
            false,
            json::<PasswordResetRequest>(),
            json::<Empty>(),
        ),
        endpoint(
            Post,
            AUTH_PASSWORD_RESET_CONFIRM,
            false,
            json::<PasswordResetConfirm>(),
            json::<Empty>(),
        ),
        endpoint(Get, ACCOUNT, true, Body::None, json::<AccountInfo>()),
        endpoint(
            Delete,
            ACCOUNT,
            true,
            json::<DeleteAccountRequest>(),
            json::<Empty>(),
        ),
        endpoint(
            Get,
            ACCOUNT_EXPORT,
            true,
            Body::None,
            Body::Binary(CONTENT_TYPE_ZIP),
        ),
        // §4.1 Meta
        endpoint(
            Post,
            SYNC_META,
            true,
            json::<MetaRequest>(),
            json::<MetaResponse>(),
        ),
        // §4.2 Incremental sync
        endpoint(
            Post,
            SYNC_START,
            true,
            json::<StartRequest>(),
            json::<StartResponse>(),
        ),
        endpoint(
            Post,
            SYNC_GRAVES,
            true,
            json::<GravesRequest>(),
            json::<Empty>(),
        ),
        endpoint(
            Post,
            SYNC_SMALL,
            true,
            json::<SmallRequest>(),
            json::<SmallResponse>(),
        ),
        endpoint(
            Get,
            SYNC_CHUNK,
            true,
            query::<ChunkQuery>(),
            json::<Chunk>(),
        ),
        endpoint(
            Post,
            SYNC_CHUNK,
            true,
            json::<ChunkUpload>(),
            json::<Empty>(),
        ),
        endpoint(
            Post,
            SYNC_SANITY,
            true,
            json::<SanityRequest>(),
            json::<SanityResponse>(),
        ),
        endpoint(
            Post,
            SYNC_FINISH,
            true,
            json::<FinishRequest>(),
            json::<FinishResponse>(),
        ),
        endpoint(
            Post,
            SYNC_ABORT,
            true,
            json::<AbortRequest>(),
            json::<Empty>(),
        ),
        // §4.3 Full sync
        endpoint(
            Post,
            SYNC_UPLOAD,
            true,
            Body::Binary(CONTENT_TYPE_ZSTD),
            json::<FullUploadResponse>(),
        ),
        endpoint(
            Get,
            SYNC_DOWNLOAD,
            true,
            Body::None,
            Body::Binary(CONTENT_TYPE_ZSTD),
        ),
        // §5 Media
        endpoint(
            Post,
            MEDIA_BEGIN,
            true,
            Body::None,
            json::<MediaBeginResponse>(),
        ),
        endpoint(
            Get,
            MEDIA_CHANGES,
            true,
            query::<MediaChangesQuery>(),
            json::<MediaChangesResponse>(),
        ),
        endpoint(
            Post,
            MEDIA_DOWNLOAD,
            true,
            json::<MediaDownloadRequest>(),
            Body::Binary(CONTENT_TYPE_ZIP),
        ),
        endpoint(
            Post,
            MEDIA_UPLOAD,
            true,
            Body::Binary(CONTENT_TYPE_ZIP),
            json::<MediaUploadResponse>(),
        ),
        endpoint(
            Post,
            MEDIA_SANITY,
            true,
            json::<MediaSanityRequest>(),
            json::<MediaSanityResponse>(),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn method_and_path_pairs_are_unique() {
        let mut seen = HashSet::new();
        for endpoint in endpoints() {
            assert!(
                seen.insert((endpoint.method, endpoint.path)),
                "duplicate {} {}",
                endpoint.method.as_str(),
                endpoint.path
            );
        }
    }

    #[test]
    fn only_registration_login_and_token_endpoints_skip_auth() {
        // SYNC_PROTOCOL §3: everything except the token endpoints needs a bearer token.
        let public: Vec<&str> = endpoints()
            .iter()
            .filter(|e| !e.auth)
            .map(|e| e.path)
            .collect();
        assert_eq!(
            public,
            [
                AUTH_REGISTER,
                AUTH_LOGIN,
                AUTH_REFRESH,
                AUTH_LOGOUT,
                AUTH_PASSWORD_RESET_REQUEST,
                AUTH_PASSWORD_RESET_CONFIRM
            ]
        );
    }

    #[test]
    fn get_requests_never_have_json_bodies() {
        for endpoint in endpoints() {
            if endpoint.method == Method::Get {
                assert!(
                    matches!(endpoint.request, Body::None | Body::Query(_)),
                    "{}",
                    endpoint.path
                );
            }
        }
    }

    #[test]
    fn every_path_is_versioned() {
        for endpoint in endpoints() {
            assert!(endpoint.path.starts_with("/v1/"), "{}", endpoint.path);
        }
    }
}
