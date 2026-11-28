//! Rate limiting and brute-force lockout for the auth endpoints (SYNC_PROTOCOL §3: "Rate limits
//! on auth endpoints (per IP and per account). Lockout with exponential backoff.").
//!
//! State is in memory: a restart clears it, which is acceptable for a single-process server.

use std::collections::HashMap;
use std::hash::Hash;
use std::net::IpAddr;
use std::sync::Mutex;

/// First lockout lasts this long; each further failure doubles it.
pub const LOCKOUT_BASE_SECS: i64 = 60;
/// Longest lockout.
pub const LOCKOUT_MAX_SECS: i64 = 60 * 60;
/// A client IP is locked after this many times the per-account threshold (shared NATs).
pub const IP_LOCKOUT_FACTOR: u32 = 4;
/// The per-email limit across all IPs is this many times the per-client threshold.
pub const GLOBAL_LOCKOUT_FACTOR: u32 = 20;
/// A successful login is remembered this long (the client may then bypass the global limit).
pub const KNOWN_CLIENT_SECS: i64 = 30 * 24 * 60 * 60;
/// Most keys a `Lockout` remembers; expired ones are pruned first, then the soonest to expire.
const MAX_TRACKED: usize = 10_000;

/// Fixed one-minute window request counter per client IP.
#[derive(Debug)]
pub struct RateLimiter {
    per_minute: u32,
    windows: Mutex<HashMap<IpAddr, (i64, u32)>>,
}

impl RateLimiter {
    pub fn new(per_minute: u32) -> Self {
        Self {
            per_minute,
            windows: Mutex::new(HashMap::new()),
        }
    }

    /// Counts a request; `Err(retry_after_secs)` when over the limit.
    pub fn check(&self, ip: IpAddr, now: i64) -> Result<(), i64> {
        let Ok(mut windows) = self.windows.lock() else {
            return Err(LOCKOUT_BASE_SECS); // Fail closed.
        };
        let window = now.div_euclid(60);
        if windows.len() > 100_000 {
            windows.retain(|_, (w, _)| *w == window);
        }
        let entry = windows.entry(ip).or_insert((window, 0));
        if entry.0 != window {
            *entry = (window, 0);
        }
        if entry.1 >= self.per_minute {
            return Err((window + 1) * 60 - now);
        }
        entry.1 += 1;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct Failures {
    count: u32,
    locked_until: i64,
    /// The entry is forgotten after this time (a quiet hour or the end of the lockout).
    expires_at: i64,
}

/// Consecutive failed logins per key, with exponential-backoff lockout once `threshold` is hit.
#[derive(Debug)]
pub struct Lockout<K> {
    threshold: u32,
    entries: Mutex<HashMap<K, Failures>>,
}

impl<K: Eq + Hash + Clone> Lockout<K> {
    pub fn new(threshold: u32) -> Self {
        Self {
            threshold: threshold.max(1),
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// `Err(retry_after_secs)` while `key` is locked.
    pub fn check(&self, key: &K, now: i64) -> Result<(), i64> {
        let Ok(entries) = self.entries.lock() else {
            return Err(LOCKOUT_BASE_SECS);
        };
        match entries.get(key) {
            Some(f) if f.locked_until > now => Err(f.locked_until - now),
            _ => Ok(()),
        }
    }

    /// Records a failure; locks the key once the threshold is reached, doubling each time.
    pub fn record_failure(&self, key: &K, now: i64) {
        let Ok(mut entries) = self.entries.lock() else {
            return;
        };
        if entries.len() >= MAX_TRACKED && !entries.contains_key(key) {
            entries.retain(|_, f| f.expires_at > now);
            if entries.len() >= MAX_TRACKED {
                let soonest = entries
                    .iter()
                    .min_by_key(|(_, f)| f.expires_at)
                    .map(|(k, _)| k.clone());
                if let Some(k) = soonest {
                    entries.remove(&k);
                }
            }
        }
        let f = entries.entry(key.clone()).or_default();
        f.count = f.count.saturating_add(1);
        f.expires_at = now + LOCKOUT_MAX_SECS;
        if f.count >= self.threshold {
            let doublings = (f.count - self.threshold).min(16);
            let secs = (LOCKOUT_BASE_SECS << doublings).min(LOCKOUT_MAX_SECS);
            f.locked_until = now + secs;
            f.expires_at = f.locked_until + LOCKOUT_MAX_SECS;
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.lock().map_or(0, |e| e.len())
    }

    /// A success clears the key's history.
    pub fn record_success(&self, key: &K) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.remove(key);
        }
    }
}

/// Clients that logged in successfully before, so a tripped per-email limit (a botnet guessing
/// one account) still lets the real user in from their usual place. Capped and expiring.
#[derive(Debug)]
pub struct KnownClients<K> {
    entries: Mutex<HashMap<K, i64>>,
}

impl<K: Eq + Hash + Clone> KnownClients<K> {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
        }
    }

    pub fn record(&self, key: &K, now: i64) {
        let Ok(mut entries) = self.entries.lock() else {
            return;
        };
        if entries.len() >= MAX_TRACKED && !entries.contains_key(key) {
            entries.retain(|_, exp| *exp > now);
            if entries.len() >= MAX_TRACKED {
                let soonest = entries
                    .iter()
                    .min_by_key(|(_, e)| **e)
                    .map(|(k, _)| k.clone());
                if let Some(k) = soonest {
                    entries.remove(&k);
                }
            }
        }
        entries.insert(key.clone(), now + KNOWN_CLIENT_SECS);
    }

    pub fn contains(&self, key: &K, now: i64) -> bool {
        self.entries
            .lock()
            .is_ok_and(|e| e.get(key).is_some_and(|exp| *exp > now))
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.lock().map_or(0, |e| e.len())
    }
}

impl<K: Eq + Hash + Clone> Default for KnownClients<K> {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_limit_resets_each_minute() {
        let ip: IpAddr = [127, 0, 0, 1].into();
        let other: IpAddr = [127, 0, 0, 2].into();
        let r = RateLimiter::new(2);
        assert!(r.check(ip, 600).is_ok());
        assert!(r.check(ip, 610).is_ok());
        assert_eq!(r.check(ip, 615), Err(45));
        assert!(r.check(other, 615).is_ok(), "per IP");
        assert!(r.check(ip, 660).is_ok(), "new window");
    }

