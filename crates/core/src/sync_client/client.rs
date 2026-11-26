//! Typed calls over a [`SyncTransport`]: JSON encoding (zstd above the threshold), the bearer
//! token, and mapping server errors to `AppError` kinds. Error messages never include tokens or
//! bodies.

use athena_sync_types::codec::{
    CONTENT_TYPE_JSON, DEFAULT_MAX_JSON_BYTES, decode_json, encode_json,
};
use athena_sync_types::{ErrorKind, ErrorResponse, FullSyncReason as WireReason};
use serde::Serialize;
use serde::de::DeserializeOwned;

use super::reason;
use super::transport::{SyncRequest, SyncResponse, SyncTransport};
use crate::error::{AppError, AppErrorKind, Result};

pub(crate) struct Client<'a> {
    transport: &'a dyn SyncTransport,
    token: Option<String>,
}

/// Status the server answers for an unsupported protocol version (SYNC_PROTOCOL §2).
const STATUS_TOO_OLD: u16 = 426;

/// A server error as an `AppError`. `details.reason` is the typed UI reason (see
/// [`super::reason`]); a full-sync reason from the server goes to `details.fullSyncReason`.
fn server_error(response: &SyncResponse) -> AppError {
    let status = response.status;
    let parsed: Option<ErrorResponse> = serde_json::from_slice(&response.body).ok();
    let Some(ErrorResponse { error }) = parsed else {
        let (kind, ui_reason) = if status == STATUS_TOO_OLD {
            (AppErrorKind::InvalidInput, reason::SERVER_TOO_OLD)
        } else {
            (AppErrorKind::Io, reason::SERVER)
        };
        return reason::with_reason(
            AppError::new(kind, format!("sync server answered {status}")),
            ui_reason,
        );
    };
    let (kind, ui_reason) = match error.kind {
        ErrorKind::Auth if status == 429 => (AppErrorKind::SyncAuth, reason::RATE_LIMITED),
        ErrorKind::Auth if status == 403 => (AppErrorKind::SyncAuth, reason::REGISTRATION_CLOSED),
        ErrorKind::Auth => (AppErrorKind::SyncAuth, reason::AUTH_FAILED),
        ErrorKind::Conflict => (AppErrorKind::SyncConflict, reason::BUSY),
        ErrorKind::FullSyncRequired => (
            AppErrorKind::SyncConflict,
            reason::CONFLICT_FULL_SYNC_REQUIRED,
        ),
        ErrorKind::Quota => (AppErrorKind::InvalidInput, reason::QUOTA),
        ErrorKind::Invalid if status == STATUS_TOO_OLD => {
            (AppErrorKind::InvalidInput, reason::SERVER_TOO_OLD)
        }
        ErrorKind::Invalid => (AppErrorKind::InvalidInput, reason::OTHER),
        ErrorKind::Server => (AppErrorKind::Io, reason::SERVER),
    };
    let mut err = reason::with_reason(
        AppError::new(kind, format!("sync server: {}", error.message)),
        ui_reason,
    );
    if let (Some(full), Some(serde_json::Value::Object(map))) = (error.reason, err.details.as_mut())
    {
        map.insert("fullSyncReason".to_owned(), full.as_str().into());
    }
    err
}

/// The full-sync reason attached to a server error, if any.
pub(crate) fn error_reason(err: &AppError) -> Option<WireReason> {
    let reason = err.details.as_ref()?.get("fullSyncReason")?.as_str()?;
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
        let response = self
            .transport
            .send(SyncRequest {
                method,
                path: path.to_owned(),
                body,
                content_type,
                content_encoding,
                bearer: self.token.clone(),
            })
            .map_err(reason::ensure_reason)?;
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
        .map_err(|_| {
            reason::with_reason(
                AppError::io("unreadable response from the sync server"),
                reason::SERVER,
            )
        })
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
