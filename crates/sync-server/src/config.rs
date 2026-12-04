//! Server configuration, read from environment variables only (SYNC_PROTOCOL §1).

use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::time::Duration;

use jade_sync_types::codec::DEFAULT_MAX_JSON_BYTES;

use crate::password::HashCost;

/// Default listen address: loopback only. Deployments put a TLS proxy (Caddy) in front and set
/// `BIND_ADDR=0.0.0.0:8080` explicitly.
pub const DEFAULT_BIND_ADDR: &str = "127.0.0.1:8080";

/// Default limit for JSON request bodies on the account endpoints (decompressed): 64 KiB.
pub const DEFAULT_MAX_AUTH_BODY_BYTES: usize = 64 * 1024;

/// Default for `MAX_COLLECTION_BYTES`: 2 GiB.
pub const DEFAULT_MAX_COLLECTION_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// Runtime configuration.
#[derive(Debug, Clone)]
pub struct Config {
    /// `BIND_ADDR`, default [`DEFAULT_BIND_ADDR`].
    pub bind_addr: SocketAddr,
    /// `DATABASE_URL`, `sqlite:<path>` or `sqlite::memory:`.
    pub database: DatabaseUrl,
    /// `DATA_DIR`: holds `users/<user_id>/` (collections, later media). Default `./data`.
    pub data_dir: PathBuf,
    /// `ALLOW_REGISTRATION` (`true`/`false`, default `true`).
    pub allow_registration: bool,
    /// `QUOTA_BYTES` per account; unset or `0` = unlimited.
    pub quota_bytes: Option<u64>,
    /// `MAX_AUTH_BODY_BYTES`, default [`DEFAULT_MAX_AUTH_BODY_BYTES`].
    pub max_auth_body_bytes: usize,
    /// `MAX_SYNC_BODY_BYTES`: decompressed limit for sync bodies (default 64 MiB).
    pub max_sync_body_bytes: usize,
    /// `MAX_COLLECTION_BYTES`: largest accepted (decompressed) full upload, default 2 GiB.
    pub max_collection_bytes: u64,
    /// `SYNC_IDLE_TIMEOUT_SECS`: a session idle this long is rolled back (default 300).
    pub sync_idle_timeout: Duration,
    /// `AUTH_RATE_PER_MINUTE`: auth requests per client IP per minute (default 30).
    pub auth_rate_per_minute: u32,
    /// `LOCKOUT_THRESHOLD`: failed logins before an account/IP is locked (default 5).
    pub lockout_threshold: u32,
    /// Argon2id cost. Production is the OWASP-recommended m=19 MiB, t=2, p=1; tests use a
    /// cheap cost.
    pub hash_cost: HashCost,
    /// `TRUST_PROXY` (default off). When on, `X-Forwarded-For` is honoured, but only when the
    /// TCP peer is inside `trusted_proxies`; otherwise any client could spoof its IP.
    pub trust_proxy: bool,
    /// `TRUSTED_PROXIES`: comma-separated CIDRs (or bare IPs). Required when `TRUST_PROXY` is on.
    pub trusted_proxies: Vec<Cidr>,
    /// `MEDIA_STORE`: `fs` (default) or `s3` (then `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`,
    /// `S3_ACCESS_KEY`, `S3_SECRET_KEY`).
    pub media_store: MediaStoreConfig,
    /// `MAX_CONCURRENT_MEDIA_UPLOADS`: media uploads the server runs at once, all users together
    /// (default 2, 1 to 1024). More are refused `503` busy.
    pub max_concurrent_media_uploads: usize,
    /// Longest a media upload waits for its user's slot before `409`. No variable: always
    /// [`crate::admission::MEDIA_UPLOAD_SLOT_WAIT`] in deployments; tests may set it in code.
    pub media_upload_slot_wait: Duration,
}

/// Where media blobs live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MediaStoreConfig {
    Fs,
    S3(crate::media::S3Config),
}

/// An IP network such as `172.16.0.0/12`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cidr {
    net: IpAddr,
    prefix: u8,
}

impl Cidr {
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        let (addr, prefix) = match text.split_once('/') {
            Some((a, p)) => (a, Some(p.parse::<u8>().ok()?)),
            None => (text, None),
        };
        let net: IpAddr = addr.parse().ok()?;
        let max = if net.is_ipv4() { 32 } else { 128 };
        let prefix = prefix.unwrap_or(max);
        (prefix <= max).then_some(Self { net, prefix })
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        fn bits(ip: IpAddr) -> u128 {
            match ip {
                IpAddr::V4(v) => u128::from(u32::from(v)) << 96,
                IpAddr::V6(v) => u128::from(v),
            }
        }
        if self.net.is_ipv4() != ip.is_ipv4() {
            return false;
        }
        // IPv4 addresses sit in the top 32 bits, so the prefix applies unchanged to both.
        let mask = match self.prefix {
            0 => 0,
            p => !0u128 << (128 - u32::from(p)),
        };
        bits(self.net) & mask == bits(ip) & mask
    }
}

