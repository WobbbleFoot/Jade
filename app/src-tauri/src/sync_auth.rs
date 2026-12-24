//! Where the shell keeps the sync session (`SyncAuthStore`, SYNC-KEYCHAIN).
//!
//! The session goes in the OS keychain (`keyring`). Where there is none (headless Linux, CI, a
//! locked-down box) the owner-only file store in the profile folder is the fallback, and any
//! keychain failure falls back to it instead of failing the sync. A session found in the file is
//! moved into the keychain on first load and the file copy deleted. Tokens are never logged,
//! never put in an error message and never sent over IPC.
//!
//! # The app id
//! A keychain item is named after the profile's folder, and that folder moved with the app id
//! (BRAND-JADE-b2, `profile/migrate.rs`). The items of the previous folders are **not** renamed:
//! v1 ships without sync (`features.json`), so nobody has one, and the code would never run. A
//! development build that had signed in finds no session and asks to sign in again; the item under
//! the old name stays in the keychain. Whoever turns sync on for people who used it before the
//! move must rename them in `migrate::Hooks::before_commit`, together with [`SERVICE`]
//! (plans/JADE-RENAME.md, section E).

use jade_core::AppError;
use jade_core::sync_client::{FileAuthStore, StoredSyncAuth, SyncAuthStore};

use crate::profile::AppState;

/// Keychain service name.
#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
const SERVICE: &str = "athena-sync";

/// The shell's [`SyncAuthStore`], scoped to the open profile: keychain first, file fallback.
pub struct ShellAuthStore {
    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    entry: Option<keyring::Entry>,
    file: FileAuthStore,
}

impl std::fmt::Debug for ShellAuthStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ShellAuthStore").finish_non_exhaustive()
    }
}

