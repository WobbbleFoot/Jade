//! HTTP plumbing shared by every handler: error responses (SYNC_PROTOCOL §2) and JSON bodies
//! with optional zstd.

use athena_sync_types::codec::{
    CONTENT_ENCODING_ZSTD, CONTENT_TYPE_JSON, CodecError, decode_json, encode_json,
};
use athena_sync_types::{ApiError, ErrorKind, ErrorResponse};
use axum::body::Bytes;
use axum::http::header::{CONTENT_ENCODING, CONTENT_TYPE, RETRY_AFTER};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// An error answered as `{ "error": { kind, message } }`.
#[derive(Debug)]
pub struct ServerError {
    pub status: StatusCode,
    pub error: ApiError,
    pub retry_after: Option<i64>,
}

impl ServerError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::from_u16(kind.default_status())
                .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            error: ApiError::new(kind, message),
            retry_after: None,
        }
    }

    pub fn with_status(mut self, status: StatusCode) -> Self {
        self.status = status;
        self
    }

    pub fn auth(message: &str) -> Self {
        Self::new(ErrorKind::Auth, message)
    }

    pub fn invalid(message: &str) -> Self {
        Self::new(ErrorKind::Invalid, message)
    }

    pub fn not_found() -> Self {
        Self::invalid("not found").with_status(StatusCode::NOT_FOUND)
    }

    /// `429` with `Retry-After`.
    pub fn rate_limited(retry_after: i64) -> Self {
        let mut err = Self::auth("too many attempts; try again later")
            .with_status(StatusCode::TOO_MANY_REQUESTS);
        err.retry_after = Some(retry_after.max(1));
        err
    }

    /// An internal failure. The detail is logged; the client only sees a generic message.
    pub fn internal(detail: impl std::fmt::Display) -> Self {
        tracing::error!(error = %detail, "internal error");
        Self::new(ErrorKind::Server, "internal server error")
    }
}

impl From<CodecError> for ServerError {
    fn from(err: CodecError) -> Self {
        // serde_json messages can quote values from the body (passwords, card text), so the
        // client and the logs only get the category.
        let message = match &err {
            CodecError::Json(_) => "invalid JSON body".to_owned(),
            CodecError::Zstd(_) => "invalid zstd body".to_owned(),
            other => other.to_string(),
        };
        let status = match err {
            CodecError::TooLarge { .. } => StatusCode::PAYLOAD_TOO_LARGE,
            CodecError::UnsupportedEncoding(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            _ => StatusCode::BAD_REQUEST,
        };
        Self::new(err.kind(), message).with_status(status)
    }
}

impl From<crate::db::DbError> for ServerError {
    fn from(err: crate::db::DbError) -> Self {
        Self::internal(err)
    }
}

impl From<tokio::task::JoinError> for ServerError {
    fn from(err: tokio::task::JoinError) -> Self {
        Self::internal(err)
    }
}

impl IntoResponse for ServerError {
    fn into_response(self) -> Response {
        let body = serde_json::to_vec(&ErrorResponse::from(self.error)).unwrap_or_default();
        let mut response = (self.status, body).into_response();
        let headers = response.headers_mut();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static(CONTENT_TYPE_JSON));
        if let Some(secs) = self.retry_after {
            headers.insert(RETRY_AFTER, HeaderValue::from(secs));
        }
        response
    }
}

/// A JSON response body, zstd-compressed when larger than 1 KB.
#[derive(Debug)]
pub struct Wire<T>(pub T);

impl<T: Serialize> IntoResponse for Wire<T> {
    fn into_response(self) -> Response {
        match encode_json(&self.0) {
            Ok(body) => {
                let zstd = body.zstd;
                let mut response = body.bytes.into_response();
                let headers = response.headers_mut();
                headers.insert(CONTENT_TYPE, HeaderValue::from_static(CONTENT_TYPE_JSON));
                if zstd {
                    headers.insert(
                        CONTENT_ENCODING,
                        HeaderValue::from_static(CONTENT_ENCODING_ZSTD),
                    );
                }
                response
            }
            Err(err) => ServerError::internal(err).into_response(),
        }
    }
}

/// Parses a request body using its `Content-Encoding`, bounding the decompressed size.
pub fn decode_body<T: DeserializeOwned>(
    headers: &HeaderMap,
    body: &Bytes,
    max_len: usize,
) -> Result<T, ServerError> {
    let encoding = match headers.get(CONTENT_ENCODING) {
        None => None,
        Some(value) => Some(
            value
                .to_str()
                .map_err(|_| ServerError::invalid("bad Content-Encoding header"))?,
        ),
    };
    Ok(decode_json(body, encoding, max_len)?)
}
