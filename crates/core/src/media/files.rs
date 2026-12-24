//! Media filenames and folder operations (ANALYSIS §15), ported from Anki's `media/files.rs`.

use std::borrow::Cow;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use sha1::{Digest, Sha1};
use unicode_normalization::{UnicodeNormalization, is_nfc};

use crate::error::{AppError, Result};

/// Longest filename (in bytes) produced by [`normalize_filename`]; the extension is kept.
pub(crate) const MAX_FILENAME_LENGTH: usize = 120;

/// Name of the trash folder, created beside the media folder as `<media folder>.trash`.
const TRASH_SUFFIX: &str = ".trash";

/// A Windows device name at the start of a name, followed by a `.` or the end (anki-ref
/// `rslib/src/media/files.rs:32-47`).
static WINDOWS_DEVICE_NAME: LazyLock<Regex> =
    LazyLock::new(|| crate::text::regex(r"(?i)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)"));

/// Removed from media names. Anki also removes `[`, `]`, `^` and unassigned code points
/// (`files.rs:74-81`); Jade keeps them (ANALYSIS §18, `.colpkg` media names row).
fn is_illegal_char(c: char) -> bool {
    c.is_ascii_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
}

fn ends_with_space_or_dot(name: &str) -> bool {
    name.ends_with([' ', '.'])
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

/// Anki's `truncate_filename` (anki-ref `rslib/src/media/files.rs:221-268`): a name over
/// [`MAX_FILENAME_LENGTH`] bytes keeps at most 10 bytes of extension (after the last `.`) and
/// `max - ext - 2` bytes of stem, then gets `_` if it ends with a space or dot.
fn truncate_filename(name: String) -> String {
    if name.len() <= MAX_FILENAME_LENGTH {
        return name;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) => (stem, ext),
        None => (name.as_str(), ""),
    };
    let ext = truncate_bytes(ext, 10);
    let stem = truncate_bytes(stem, MAX_FILENAME_LENGTH - ext.len() - 2);
    let mut out = if ext.is_empty() {
        stem.to_owned()
    } else {
        format!("{stem}.{ext}")
    };
    if ends_with_space_or_dot(&out) {
        out.push('_');
    }
    out
}

/// Makes `name` a media filename the way Anki 26.09.4 does (`normalize_filename`,
/// `files.rs:92-125`): NFC; ASCII controls and `/ \ : * ? " < > |` removed; a leading Windows
/// device name followed by `.` or the end gets `_` (`con.png` → `con_.png`, `con .png` is
/// kept); `_` appended to a trailing space or dot; long names cut as Anki does. Returns `None`
/// if what is left after the removal is empty, `.` or `..` (no file name).
///
/// One pass is not always final (a removed character can leave a letter and a combining accent
/// to compose); callers that need a stable name normalise until it stops changing.
pub(crate) fn normalize_filename(name: &str) -> Option<String> {
    let nfc: Cow<'_, str> = if is_nfc(name) {
        Cow::Borrowed(name)
    } else {
        Cow::Owned(name.nfc().collect())
    };
    let mut out: String = nfc.chars().filter(|c| !is_illegal_char(*c)).collect();
    if matches!(out.as_str(), "" | "." | "..") {
        return None;
    }
    if let Cow::Owned(suffixed) = WINDOWS_DEVICE_NAME.replace(&out, "${1}_${2}") {
        out = suffixed;
    }
    if ends_with_space_or_dot(&out) {
        out.push('_');
    }
    Some(truncate_filename(out))
}

/// The part of Anki's name cleaning that [`normalize_filename`] leaves out, for a file the user
/// adds: `[`, `]` and `^` are removed and a no-break space becomes a space (anki-ref
/// `rslib/src/media/files.rs:74-81, 105-113`). A `]` would end `[sound:name]` early, and reading
/// a tag turns a no-break space into a space. The result still has to be normalised.
pub(super) fn readable_in_a_tag(name: &str) -> String {
    name.nfc()
        .filter(|c| !matches!(c, '[' | ']' | '^'))
        .map(|c| if c == '\u{a0}' { ' ' } else { c })
        .collect()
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
    sha1_digest_hex(&Sha1::digest(data))
}