impl ShellAuthStore {
    /// The store of the currently open profile.
    pub fn for_open_profile(state: &AppState) -> Result<Self, AppError> {
        let dir = state.current_dir()?;
        Ok(Self::new(&dir))
    }

    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    fn new(dir: &std::path::Path) -> Self {
        // One keychain item per profile folder.
        let user = dir.to_string_lossy();
        Self {
            entry: keyring::Entry::new(SERVICE, &user).ok(),
            file: FileAuthStore::new(dir),
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    fn new(dir: &std::path::Path) -> Self {
        Self {
            file: FileAuthStore::new(dir),
        }
    }

    /// Test hook: a store over a given keychain entry (a mock) or none.
    #[cfg(all(
        test,
        any(target_os = "linux", target_os = "macos", target_os = "windows")
    ))]
    fn with_entry(entry: Option<keyring::Entry>, dir: &std::path::Path) -> Self {
        Self {
            entry,
            file: FileAuthStore::new(dir),
        }
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
impl SyncAuthStore for ShellAuthStore {
    fn load(&self) -> Result<Option<StoredSyncAuth>, AppError> {
        let Some(entry) = &self.entry else {
            return self.file.load();
        };
        // No item, an unreadable item or an unavailable keychain all fall through to the file.
        if let Ok(json) = entry.get_password()
            && let Ok(stored) = serde_json::from_str::<StoredSyncAuth>(&json)
        {
            // A leftover file copy is stale once the keychain holds the session.
            let _ = self.file.clear();
            return Ok(Some(stored));
        }
        let from_file = self.file.load()?;
        if let Some(stored) = &from_file {
            // Migrate: delete the file only once the keychain really holds the session.
            if save_to_keychain(entry, stored) {
                let _ = self.file.clear();
            }
        }
        Ok(from_file)
    }

    fn save(&self, stored: &StoredSyncAuth) -> Result<(), AppError> {
        if let Some(entry) = &self.entry
            && save_to_keychain(entry, stored)
        {
            return self.file.clear();
        }
        self.file.save(stored)
    }

    fn clear(&self) -> Result<(), AppError> {
        if let Some(entry) = &self.entry {
            // Best effort: NoEntry is fine, and an unavailable keychain holds nothing we wrote.
            let _ = entry.delete_credential();
        }
        self.file.clear()
    }
}

/// `true` when the keychain accepted the session. The error is dropped on purpose: the caller
/// falls back to the file, and nothing from the keychain layer belongs in a message.
#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
fn save_to_keychain(entry: &keyring::Entry, stored: &StoredSyncAuth) -> bool {
    let Ok(json) = serde_json::to_string(stored) else {
        return false;
    };
    entry.set_password(&json).is_ok()
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
impl SyncAuthStore for ShellAuthStore {
    fn load(&self) -> Result<Option<StoredSyncAuth>, AppError> {
        self.file.load()
    }
    fn save(&self, stored: &StoredSyncAuth) -> Result<(), AppError> {
        self.file.save(stored)
    }
    fn clear(&self) -> Result<(), AppError> {
        self.file.clear()
    }
}

#[cfg(all(
    test,
    any(target_os = "linux", target_os = "macos", target_os = "windows")
))]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use jade_core::sync_client::SyncAuth;
    use keyring::mock::{MockCredential, default_credential_builder};

    fn sample(token: &str) -> StoredSyncAuth {
        StoredSyncAuth {
            auth: SyncAuth {
                endpoint: "https://sync.example".into(),
                access_token: token.into(),
                refresh_token: "refresh-secret".into(),
            },
            username: "ada".into(),
        }
    }

    fn mock_entry() -> keyring::Entry {
        let cred = default_credential_builder()
            .build(None, "jade-test", "user")
            .expect("mock builds");
        keyring::Entry::new_with_credential(cred)
    }

    fn fail_keychain(entry: &keyring::Entry) {
        let mock: &MockCredential = entry
            .get_credential()
            .downcast_ref()
            .expect("mock credential");
        mock.set_error(keyring::Error::NoStorageAccess("no secret service".into()));
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/tmp-kc")
            .join(name);
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).expect("tmp dir");
        d
    }

    #[test]
    fn save_goes_to_the_keychain_not_a_file() {
        let d = dir("kc-save");
        let store = ShellAuthStore::with_entry(Some(mock_entry()), &d);
        store.save(&sample("tok1")).unwrap();
        assert!(!d.join(FileAuthStore::FILE_NAME).exists());
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "tok1");
        store.clear().unwrap();
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn existing_file_token_migrates_then_the_file_is_deleted() {
        let d = dir("kc-migrate");
        FileAuthStore::new(&d).save(&sample("old")).unwrap();
        let store = ShellAuthStore::with_entry(Some(mock_entry()), &d);
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "old");
        assert!(
            !d.join(FileAuthStore::FILE_NAME).exists(),
            "file copy deleted"
        );
        // Still readable from the keychain alone.
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "old");
    }

    // The mock's injected error is one-shot, so it fails the read only; the write that follows
    // succeeds. A failing write keeps the file for the same reason `save` falls back (both use
    // `save_to_keychain`), which `unavailable_keychain_falls_back_to_the_file` covers.
    #[test]
    fn keychain_read_error_never_loses_the_file_token() {
        let d = dir("kc-read-error");
        FileAuthStore::new(&d).save(&sample("old")).unwrap();
        let entry = mock_entry();
        fail_keychain(&entry);
        let store = ShellAuthStore::with_entry(Some(entry), &d);
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "old");
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "old");
    }

    #[test]
    fn unavailable_keychain_falls_back_to_the_file() {
        let d = dir("kc-fallback");
        let entry = mock_entry();
        fail_keychain(&entry);
        let store = ShellAuthStore::with_entry(Some(entry), &d);
        store.save(&sample("tok2")).unwrap();
        assert!(d.join(FileAuthStore::FILE_NAME).exists());
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "tok2");
        store.clear().unwrap();
        assert!(!d.join(FileAuthStore::FILE_NAME).exists());
    }

    #[test]
    fn no_entry_at_all_uses_the_file() {
        let d = dir("kc-none");
        let store = ShellAuthStore::with_entry(None, &d);
        assert!(store.load().unwrap().is_none());
        store.save(&sample("tok3")).unwrap();
        assert_eq!(store.load().unwrap().unwrap().auth.access_token, "tok3");
    }

    #[test]
    fn debug_never_shows_tokens() {
        let d = dir("kc-debug");
        let store = ShellAuthStore::with_entry(Some(mock_entry()), &d);
        let shown = format!("{store:?} {:?}", sample("tok-visible"));
        assert!(!shown.contains("tok-visible"));
        assert!(!shown.contains("refresh-secret"));
    }
}
