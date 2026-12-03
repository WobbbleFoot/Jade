//! Self-hostable Jade sync server (docs/SYNC_PROTOCOL.md).
//!
//! P13.02: configuration, account database, argon2id passwords, hashed tokens, rate limits and
//! lockout, `/healthz`, `/metrics` and JSON access logs. Collection and media sync follow in
//! P13.03–P13.05.

pub mod accounts;
pub mod admission;
pub mod app;
pub mod clock;
pub mod config;
pub mod db;
pub mod full;
pub mod limiter;
mod linger;
pub mod media;
pub mod metrics;
pub mod password;
mod peer;
pub mod sync;
pub mod wire;

pub use app::{AppState, router, serve};
pub use config::Config;