/// Which account database to use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DatabaseUrl {
    SqliteFile(PathBuf),
    SqliteMemory,
}

fn parse_media_store(
    get: &impl Fn(&str) -> Option<String>,
) -> Result<MediaStoreConfig, ConfigError> {
    match get("MEDIA_STORE").as_deref().map(str::trim) {
        None | Some("") | Some("fs") => Ok(MediaStoreConfig::Fs),
        Some("s3") => {
            let need = |var: &'static str| {
                get(var)
                    .filter(|v| !v.trim().is_empty())
                    .ok_or_else(|| ConfigError {
                        var,
                        reason: "required when MEDIA_STORE=s3".into(),
                    })
            };
            let endpoint = need("S3_ENDPOINT")?;
            if !endpoint.starts_with("http://") {
                return Err(ConfigError {
                    var: "S3_ENDPOINT",
                    reason: "expected http://host:port".into(),
                });
            }
            Ok(MediaStoreConfig::S3(crate::media::S3Config {
                endpoint,
                bucket: need("S3_BUCKET")?,
                region: get("S3_REGION")
                    .filter(|v| !v.trim().is_empty())
                    .unwrap_or_else(|| "us-east-1".to_owned()),
                access_key: need("S3_ACCESS_KEY")?,
                secret_key: need("S3_SECRET_KEY")?,
            }))
        }
        Some(_) => Err(ConfigError {
            var: "MEDIA_STORE",
            reason: "expected fs or s3".into(),
        }),
    }
}

/// A configuration value that couldn't be parsed. Names the variable, never echoes the value.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("invalid value for {var}: {reason}")]
pub struct ConfigError {
    pub var: &'static str,
    pub reason: String,
}

impl Config {
    /// Reads the process environment.
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// Builds a config from any variable lookup (tests pass a map).
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let bind = get("BIND_ADDR").unwrap_or_else(|| DEFAULT_BIND_ADDR.to_owned());
        let bind_addr = bind.parse().map_err(|_| ConfigError {
            var: "BIND_ADDR",
            reason: "expected host:port".into(),
        })?;
        let database = match get("DATABASE_URL") {
            None => DatabaseUrl::SqliteFile(PathBuf::from("./data/accounts.db")),
            Some(url) => parse_database_url(&url)?,
        };
        let data_dir = PathBuf::from(get("DATA_DIR").unwrap_or_else(|| "./data".to_owned()));
        let allow_registration = parse_bool(&get, "ALLOW_REGISTRATION", true)?;
        let quota_bytes = match parse_num::<u64>(&get, "QUOTA_BYTES", 0)? {
            0 => None,
            n => Some(n),
        };
        let trust_proxy = parse_bool(&get, "TRUST_PROXY", false)?;
        let mut trusted_proxies = Vec::new();
        for part in get("TRUSTED_PROXIES").unwrap_or_default().split(',') {
            if part.trim().is_empty() {
                continue;
            }
            trusted_proxies.push(Cidr::parse(part).ok_or_else(|| ConfigError {
                var: "TRUSTED_PROXIES",
                reason: "expected comma-separated CIDRs".into(),
            })?);
        }
        if trust_proxy && trusted_proxies.is_empty() {
            return Err(ConfigError {
                var: "TRUSTED_PROXIES",
                reason: "required when TRUST_PROXY is on".into(),
            });
        }
        let media_store = parse_media_store(&get)?;
        let max_concurrent_media_uploads = parse_num(
            &get,
            "MAX_CONCURRENT_MEDIA_UPLOADS",
            crate::admission::DEFAULT_MAX_CONCURRENT_MEDIA_UPLOADS,
        )?;
        let cap = crate::admission::MAX_CONCURRENT_MEDIA_UPLOADS_CAP;
        if !(1..=cap).contains(&max_concurrent_media_uploads) {
            return Err(ConfigError {
                var: "MAX_CONCURRENT_MEDIA_UPLOADS",
                reason: format!("expected 1 to {cap}"),
            });
        }
        Ok(Self {
            max_concurrent_media_uploads,
            media_upload_slot_wait: crate::admission::MEDIA_UPLOAD_SLOT_WAIT,
            media_store,
            trust_proxy,
            trusted_proxies,
            bind_addr,
            database,
            data_dir,
            allow_registration,
            quota_bytes,
            max_auth_body_bytes: parse_num(
                &get,
                "MAX_AUTH_BODY_BYTES",
                DEFAULT_MAX_AUTH_BODY_BYTES,
            )?,
            max_sync_body_bytes: parse_num(&get, "MAX_SYNC_BODY_BYTES", DEFAULT_MAX_JSON_BYTES)?,
            max_collection_bytes: parse_num(
                &get,
                "MAX_COLLECTION_BYTES",
                DEFAULT_MAX_COLLECTION_BYTES,
            )?,
            sync_idle_timeout: Duration::from_secs(parse_num(
                &get,
                "SYNC_IDLE_TIMEOUT_SECS",
                crate::sync::SESSION_IDLE_TIMEOUT.as_secs(),
            )?),
            auth_rate_per_minute: parse_num(&get, "AUTH_RATE_PER_MINUTE", 30)?,
            lockout_threshold: parse_num(&get, "LOCKOUT_THRESHOLD", 5)?,
            hash_cost: HashCost::Production,
        })
    }

    /// A config for in-process tests: in-memory DB, cheap hashing, loopback address.
    pub fn for_tests(data_dir: PathBuf) -> Self {
        Self {
            bind_addr: SocketAddr::from(([127, 0, 0, 1], 0)),
            database: DatabaseUrl::SqliteMemory,
            data_dir,
            allow_registration: true,
            quota_bytes: None,
            max_auth_body_bytes: DEFAULT_MAX_AUTH_BODY_BYTES,
            max_sync_body_bytes: DEFAULT_MAX_JSON_BYTES,
            max_collection_bytes: DEFAULT_MAX_COLLECTION_BYTES,
            sync_idle_timeout: crate::sync::SESSION_IDLE_TIMEOUT,
            auth_rate_per_minute: 1000,
            lockout_threshold: 5,
            hash_cost: HashCost::Test,
            trust_proxy: false,
            trusted_proxies: Vec::new(),
            media_store: MediaStoreConfig::Fs,
            max_concurrent_media_uploads: crate::admission::DEFAULT_MAX_CONCURRENT_MEDIA_UPLOADS,
            media_upload_slot_wait: crate::admission::MEDIA_UPLOAD_SLOT_WAIT,
        }
    }
}

