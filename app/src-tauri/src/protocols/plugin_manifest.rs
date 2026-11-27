//! Plugin manifest and package validation (P14.01, docs/PLUGINS.md). Pure: no I/O.
//!
//! Everything a `.athenaplugin` package says about itself is untrusted. The manifest is parsed
//! with `deny_unknown_fields`, every path is checked against a strict charset (so a path can
//! never carry `..`, a drive letter, a backslash or an HTML/URL metacharacter), and the package
//! entry listing is checked against zip-slip and zip-bomb limits before anything is extracted.

use serde::{Deserialize, Serialize};

/// The only plugin API version this build speaks.
pub const API_VERSION: u32 = 1;
/// Largest accepted `manifest.json`.
pub const MAX_MANIFEST_BYTES: usize = 64 * 1024;
/// Names reserved for files the host generates; a package cannot supply them.
pub const RESERVED_PREFIX: &str = "__";

/// A capability a plugin must declare and the user must approve. Anything not listed is denied.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, specta::Type,
)]
pub enum Permission {
    #[serde(rename = "search:read")]
    SearchRead,
    #[serde(rename = "cards:read")]
    CardsRead,
    #[serde(rename = "notes:read")]
    NotesRead,
    #[serde(rename = "tags:write")]
    TagsWrite,
    #[serde(rename = "notes:write")]
    NotesWrite,
    #[serde(rename = "reviewer:hooks")]
    ReviewerHooks,
    #[serde(rename = "editor:toolbar")]
    EditorToolbar,
    #[serde(rename = "decklist:menu")]
    DeckListMenu,
    #[serde(rename = "cardframe:css")]
    CardFrameCss,
    #[serde(rename = "cardframe:js")]
    CardFrameJs,
}

impl Permission {
    /// Permissions the approval prompt must flag as high risk.
    pub fn is_high_risk(self) -> bool {
        matches!(self, Self::NotesWrite | Self::CardFrameJs)
    }
}

/// A parsed, validated manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub permissions: Vec<Permission>,
    /// Path of the JS entry bundle inside the package.
    pub entry: String,
}

/// Why a manifest or package was rejected. Messages are shown to the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    TooLarge,
    Malformed(String),
    BadId,
    BadName,
    BadVersion,
    UnsupportedApi(u32),
    DuplicatePermission,
    BadEntry,
    BadPath(String),
    Package(String),
}

impl std::fmt::Display for ManifestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooLarge => write!(f, "manifest is too large"),
            Self::Malformed(e) => write!(f, "manifest is malformed: {e}"),
            Self::BadId => write!(f, "plugin id must be 3-64 chars of a-z, 0-9, '.', '-', '_'"),
            Self::BadName => write!(f, "plugin name must be 1-80 printable characters"),
            Self::BadVersion => write!(f, "version must look like 1.2.3"),
            Self::UnsupportedApi(v) => write!(f, "unsupported plugin API version {v}"),
            Self::DuplicatePermission => write!(f, "duplicate permission"),
            Self::BadEntry => write!(f, "entry must be a safe relative .js path"),
            Self::BadPath(p) => write!(f, "unsafe path in package: {p}"),
            Self::Package(e) => write!(f, "invalid package: {e}"),
        }
    }
}

/// Plugin ids: lowercase `[a-z0-9._-]`, 3-64 chars, start/end alphanumeric, no `..`.
pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    (3..=64).contains(&b.len())
        && b.iter().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'_')
        })
        && b[0].is_ascii_alphanumeric()
        && b[b.len() - 1].is_ascii_alphanumeric()
        && !id.contains("..")
}

/// A relative package path made only of `[A-Za-z0-9._-]` components separated by `/`. This is
/// stricter than "no traversal" on purpose: the charset also makes the path inert inside the
/// generated frame document and in URLs. Hidden (`.x`) and reserved (`__x`) components are out.
pub fn safe_rel_path(path: &str) -> Option<&str> {
    if path.is_empty() || path.len() > 200 {
        return None;
    }
    for comp in path.split('/') {
        let ok = !comp.is_empty()
            && !comp.starts_with('.')
            && !comp.starts_with(RESERVED_PREFIX)
            && comp
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_'));
        if !ok {
            return None;
        }
    }
    Some(path)
}