    #[test]
    fn lockout_backs_off_exponentially_and_caps() {
        let l = Lockout::new(3);
        let k = "a@b.c".to_owned();
        l.record_failure(&k, 0);
        l.record_failure(&k, 0);
        assert!(l.check(&k, 0).is_ok(), "under threshold");
        l.record_failure(&k, 0);
        assert_eq!(l.check(&k, 0), Err(60));
        assert!(l.check(&k, 60).is_ok(), "expires");
        l.record_failure(&k, 60);
        assert_eq!(l.check(&k, 60), Err(120));
        l.record_failure(&k, 200);
        assert_eq!(l.check(&k, 200), Err(240));
        for _ in 0..20 {
            l.record_failure(&k, 1000);
        }
        assert_eq!(l.check(&k, 1000), Err(LOCKOUT_MAX_SECS));
        l.record_success(&k);
        assert!(l.check(&k, 1000).is_ok());
    }

    #[test]
    fn lockout_prunes_expired_entries_and_stays_bounded() {
        let l = Lockout::new(3);
        for i in 0..MAX_TRACKED as u32 {
            l.record_failure(&i, 0);
        }
        assert_eq!(l.len(), MAX_TRACKED);
        // An hour later every old entry is forgotten; the next insert prunes them.
        l.record_failure(&u32::MAX, LOCKOUT_MAX_SECS + 1);
        assert_eq!(l.len(), 1);
        // Still-live entries cannot grow the map past the cap.
        for i in 0..(MAX_TRACKED as u32 + 10) {
            l.record_failure(&i, 5000);
        }
        assert!(l.len() <= MAX_TRACKED);
    }

    #[test]
    fn known_clients_expire_and_stay_bounded() {
        let k = KnownClients::new();
        k.record(&0u32, 0);
        assert!(k.contains(&0, KNOWN_CLIENT_SECS - 1));
        assert!(!k.contains(&0, KNOWN_CLIENT_SECS), "expires");
        for i in 0..MAX_TRACKED as u32 + 50 {
            k.record(&i, 10);
        }
        assert!(k.len() <= MAX_TRACKED);
        k.record(&u32::MAX, KNOWN_CLIENT_SECS + 100);
        assert_eq!(k.len(), 1, "expired entries pruned when full");
    }
}