fn parse_database_url(url: &str) -> Result<DatabaseUrl, ConfigError> {
    let err = |reason: &str| ConfigError {
        var: "DATABASE_URL",
        reason: reason.into(),
    };
    if url.starts_with("postgres://") || url.starts_with("postgresql://") {
        return Err(err(
            "Postgres support lands in a follow-up step; use sqlite:<path>",
        ));
    }
    let rest = url
        .strip_prefix("sqlite://")
        .or_else(|| url.strip_prefix("sqlite:"))
        .ok_or_else(|| err("expected sqlite:<path>"))?;
    if rest == ":memory:" {
        return Ok(DatabaseUrl::SqliteMemory);
    }
    if rest.is_empty() {
        return Err(err("empty path"));
    }
    Ok(DatabaseUrl::SqliteFile(PathBuf::from(rest)))
}

fn parse_bool(
    get: &impl Fn(&str) -> Option<String>,
    var: &'static str,
    default: bool,
) -> Result<bool, ConfigError> {
    match get(var).as_deref().map(str::trim) {
        None | Some("") => Ok(default),
        Some("true" | "1" | "yes") => Ok(true),
        Some("false" | "0" | "no") => Ok(false),
        Some(_) => Err(ConfigError {
            var,
            reason: "expected true or false".into(),
        }),
    }
}