fn valid_version(v: &str) -> bool {
    let core = v.split(['-', '+']).next().unwrap_or("");
    let parts: Vec<&str> = core.split('.').collect();
    v.len() <= 40
        && parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 9 && p.bytes().all(|c| c.is_ascii_digit()))
        && v.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+'))
}

/// Parses and validates `manifest.json`.
pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, ManifestError> {
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err(ManifestError::TooLarge);
    }
    let m: Manifest =
        serde_json::from_slice(bytes).map_err(|e| ManifestError::Malformed(e.to_string()))?;
    if !valid_id(&m.id) {
        return Err(ManifestError::BadId);
    }
    let name_ok = !m.name.trim().is_empty()
        && m.name.chars().count() <= 80
        && !m.name.chars().any(char::is_control);
    if !name_ok || m.description.chars().count() > 500 || m.author.chars().count() > 80 {
        return Err(ManifestError::BadName);
    }
    if !valid_version(&m.version) {
        return Err(ManifestError::BadVersion);
    }
    if m.api_version != API_VERSION {
        return Err(ManifestError::UnsupportedApi(m.api_version));
    }
    let mut seen = m.permissions.clone();
    seen.sort();
    seen.dedup();
    if seen.len() != m.permissions.len() {
        return Err(ManifestError::DuplicatePermission);
    }
    if safe_rel_path(&m.entry).is_none() || !m.entry.ends_with(".js") {
        return Err(ManifestError::BadEntry);
    }
    Ok(m)
}

/// One entry of a package's central directory.
#[derive(Debug, Clone)]
pub struct EntryMeta {
    pub name: String,
    pub compressed: u64,
    pub uncompressed: u64,
    pub is_dir: bool,
    pub is_symlink: bool,
}

/// Zip-bomb / zip-slip limits applied to the entry listing before extraction.
#[derive(Debug, Clone, Copy)]
pub struct PackageLimits {
    pub max_files: usize,
    pub max_file_bytes: u64,
    pub max_total_bytes: u64,
    pub max_ratio: u64,
}

impl Default for PackageLimits {
    fn default() -> Self {
        Self {
            max_files: 500,
            max_file_bytes: 5 * 1024 * 1024,
            max_total_bytes: 20 * 1024 * 1024,
            max_ratio: 100,
        }
    }
}

