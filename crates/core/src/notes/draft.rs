//! Add's unsaved draft (QUIT-KEEPS): one file in the profile's folder, beside `collection.db`, so
//! that text typed in Add survives a logout, a shutdown or a crash.
//!
//! It is no part of the collection: no undo entry, no `col.mod`, never in a backup or a package.
//! The text in it never gets into an error or a log.

use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, Result};
use crate::ids::{DeckId, NotetypeId};

/// The format this version writes; any other is set aside.
const VERSION: u32 = 1;

/// The largest draft kept, as a file.
const MAX_BYTES: u64 = 10 * 1024 * 1024;

/// What is typed in Add, with the names to find its note type and fields again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AddDraft {
    pub notetype_id: NotetypeId,
    pub notetype_name: String,
    pub field_names: Vec<String>,
    /// The fields' HTML, one per name.
    pub fields: Vec<String>,
    pub tags: Vec<String>,
    pub deck_id: Option<DeckId>,
    /// An earlier Add began to show this draft and never got to save it again: it may be what
    /// froze the editor. Only [`DraftFile::begin_restore`] sets it.
    pub restoring: bool,
}

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    draft: AddDraft,
}

/// The draft file of one profile folder.
#[derive(Debug, Clone)]
pub struct DraftFile {
    path: PathBuf,
}

fn io_err(what: &str, err: &std::io::Error) -> AppError {
    AppError::io(format!("could not {what} the draft: {}", err.kind()))
}

impl DraftFile {
    /// File name inside the profile folder.
    pub const FILE_NAME: &'static str = "add-draft.json";

    /// The draft file of the profile folder `dir`.
    pub fn new(dir: &Path) -> Self {
        Self {
            path: dir.join(Self::FILE_NAME),
        }
    }

    /// The draft for Add to show, marked as being restored until the next [`Self::save`]. A file
    /// that can't be read is set aside under another name, and there is no draft.
    pub fn begin_restore(&self) -> Option<AddDraft> {
        // What a save that was cut off left.
        let _ = fs::remove_file(self.unfinished());
        let mut draft = match self.read() {
            Ok(draft) => draft?,
            Err(err) => {
                eprintln!("{}; setting it aside", err.message);
                self.set_aside();
                return None;
            }
        };
        let marked = AddDraft {
            restoring: true,
            ..draft.clone()
        };
        if self.write(&marked).is_err() {
            // Without the mark a draft that freezes Add would do so every time: ask first.
            draft.restoring = true;
        }
        Some(draft)
    }

    /// Reads the draft and changes nothing. `None`: there is none.
    pub(crate) fn read(&self) -> Result<Option<AddDraft>> {
        let unreadable = || AppError::invalid_input("the draft is not one this version can read");
        let meta = match fs::symlink_metadata(&self.path) {
            Ok(meta) => meta,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
            Err(err) => return Err(io_err("read", &err)),
        };
        if !meta.is_file() || meta.len() > MAX_BYTES {
            return Err(unreadable());
        }
        let mut bytes = Vec::new();
        fs::File::open(&self.path)
            .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|err| io_err("read", &err))?;
        // serde's own message can quote the text.
        let stored: Stored = serde_json::from_slice(&bytes).map_err(|_| unreadable())?;
        if stored.version != VERSION || stored.draft.fields.len() != stored.draft.field_names.len()
        {
            return Err(unreadable());
        }
        Ok(Some(stored.draft))
    }

    /// Keeps `draft` in place of the last one. When that fails, the last one stays whole.
    pub fn save(&self, draft: AddDraft) -> Result<()> {
        self.write(&AddDraft {
            restoring: false,
            ..draft
        })
    }

    /// Where a save writes before it takes the place of the last draft.
    fn unfinished(&self) -> PathBuf {
        self.path.with_extension("json.tmp")
    }

    fn write(&self, draft: &AddDraft) -> Result<()> {
        let json = serde_json::to_vec(&Stored {
            version: VERSION,
            draft: draft.clone(),
        })
        .map_err(|_| AppError::internal("could not encode the draft"))?;
        if json.len() as u64 > MAX_BYTES {
            return Err(AppError::invalid_input("the draft is too large to keep"));
        }
        let tmp = self.unfinished();
        let _ = fs::remove_file(&tmp);
        let mut options = OpenOptions::new();
        // `create_new` never opens what is there, a link included.
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&tmp).map_err(|err| io_err("keep", &err))?;
        let written = file.write_all(&json).and_then(|()| file.sync_all());
        drop(file);
        written
            .and_then(|()| fs::rename(&tmp, &self.path))
            .map_err(|err| {
                let _ = fs::remove_file(&tmp);
                io_err("keep", &err)
            })
    }

    /// The note was added or discarded, or everything typed was deleted.
    pub fn clear(&self) -> Result<()> {
        match fs::remove_file(&self.path) {
            Err(err) if err.kind() != ErrorKind::NotFound => Err(io_err("remove", &err)),
            _ => Ok(()),
        }
    }

    /// Gives the file the first free name of its kind. Renaming a link moves the link itself.
    fn set_aside(&self) {
        let free = (1..1000)
            .map(|n| self.path.with_extension(format!("unreadable-{n}.json")))
            .find(|path| fs::symlink_metadata(path).is_err());
        if let Some(Err(err)) = free.map(|path| fs::rename(&self.path, path)) {
            eprintln!("could not set the draft aside: {}", err.kind());
        }
    }
}

#[cfg(test)]
#[path = "draft_tests.rs"]
mod tests;