fn parse_num<T: std::str::FromStr>(
    get: &impl Fn(&str) -> Option<String>,
    var: &'static str,
    default: T,
) -> Result<T, ConfigError> {
    match get(var) {
        None => Ok(default),
        Some(v) if v.trim().is_empty() => Ok(default),
        Some(v) => v.trim().parse().map_err(|_| ConfigError {
            var,
            reason: "expected a non-negative integer".into(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn cfg(vars: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let map: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        Config::from_lookup(|k| map.get(k).cloned())
    }

    #[test]
    fn defaults_bind_loopback_only() {
        let c = cfg(&[]).unwrap();
        assert_eq!(c.bind_addr.to_string(), DEFAULT_BIND_ADDR);
        assert!(c.bind_addr.ip().is_loopback());
        assert!(c.allow_registration);
        assert_eq!(c.quota_bytes, None);
        assert_eq!(c.hash_cost, HashCost::Production);
        assert_eq!(
            c.media_upload_slot_wait,
            crate::admission::MEDIA_UPLOAD_SLOT_WAIT
        );
    }

    #[test]
    fn parses_every_variable() {
        let c = cfg(&[
            ("BIND_ADDR", "0.0.0.0:9000"),
            ("DATABASE_URL", "sqlite:/srv/accounts.db"),
            ("DATA_DIR", "/srv/data"),
            ("ALLOW_REGISTRATION", "false"),
            ("QUOTA_BYTES", "1000"),
            ("AUTH_RATE_PER_MINUTE", "7"),
            ("LOCKOUT_THRESHOLD", "3"),
        ])
        .unwrap();
        assert_eq!(c.bind_addr.port(), 9000);
        assert_eq!(
            c.database,
            DatabaseUrl::SqliteFile("/srv/accounts.db".into())
        );
        assert_eq!(c.data_dir, PathBuf::from("/srv/data"));
        assert!(!c.allow_registration);
        assert_eq!(c.quota_bytes, Some(1000));
        assert_eq!(c.auth_rate_per_minute, 7);
        assert_eq!(c.lockout_threshold, 3);
        assert_eq!(cfg(&[]).unwrap().max_concurrent_media_uploads, 2);
        assert_eq!(
            cfg(&[("MAX_CONCURRENT_MEDIA_UPLOADS", "4")])
                .unwrap()
                .max_concurrent_media_uploads,
            4
        );
        assert_eq!(
            cfg(&[("DATABASE_URL", "sqlite::memory:")])
                .unwrap()
                .database,
            DatabaseUrl::SqliteMemory
        );
    }

    #[test]
    fn proxy_trust_is_off_by_default_and_needs_cidrs() {
        let c = cfg(&[]).unwrap();
        assert!(!c.trust_proxy && c.trusted_proxies.is_empty());
        assert_eq!(
            cfg(&[("TRUST_PROXY", "true")]).unwrap_err().var,
            "TRUSTED_PROXIES"
        );
        assert_eq!(
            cfg(&[("TRUSTED_PROXIES", "garbage")]).unwrap_err().var,
            "TRUSTED_PROXIES"
        );
        let c = cfg(&[
            ("TRUST_PROXY", "1"),
            ("TRUSTED_PROXIES", "172.16.0.0/12, ::1"),
        ])
        .unwrap();
        assert_eq!(c.trusted_proxies.len(), 2);
    }

    #[test]
    fn cidr_matching() {
        let n = Cidr::parse("172.16.0.0/12").unwrap();
        assert!(n.contains("172.31.255.1".parse().unwrap()));
        assert!(!n.contains("172.32.0.1".parse().unwrap()));
        assert!(!n.contains("::1".parse().unwrap()));
        assert!(
            Cidr::parse("10.0.0.1")
                .unwrap()
                .contains("10.0.0.1".parse().unwrap())
        );
        assert!(
            !Cidr::parse("10.0.0.1")
                .unwrap()
                .contains("10.0.0.2".parse().unwrap())
        );
        assert!(
            Cidr::parse("0.0.0.0/0")
                .unwrap()
                .contains("8.8.8.8".parse().unwrap())
        );
        assert!(
            Cidr::parse("::1/128")
                .unwrap()
                .contains("::1".parse().unwrap())
        );
        assert!(Cidr::parse("10.0.0.0/33").is_none());
    }

    #[test]
    fn bad_values_name_the_variable() {
        assert_eq!(cfg(&[("BIND_ADDR", "nope")]).unwrap_err().var, "BIND_ADDR");
        assert_eq!(
            cfg(&[("ALLOW_REGISTRATION", "maybe")]).unwrap_err().var,
            "ALLOW_REGISTRATION"
        );
        assert_eq!(
            cfg(&[("QUOTA_BYTES", "-1")]).unwrap_err().var,
            "QUOTA_BYTES"
        );
        // Over the cap (1024), and past what tokio's semaphore takes without panicking
        // (`usize::MAX >> 3`): a config error, never a panic at start-up (2b1 r1).
        for bad in ["0", "-1", "two", "1025", "18446744073709551615"] {
            assert_eq!(
                cfg(&[("MAX_CONCURRENT_MEDIA_UPLOADS", bad)])
                    .unwrap_err()
                    .var,
                "MAX_CONCURRENT_MEDIA_UPLOADS",
                "{bad}"
            );
        }
        assert_eq!(
            cfg(&[("MAX_CONCURRENT_MEDIA_UPLOADS", "1024")])
                .unwrap()
                .max_concurrent_media_uploads,
            1024
        );
        assert_eq!(
            cfg(&[("DATABASE_URL", "mysql://x")]).unwrap_err().var,
            "DATABASE_URL"
        );
        assert_eq!(
            cfg(&[("DATABASE_URL", "postgres://x")]).unwrap_err().var,
            "DATABASE_URL"
        );
    }
}