impl PackageLimits {
    /// Checks the listing; the extractor must additionally cap bytes actually read per entry at
    /// `max_file_bytes` (declared sizes can lie).
    pub fn check(&self, entries: &[EntryMeta]) -> Result<(), ManifestError> {
        if entries.len() > self.max_files {
            return Err(ManifestError::Package("too many files".into()));
        }
        let mut total = 0u64;
        let mut names = std::collections::HashSet::new();
        let mut has_manifest = false;
        for e in entries {
            let name = e.name.trim_end_matches('/');
            if safe_rel_path(name).is_none() && name != "manifest.json" {
                return Err(ManifestError::BadPath(e.name.clone()));
            }
            if e.is_symlink {
                return Err(ManifestError::BadPath(format!("{} (symlink)", e.name)));
            }
            if !names.insert(name.to_ascii_lowercase()) {
                return Err(ManifestError::Package(format!(
                    "duplicate entry {}",
                    e.name
                )));
            }
            has_manifest |= name == "manifest.json";
            if e.is_dir {
                continue;
            }
            if e.uncompressed > self.max_file_bytes {
                return Err(ManifestError::Package(format!("{} is too large", e.name)));
            }
            if e.uncompressed > 1024 && e.uncompressed > e.compressed.max(1) * self.max_ratio {
                return Err(ManifestError::Package(format!(
                    "{} has a suspicious compression ratio",
                    e.name
                )));
            }
            total = total.saturating_add(e.uncompressed);
        }
        if total > self.max_total_bytes {
            return Err(ManifestError::Package("package is too large".into()));
        }
        if !has_manifest {
            return Err(ManifestError::Package("manifest.json is missing".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{"id":"com.example.hello","name":"Hello","version":"1.0.0",
        "apiVersion":1,"permissions":["search:read","tags:write"],"entry":"dist/main.js"}"#;

    #[test]
    fn accepts_a_good_manifest() {
        let m = parse_manifest(GOOD.as_bytes()).unwrap();
        assert_eq!(
            m.permissions,
            [Permission::SearchRead, Permission::TagsWrite]
        );
        assert!(Permission::NotesWrite.is_high_risk() && !Permission::SearchRead.is_high_risk());
    }

    fn with(field: &str, value: &str) -> Vec<u8> {
        let mut v: serde_json::Value = serde_json::from_str(GOOD).unwrap();
        v[field] = serde_json::from_str(value).unwrap();
        serde_json::to_vec(&v).unwrap()
    }

    #[test]
    fn rejects_bad_manifests() {
        assert_eq!(
            parse_manifest(&with("id", r#""A..b""#)),
            Err(ManifestError::BadId)
        );
        assert_eq!(
            parse_manifest(&with("id", r#""../x/y""#)),
            Err(ManifestError::BadId)
        );
        assert_eq!(
            parse_manifest(&with("version", r#""1.0""#)),
            Err(ManifestError::BadVersion)
        );
        assert_eq!(
            parse_manifest(&with("apiVersion", "2")),
            Err(ManifestError::UnsupportedApi(2))
        );
        assert_eq!(
            parse_manifest(&with("permissions", r#"["tags:write","tags:write"]"#)),
            Err(ManifestError::DuplicatePermission)
        );
        // An unknown permission string is a parse error, never silently ignored or granted.
        assert!(matches!(
            parse_manifest(&with("permissions", r#"["ipc:invoke"]"#)),
            Err(ManifestError::Malformed(_))
        ));
        for entry in [
            "../main.js",
            "/abs.js",
            "a\\b.js",
            "main.txt",
            "a b.js",
            "__sdk.js",
            ".x.js",
            "x\"><script>.js",
        ] {
            assert_eq!(
                parse_manifest(&with("entry", &serde_json::to_string(entry).unwrap())),
                Err(ManifestError::BadEntry),
                "{entry}"
            );
        }
        assert!(matches!(
            parse_manifest(br#"{"id":"abc","extra":1}"#),
            Err(ManifestError::Malformed(_))
        ));
        assert_eq!(
            parse_manifest(&vec![b' '; MAX_MANIFEST_BYTES + 1]),
            Err(ManifestError::TooLarge)
        );
    }

    fn entry(name: &str, c: u64, u: u64) -> EntryMeta {
        EntryMeta {
            name: name.into(),
            compressed: c,
            uncompressed: u,
            is_dir: false,
            is_symlink: false,
        }
    }

    #[test]
    fn zip_slip_names_are_rejected() {
        let lim = PackageLimits::default();
        for bad in [
            "../evil.js",
            "a/../../evil.js",
            "/etc/passwd",
            "C:/x.js",
            "a\\b.js",
            "x/./y.js",
            "%2e%2e/x",
            ".hidden",
        ] {
            let r = lim.check(&[entry("manifest.json", 10, 10), entry(bad, 1, 1)]);
            assert!(matches!(r, Err(ManifestError::BadPath(_))), "{bad}");
        }
        assert!(
            lim.check(&[entry("manifest.json", 10, 10), entry("dist/main.js", 5, 9)])
                .is_ok()
        );
    }

    #[test]
    fn zip_bombs_and_symlinks_are_rejected() {
        let lim = PackageLimits::default();
        let m = entry("manifest.json", 10, 10);
        // 1 MB from 100 bytes: ratio 10_000.
        assert!(
            lim.check(&[m.clone(), entry("a.js", 100, 1_000_000)])
                .is_err()
        );
        assert!(
            lim.check(&[m.clone(), entry("a.js", 6_000_000, 6_000_000)])
                .is_err()
        );
        let many: Vec<_> = std::iter::once(m.clone())
            .chain((0..lim.max_files).map(|i| entry(&format!("f{i}.js"), 1, 1)))
            .collect();
        assert!(lim.check(&many).is_err());
        let mut link = entry("l.js", 1, 1);
        link.is_symlink = true;
        assert!(lim.check(&[m.clone(), link]).is_err());
        assert!(
            lim.check(&[m.clone(), entry("A.js", 1, 1), entry("a.js", 1, 1)])
                .is_err()
        );
        assert!(
            lim.check(&[entry("a.js", 1, 1)]).is_err(),
            "manifest required"
        );
    }
}