/// Lowercase hex of a SHA-1 digest already computed (a package's media entry carries one).
pub(crate) fn sha1_digest_hex(digest: &[u8]) -> String {
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Anki's `add_hash_suffix_to_file_stem` (anki-ref `rslib/src/media/files.rs:212-218,
/// 243-264`): `stem-<sha1>.ext`, with the name first cut so the result fits in
/// [`MAX_FILENAME_LENGTH`] bytes (extension at most 10 bytes, stem at most
/// `120 - 41 - ext - 2`). Two deviations, both because a name ending in a space or dot is not
/// valid: where Anki writes `stem-<sha1>.` for a name with no extension, Jade leaves the dot
/// out; and an extension that ends in spaces once cut (`abcdefghi jk` → `abcdefghi `) loses
/// them, where Anki keeps them.
pub(crate) fn add_hash_suffix_to_file_stem(name: &str, hash: &str) -> String {
    let max = MAX_FILENAME_LENGTH - 40 - 1;
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) => (stem, ext),
        None => (name, ""),
    };
    let ext = truncate_bytes(ext, 10).trim_end_matches(' ');
    let stem = truncate_bytes(stem, max - ext.len() - 2);
    if ext.is_empty() {
        format!("{stem}-{hash}")
    } else {
        format!("{stem}-{hash}.{ext}")
    }
}

