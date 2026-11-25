//! Media filenames and folder operations (ANALYSIS §15), ported from Anki's `media/files.rs`.

use std::borrow::Cow;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use sha1::{Digest, Sha1};
use unicode_normalization::{UnicodeNormalization, is_nfc};

use crate::error::{AppError, Result};

/// Longest filename (in bytes) produced by [`normalize_filename`]; the extension is kept.
pub(crate) const MAX_FILENAME_LENGTH: usize = 120;

/// Name of the trash folder, created beside the media folder as `<media folder>.trash`.
const TRASH_SUFFIX: &str = ".trash";

const WINDOWS_DEVICE_NAMES: [&str; 4] = ["con", "prn", "aux", "nul"];

fn is_illegal_char(c: char) -> bool {
    c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
}

/// `con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9` (case-insensitive), with or
/// without an extension.
fn is_windows_device_stem(stem: &str) -> bool {
    let lower = stem.to_ascii_lowercase();
    if WINDOWS_DEVICE_NAMES.contains(&lower.as_str()) {
        return true;
    }
    let bytes = lower.as_bytes();
    bytes.len() == 4
        && (lower.starts_with("com") || lower.starts_with("lpt"))
        && (b'1'..=b'9').contains(&bytes[3])
}

/// Splits at the last `.` (a leading dot is part of the stem, like `.hidden`).
fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(idx) if idx > 0 => (&name[..idx], &name[idx..]),
        _ => (name, ""),
    }
}

/// Truncates `s` to at most `max` bytes on a char boundary.
fn truncate_bytes(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Makes `name` a valid, portable media filename: NFC, illegal and control characters removed,
/// trailing dots/spaces trimmed, Windows device names suffixed with `_`, length-limited with the
/// extension kept. Returns `None` if nothing usable remains.
pub(crate) fn normalize_filename(name: &str) -> Option<String> {
    let nfc: Cow<'_, str> = if is_nfc(name) {
        Cow::Borrowed(name)
    } else {
        Cow::Owned(name.nfc().collect())
    };
    let cleaned: String = nfc.chars().filter(|c| !is_illegal_char(*c)).collect();
    let trimmed = cleaned.trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        return None;
    }
    let (stem, ext) = split_extension(trimmed);
    let mut stem = stem.to_string();
    if is_windows_device_stem(&stem) {
        stem.push('_');
    }
    let mut ext = ext.to_string();
    if ext.len() > MAX_FILENAME_LENGTH / 2 {
        ext = truncate_bytes(&ext, MAX_FILENAME_LENGTH / 2).to_string();
    }
    let stem_max = MAX_FILENAME_LENGTH - ext.len();
    let stem = truncate_bytes(&stem, stem_max).trim_end_matches(['.', ' ']);
    if stem.is_empty() {
        return None;
    }
    Some(format!("{stem}{ext}"))
}

/// Validates an existing media name: it must already be in normalised form (rejects traversal
/// such as `../x`, absolute paths and separators).
pub(crate) fn validate_filename(name: &str) -> Result<()> {
    match normalize_filename(name) {
        Some(norm) if norm == name => Ok(()),
        _ => Err(AppError::invalid_input(format!(
            "invalid media filename: {name:?}"
        ))),
    }
}

/// Hex SHA-1 of `data`.
pub(crate) fn sha1_hex(data: &[u8]) -> String {
    let digest = Sha1::digest(data);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// `stem-<sha1>.ext`.
fn add_hash_suffix(name: &str, hash: &str) -> String {
    let (stem, ext) = split_extension(name);
    format!("{stem}-{hash}{ext}")
}

/// SHA-1 of the file at `path`, or `None` if it doesn't exist.
pub(crate) fn file_sha1(path: &Path) -> Result<Option<String>> {
    match fs::read(path) {
        Ok(data) => Ok(Some(sha1_hex(&data))),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Writes `data` into `folder` under a normalised form of `desired_name`. Identical content
/// already stored under that name is reused; different content gets `stem-<sha1>.ext`.
pub(crate) fn add_data_to_folder_uniquely(
    folder: &Path,
    desired_name: &str,
    data: &[u8],
) -> Result<String> {
    let name = normalize_filename(desired_name).ok_or_else(|| {
        AppError::invalid_input(format!("invalid media filename: {desired_name:?}"))
    })?;
    fs::create_dir_all(folder)?;
    let hash = sha1_hex(data);
    let target = match file_sha1(&folder.join(&name))? {
        None => name,
        Some(existing) if existing == hash => return Ok(name),
        Some(_) => {
            let hashed = add_hash_suffix(&name, &hash);
            // The hashed name is content-addressed: if present, it holds these bytes.
            if folder.join(&hashed).exists() {
                return Ok(hashed);
            }
            hashed
        }
    };
    write_atomically(&folder.join(&target), data)?;
    Ok(target)
}

fn write_atomically(path: &Path, data: &[u8]) -> Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".athena-tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, data)?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

/// `<media folder>.trash`, beside the media folder.
pub(crate) fn trash_folder(media_folder: &Path) -> PathBuf {
    let mut name = media_folder
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(TRASH_SUFFIX);
    media_folder.with_file_name(name)
}

/// Moves `names` from `media_folder` into its trash folder. Missing files are skipped; a name
/// already in the trash with different content is stored as `stem-<sha1>.ext`.
pub(crate) fn trash_files(media_folder: &Path, names: &[String]) -> Result<()> {
    for name in names {
        validate_filename(name)?;
    }
    let trash = trash_folder(media_folder);
    for name in names {
        let src = media_folder.join(name);
        let Some(hash) = file_sha1(&src)? else {
            continue;
        };
        fs::create_dir_all(&trash)?;
        let dest = match file_sha1(&trash.join(name))? {
            None => trash.join(name),
            Some(existing) if existing == hash => {
                fs::remove_file(&src)?;
                continue;
            }
            Some(_) => trash.join(add_hash_suffix(name, &hash)),
        };
        move_file(&src, &dest)?;
    }
    Ok(())
}

/// Renames, falling back to copy + delete across filesystems.
fn move_file(src: &Path, dest: &Path) -> Result<()> {
    if fs::rename(src, dest).is_ok() {
        return Ok(());
    }
    fs::copy(src, dest)?;
    fs::remove_file(src)?;
    Ok(())
}
