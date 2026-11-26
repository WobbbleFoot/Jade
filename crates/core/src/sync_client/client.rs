//! Typed calls over a [`SyncTransport`]: JSON encoding (zstd above the threshold), the bearer
//! token, and mapping server errors to `AppError` kinds. Error messages never include tokens or
//! bodies.

use athena_sync_types::codec::{
    CONTENT_TYPE_JSON, DEFAULT_MAX_JSON_BYTES, decode_json, encode_json,
};
use athena_sync_types::{ErrorKind, ErrorResponse, FullSyncReason as WireReason};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::transport::{SyncRequest, SyncResponse, SyncTransport};
use crate::error::{AppError, AppErrorKind, Result};

pub(crate) struct Client<'a> {
    transport: &'a dyn SyncTransport,
    token: Option<String>,
}

/// A server error as an `AppError` (`details.reason` carries a full-sync reason when present).
fn server_error(response: &SyncResponse) -> AppError {
    let parsed: Option<ErrorResponse> = serde_json::from_slice(&response.body).ok();
    let Some(ErrorResponse { error }) = parsed else {
        return AppError::io(format!("sync server answered {}", response.status));
    };
    let kind = match error.kind {
        ErrorKind::Auth => AppErrorKind::SyncAuth,
        ErrorKind::Conflict | ErrorKind::FullSyncRequired => AppErrorKind::SyncConflict,
        ErrorKind::Quota | ErrorKind::Invalid => AppErrorKind::InvalidInput,
        ErrorKind::Server => AppErrorKind::Io,
    };
    let mut err = AppError::new(kind, format!("sync server: {}", error.message));
    if let Some(reason) = error.reason {
        err.details = Some(serde_json::json!({ "reason": reason.as_str() }));
    }
    err
}

/// The full-sync reason attached to a server error, if any.
pub(crate) fn error_reason(err: &AppError) -> Option<WireReason> {
    let reason = err.details.as_ref()?.get("reason")?.as_str()?;
    serde_json::from_value(serde_json::Value::String(reason.to_owned())).ok()
}

impl<'a> Client<'a> {
    pub(crate) fn new(transport: &'a dyn SyncTransport, token: Option<&str>) -> Self {
        Self {
            transport,
            token: token.map(str::to_owned),
        }
    }

    /// Sends a raw request; non-2xx answers become errors.
    pub(crate) fn raw(
        &self,
        method: &'static str,
        path: &str,
        body: Vec<u8>,
        content_type: Option<&'static str>,
        content_encoding: Option<&'static str>,
    ) -> Result<SyncResponse> {
        let response = self.transport.send(SyncRequest {
            method,
            path: path.to_owned(),
            body,
            content_type,
            content_encoding,
            bearer: self.token.clone(),
        })?;
        if !(200..300).contains(&response.status) {
            return Err(server_error(&response));
        }
        Ok(response)
    }

    fn decode<R: DeserializeOwned>(response: &SyncResponse) -> Result<R> {
        decode_json(
            &response.body,
            response.content_encoding.as_deref(),
            DEFAULT_MAX_JSON_BYTES,
        )
        .map_err(|_| AppError::io("unreadable response from the sync server"))
    }

    pub(crate) fn post<B: Serialize + ?Sized, R: DeserializeOwned>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<R> {
        let encoded =
            encode_json(body).map_err(|_| AppError::internal("could not encode a sync request"))?;
        let encoding = encoded.content_encoding();
        let response = self.raw(
            "POST",
            path,
            encoded.bytes,
            Some(CONTENT_TYPE_JSON),
            encoding,
        )?;
        Self::decode(&response)
    }

    pub(crate) fn get<R: DeserializeOwned>(&self, path: &str) -> Result<R> {
        let response = self.raw("GET", path, Vec::new(), None, None)?;
        Self::decode(&response)
    }
}
