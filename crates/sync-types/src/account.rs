//! Accounts and tokens (SYNC_PROTOCOL §3).
//!
//! Types that carry a password or token implement `Debug` by hand and redact the secret, so a
//! stray `{:?}` in a log line can't leak it (SYNC_PROTOCOL §7).

use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Minimum password length in characters (Unicode scalar values), SYNC_PROTOCOL §3.
pub const MIN_PASSWORD_CHARS: usize = 10;

/// Access token lifetime: 1 hour.
pub const ACCESS_TOKEN_TTL_SECS: u64 = 60 * 60;

/// Refresh token lifetime: 90 days.
pub const REFRESH_TOKEN_TTL_SECS: u64 = 90 * 24 * 60 * 60;

const REDACTED: &str = "<redacted>";

/// Whether `password` satisfies the server's length policy. The client checks this before
/// sending so it can explain the rule; the server enforces it.
pub fn password_meets_policy(password: &str) -> bool {
    password.chars().count() >= MIN_PASSWORD_CHARS
}

/// `POST /v1/auth/register`. Answered with a [`TokenResponse`] (the new account is signed in).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct RegisterRequest {
    pub email: String,
    pub password: String,
}

impl fmt::Debug for RegisterRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RegisterRequest")
            .field("email", &self.email)
            .field("password", &REDACTED)
            .finish()
    }
}

/// `POST /v1/auth/login`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

impl fmt::Debug for LoginRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LoginRequest")
            .field("email", &self.email)
            .field("password", &REDACTED)
            .finish()
    }
}

/// Tokens returned by register, login and refresh. Tokens are opaque 256-bit random strings;
/// the server stores only their SHA-256 hashes.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: String,
    /// Seconds until the access token expires (normally [`ACCESS_TOKEN_TTL_SECS`]).
    pub access_expires_in: u64,
    /// Seconds until the refresh token expires (normally [`REFRESH_TOKEN_TTL_SECS`]).
    pub refresh_expires_in: u64,
}

impl fmt::Debug for TokenResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TokenResponse")
            .field("access_token", &REDACTED)
            .field("refresh_token", &REDACTED)
            .field("access_expires_in", &self.access_expires_in)
            .field("refresh_expires_in", &self.refresh_expires_in)
            .finish()
    }
}

/// `POST /v1/auth/refresh`: exchanges a refresh token for a new pair; the old refresh token is
/// revoked (rotation).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct RefreshRequest {
    pub refresh_token: String,
}

impl fmt::Debug for RefreshRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RefreshRequest")
            .field("refresh_token", &REDACTED)
            .finish()
    }
}

/// `POST /v1/auth/logout`: revokes the refresh token (and the access tokens issued with it).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct LogoutRequest {
    pub refresh_token: String,
}

impl fmt::Debug for LogoutRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LogoutRequest")
            .field("refresh_token", &REDACTED)
            .finish()
    }
}

/// `POST /v1/auth/password-reset/request` (only when SMTP is configured). Always answered with
/// `{}`, whether or not the address has an account, so it can't be used to probe for accounts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct PasswordResetRequest {
    pub email: String,
}

/// `POST /v1/auth/password-reset/confirm`: the emailed one-time token plus the new password.
/// Revokes every existing token of the account.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct PasswordResetConfirm {
    pub token: String,
    pub new_password: String,
}

impl fmt::Debug for PasswordResetConfirm {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PasswordResetConfirm")
            .field("token", &REDACTED)
            .field("new_password", &REDACTED)
            .finish()
    }
}

/// `GET /v1/account`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct AccountInfo {
    pub email: String,
    /// Account creation time, Unix seconds.
    pub created_at: i64,
    pub usage: AccountUsage,
}

/// Storage used by an account.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct AccountUsage {
    /// Size of the server's collection file.
    pub collection_bytes: u64,
    /// Total size of the account's live media (each blob counted once per account).
    pub media_bytes: u64,
    pub media_files: u64,
    /// Total quota (collection + media); `None` = unlimited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quota_bytes: Option<u64>,
}

/// `DELETE /v1/account`: deletes the collection, media and account. Requires the password again
/// so a stolen access token alone can't destroy the account.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct DeleteAccountRequest {
    pub password: String,
}

impl fmt::Debug for DeleteAccountRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DeleteAccountRequest")
            .field("password", &REDACTED)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "hunter2-correct-horse";

    #[test]
    fn debug_never_prints_secrets() {
        // SYNC_PROTOCOL §7: secrets must not reach logs.
        let printed = [
            format!(
                "{:?}",
                RegisterRequest {
                    email: "a@b.c".into(),
                    password: SECRET.into()
                }
            ),
            format!(
                "{:?}",
                LoginRequest {
                    email: "a@b.c".into(),
                    password: SECRET.into()
                }
            ),
            format!(
                "{:?}",
                TokenResponse {
                    access_token: SECRET.into(),
                    refresh_token: SECRET.into(),
                    access_expires_in: 1,
                    refresh_expires_in: 2,
                }
            ),
            format!(
                "{:?}",
                RefreshRequest {
                    refresh_token: SECRET.into()
                }
            ),
            format!(
                "{:?}",
                LogoutRequest {
                    refresh_token: SECRET.into()
                }
            ),
            format!(
                "{:?}",
                PasswordResetConfirm {
                    token: SECRET.into(),
                    new_password: SECRET.into()
                }
            ),
            format!(
                "{:?}",
                DeleteAccountRequest {
                    password: SECRET.into()
                }
            ),
        ];
        for line in printed {
            assert!(!line.contains(SECRET), "secret leaked: {line}");
            assert!(line.contains(REDACTED), "{line}");
        }
    }

    #[test]
    fn password_policy_counts_characters() {
        // SYNC_PROTOCOL §3: min 10 chars.
        assert!(!password_meets_policy("123456789"));
        assert!(password_meets_policy("1234567890"));
        // 9 multi-byte characters are still too short.
        assert!(!password_meets_policy("ééééééééé"));
        assert!(password_meets_policy("éééééééééé"));
    }

    #[test]
    fn token_lifetimes_match_spec() {
        assert_eq!(ACCESS_TOKEN_TTL_SECS, 3_600);
        assert_eq!(REFRESH_TOKEN_TTL_SECS, 7_776_000);
    }

    #[test]
    fn account_info_wire_shape() {
        let info = AccountInfo {
            email: "a@b.c".into(),
            created_at: 1_700_000_000,
            usage: AccountUsage {
                collection_bytes: 10,
                media_bytes: 20,
                media_files: 3,
                quota_bytes: None,
            },
        };
        assert_eq!(
            serde_json::to_string(&info).unwrap(),
            r#"{"email":"a@b.c","created_at":1700000000,"usage":{"collection_bytes":10,"media_bytes":20,"media_files":3}}"#
        );
    }
}