/// SHA-1 of the file at `path`, or `None` if it doesn't exist.
pub(crate) fn file_sha1(path: &Path) -> Result<Option<String>> {
    match fs::read(path) {
        Ok(data) => Ok(Some(sha1_hex(&data))),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The name in `folder` for a file with SHA-1 `hash`, and whether that file is there already:
/// `name`, else `stem-<sha1>.ext`, else that with a number in front (`2-stem-<sha1>.ext`); the
/// first that is free or holds these bytes. A name with a hash is read like any other: the file
/// may have been edited since. (Anki writes over the hashed name.)
fn name_for_content(folder: &Path, name: &str, hash: &str) -> Result<(String, bool)> {
    let mut candidate = name.to_owned();
    let mut taken = 0;
    loop {
        match file_sha1(&folder.join(&candidate))? {
            None => return Ok((candidate, false)),
            Some(existing) if existing == hash => return Ok((candidate, true)),
            Some(_) => taken += 1,
        }
        candidate = nth_hashed_name(name, hash, taken);
    }
}

/// The names to try, from 1, for a file with SHA-1 `hash` whose own `name` is taken.
pub(crate) fn nth_hashed_name(name: &str, hash: &str, nth: u32) -> String {
    match nth {
        0 | 1 => add_hash_suffix_to_file_stem(name, hash),
        n => add_hash_suffix_to_file_stem(&format!("{n}-{name}"), hash),
    }
}

/// Writes `data` into `folder` under a normalised form of `desired_name` ([`normalize_filename`],
/// then [`windows_device_safe_name`] before anything is read). Identical content already stored
/// under that name is reused; different content gets another name ([`name_for_content`]).
pub(crate) fn add_data_to_folder_uniquely(
    folder: &Path,
    desired_name: &str,
    data: &[u8],
) -> Result<String> {
    let invalid = || AppError::invalid_input(format!("invalid media filename: {desired_name:?}"));
    let name = normalize_filename(desired_name).ok_or_else(invalid)?;
    let name = windows_device_safe_name(folder, &name).ok_or_else(invalid)?;
    fs::create_dir_all(folder)?;
    let (target, stored) = name_for_content(folder, &name, &sha1_hex(data))?;
    if !stored {
        write_atomically(&folder.join(&target), data)?;
    }
    Ok(target)
}

/// Waits until the bytes of `path` are on the disk, for a file whose other copy is about to go.
pub(super) fn flush(path: &Path) -> Result<()> {
    #[cfg(test)]
    if fail_next_flush::take() {
        return Err(std::io::Error::other("injected flush failure").into());
    }
    // Windows flushes only a file open for writing.
    let mut options = fs::OpenOptions::new();
    options.read(true).write(cfg!(windows));
    options.open(path)?.sync_all()?;
    Ok(())
}

/// Test seam: the next [`flush`] on this thread fails, as a full or removed disk would.
#[cfg(test)]
pub(super) mod fail_next_flush {
    use std::cell::Cell;

    thread_local! {
        static FAIL: Cell<bool> = const { Cell::new(false) };
    }

    pub(in crate::media) fn set() {
        FAIL.set(true);
    }

    pub(super) fn take() -> bool {
        FAIL.take()
    }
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
/// already in the trash with different content gets another one ([`name_for_content`]).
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
        let (dest, stored) = name_for_content(&trash, name, &hash)?;
        if stored {
            fs::remove_file(&src)?;
        } else {
            move_file(&src, &trash.join(dest))?;
        }
    }
    Ok(())
}

/// True if this OS reads `path` as a DOS device rather than a file. Windows 10 and Server
/// 2022 read `C:\m\con .png` as the console; Windows 11 and Server 2025 do not (research
/// WINDOWS-CON-SPACE-DEVICE). Elsewhere always false. Opens nothing.
pub(crate) fn names_a_device(path: &Path) -> bool {
    #[cfg(test)]
    if let Some(fake) = fake_device_probe::get() {
        return fake(path);
    }
    os_names_a_device(path)
}

/// Asks the OS: `std::path::absolute` is `GetFullPathNameW` on Windows, which turns a device
/// name into `\\.\NAME`. A path it cannot resolve counts as a device (refused, never opened).
#[cfg(windows)]
fn os_names_a_device(path: &Path) -> bool {
    match std::path::absolute(path) {
        Ok(abs) => abs.as_os_str().as_encoded_bytes().starts_with(br"\\.\"),
        Err(_) => true,
    }
}

#[cfg(not(windows))]
fn os_names_a_device(_path: &Path) -> bool {
    false
}

/// The name to store a media file `name` (already normalised) under in `folder` on this OS:
/// `name` itself unless the OS reads `folder/name` as a device (A-COLPKG-MEDIA-ANKI-NAMES,
/// Windows amendment). Then the fallback: the device word before the first `.` gets `_` and
/// loses its trailing spaces (`con .png` → `con_.png`, `nul .tar.gz` → `nul_.tar.gz`).
/// `None` if the fallback is still a device or not a valid name. Checked before `folder/name`
/// is read or written: reading a device such as `CON` would block on the console.
pub(crate) fn windows_device_safe_name(folder: &Path, name: &str) -> Option<String> {
    if !names_a_device(&folder.join(name)) {
        return Some(name.to_owned());
    }
    let first_dot = name.find('.').unwrap_or(name.len());
    let device = name[..first_dot].trim_end_matches(' ');
    let fallback = format!("{device}_{}", &name[first_dot..]);
    let usable = validate_filename(&fallback).is_ok() && !names_a_device(&folder.join(&fallback));
    usable.then_some(fallback)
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

/// Test seam for the device probe: while the returned guard lives, [`names_a_device`] on this
/// thread answers with `probe` instead of asking the OS, so the Windows fallback is tested on
/// every OS.
#[cfg(test)]
pub(crate) mod fake_device_probe {
    use std::cell::Cell;
    use std::path::Path;

    /// Answers "is this path a device?" in place of the OS.
    pub(crate) type Probe = fn(&Path) -> bool;

    thread_local! {
        static FAKE: Cell<Option<Probe>> = const { Cell::new(None) };
    }

    /// Removes the fake probe when dropped.
    pub(crate) struct Guard(());

    impl Drop for Guard {
        fn drop(&mut self) {
            FAKE.with(|f| f.set(None));
        }
    }

    /// The Windows 10 / Server 2022 device rule (research WINDOWS-CON-SPACE-DEVICE, Chris
    /// Denton's "Special Dos Device Names"): the last component is cut at its first `.`,
    /// trailing spaces are dropped, and the rest is compared with the device names. A fake for
    /// the probe; the real one asks the OS.
    pub(crate) fn windows_10_rule(path: &Path) -> bool {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let first = name.split('.').next().unwrap_or("").trim_end_matches(' ');
        let lower = first.to_ascii_lowercase();
        matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
            || (lower.len() == 4
                && (lower.starts_with("com") || lower.starts_with("lpt"))
                && (b'1'..=b'9').contains(&lower.as_bytes()[3]))
    }

    #[must_use]
    pub(crate) fn install(probe: Probe) -> Guard {
        FAKE.with(|f| f.set(Some(probe)));
        Guard(())
    }

    pub(super) fn get() -> Option<Probe> {
        FAKE.with(Cell::get)
    }
}
