//! Password hashing (argon2id) and opaque tokens (256-bit random, stored as SHA-256), per
//! SYNC_PROTOCOL §3 and §7.

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use rand::RngCore;
use sha2::{Digest, Sha256};

/// Argon2id cost profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HashCost {
    /// OWASP 2023 minimum for argon2id: m = 19 MiB, t = 2, p = 1.
    Production,
    /// Cheap parameters so tests run quickly. Never used by the binary.
    Test,
}

impl HashCost {
    fn params(self) -> Result<Params, argon2::Error> {
        match self {
            HashCost::Production => Params::new(19 * 1024, 2, 1, None),
            HashCost::Test => Params::new(256, 1, 1, None),
        }
    }
}

/// Hashing failed (never expected; argon2 only fails on invalid parameters).
#[derive(Debug, thiserror::Error)]
#[error("password hashing failed")]
pub struct HashError;

fn hasher(cost: HashCost) -> Result<Argon2<'static>, HashError> {
    let params = cost.params().map_err(|_| HashError)?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

/// Hashes a password into a PHC string (`$argon2id$v=19$...`) with a fresh random salt.
pub fn hash_password(password: &str, cost: HashCost) -> Result<String, HashError> {
    let mut salt_bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut salt_bytes);
    let salt = SaltString::encode_b64(&salt_bytes).map_err(|_| HashError)?;
    hasher(cost)?
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|_| HashError)
}

/// Checks a password against a stored PHC string. The parameters come from the stored hash, so
/// raising the cost later still verifies old hashes. A malformed stored hash never verifies.
pub fn verify_password(password: &str, phc: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// A hash of a random password with the given cost, verified against when the email is unknown
/// so a login for a missing account costs the same time as a wrong password.
pub fn dummy_hash(cost: HashCost) -> Result<String, HashError> {
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    hash_password(&hex::encode(bytes), cost)
}

/// A new opaque token: 256 random bits, hex encoded (64 chars).
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    // `rand::rng()` is a CSPRNG (ChaCha) seeded from the OS.
    rand::rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// The SHA-256 of a token, hex encoded. Only this is stored.
pub fn token_hash(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_are_argon2id_salted_and_verify() {
        let a = hash_password("correct horse battery", HashCost::Test).unwrap();
        let b = hash_password("correct horse battery", HashCost::Test).unwrap();
        assert!(a.starts_with("$argon2id$v=19$"), "{a}");
        assert_ne!(a, b, "salts must differ");
        assert!(verify_password("correct horse battery", &a));
        assert!(!verify_password("correct horse batterY", &a));
        assert!(!verify_password("anything", "not a phc string"));
    }

    #[test]
    fn production_cost_matches_owasp() {
        let p = HashCost::Production.params().unwrap();
        assert_eq!((p.m_cost(), p.t_cost(), p.p_cost()), (19 * 1024, 2, 1));
    }

    #[test]
    fn tokens_are_256_bit_and_unique() {
        let a = new_token();
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, new_token());
        let h = token_hash(&a);
        assert_eq!(h.len(), 64);
        assert_ne!(h, a);
        assert_eq!(h, token_hash(&a));
    }
}
