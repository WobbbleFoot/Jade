//! File-backed [`SyncAuthStore`]: the interim store until an OS-keychain dependency is approved
//! (WIRE-CMD-SYNC). One JSON file, owner-only (`0600`) on Unix, written atomically. Secrets are
//! never put in error messages.

use std::path::{Path, PathBuf};

use super::{StoredSyncAuth, SyncAuthStore};
use crate::error::{AppError, Result};

/// Keeps the signed-in session in `<dir>/sync-auth.json`.
#[derive(Debug, Clone)]
pub struct FileAuthStore {
    path: PathBuf,
}

impl FileAuthStore {
    /// Store file name inside the profile folder.
    pub const FILE_NAME: &'static str = "sync-auth.json";

    pub fn new(dir: &Path) -> Self {
        Self {
            path: dir.join(Self::FILE_NAME),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

fn io_err(what: &str, err: &std::io::Error) -> AppError {
    AppError::io(format!("{what}: {}", err.kind()))
}

impl SyncAuthStore for FileAuthStore {
    fn load(&self) -> Result<Option<StoredSyncAuth>> {
        let bytes = match std::fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(err) => return Err(io_err("could not read the sync session", &err)),
        };
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| AppError::internal("the stored sync session is unreadable; sign in again"))
    }

    fn save(&self, stored: &StoredSyncAuth) -> Result<()> {
        use std::io::Write;
        let json = serde_json::to_vec(stored)
            .map_err(|_| AppError::internal("could not encode the sync session"))?;
        let tmp = self.path.with_extension("json.tmp");
        let _ = std::fs::remove_file(&tmp);
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&tmp)
            .map_err(|e| io_err("could not store the sync session", &e))?;
        let written = file.write_all(&json).and_then(|()| file.sync_all());
        drop(file);
        if let Err(err) = written {
            let _ = std::fs::remove_file(&tmp);
            return Err(io_err("could not store the sync session", &err));
        }
        std::fs::rename(&tmp, &self.path).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            io_err("could not store the sync session", &e)
        })
    }

    fn clear(&self) -> Result<()> {
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(io_err("could not forget the sync session", &err)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync_client::SyncAuth;

    fn sample() -> StoredSyncAuth {
        StoredSyncAuth {
            auth: SyncAuth {
                endpoint: "http://x".into(),
                access_token: "secret-a".into(),
                refresh_token: "secret-r".into(),
            },
            username: "u".into(),
        }
    }

    #[test]
    fn round_trip_clear_and_permissions() {
        let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/tmp")
            .join(format!("auth-file-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = FileAuthStore::new(&dir);
        assert_eq!(store.load().unwrap(), None);
        store.save(&sample()).unwrap();
        store.save(&sample()).unwrap(); // overwrite
        assert_eq!(store.load().unwrap(), Some(sample()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(store.path())
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        store.clear().unwrap();
        store.clear().unwrap(); // idempotent
        assert_eq!(store.load().unwrap(), None);
        std::fs::write(store.path(), b"not json secret-a").unwrap();
        let err = store.load().unwrap_err();
        assert!(!err.message.contains("secret-a"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
